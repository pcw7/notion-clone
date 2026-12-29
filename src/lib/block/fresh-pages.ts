/**
 * 한 트랜잭션이 페이지 여럿을 만들고 본문까지 쓰는 길 — 복제 · 템플릿 · 공개 페이지 복제 · 가져오기 (PS-5)
 *
 * 정본: 판결 X-1(본문 순서의 정본은 Y.Doc · 하위 페이지의 자리는 부모 본문의 참조) · §3.4 [보강 PS-5]
 *
 * `createPageIn` 은 **부모 본문에 참조를 세우는 것까지**가 한 단위다. 하나를 만들 때는 그것이 옳지만, 페이지 마흔아홉과 그 본문을 함께 쓰는
 * 명령에서는 같은 일을 두 번 한다 — 부모의 본문을 하위마다 열어 참조를 하나씩 세우고 투영하고(하나에 질의 스물 남짓), 끝에 그 본문을 통째로 다시 쓴다.
 *
 * 여기서는 **이 트랜잭션이 만들었고 본문을 아직 쓰지 않은 페이지**를 기억해 두고 셋을 바꾼다.
 *
 *   ① 그런 페이지의 하위는 행부터 넣고 **부모 본문은 한 번만** 쓴다 — 쓸 본문이 있으면 그것(`write` · 참조가 그 안에 있다), 끝까지 없으면
 *      참조만 선 본문(끝의 `settle`). 그 사이의 "행은 있는데 참조가 없는" 상태는 이 트랜잭션 밖에서 볼 수 없다
 *   ② 같은 깊이의 하위는 한 문장으로 넣는다 — 자리 · 권한 · 구독 · 활동도 한 번에
 *   ③ 본문은 빈 문서로 **질의 없이** 연다(`openFreshPageBody`) — 투영 · 불변식 검사 · 멘션 알림은 `openPageBody` 와 같은 코드다
 *
 * 남는 행은 하나씩 만든 것과 같다. 다른 것은 하위가 있는 부모의 로그 줄 수뿐이다 — 참조마다 한 줄이던 것이 한 줄이 된다(그 중간 상태를 본
 * 사람은 없다). 이 기억에 없는 부모(바깥 페이지 · 최상위) 밑에는 `createPageIn` 으로 만든다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 권한을 형제들에게 한 번만 묻는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 전에는 하위마다 부모의 `create_child` 를 물었다. 여기서는 깊이마다 한 번 묻고 **바로 다음 문장**이 그 하위를 모두 넣는다. 부모는 이 트랜잭션이
 * 만든 페이지라 남이 그 행이나 공유를 고칠 수 없고, 이 길도 물음과 넣기 사이에 권한 행을 쓰지 않는다. 바깥 조상의 회수가 그 사이에 커밋되는
 * 틈은 하나씩 물을 때도 마지막 물음과 커밋 사이에 있었다(READ COMMITTED).
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { RichTextRun } from '../contracts/rich-text.ts'
import type { Tx } from '../db/tx.ts'
import { wrapUnknownTypes, type EditorDoc } from '../editor/document.ts'
import { docToPm } from '../editor/pm-adapter.ts'
import { asBlockId } from '../ids.ts'
import { emitNodeEventIn } from '../api/webhook-emit.ts'
import { recordPagesCreated } from '../notification/activity.ts'
import { autoSubscribeCreated } from '../notification/subscription.ts'
import { effectiveCapsOf } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { indexPageTitles } from '../search/index-page.ts'
import { openFreshPageBody, openPageBody, type BodyWriteResult } from './body-write.ts'
import { orderKeyBetween } from './order-key.ts'
import { appendPageRef } from './page-refs.ts'
import { assertValidTitle, createPageIn, PageError, plainTitleOf } from './page.ts'
import { MAX_TREE_DEPTH } from './types.ts'

export type NewPage = {
  readonly id: string
  /** 부모 페이지. null 이면 내 개인 최상위다. */
  readonly parentId: string | null
  readonly title: readonly RichTextRun[]
}

export type FreshPages = {
  /** 이 트랜잭션이 다른 길(`createPageIn` · `createRowIn` · CSV 의 행)로 방금 만든 페이지를 기억에 넣는다 — 본문을 아직 열지 않았어야 한다. */
  adopt(pageId: string): void
  /**
   * 주어진 차례대로 만든다(부모가 하위보다 앞에 온다). 거부는 `createPageIn` 과 같은 `PageError` 다.
   */
  create(pages: readonly NewPage[]): Promise<void>
  /** 본문을 통째로 쓴다. 이 페이지 밑에 만든 하위의 참조가 모두 `doc` 안에 있어야 한다 — 빠지면 투영이 거부한다. */
  write(pageId: string, doc: EditorDoc): Promise<BodyWriteResult>
  /**
   * 이 페이지를 기억에서 뺀다 — 이 길을 모르는 코드(인라인 데이터베이스를 놓는 명령)가 그 본문을 열기 **전에** 부른다. 만들어 둔 하위의 참조를
   * 지금 세운다. 기억에 없으면 아무것도 하지 않는다.
   */
  release(pageId: string): Promise<void>
}

type Pending = {
  /** 아직 색인하지 않은 제목. 만든 쪽이 이미 색인했으면 null. */
  readonly title: string | null
  /** 이 페이지 밑에 만든 하위 — 만든 차례. */
  readonly children: string[]
  /** 그 마지막 하위의 순서 키. */
  lastKey: string | null
}

