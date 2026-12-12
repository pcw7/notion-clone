/**
 * 관리자 콘텐츠 검색 — 동작: 게시 취소 · 접근 회수 · 휴지통 페이지 즉시 영구 삭제 (74번 트랙 CS-3 · F-07-15 · F-11-06 나머지)
 *
 * 정본: 00-canonical-data-model.md [보강 CS-1] [보강 CS-3]
 *
 * ──────────────────────────────────────────────────────────────────────
 * 몸은 일반 경로와 같고, 허가만 다르다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 일반 명령(`unpublishPage` · `revokeAccess` · `purgePage`)은 **게이트 → 몸** 이다. 이 파일의 명령은 **허가(`AdminContentGrant`) → 같은 몸** 이다 —
 * 몸(`disableLinkIn` · `revokeAccessBodyIn` · `purgeTrashRootIn`)은 일반 명령에서 갈라 낸 같은 함수라서 동작 · 색인 · 알림 · 마지막 관리자 규칙이 같다.
 * 소유자가 그 페이지에 권한이 없어도 된다(그 페이지에서 `effective()` 를 묻지 않는다 — 허가가 워크스페이스 단위의 증명이다).
 *
 *   · 모든 명령은 **`AdminContentGrant` 만 받는다**(`SessionContext` 가 아니다 — 셋째 발급자를 만들지 않는다).
 *   · 대상 페이지는 **허가의 워크스페이스의 것**이어야 한다 — 아니면 `not_found`(다른 워크스페이스의 id 는 없는 것과 같다).
 *   · 감사는 일반 경로와 **같은 이벤트**에 metadata `admin: true` · `via: 'content_search'` 를 더한다(새 이벤트 없음 — 마이그레이션 없음).
 *   · 한 번에 한 페이지 · 한 항목이다(대량 동작 없음 — 정본 CS-3 ⑥).
 *   · 동작 뒤 그 줄의 새 메타데이터(`AdminContentItem`)를 돌려준다 — 화면이 검색을 다시 부르지 않는다(검색은 감사 한 줄을 남긴다).
 */

import { recordAuditIn } from '../audit/audit.ts'
import { lockTrashedIn, purgeTrashRootIn } from '../block/trash.ts'
import { withCommandTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { accessEntriesIn, hasDirectEntryIn, loadAclNodeIn, revokeAccessBodyIn, type PrincipalRef } from '../permissions/acl.ts'
import { disableLinkIn } from '../publish/public-link.ts'
import { adminItemIn, type AdminContentGrant } from './admin-content.ts'
import type { AdminAccessEntry, AdminContentItem } from './admin-content-model.ts'

export type AdminActionFailure =
  /** 열람만 허락한 허가다 — 조치는 `content.moderate` 를 물어 발급한 허가만 한다(AR-1). 라우트가 먼저 거르므로 안전망이다. */
  | 'forbidden'
  /** 이 워크스페이스에 없는(또는 이미 영구 삭제된 · 다른 워크스페이스의) 페이지 · 항목이다. */
  | 'not_found'
  /** 지금 웹에 열려 있지 않다 — 취소할 게시가 없다. */
  | 'not_published'
  /** 휴지통에 있지 않다 — 살아 있는 페이지는 영구 삭제하지 않는다. */
  | 'not_in_trash'
  /** 삭제 루트가 아니다 — 상위 페이지와 함께 삭제됐다(그 상위 페이지를 영구 삭제한다). */
  | 'not_a_trash_root'
  /** 그 페이지에 직접 걸린 항목이 아니다(상속 항목은 그 상위 페이지에서 회수한다). */
  | 'not_direct'
  /** 마지막 관리자를 빼면 아무도 그 페이지의 권한을 못 고친다. */
  | 'would_orphan'

export type AdminActionResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: AdminActionFailure }

/** 감사 metadata 에 더하는 표지 — 일반 경로와 같은 이벤트인데 관리자 콘텐츠 검색에서 한 것임을 가른다. */
const ADMIN_MARK = { admin: true, via: 'content_search' } as const

function auditOf(tx: Tx, grant: AdminContentGrant, type: 'page.publish_changed' | 'page.permission_changed' | 'page.permanently_deleted', pageId: string) {
  return (metadata: Record<string, unknown>): Promise<void> =>
    recordAuditIn(tx, {
      type,
      workspaceId: grant.workspaceId,
      actorUserId: grant.ownerUserId,
      sessionId: grant.sessionId,
      target: { type: 'page', id: pageId },
      metadata: { ...metadata, ...ADMIN_MARK },
    })
}

