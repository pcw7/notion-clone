/**
 * 최근 방문 · 즐겨찾기 — W6-a (F-07-04 / F-07-16)
 *
 * 정본: 00-canonical-data-model.md §3.9 "[추가] 내비게이션 상태",
 *       07-search-navigation.md F-07-04 · F-07-16
 *
 * ──────────────────────────────────────────────────────────────────────
 * 권한은 **조회 시점에** 다시 건다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 이 표들은 권한의 저장 지점이 아니다(C-7). 정본 F-07-04 의 엣지 케이스:
 * *"최근 방문한 페이지의 권한이 회수됨 → 목록에서 즉시 제거(권한 필터를 조회
 * 시점에 재적용)."*
 *
 * 그래서 기록을 지우는 정리 작업이 없다. 지우는 설계였다면 권한이 바뀔 때마다
 * 모든 사용자의 목록을 손봐야 하고, 한 번 놓치면 **볼 수 없는 페이지의 제목이
 * 사이드바에 남는다.**
 *
 * 거르는 방법은 사이드바·휴지통과 같다 — 볼 수 있는 `perm_scope_id` 목록으로
 * 한 번에(`readableScopes`).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 제목을 복사해 두지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-07-04: *"페이지 제목 변경 → 목록은 현재 제목을 보여줘야 함 → 제목을 복사
 * 저장하지 말고 조인."* 목록이 짧아서(최근 N개) 조인이 문제되지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { readableScopes } from '../permissions/effective.ts'
import { leavableSql } from '../permissions/leave.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import { readPageIcon, type PageIcon } from '../block/page-icon.ts'

/** 목록 기본 길이. 정본은 "사용자 설정값"이라고 했다 — 설정 표가 생기면 여기서 읽는다. */
export const DEFAULT_RECENT_LIMIT = 7

export type NavEntry = {
  readonly id: string
  readonly title: string
  /** 페이지 아이콘(8c-1) — 사이드바의 다른 줄(트리)과 같은 표시. */
  readonly icon: PageIcon | null
  readonly visitedAt?: Date
}

type NavRow = { id: string; properties: { title?: unknown } | null; page_icon: unknown; last_visited_at?: Date }

function toEntry(row: NavRow): NavEntry {
  const raw = row.properties?.title
  return {
    id: row.id,
    // 읽기는 관대하게 — 제목 하나가 망가졌다고 사이드바 전체가 500 이 되면
    // 사용자가 어디로도 이동할 수 없다.
    title: Array.isArray(raw) ? toPlainText(raw as RichTextRun[]) : '',
    icon: readPageIcon(row.page_icon),
    ...(row.last_visited_at ? { visitedAt: row.last_visited_at } : {}),
  }
}

/**
 * 방문을 기록한다.
 *
 * 실패해도 던지지 않는다 — **페이지를 못 여는 것보다 기록이 빠지는 편이 낫다.**
 * 페이지 렌더의 곁가지이므로, 이 쓰기 때문에 화면이 500 이 되면 안 된다.
 *
 * 권한 검사를 하지 않는다. 부르는 쪽(`getPage` 를 통과한 페이지 화면)이 이미
 * 볼 수 있음을 확인했고, 기록 자체는 접근을 만들지 않는다(조회 때 다시 거른다).
 */
export async function recordVisit(ctx: SessionContext, pageId: string): Promise<void> {
  try {
    await withTransaction(async (tx) => {
      await tx.query(
        `INSERT INTO recent_visit (user_id, workspace_id, block_id, last_visited_at, visit_count)
         VALUES ($1, $2, $3, now(), 1)
         ON CONFLICT (user_id, block_id)
         DO UPDATE SET last_visited_at = now(),
                       visit_count = recent_visit.visit_count + 1,
                       -- 워크스페이스가 바뀔 일은 없지만, 페이지가 옮겨졌다면 따라간다.
                       workspace_id = EXCLUDED.workspace_id`,
        [ctx.userId, ctx.workspaceId, pageId],
      )
    })
  } catch {
    // 조용히 넘긴다. 이 기록은 편의 기능이고 페이지 열람의 전제가 아니다.
  }
}

/** 최근 방문. 볼 수 없게 된 페이지는 여기서 사라진다. */
export async function listRecent(
  ctx: SessionContext,
  limit = DEFAULT_RECENT_LIMIT,
): Promise<NavEntry[]> {
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return []

    const rows = await tx.query<NavRow>(
      `SELECT b.id, b.properties, b.format -> 'page_icon' AS page_icon, r.last_visited_at
         FROM recent_visit r
         JOIN live_block b ON b.id = r.block_id
        WHERE r.user_id = $1 AND r.workspace_id = $2
          AND b.type = 'page' AND b.perm_scope_id = ANY($3::uuid[])
        ORDER BY r.last_visited_at DESC
        LIMIT $4`,
      [ctx.userId, ctx.workspaceId, scopes, limit],
    )
    return rows.map(toEntry)
  })
}

