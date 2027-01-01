/**
 * 묻기의 문맥 — 그 페이지의 제목 · 원문을 서버가 읽는다 (AI-2 · F-10-01 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑥ *"그 페이지의 원문 — 제안 마크 밖 · 그 사람이 볼 수 있는 것만"*
 *
 * 편집기가 보낸 페이지 글을 믿지 않는다 — 공개 API · 내보내기와 같은 원문 읽기(`readBodyIn` → `readBodyYDoc` — 넣자는 제안 글은 빠지고
 * 지우자는 글은 그냥 글이다)를 `view` 를 물은 뒤에 한다. 살아 있는 페이지만 · 볼 수 없거나 없으면 null(404 — 있는지 새지 않는다).
 */

import { readBodyIn } from '../api/block-body.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import type { AskPage } from './ask-prompt.ts'
import { expandSyncedForReader } from './synced-source.ts'

/** 살아 있고 그 사람이 지금 볼 수 있는 페이지의 제목 — 아니면 null(본문은 읽지 않는다). */
export async function viewableTitleIn(tx: Tx, ctx: SessionContext, pageId: string): Promise<string | null> {
  const row = await tx.queryMaybe<{ properties: { title?: unknown } | null }>(
    `SELECT properties FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
    [pageId, ctx.workspaceId],
  )
  return row === null || !can(await effectiveCaps(tx, ctx, pageId), 'view') ? null : plainTitleOf(row.properties)
}

/** 이어 쓰기(KW-1)가 싣는 페이지 제목 — 볼 수 없거나 없으면 빈 글. */
export async function readPageTitle(ctx: SessionContext, pageId: string): Promise<string> {
  return withReadTransaction(async (tx) => (await viewableTitleIn(tx, ctx, pageId)) ?? '')
}

/** 부르는 쪽의 트랜잭션에서 읽는다 — 쓰기와 함께 읽는 자리(내 AI 지시)용. */
export async function readAskPageIn(tx: Tx, ctx: SessionContext, pageId: string): Promise<AskPage | null> {
  const title = await viewableTitleIn(tx, ctx, pageId)
  if (title === null) return null
  // 동기화 블록 사본은 요청자가 원본을 볼 수 있을 때만 원본의 글로 편다(SB-5 · ⑲)
  return { title, doc: await expandSyncedForReader(tx, ctx, await readBodyIn(tx, ctx, pageId)) }
}

export async function readAskPage(ctx: SessionContext, pageId: string): Promise<AskPage | null> {
  return withReadTransaction((tx) => readAskPageIn(tx, ctx, pageId))
}
