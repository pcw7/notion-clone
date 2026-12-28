/**
 * 공개 페이지를 내 워크스페이스로 복제 (DU-1 · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-1]
 *
 * ──────────────────────────────────────────────────────────────────────
 * 재료는 공개 읽기의 결과뿐이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 원본 쪽은 `readPublicPage`(페이지마다) 와 공개 파일 경로(`readPublicBlockFile`)만 부른다 — 원본 워크스페이스의 행 · Y.Doc · 파일을 다른
 * 질의로 읽지 않고 원본 쪽 `SessionContext` 도 없다. 그래서 방문자가 볼 수 있는 것만 사본에 간다(제한된 하위 페이지 · 닫힌 동기화 블록은
 * 공개 읽기가 이미 뺐다). `ctx` 는 **받는** 워크스페이스의 것이다. 원본 워크스페이스에는 아무것도 적지 않는다.
 *
 * 차례: ① 나무를 너비 우선으로 읽는다 ② 파일을 하나씩 읽어 받는 쪽 저장소에 쓴다 ③ 받는 쪽 트랜잭션 하나에서 파일 행 · 페이지 · 본문을
 * 쓴다. ① · ② 는 트랜잭션 밖이다(원본을 잠그지 않고 · 긴 트랜잭션을 만들지 않는다). 어디서 실패하든 페이지도 파일 행도 남지 않고, 써 둔
 * 객체는 지운다. 데이터베이스는 아직 옮기지 않는다(DU-3).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { openPageBody } from '../block/body-write.ts'
import { MAX_DUPLICATE_BLOCKS, MAX_DUPLICATE_PAGES } from '../block/duplicate.ts'
import { coverFileId, DEFAULT_COVER_POSITION, PAGE_COVER_KEY, PAGE_COVER_POSITION_KEY, pageCoverJson, type PageCover } from '../block/page-cover.ts'
import { appearanceFormatEntries } from '../block/page-appearance.ts'
import { iconFileId, PAGE_ICON_KEY, pageIconJson, type PageIcon } from '../block/page-icon.ts'
import { createPageIn, MAX_TITLE_LENGTH } from '../block/page.ts'
import { textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { withTransaction } from '../db/tx.ts'
import { wrapUnknownTypes, type EditorDoc } from '../editor/document.ts'
import { docToPm } from '../editor/pm-adapter.ts'
import { discardStoredObjects, insertStoredFileIn, putFileObject, type PutFile } from '../file/file.ts'
import { addFormatFileReferences } from '../file/icon-reference.ts'
import { asBlockId, isUuid } from '../ids.ts'
import { readPublicBlockFile, type PublicFileKind } from './public-file.ts'
import { readPublicPage, type PublicPageView } from './public-read.ts'
import { blockIds, childPageIds, countBlocks, fileRefsOf, portableUrl, remapPublicDoc, remapPublicRuns, sourceKey, type PublicRefs } from './duplicate-public-remap.ts'

/** 복제 한 번에 복사하는 파일 바이트의 합. */
export const MAX_DUPLICATE_FILE_BYTES = 100 * 1024 * 1024

export type DuplicatePublicFailure =
  /** 공개되지 않았다(없는 토큰 · 해제 · 테이크다운 · 공개 밖의 페이지). */
  | 'not_found'
  /** 링크가 만료됐다. */
  | 'expired'
  /** 게시한 사람 · 원본 워크스페이스의 정책이 복제를 허용하지 않는다. */
  | 'not_allowed'
  /** 받는 워크스페이스에 개인 페이지를 만들 수 없다(게스트). */
  | 'forbidden'
  /** 데이터베이스는 아직 복제하지 않는다(DU-3). */
  | 'unsupported'
  /** 페이지 · 블록 · 파일 합계의 상한. */
  | 'too_large'

export type DuplicatePublicResult =
  | {
      readonly ok: true
      readonly value: {
        readonly pageId: string
        readonly pages: number
        readonly skippedDatabases: number
        readonly skippedFiles: number
      }
    }
  | { readonly ok: false; readonly reason: DuplicatePublicFailure }

const fail = (reason: DuplicatePublicFailure) => ({ ok: false, reason }) as const

type Source = { readonly id: string; readonly view: PublicPageView; readonly parentId: string | null }

/** 이 방문자(받는 워크스페이스)에게 복제가 허용되는가 — 같은 워크스페이스면 "다른 워크스페이스로" 의 정책은 보지 않는다. */
function allows(view: PublicPageView, ctx: SessionContext): boolean {
  return view.target.workspaceId === ctx.workspaceId ? view.target.linkAllowsDuplicate : view.allowDuplicate
}

