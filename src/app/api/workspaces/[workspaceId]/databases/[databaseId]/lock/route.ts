/**
 * PUT / DELETE /api/workspaces/[workspaceId]/databases/[databaseId]/lock — 데이터베이스의 구조를 잠그고 푼다 (7f-2 · F-06-16)
 *
 * 몸체 없음(GET 은 LO-1 의 상태 읽기). 구조를 고칠 수 있는 사람만(`edit_structure`). 이미 그 상태면 `changed: false`. 잠기면 속성 · 뷰 · 템플릿 · 이름을
 * 고치는 요청이 409 `locked` 를 받는다 — 행과 셀 값은 그대로다.
 *
 *   not_found → 404   볼 수 없거나 없는 데이터베이스(없는 것과 같다)
 *   forbidden → 403   볼 수는 있지만 구조를 고칠 수 없다
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { databaseLockState, lockNote, setDatabaseLock, type LockFailure } from '@/lib/permissions/lock'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/databases/[databaseId]/lock'>

const STATUS: Readonly<Record<LockFailure, number>> = { not_found: 404, forbidden: 403 }

async function toggle(ctx: Ctx, locked: boolean): Promise<Response> {
  const { workspaceId, databaseId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(databaseId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await setDatabaseLock(session.ctx, databaseId, locked)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, locked, changed: result.value.changed })
}

/**
 * GET — 잠금 상태(LO-1 · 인라인 데이터베이스의 잠금 단추가 읽는다). 볼 수 있는 사람이면 누구나 `locked` 를 받는다(④ — 볼 수만 있는 사람은 잠겼다는
 * 것만). `note`("OOO 님이 잠금 · 5분 전")는 **잠금을 풀 수 있는 사람(`canToggle`)에게만** 채운다 — `databaseLockState` 가 그 밖의 사람에게는
 * `locked_by` 를 읽지도 않는다.
 *
 *   not_found → 404   볼 수 없거나 없는 데이터베이스
 */
export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, databaseId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(databaseId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const state = await databaseLockState(session.ctx, databaseId)
  if (state === null) return Response.json({ error: 'not_found' }, { status: 404 })
  const note = lockNote(state, new Date(), await readViewerTimeZone(session.ctx))
  return Response.json({ locked: state.locked, canToggle: state.canToggle, note })
}

export async function PUT(_request: Request, ctx: Ctx): Promise<Response> {
  return toggle(ctx, true)
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  return toggle(ctx, false)
}