/** `run` 이 끝나면(던지지 않으면) 본문을 쓰지 않은 페이지를 마무리한다 — 하위가 있으면 참조를 세우고, 없으면 제목을 색인한다. */
export async function withFreshPages<T>(tx: Tx, ctx: SessionContext, run: (fresh: FreshPages) => Promise<T>): Promise<T> {
  const pending = new Map<string, Pending>()

  /** 부모가 모두 기억에 있는 페이지들 — 깊이마다 한 번에 넣고, 넣은 뒤의 일은 받은 차례로 한다. */
  const createUnderFresh = async (pages: readonly NewPage[]): Promise<void> => {
    if (pages.length === 0) return
    let rest = pages
    while (rest.length > 0) {
      const level = rest.filter((page) => pending.has(page.parentId as string))
      rest = rest.filter((page) => !level.includes(page))
      await insertLevel(level)
    }
    const ids = pages.map((page) => page.id)
    await autoSubscribeCreated(tx, ctx.userId, ids)
    await recordPagesCreated(tx, ctx, ids)
    for (const id of ids) await emitNodeEventIn(tx, ctx, 'created', id, 'page')
  }

  const insertLevel = async (pages: readonly NewPage[]): Promise<void> => {
    const parentIds = [...new Set(pages.map((page) => page.parentId as string))]
    // 잠그지 않는다 — 이 트랜잭션이 만든 행이라 남은 볼 수도 없다
    const parents = new Map(
      (
        await tx.query<{ id: string; ancestor_path: string[]; perm_scope_id: string }>(
          `SELECT id, ancestor_path, perm_scope_id FROM block
            WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
          [parentIds, ctx.workspaceId],
        )
      ).map((row) => [row.id, row]),
    )
    const caps = await effectiveCapsOf(tx, ctx, parentIds)
    const rows = pages.map((page) => {
      const title = assertValidTitle(page.title)
      const parent = parents.get(page.parentId as string)
      if (parent === undefined || !can(caps.get(parent.id)!, 'create_child')) {
        throw new PageError('parent_not_found', '부모 페이지를 찾을 수 없습니다.')
      }
      const ancestorPath = [...parent.ancestor_path, parent.id]
      if (ancestorPath.length >= MAX_TREE_DEPTH) {
        throw new PageError('too_deep', `페이지 깊이가 상한(${MAX_TREE_DEPTH})에 도달했습니다. 더 깊은 하위 페이지를 만들 수 없습니다.`)
      }
      // 이 부모의 자식은 여기서 만든 것뿐이다 — 형제의 끝을 묻지 않는다(`page.ts` `nextSiblingKey`)
      const siblings = pending.get(parent.id)!
      siblings.lastKey = orderKeyBetween(siblings.lastKey, null)
      siblings.children.push(page.id)
      pending.set(page.id, { title: plainTitleOf({ title }), children: [], lastKey: null })
      return { id: page.id, parent_id: parent.id, order_key: siblings.lastKey, ancestor_path: ancestorPath, perm_scope_id: parent.perm_scope_id, title }
    })
    await tx.query(
      `INSERT INTO block (id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, properties, format,
                          created_by, created_at, last_edited_by, last_edited_at)
       SELECT n.id, $2, 'page', 'block', n.parent_id, n.order_key, n.ancestor_path, n.perm_scope_id, jsonb_build_object('title', n.title), '{}'::jsonb,
              $3, now(), $3, now()
         FROM jsonb_to_recordset($1::jsonb) AS n(id uuid, parent_id uuid, order_key text, ancestor_path uuid[], perm_scope_id uuid, title jsonb)`,
      [JSON.stringify(rows), ctx.workspaceId, ctx.userId],
    )
  }

  /** 본문을 쓰지 않은 페이지를 마무리한다. 하위가 없으면 본문을 열지 않는다 — `createPageIn` 으로 만든 빈 페이지도 로그가 없다. */
  const settle = async (pages: readonly (readonly [string, Pending])[]): Promise<void> => {
    for (const [pageId, { children }] of pages) {
      if (children.length === 0) continue
      const body = openFreshPageBody(tx, ctx, pageId, children)
      body.change((tr, doc) => {
        for (const child of children) appendPageRef(null, child)(tr, doc)
      })
      const result = await body.finish()
      if (!result.ok) throw new Error(`본문 투영이 하위 페이지 생성을 거부했다(${result.reason}): ${pageId}`)
    }
    await indexPageTitles(
      tx,
      pages.flatMap(([id, { title, children }]) => (title === null || children.length > 0 ? [] : [{ id, title }])),
    )
  }

  const fresh: FreshPages = {
    adopt(pageId) {
      pending.set(pageId, { title: null, children: [], lastKey: null })
    },
    async create(pages) {
      let batch: NewPage[] = []
      const known = new Set(pending.keys())
      for (const page of pages) {
        if (page.parentId !== null && known.has(page.parentId)) {
          batch.push(page)
        } else {
          await createUnderFresh(batch)
          batch = []
          await createPageIn(tx, ctx, {
            id: asBlockId(page.id),
            title: page.title,
            ...(page.parentId === null ? { privateTop: true } : { parentPageId: asBlockId(page.parentId) }),
          })
          fresh.adopt(page.id)
        }
        known.add(page.id)
      }
      await createUnderFresh(batch)
    },
    async write(pageId, doc) {
      const page = pending.get(pageId)
      pending.delete(pageId)
      const body = page === undefined ? await openPageBody(tx, ctx, pageId) : openFreshPageBody(tx, ctx, pageId, page.children)
      const next = docToPm(wrapUnknownTypes(doc))
      body.change((tr) => {
        tr.replaceWith(0, tr.doc.content.size, next.content)
      })
      return body.finish()
    },
    async release(pageId) {
      const page = pending.get(pageId)
      if (page === undefined) return
      pending.delete(pageId)
      await settle([[pageId, page]])
    },
  }

  const result = await run(fresh)
  await settle([...pending])
  return result
}
