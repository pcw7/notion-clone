/**
 * 페이지 공유 — GET/POST `/api/workspaces/[workspaceId]/pages/[pageId]/access`
 *
 * 정본: 06-permissions-sharing.md F-06-05 · F-06-01, 00-canonical-data-model.md §3.3
 *
 * ──────────────────────────────────────────────────────────────────────
 * POST 하나에 `action` 을 싣는다 — CRUD 가 아니기 때문이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 공유 패널의 조작은 리소스 하나를 고치는 일이 아니다. **"상속됨 주체를
 * 제거"는 세 번의 쓰기**다 — 상속분을 이 노드로 복사하고, 상속을 끊고,
 * 지목된 주체를 지운다(불변식 P1). 이걸 `DELETE /access/{principal}` 처럼
 * 보이게 만들면 호출자가 "한 행만 지우면 되는 것"으로 오해하고, 그 오해가
 * 정확히 "1명 제거가 전원 상실이 되는" 사고다.
 *
 * 그래서 계약을 동작 이름으로 드러낸다: `grant` · `revoke` · `restrict` · `inherit`.
 *
 * `pageId` 는 노드 id 다 — 풀페이지 데이터베이스의 공유 패널도 이 라우트를 쓴다(6f-1). 접근 요청 · 편집 권한 요청 상태(RQ-2)도 같다.
 */