/** 뿌리에서 하위 페이지 참조를 너비 우선으로 — 방문한 id 로 순환을 끊는다. */
async function readTree(ctx: SessionContext, token: string, pageId: string | undefined): Promise<DuplicatePublicFailure | readonly Source[]> {
  const first = await readPublicPage(token, pageId)
  if (!first.ok) return first.reason
  if (!allows(first.value, ctx)) return 'not_allowed'
  if (first.value.table !== null) return 'unsupported'

  const sources: Source[] = [{ id: first.value.target.pageId, view: first.value, parentId: null }]
  const seen = new Set([first.value.target.pageId])
  let blocks = countBlocks(first.value.doc)
  for (let at = 0; at < sources.length; at += 1) {
    const parent = sources[at]!
    for (const id of childPageIds(parent.view.doc)) {
      if (blocks > MAX_DUPLICATE_BLOCKS) return 'too_large'
      if (seen.has(id)) continue
      seen.add(id)
      const read = await readPublicPage(token, id)
      // 읽는 사이에 닫힌 하위는 없는 것이다. 만료는 링크 전체의 일이다
      if (!read.ok) {
        if (read.reason === 'expired') return 'expired'
        continue
      }
      // 읽는 사이에 허용을 끈 것
      if (!allows(read.value, ctx)) return 'not_allowed'
      if (read.value.table !== null) continue
      if (sources.length >= MAX_DUPLICATE_PAGES) return 'too_large'
      sources.push({ id, view: read.value, parentId: parent.id })
      blocks += countBlocks(read.value.doc)
    }
  }
  return blocks > MAX_DUPLICATE_BLOCKS ? 'too_large' : sources
}

type FileUse = { readonly blockId: string; readonly kind: PublicFileKind; readonly fileId: string }

/** 본문 · 아이콘 · 커버가 쓰는 올린 파일. */
function fileUsesOf(source: Source): FileUse[] {
  const icon = iconFileId(source.view.icon)
  const cover = coverFileId(source.view.cover)
  return [
    ...fileRefsOf(source.view.doc),
    ...(icon === null ? [] : [{ blockId: source.id, kind: 'icon' as const, fileId: icon }]),
    ...(cover === null ? [] : [{ blockId: source.id, kind: 'cover' as const, fileId: cover }]),
  ]
}

/** 같은 파일은 한 번만 · 하나씩 읽어 쓴다(메모리). 바이트는 공개 파일 경로로만 얻는다. */
async function copyFiles(
  ctx: SessionContext,
  token: string,
  sources: readonly Source[],
  stored: string[],
): Promise<'too_large' | { readonly copies: ReadonlyMap<string, PutFile>; readonly skipped: number }> {
  const copies = new Map<string, PutFile>()
  const unread = new Set<string>()
  let total = 0
  for (const use of sources.flatMap(fileUsesOf)) {
    if (copies.has(use.fileId)) continue
    const file = await readPublicBlockFile(token, use.blockId, use.kind)
    if (file === null) {
      unread.add(use.fileId)
      continue
    }
    total += file.bytes.byteLength
    if (total > MAX_DUPLICATE_FILE_BYTES) return 'too_large'
    copies.set(use.fileId, await putFileObject(ctx, { id: randomUUID(), bytes: file.bytes, mime: file.mime, originalName: file.originalName }, stored))
  }
  return { copies, skipped: [...unread].filter((id) => !copies.has(id)).length }
}

/** 원본 워크스페이스의 id 들 — 사본의 주소(링크 · 바깥 그림)에 남지 않게 거른다. */
function sourceIdsOf(sources: readonly Source[]): ReadonlySet<string> {
  const ids = sources.flatMap(({ view, id }) => [
    view.target.workspaceId,
    id,
    ...view.target.chain,
    ...view.pages.keys(),
    ...view.people.keys(),
    ...view.groups.keys(),
    ...view.emoji.keys(),
    ...view.databases.keys(),
    ...blockIds(view.doc),
    ...fileUsesOf({ view, id, parentId: null }).map((use) => use.fileId),
  ])
  return new Set(ids.map(sourceKey))
}

/** 페이지의 모습 — 아이콘 · 커버 · 커버 위치 · 글꼴 따위. 커스텀 이모지 아이콘과 복사하지 못한 그림은 없다. */
function formatOf(view: PublicPageView, files: ReadonlyMap<string, string>, sourceIds: ReadonlySet<string>): Record<string, unknown> {
  const icon = ((): PageIcon | null => {
    const from = view.icon
    if (from === null || from.type === 'emoji') return from
    if (from.type === 'external') return portableUrl(from.url, sourceIds) ? from : null
    if (from.type !== 'file') return null
    const copy = files.get(from.file_id)
    return copy === undefined ? null : { type: 'file', file_id: copy }
  })()
  const cover = ((): PageCover | null => {
    const from = view.cover
    if (from === null || from.type === 'gallery') return from
    if (from.type === 'external') return portableUrl(from.url, sourceIds) ? from : null
    const copy = files.get(from.file_id)
    return copy === undefined ? null : { type: 'file', file_id: copy }
  })()
  return Object.fromEntries(
    Object.entries({
      [PAGE_ICON_KEY]: icon === null ? null : pageIconJson(icon),
      [PAGE_COVER_KEY]: cover === null ? null : pageCoverJson(cover),
      [PAGE_COVER_POSITION_KEY]: cover === null || view.coverPosition === DEFAULT_COVER_POSITION ? null : view.coverPosition,
      ...appearanceFormatEntries(view.appearance),
    }).filter(([, value]) => value !== null),
  )
}

