/**
 * 사이드바 데이터 — GET `/api/workspaces/[workspaceId]/sidebar` (ST-4 · F-07-16)
 *
 * 트리 신호(`tree/changes`)가 오면 화면 전체(`router.refresh()`)가 아니라 **이것만** 새로 받는다 — 표 · 보드 · 폼 · 팝오버처럼 상태를 가진 화면이
 * 다시 읽기에 흔들리지 않는다(정본 [보강 ST-4]). 서버 레이아웃과 **같은 함수**(`loadSidebarLive`)라 권한 필터가 같다.
 *
 * 0단계 게이트는 `requireWorkspaceSession` — 들어올 수 없으면(멤버가 아니다 · 떠났다 · 지운 워크스페이스) 404, 세션이 없으면 401, SSO 가
 * 필요하면 403. 받는 쪽(연결 모듈)은 이 셋을 SSE 의 `revoked` 와 같은 뜻으로 읽는다(화면을 다시 읽어 "밖의 사람" 틀로 바뀐다).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { loadSidebarLive } from '@/lib/nav/sidebar-data'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/sidebar'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const data = await loadSidebarLive(session.ctx)
  return Response.json({ ok: true, ...data }, { headers: { 'cache-control': 'no-store' } })
}