import { asBlockId, isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import {
  grantAccess,
  listAccess,
  resumeInheriting,
  revokeAccess,
  stopInheriting,
  type AclFailure,
  type PrincipalRef,
} from '@/lib/permissions/acl'
import { editRequestState, listAccessRequests } from '@/lib/permissions/access-request'
import { effectiveCaps } from '@/lib/permissions/effective'
import { can, LEVELS, type Level } from '@/lib/permissions/levels'
import { listGuestRequests } from '@/lib/workspace/guest-request'
import { canListMembers, listMembers, onlyPeople } from '@/lib/workspace/list'
import { listGroups } from '@/lib/workspace/group'
import { teamspaceNames } from '@/lib/workspace/teamspace'
import { withReadTransaction } from '@/lib/db/tx'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/access'>

const STATUS: Readonly<Record<AclFailure, number>> = {
  // 볼 수 없는 페이지는 없는 페이지와 같다 — 403 과 404 를 구분해 주지 않는다.
  not_found: 404,
  forbidden: 403,
  would_orphan: 409,
  invalid_principal: 400,
  guest_level: 400,
  policy_disabled: 403,
  invalid_level: 400,
}

const MESSAGE: Readonly<Record<AclFailure, string>> = {
  not_found: '페이지를 찾을 수 없습니다.',
  forbidden: '이 페이지의 공유 설정을 바꿀 권한이 없습니다.',
  would_orphan:
    '이 페이지를 관리할 수 있는 사람이 아무도 남지 않습니다. 먼저 다른 사람에게 전체 권한을 주세요.',
  invalid_principal: '그 사람 · 그룹 · teamspace 를 찾을 수 없습니다. 워크스페이스를 떠났거나 지워졌을 수 있습니다 — 밖의 사람은 이메일로 초대하세요.',
  guest_level: '게스트에게는 전체 권한을 줄 수 없습니다 — 편집까지 줄 수 있습니다.',
  policy_disabled: '워크스페이스 정책이 멤버의 게스트 초대를 막았습니다 — 소유자나 멤버 관리자에게 부탁하세요.',
  invalid_level: '이 페이지에 줄 수 없는 권한입니다.',
}

/** 화면이 보내온 주체를 우리 타입으로. 모양이 아니면 null. */
function readPrincipal(raw: unknown): PrincipalRef | null {
  const value = raw as { type?: unknown; id?: unknown } | null | undefined
  if (value?.type === 'workspace_everyone') return { type: 'workspace_everyone' }
  if (value?.type === 'user' && typeof value.id === 'string') {
    try {
      return { type: 'user', id: asBlockId(value.id) }
    } catch {
      return null
    }
  }
  // 모양이 틀린 id 를 DB 까지 보내면 uuid 캐스팅이 500 을 낸다.
  if (value?.type === 'group' && typeof value.id === 'string' && isUuid(value.id)) {
    return { type: 'group', id: value.id }
  }
  if (value?.type === 'teamspace' && typeof value.id === 'string' && isUuid(value.id)) {
    return { type: 'teamspace', id: value.id }
  }
  return null
}

function readLevel(raw: unknown): Level | null {
  return typeof raw === 'string' && (LEVELS as readonly string[]).includes(raw)
    ? (raw as Level)
    : null
}

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: raw } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const access = await listAccess(session.ctx, pageId)
  if (!access.ok) {
    return Response.json({ error: access.reason, message: MESSAGE[access.reason] }, { status: STATUS[access.reason] })
  }

  const caps = await withReadTransaction((tx) => effectiveCaps(tx, session.ctx, pageId))
  // 사람 이름은 ACL 에 없다. 목록을 함께 보내 화면이 id 를 이름으로 바꾸게 한다.
  // (권한이 없는 사람에게는 애초에 이 응답이 가지 않는다 — 위에서 걸렀다.)
  // 게스트는 멤버 목록을 받지 않는다(7d-2 · F-06-09) — 이 페이지의 행에 나오는 사람의 이름만 준다(행을 그릴 이름).
  const everyone = await listMembers(workspaceId)
  const members = canListMembers(session.ctx.role)
    ? everyone
    : onlyPeople(everyone, access.value.filter((e) => e.principalType === 'user').map((e) => e.principalId as string))
  // 그룹 이름도 같다. 게스트는 그룹 목록을 받지 않는다(`listGroups` 가 거절한다 — F-06-09) — 빈 목록이면 화면은
  // 그룹 행을 이름 없이 "그룹"으로 그린다.
  const groups = await listGroups(session.ctx)
  // teamspace 이름 — 이 페이지의 행이 가리키는 것만(7c-1). 행을 볼 수 있는 사람은 그 주체가 있다는 것을 이미 안다.
  const teamspaceIds = [...new Set(access.value.filter((e) => e.principalType === 'teamspace').map((e) => e.principalId as string))]
  const teamspaces = await teamspaceNames(session.ctx, teamspaceIds)
  // 접근 요청(7e-1) — 공유할 수 있는 사람에게만. 게스트 여부를 함께 준다(화면이 허락할 레벨을 고른다 · 서버가 다시 거른다).
  const canManage = can(caps, 'manage_perm')
  const requests = canManage ? await listAccessRequests(session.ctx, pageId) : null
  const guestRequests = canManage ? await listGuestRequests(session.ctx, pageId) : null
  // 편집 권한 요청(7e-2) — 볼 수는 있지만 고칠 수 없는 사람에게만(아니면 null · 관리자는 늘 고칠 수 있다).
  const editRequest = can(caps, 'edit_content') ? null : await editRequestState(session.ctx, pageId)

  return Response.json({
    ok: true,
    canManage,
    entries: access.value,
    members: members
      .filter((m) => m.status !== 'removed')
      .map((m) => ({ userId: m.userId, name: m.name, email: m.email, guest: m.role === 'guest', avatarUrl: m.avatarUrl })),
    groups: groups.ok ? groups.value.map((g) => ({ groupId: g.id, name: g.name, memberCount: g.memberCount })) : [],
    teamspaces,
    requests: requests?.ok
      ? requests.value.map((r) => ({
          id: r.id,
          requesterId: r.requesterId,
          name: r.name,
          email: r.email,
          guest: r.guest,
          // 워크스페이스 밖의 사람(7g-2) — 패널이 "워크스페이스 밖"을 싣고, 허락하면 게스트로 들어왔다고 말한다.
          outsider: r.outsider,
          kind: r.kind,
          requestedLevel: r.requestedLevel,
          createdAt: r.createdAt.toISOString(),
          // 요청한 사람이 붙인 글(RQ-1) — 이 목록은 공유할 수 있는 사람에게만 간다(위의 `canManage`)
          message: r.message,
          inviteeEmail: null,
        }))
      : [],
    // 게스트 추가 요청(RQ-4) — 같은 목록에 이어 선다(허락 · 무시 줄을 접근 요청과 같은 절이 그린다). 처리할 수 있는 사람에게만(아니면 빈 목록).
    guestRequests: guestRequests?.ok
      ? guestRequests.value.map((r) => ({
          id: r.id,
          requesterId: r.requesterId,
          name: r.requesterName,
          email: r.requesterEmail,
          guest: false, // 요청한 사람은 멤버다 — 허락할 레벨이 게스트 레벨인 것은 `kind` 로 가른다(화면)
          outsider: false,
          kind: 'add_guest',
          requestedLevel: r.level,
          createdAt: r.createdAt.toISOString(),
          message: r.message,
          inviteeEmail: r.inviteeEmail,
        }))
      : [],
    editRequest,
  })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: raw } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { action?: unknown; principal?: unknown; level?: unknown }

  const fail = (reason: AclFailure): Response =>
    Response.json({ error: reason, message: MESSAGE[reason] }, { status: STATUS[reason] })

  switch (body.action) {
    case 'grant': {
      const principal = readPrincipal(body.principal)
      const level = readLevel(body.level)
      if (principal === null || level === null) {
        return Response.json({ error: 'invalid_body', message: '주체와 레벨이 필요합니다.' }, { status: 400 })
      }
      const result = await grantAccess(session.ctx, pageId, principal, level)
      return result.ok ? Response.json({ ok: true }) : fail(result.reason)
    }

    case 'revoke': {
      const principal = readPrincipal(body.principal)
      if (principal === null) {
        return Response.json({ error: 'invalid_body', message: '주체가 필요합니다.' }, { status: 400 })
      }
      const result = await revokeAccess(session.ctx, pageId, principal)
      return result.ok ? Response.json({ ok: true }) : fail(result.reason)
    }

    // 상속을 끊는다. **끊기 전에 상속분을 이 노드로 복사한다**(P1) — 그 일을
    // 하는 곳이 `stopInheriting` 하나뿐이어야 한다.
    case 'restrict': {
      const result = await stopInheriting(session.ctx, pageId)
      return result.ok ? Response.json({ ok: true }) : fail(result.reason)
    }

    case 'inherit': {
      const result = await resumeInheriting(session.ctx, pageId)
      return result.ok ? Response.json({ ok: true }) : fail(result.reason)
    }

    default:
      return Response.json(
        { error: 'invalid_body', message: 'action 은 grant · revoke · restrict · inherit 중 하나입니다.' },
        { status: 400 },
      )
  }
}