type Plan = { readonly copyId: string; readonly parentCopyId: string | null; readonly title: readonly RichTextRun[]; readonly doc: EditorDoc; readonly format: Record<string, unknown> }

function planPages(sources: readonly Source[], files: ReadonlyMap<string, PutFile>): { readonly plans: readonly Plan[]; readonly skippedDatabases: number } {
  const pages = new Map(sources.map((source) => [source.id, randomUUID() as string]))
  const fileIds = new Map([...files].map(([from, to]) => [from, to.id]))
  const sourceIds = sourceIdsOf(sources)
  let skippedDatabases = 0
  const plans = sources.map((source): Plan => {
    const childSources = sources.filter((other) => other.parentId === source.id)
    const refs: PublicRefs = {
      pages,
      children: new Map(childSources.map((child) => [child.id, pages.get(child.id)!])),
      titles: source.view.pages,
      people: source.view.people,
      groups: source.view.groups,
      emoji: source.view.emoji,
      files: fileIds,
      sourceIds,
      newBlockId: () => randomUUID(),
    }
    const remapped = remapPublicDoc(source.view.doc, refs)
    skippedDatabases += remapped.skippedDatabases
    const title = remapPublicRuns(source.view.title, refs)
    const plain = toPlainText(title)
    return {
      copyId: pages.get(source.id)!,
      parentCopyId: source.parentId === null ? null : pages.get(source.parentId)!,
      // 이름을 글로 푼 제목이 상한을 넘을 수 있다
      title: plain.length > MAX_TITLE_LENGTH ? [textRun(plain.slice(0, MAX_TITLE_LENGTH))] : title,
      doc: remapped.doc,
      format: formatOf(source.view, fileIds, sourceIds),
    }
  })
  return { plans, skippedDatabases }
}

/** 받는 쪽의 쓰기 — 파일 행 → 페이지(위에서 아래로) → 본문. 순서의 까닭은 `block/duplicate.ts` 머리말 ② ③. */
async function writeCopy(ctx: SessionContext, files: Iterable<PutFile>, plans: readonly Plan[]): Promise<void> {
  await withTransaction(async (tx) => {
    for (const file of files) await insertStoredFileIn(tx, ctx, file)
    for (const plan of plans) {
      await createPageIn(tx, ctx, {
        id: asBlockId(plan.copyId),
        title: plan.title,
        ...(plan.parentCopyId === null ? { privateTop: true } : { parentPageId: asBlockId(plan.parentCopyId) }),
      })
      if (Object.keys(plan.format).length === 0) continue
      await tx.query(`UPDATE block SET format = format || $2::jsonb WHERE id = $1`, [plan.copyId, JSON.stringify(plan.format)])
      await addFormatFileReferences(tx, ctx, plan.format)
    }
    for (const plan of plans) {
      if (plan.doc.blocks.length === 0) continue
      const write = await openPageBody(tx, ctx, plan.copyId)
      const next = docToPm(wrapUnknownTypes(plan.doc))
      write.change((tr) => {
        tr.replaceWith(0, tr.doc.content.size, next.content)
      })
      const result = await write.finish()
      if (!result.ok) throw new Error(`공개 페이지 사본의 투영이 거부됐다(${result.reason}): ${plan.copyId}`)
    }
  })
}

export async function duplicatePublicPage(
  ctx: SessionContext,
  input: { readonly token: string; readonly pageId?: string },
): Promise<DuplicatePublicResult> {
  if (ctx.role === 'guest') return fail('forbidden')
  if (input.pageId !== undefined && !isUuid(input.pageId)) return fail('not_found')
  const sources = await readTree(ctx, input.token, input.pageId?.toLowerCase())
  if (typeof sources === 'string') return fail(sources)

  const stored: string[] = []
  try {
    const files = await copyFiles(ctx, input.token, sources, stored)
    if (files === 'too_large') {
      await discardStoredObjects(stored)
      return fail('too_large')
    }
    const { plans, skippedDatabases } = planPages(sources, files.copies)
    await writeCopy(ctx, files.copies.values(), plans)
    return { ok: true, value: { pageId: plans[0]!.copyId, pages: plans.length, skippedDatabases, skippedFiles: files.skipped } }
  } catch (error) {
    await discardStoredObjects(stored)
    throw error
  }
}