/** 대상 행을 잠근다 — 휴지통 · 이동 · 게시와 줄을 세운다. 이 워크스페이스의 페이지가 아니면 false. */
async function lockPage(tx: Tx, workspaceId: string, pageId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' FOR UPDATE`,
    [pageId, workspaceId],
  )
  return row !== null
}

// ── 게시 취소 ─────────────────────────────────────────────────────────

/**
 * 게시를 취소한다 — 이 페이지가 다른 페이지의 하위 게시로 공개되어 있으면 **게시 루트**를 끈다(그 아래 페이지가 함께 닫힌다). 돌려주는 줄이 새 상태다 —
 * 위에 다른 게시 루트가 더 있으면 여전히 `public` 일 수 있다(화면이 줄을 그대로 바꾼다 · 한 번 더 취소할 수 있다).
 */
export async function unpublishAsAdmin(
  grant: AdminContentGrant,
  pageId: string,
): Promise<AdminActionResult<{ readonly item: AdminContentItem; readonly rootId: string }>> {
  if (!grant.moderate) return { ok: false, reason: 'forbidden' }
  if (!isUuid(pageId)) return { ok: false, reason: 'not_found' }
  return withCommandTransaction(async (tx) => {
    if (!(await lockPage(tx, grant.workspaceId, pageId))) return { ok: false, reason: 'not_found' } as const
    const before = await adminItemIn(tx, grant, pageId)
    if (before === null) return { ok: false, reason: 'not_found' } as const
    const rootId = before.publishRootId
    if (rootId === null) return { ok: false, reason: 'not_published' } as const
    if (await disableLinkIn(tx, rootId, grant.ownerUserId)) {
      await auditOf(tx, grant, 'page.publish_changed', rootId)({ change: 'unpublish', ...(rootId === pageId ? {} : { requestedPageId: pageId }) })
    }
    const item = await adminItemIn(tx, grant, pageId)
    if (item === null) return { ok: false, reason: 'not_found' } as const
    return { ok: true, value: { item, rootId } } as const
  })
}

// ── 접근 회수 ─────────────────────────────────────────────────────────

/** 공유 목록의 한 줄 — 이름 · 이메일 · 역할은 우회 경로 안에서 읽는다(소유자가 누구에게 걸렸는지 알아야 회수한다). */
export async function listAccessAsAdmin(
  grant: AdminContentGrant,
  pageId: string,
): Promise<AdminActionResult<{ readonly item: AdminContentItem; readonly entries: readonly AdminAccessEntry[] }>> {
  if (!isUuid(pageId)) return { ok: false, reason: 'not_found' }
  return withTransaction(async (tx) => {
    const item = await adminItemIn(tx, grant, pageId)
    const node = item === null ? null : await loadAclNodeIn(tx, grant.workspaceId, pageId)
    if (item === null || node === null) return { ok: false, reason: 'not_found' } as const
    const raw = await accessEntriesIn(tx, node)
    const userIds = raw.filter((e) => e.principalType === 'user' && e.principalId !== null).map((e) => e.principalId as string)
    const groupIds = raw.filter((e) => e.principalType === 'group' && e.principalId !== null).map((e) => e.principalId as string)
    const teamspaceIds = raw.filter((e) => e.principalType === 'teamspace' && e.principalId !== null).map((e) => e.principalId as string)
    const users = new Map<string, { name: string | null; email: string | null; role: string | null }>()
    if (userIds.length > 0) {
      const rows = await tx.query<{ id: string; name: string | null; email: string | null; role: string | null }>(
        `SELECT u.id, u.name, e.email, wm.role
           FROM "user" u
           LEFT JOIN user_email e ON e.user_id = u.id AND e.is_primary
           LEFT JOIN workspace_member wm ON wm.user_id = u.id AND wm.workspace_id = $2
          WHERE u.id = ANY($1::uuid[])`,
        [userIds, grant.workspaceId],
      )
      for (const r of rows) users.set(r.id, { name: r.name, email: r.email, role: r.role })
    }
    const names = new Map<string, string>()
    if (groupIds.length > 0) {
      for (const r of await tx.query<{ id: string; name: string }>(`SELECT id, name FROM "group" WHERE workspace_id = $2 AND id = ANY($1::uuid[])`, [groupIds, grant.workspaceId])) {
        names.set(r.id, r.name)
      }
    }
    if (teamspaceIds.length > 0) {
      for (const r of await tx.query<{ id: string; name: string }>(`SELECT id, name FROM teamspace WHERE workspace_id = $2 AND id = ANY($1::uuid[])`, [teamspaceIds, grant.workspaceId])) {
        names.set(r.id, r.name)
      }
    }
    const entries = raw.map<AdminAccessEntry>((e) => {
      const user = e.principalType === 'user' && e.principalId !== null ? users.get(e.principalId) : undefined
      return {
        principalType: e.principalType as AdminAccessEntry['principalType'],
        principalId: e.principalId,
        name: user?.name ?? (e.principalId === null ? null : (names.get(e.principalId) ?? null)),
        email: user?.email ?? null,
        memberRole: user?.role ?? null,
        level: e.level,
        inherited: e.inherited,
      }
    })
    return { ok: true, value: { item, entries } } as const
  })
}