// ── 즐겨찾기 ──────────────────────────────────────────────────────────

export async function listFavorites(ctx: SessionContext): Promise<NavEntry[]> {
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return []

    const rows = await tx.query<NavRow>(
      `SELECT b.id, b.properties, b.format -> 'page_icon' AS page_icon
         FROM favorite f
         JOIN live_block b ON b.id = f.block_id
        WHERE f.user_id = $1 AND f.workspace_id = $2
          AND b.type = 'page' AND b.perm_scope_id = ANY($3::uuid[])
        ORDER BY f.order_key, b.id`,
      [ctx.userId, ctx.workspaceId, scopes],
    )
    return rows.map(toEntry)
  })
}

/**
 * 페이지 머리가 그 사람에 대해 한 번에 읽는 둘 — 즐겨찾기인가 · "이 페이지에서 나가기"를 세우는가(GL-1 · `leavableSql`). 질의는 하나다.
 * 부르는 쪽이 이 페이지를 볼 수 있다는 것을 이미 확인했다(`getPage`).
 */
export async function readPageMarks(ctx: SessionContext, pageId: string): Promise<{ readonly favorite: boolean; readonly leavable: boolean }> {
  return withReadTransaction((tx) =>
    tx.queryOne<{ favorite: boolean; leavable: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM favorite WHERE user_id = $1 AND block_id = $2) AS favorite,
              ${leavableSql('$2', '$1')} AS leavable`,
      [ctx.userId, pageId],
    ),
  )
}

/**
 * 즐겨찾기에 넣는다(이미 있으면 그대로).
 *
 * 새 항목은 **맨 뒤**다. 앞에 넣으면 별을 누를 때마다 기존 목록이 밀려 내려가고,
 * 사용자가 익힌 위치가 매번 바뀐다.
 */
export async function addFavorite(ctx: SessionContext, pageId: string): Promise<void> {
  await withTransaction(async (tx) => {
    const last = await tx.queryMaybe<{ order_key: string }>(
      `SELECT order_key FROM favorite
        WHERE user_id = $1 AND workspace_id = $2
        ORDER BY order_key DESC LIMIT 1`,
      [ctx.userId, ctx.workspaceId],
    )
    await tx.query(
      `INSERT INTO favorite (user_id, workspace_id, block_id, order_key, created_at)
       VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (user_id, block_id) DO NOTHING`,
      [ctx.userId, ctx.workspaceId, pageId, orderKeyBetween(last?.order_key ?? null, null)],
    )
  })
}

export type MoveFavoriteResult = { readonly ok: true; readonly value: readonly string[] } | { readonly ok: false; readonly reason: 'not_found' }

/**
 * 즐겨찾기를 `before` 앞으로 옮긴다(null 이면 맨 뒤) — 정본 즐겨찾기 [보강 10n-57] · 07 F-07-16. 자기 즐겨찾기만(이 워크스페이스의 이 사람의
 * 행이 아니면 not_found — 옮길 것도 `before` 도). 볼 수 없게 된 행도 차례에는 남는다(목록이 거를 뿐). 그 사람의 행을 잠근 뒤 이웃을 읽는다 ·
 * 이미 그 자리면 쓰지 않는다. 답은 옮긴 뒤의 차례(블록 id — 볼 수 없는 것도 든다).
 */
export async function moveFavorite(ctx: SessionContext, pageId: string, before: string | null): Promise<MoveFavoriteResult> {
  return withTransaction(async (tx) => {
    const rows = await tx.query<{ block_id: string; order_key: string }>(
      `SELECT block_id, order_key FROM favorite
        WHERE user_id = $1 AND workspace_id = $2
        ORDER BY order_key, block_id
          FOR UPDATE`,
      [ctx.userId, ctx.workspaceId],
    )
    const order = rows.map((r) => r.block_id)
    if (!order.includes(pageId) || (before !== null && !order.includes(before))) return { ok: false, reason: 'not_found' } as const
    const others = rows.filter((r) => r.block_id !== pageId)
    const at = before === null ? others.length : others.findIndex((r) => r.block_id === before)
    // 제자리 — 자기 앞으로 · 이미 그 이웃 사이
    if (before === pageId || order.indexOf(pageId) === at) return { ok: true, value: order } as const
    const prev = at > 0 ? others[at - 1]!.order_key : null
    const next = at < others.length ? others[at]!.order_key : null
    await tx.query(`UPDATE favorite SET order_key = $3 WHERE user_id = $1 AND block_id = $2`, [ctx.userId, pageId, orderKeyBetween(prev, next)])
    const moved = others.map((r) => r.block_id)
    moved.splice(at, 0, pageId)
    return { ok: true, value: moved } as const
  })
}

export async function removeFavorite(ctx: SessionContext, pageId: string): Promise<void> {
  await withTransaction(async (tx) => {
    await tx.query(`DELETE FROM favorite WHERE user_id = $1 AND block_id = $2`, [
      ctx.userId,
      pageId,
    ])
  })
}
