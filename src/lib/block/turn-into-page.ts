/**
 * 블록을 그 자리의 하위 페이지로 바꾸기 — MV-2 (F-01-06 "Turn into Page")
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 MV-2] · [보강 MV-1] · 판결 X-1(본문 순서의 정본은 Y.Doc) · V-5(명령 1건 = 원자성 단위)
 *
 * 블록의 글 → 새 페이지의 제목 · 자식 → 새 페이지의 본문(id 그대로) · 블록의 자리 → 하위 페이지 참조. 고른 것이 여럿이면 문서 순서대로 하나씩,
 * 전부 한 트랜잭션이다(전부 아니면 무).
 *
 * 블록마다: ① 하위 페이지를 만든다(`createPageIn` — 권한 · 색인 · 구독 · 활동 · 웹훅이 거기 있다. 새 id 다) ② 블록 자신의 코멘트를 새 페이지의
 * 페이지 코멘트로 ③ 자식을 MV-1 의 알맹이(`relocateBlocksIn`)로 옮기며 그 블록을 원본에서 뺀다. 빈 블록은 ① 이 참조로 갈아 끼운다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { normalizeBody } from '../collab/normalize.ts'
import { hasUnknownBodyContent } from '../collab/repair.ts'
import { readBodyPm } from '../collab/ydoc.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { withCommandTransaction } from '../db/tx.ts'
import { blockIdOf } from '../editor/attr-read.ts'
import type { EditorBlock } from '../editor/document.ts'
import { findContainerById } from '../editor/pm-blocks.ts'
import { asBlockId, isUuid } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { openPageBody } from './body-write.ts'
import { caughtUp, inspect, lockPages, pickBlocks, relocateBlocksIn, type Picked } from './move-blocks.ts'
import { createPageIn, MAX_TITLE_LENGTH, PageError } from './page.ts'
import { SYNCED_BLOCK_TYPE } from './synced-block.ts'
import { MAX_TURN_INTO_PAGE_BLOCKS } from './types.ts'

/** 글이 제목이 될 수 있는 블록의 내용 노드(`block-menu.ts` 의 "변환" 목록 — 코드만 노드 이름이 다르다). */
const TEXT_NODES: ReadonlySet<string> = new Set([
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'toggle',
  'quote',
  'callout',
  'code_block',
])

export type TurnIntoPageFailure =
  | 'not_found'
  | 'forbidden'
  | 'locked'
  /** 글을 가지지 않는 블록. */
  | 'not_text'
  | 'has_page'
  | 'suggestion'
  /** 동기화 블록 안의 블록 — 그 안에는 하위 페이지를 둘 수 없다(⑥ 정규화가 밖으로 올린다). */
  | 'synced'
  | 'invalid'
  | 'too_deep'
  /** 글이 제목 상한을 넘는다. */
  | 'too_long'
  | 'too_large'
  | 'unsupported'

export type TurnedPage = { readonly blockId: string; readonly pageId: string; readonly title: string }

export type TurnIntoPageResult =
  | { readonly ok: true; readonly value: { readonly pages: readonly TurnedPage[] } }
  | { readonly ok: false; readonly reason: TurnIntoPageFailure; readonly message: string }

const MESSAGES: Readonly<Record<TurnIntoPageFailure, string>> = {
  not_found: '페이지나 블록을 찾을 수 없습니다. 페이지를 새로 고친 뒤 다시 시도해 주세요.',
  forbidden: '블록을 페이지로 바꿀 권한이 없습니다.',
  locked: '잠긴 페이지입니다 — 잠금을 풀어야 페이지로 바꿀 수 있습니다.',
  not_text: '글이 없는 블록은 페이지로 바꿀 수 없습니다.',
  has_page: '하위 페이지나 데이터베이스가 든 블록은 페이지로 바꿀 수 없습니다.',
  suggestion: '제안을 먼저 처리해 주세요',
  synced: '동기화 블록 안의 블록은 페이지로 바꿀 수 없습니다.',
  invalid: '페이지로 바꿀 수 없는 블록입니다.',
  too_deep: '페이지가 너무 깊이 들어 있어 바꿀 수 없습니다.',
  too_long: `글이 ${MAX_TITLE_LENGTH.toLocaleString('ko-KR')}자를 넘어 제목이 될 수 없습니다.`,
  too_large: '새 페이지가 너무 커서 바꿀 수 없습니다.',
  unsupported: '이 페이지에 새 버전의 블록이 있어 바꿀 수 없습니다. 페이지를 새로 고쳐 주세요.',
}

const fail = (reason: TurnIntoPageFailure): TurnIntoPageResult => ({ ok: false, reason, message: MESSAGES[reason] })

/** 블록의 글 → 제목. 서식 · 멘션은 그대로, 줄바꿈(코드 · Shift+Enter)은 빈칸. 글이 없으면 제목 없음. */
function titleOfRuns(runs: readonly RichTextRun[]): RichTextRun[] {
  const flat = (text: string): string => text.replace(/[^\S\n]*\n\s*/g, ' ')
  const out = runs.map((run) =>
    run.type === 'text' && run.text ? { ...run, plain_text: flat(run.plain_text), text: { ...run.text, content: flat(run.text.content) } } : run,
  )
  return toPlainText(out).trim() === '' ? [] : out
}