/**
 * 한 항목의 접근을 회수한다 — 그 페이지에 **직접 걸린** 항목만(상속 항목은 `not_direct`). 마지막 관리자는 빼지 못한다(`would_orphan` — 일반 경로와 같은 몸).
 */
export async function revokeAccessAsAdmin(
  grant: AdminContentGrant,
  pageId: string,
  principal: PrincipalRef,
): Promise<AdminActionResult<{ readonly item: AdminContentItem }>> {
  if (!grant.moderate) return { ok: false, reason: 'forbidden' }
  if (!isUuid(pageId)) return { ok: false, reason: 'not_found' }
  return withCommandTransaction(async (tx) => {
    if (!(await lockPage(tx, grant.workspaceId, pageId))) return { ok: false, reason: 'not_found' } as const
    if ((await adminItemIn(tx, grant, pageId)) === null) return { ok: false, reason: 'not_found' } as const
    const node = await loadAclNodeIn(tx, grant.workspaceId, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    if (!(await hasDirectEntryIn(tx, pageId, principal))) return { ok: false, reason: 'not_direct' } as const
    const revoked = await revokeAccessBodyIn(tx, grant.workspaceId, node, principal, auditOf(tx, grant, 'page.permission_changed', pageId))
    if (!revoked.ok) return { ok: false, reason: revoked.reason === 'would_orphan' ? 'would_orphan' : 'not_found' } as const
    const item = await adminItemIn(tx, grant, pageId)
    if (item === null) return { ok: false, reason: 'not_found' } as const
    return { ok: true, value: { item } } as const
  })
}

// ── 즉시 영구 삭제 ────────────────────────────────────────────────────

/**
 * 휴지통의 페이지를 보관 기간을 기다리지 않고 영구 삭제한다 — 뜻은 `purgePage` 와 같다(지금 `purged` · 행의 물리 삭제는 기존 잡이 +30일). **삭제 루트만**
 * (`not_a_trash_root`) · 살아 있는 페이지는 거부(`not_in_trash`).
 */
export async function purgeAsAdmin(
  grant: AdminContentGrant,
  pageId: string,
): Promise<AdminActionResult<{ readonly pageId: string; readonly purgedDescendants: number }>> {
  if (!grant.moderate) return { ok: false, reason: 'forbidden' }
  if (!isUuid(pageId)) return { ok: false, reason: 'not_found' }
  return withCommandTransaction(async (tx) => {
    const target = await lockTrashedIn(tx, grant.workspaceId, pageId)
    if (target === null || target.type !== 'page') {
      const live = await tx.queryMaybe<{ one: number }>(
        `SELECT 1 AS one FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
        [pageId, grant.workspaceId],
      )
      return { ok: false, reason: live === null ? 'not_found' : 'not_in_trash' } as const
    }
    if (target.trash_root_id !== target.id) return { ok: false, reason: 'not_a_trash_root' } as const
    const purgedDescendants = await purgeTrashRootIn(tx, grant.workspaceId, target, auditOf(tx, grant, 'page.permanently_deleted', target.id))
    return { ok: true, value: { pageId: target.id, purgedDescendants } } as const
  })
}
