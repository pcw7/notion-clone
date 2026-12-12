/**
 * 관리자 콘텐츠 검색의 동작 라우트가 함께 쓰는 것 — 허가 · 오류 코드 · 응답 (74번 트랙 CS-3 · F-07-15)
 *
 * 정본: 00-canonical-data-model.md [보강 CS-3]
 *
 *   forbidden        403  소유자가 아니다(로그인 세션이 아닌 컨텍스트도) — 멤버 관리자도 여기서 막힌다
 *   plan_required    403  요금제가 열지 않는다(Enterprise 만)
 *   not_found        404  이 워크스페이스에 없는 페이지다(다른 워크스페이스의 id · 영구 삭제된 것 · 모양이 틀린 id 도)
 *   not_published    409  웹에 열려 있지 않다
 *   not_in_trash     409  살아 있는 페이지다(영구 삭제는 휴지통의 것만)
 *   not_a_trash_root 409  삭제 루트가 아니다
 *   not_direct       409  직접 걸린 항목이 아니다(상속 항목)
 *   would_orphan     409  마지막 관리자다
 *   invalid_body     400  본문이 틀렸다
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { openAdminContentGrant, type AdminContentGateFailure, type AdminContentGrant } from '@/lib/search/admin-content'
import type { AdminActionFailure } from '@/lib/search/admin-content-actions'

export const NO_STORE = { 'cache-control': 'no-store' } as const

export const ACTION_STATUS: Readonly<Record<AdminContentGateFailure | AdminActionFailure | 'invalid_body', number>> = {
  forbidden: 403,
  plan_required: 403,
  not_found: 404,
  not_published: 409,
  not_in_trash: 409,
  not_a_trash_root: 409,
  not_direct: 409,
  would_orphan: 409,
  invalid_body: 400,
}

export function errorResponse(reason: keyof typeof ACTION_STATUS): Response {
  return Response.json({ error: reason }, { status: ACTION_STATUS[reason], headers: NO_STORE })
}

/** 세션 → 허가. 둘 중 하나가 막으면 그 응답을 돌려준다. */
export async function grantOf(
  workspaceId: string,
  options: { readonly moderate?: boolean } = {},
): Promise<{ ok: true; grant: AdminContentGrant } | { ok: false; response: Response }> {
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return { ok: false, response: session.response }
  // 조치 라우트는 `moderate: true` — `content.moderate`(owner ∨ 관리 역할)를 묻는다(AR-1). 열람만 받은 사람은 403.
  const grant = await openAdminContentGrant(session.ctx, options)
  if (!grant.ok) return { ok: false, response: errorResponse(grant.reason) }
  return { ok: true, grant: grant.value }
}
