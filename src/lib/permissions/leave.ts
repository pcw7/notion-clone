/**
 * 받은 페이지에서 스스로 나가기 (GL-1)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 GL-1]
 *
 * **나에게 직접 걸린** 부여 하나를 내려놓는다. 자기 것이라 `manage_perm` 을 묻지 않는다 — 대신 볼 수 없는 페이지는 없는 페이지다. 몸은
 * 공유 패널의 회수(`revokeAccessBodyIn`) 그대로라 마지막 관리자 규칙 · 스코프 재계산 · 감사 · 협업 연결의 재판정(`acl_entry` 트리거 0016)이 같다.
 */

import { recordForContextIn } from '../audit/audit.ts'
import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { canOpenDatabase } from '../database/row-access.ts'
import { withTransaction } from '../db/tx.ts'
import { hasDirectEntryIn, loadAclNodeIn, revokeAccessBodyIn } from './acl.ts'
import { effectiveCaps } from './effective.ts'
import { can } from './levels.ts'

/**
 * "이 페이지에서 나가기" 를 세울 조건의 SQL — 이 사람에게 직접 준 부여가 있고 전체 권한이 아니다(내 개인 페이지 · 내가 만든 페이지에는 서지
 * 않는다). 화면이 이미 하는 읽기에 열 하나로 얹는다(질의를 더하지 않는다). `node` · `user` 는 SQL 의 자리(`$2` · `b.id`)다 — 값이 아니다.
 */
export function leavableSql(node: string, user: string): string {
  return `EXISTS (SELECT 1 FROM acl_entry mine
                   WHERE mine.node_kind = 'block' AND mine.node_id = ${node}
                     AND mine.principal_type = 'user' AND mine.principal_id = ${user} AND mine.level <> 'full_access')`
}

export type LeavePageFailure =
  /** 없는 페이지이거나 볼 수 없다. */
  | 'not_found'
  /** 로그인 세션이 아니다(개인 토큰 · 위임). */
  | 'forbidden'
  /** 직접 받은 부여가 없다 — 상속 · 그룹 · teamspace 로 보고 있다. */
  | 'no_direct_grant'
  | 'would_orphan'

export type LeavePageResult =
  /** `stillVisible` — 내려놓은 뒤에도 다른 권한으로 볼 수 있다. */
  | { readonly ok: true; readonly stillVisible: boolean }
  | { readonly ok: false; readonly reason: LeavePageFailure }

export async function leavePage(ctx: SessionContext, pageId: string): Promise<LeavePageResult> {
  if (!isLoginSession(ctx)) return { ok: false, reason: 'forbidden' }
  return withTransaction(async (tx) => {
    const node = await loadAclNodeIn(tx, ctx.workspaceId, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    // 화면이 열리는가 — 데이터베이스는 "만들기만"도 연다(6f-2b-1)
    const opens = async (): Promise<boolean> => {
      const caps = await effectiveCaps(tx, ctx, pageId)
      return node.type === 'database' ? canOpenDatabase(caps) : can(caps, 'view')
    }
    const me = { type: 'user', id: ctx.userId } as const
    // 직접 부여를 가진 사람은 그 페이지가 있다는 것을 이미 안다. 없는 사람에게는 볼 수 있을 때만 "직접 부여가 없다"고 말한다.
    if (!(await hasDirectEntryIn(tx, pageId, me))) return { ok: false, reason: (await opens()) ? 'no_direct_grant' : 'not_found' } as const
    const revoked = await revokeAccessBodyIn(tx, ctx.workspaceId, node, me, (metadata) =>
      recordForContextIn(tx, ctx, 'page.permission_changed', { target: { type: 'page', id: pageId }, metadata: { ...metadata, left: true } }),
    )
    if (!revoked.ok) return { ok: false, reason: 'would_orphan' } as const
    return { ok: true, stillVisible: await opens() } as const
  })
}