function editorBlockOf(blocks: readonly EditorBlock[], id: string): EditorBlock | null {
  for (const block of blocks) {
    if (block.id === id) return block
    const found = editorBlockOf(block.children ?? [], id)
    if (found !== null) return found
  }
  return null
}

export async function turnBlocksIntoPages(ctx: SessionContext, pageId: string, blockIds: readonly string[]): Promise<TurnIntoPageResult> {
  if (!isUuid(pageId)) return fail('not_found')
  const wanted = [...new Set(blockIds)]
  if (wanted.length === 0 || wanted.length > MAX_TURN_INTO_PAGE_BLOCKS || !wanted.every((id) => isUuid(id))) return fail('invalid')

  try {
    return await withCommandTransaction(async (tx): Promise<TurnIntoPageResult> => {
      const [locked] = await lockPages(tx, ctx, [pageId])
      if (locked === undefined) return fail('not_found')
      // 못 보면 없는 것과 같다 · 원본 본문을 고치고(`edit_content`) 하위 페이지를 만들 수 있어야(`create_child`) 한다
      const caps = await effectiveCaps(tx, ctx, pageId)
      if (!can(caps, 'view')) return fail('not_found')
      if (!can(caps, 'edit_content') || !can(caps, 'create_child')) return fail('forbidden')
      if (await isLocked(tx, pageId)) return fail('locked')

      const before = await caughtUp(tx, ctx, await openPageBody(tx, ctx, pageId))
      if (hasUnknownBodyContent(before.ydoc)) return fail('unsupported')
      const doc = normalizeBody(readBodyPm(before.ydoc), { seed: pageId }).doc
      const picked = pickBlocks(doc, pageId, wanted)
      if (picked === null) return fail('not_found')
      const content = before.read().blocks
      const titles = new Map<string, RichTextRun[]>()
      for (const { node, place } of picked) {
        if (!TEXT_NODES.has(node.firstChild!.type.name)) return fail('not_text')
        const problem = inspect(node)
        if (problem !== null) return fail(problem)
        const $pos = doc.resolve(findContainerById(doc, place.id)!.pos)
        for (let depth = 1; depth <= $pos.depth; depth += 1) {
          if ($pos.node(depth).firstChild?.type.name === SYNCED_BLOCK_TYPE) return fail('synced')
        }
        const title = titleOfRuns(editorBlockOf(content, place.id)?.title ?? [])
        if (toPlainText(title).length > MAX_TITLE_LENGTH) return fail('too_long')
        titles.set(place.id, title)
      }

      const pages: TurnedPage[] = []
      for (const { node, place } of picked) {
        const blockId = place.id
        const title = titles.get(blockId)!
        // ① 새 하위 페이지 — 참조는 그 블록 바로 뒤(빈 블록이면 그 자리를 갈아 끼운다)
        const page = await createPageIn(tx, ctx, { parentPageId: asBlockId(pageId), title, at: asBlockId(blockId) })
        const newId = page.id as string
        const [to] = await lockPages(tx, ctx, [newId])

        // ② 블록 자신의 코멘트 → 새 페이지의 페이지 코멘트(글자 범위의 앵커는 버린다)
        await tx.query(
          `UPDATE discussion SET page_id = $4, parent_block_id = $4, anchor = NULL
            WHERE workspace_id = $1 AND page_id = $2 AND parent_block_id = $3`,
          [ctx.workspaceId, pageId, blockId, newId],
        )

        // ③ 자식을 새 페이지로 · 블록을 원본에서 뺀다. 빈 블록은 ① 에서 이미 사라졌다(자식도 없다)
        const source = await openPageBody(tx, ctx, pageId)
        const still = findContainerById(normalizeBody(readBodyPm(source.ydoc), { seed: pageId }).doc, blockId)
        if (still !== null) {
          const children: Picked[] = []
          if (node.childCount > 1) {
            let afterId: string | null = null
            node.child(1).forEach((child) => {
              const id = blockIdOf(child)
              children.push({ node: child, place: { id, parentId: newId, afterId } })
              afterId = id
            })
          }
          const failure = await relocateBlocksIn(tx, ctx, {
            from: pageId,
            to: to!,
            source,
            target: await openPageBody(tx, ctx, newId),
            picked: children,
            places: [],
            cut: [blockId],
          })
          if (failure !== null) return fail(failure)
        }
        pages.push({ blockId, pageId: newId, title: toPlainText(title) })
      }
      return { ok: true, value: { pages } }
    })
  } catch (e) {
    if (e instanceof PageError) return fail(e.code === 'too_deep' ? 'too_deep' : e.code === 'invalid_title' ? 'invalid' : 'not_found')
    throw e
  }
}
