/**
 * 사이드바 트리가 바뀌었는가 — GET `/api/workspaces/[workspaceId]/tree/changes?since=<ms>` (묻기 · ST-1 · FX-15 · F-07-16 · F-05-01)
 *
 * 정본: 00-canonical-data-model.md §3.7 · [보강 ST-1] ⑧
 *
 * **상시 연결(SSE)이 아니라 바로 답한다.** 열린 탭이 연결을 붙들면 브라우저의 호스트당 연결 한도(HTTP/1.1 에서 6개)가 차서 다른 요청이 멈춘다 —
 * 화면이 **보이는 동안만** 5초마다 묻는다(`tree-live-connect.ts`).
 *
 *   `since`  지난 답의 `at`(처음은 서버 레이아웃이 트리를 읽기 전의 시각). 없거나 숫자가 아니면 "바뀌었다"로 친다
 *   답       `{ changed: false, at }` — 그 뒤로 바뀐 것이 없다. `at` 이 다음 `since` 다
 *            `{ changed: true, at, sidebar }` — 바뀌었다(또는 모른다 — 허브가 듣기 전의 `since`). **이 사람의 권한으로 읽은** 사이드바 데이터를 함께 싣는다
 *            (서버 레이아웃과 같은 `loadSidebarLive` — 따로 부르지 않게 · ST-4 의 `GET /sidebar` 는 이것으로 대신하고 지웠다). 이 `at` 은 사이드바를 읽기 전의 시각이다
 *   거부     0단계 게이트(`requireWorkspaceSession`)를 지나지 못하면 그 상태(401 · 403 · 404)에 `{ revoked: true }` — 더 이 워크스페이스에 들어올 수
 *            없다. 받는 쪽은 화면을 다시 읽고 묻기를 멈춘다. 신호는 "바뀌었다"뿐이라 이 길로는 볼 수 없는 페이지가 새지 않는다
 *   503      신호에 붙지 못했다 — 받는 쪽이 물러섰다 다시 묻는다
 */

import { cookies } from 'next/headers'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { answerTreePoll } from '@/lib/block/tree-feed'
import { loadSidebarLive } from '@/lib/nav/sidebar-data'
import { SIDEBAR_SECTIONS_COOKIE } from '@/lib/nav/sidebar-sections'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/tree/changes'>

/**
 * 캐시에 두지 않되 **`no-store` 는 쓰지 않는다**(FX-16). Chrome 은 JS 요청으로 `no-store` 응답을 받은 페이지를 뒤로 가기 캐시(bfcache)에 넣지
 * 않는다(`response-cache-control-no-store-with-js-network-request`) — 보이는 탭마다 5초마다 묻는 이 길이 그러면 모든 `/w/` 화면이 캐시에서
 * 돌아오지 못한다. `no-cache` 는 쓸 때마다 다시 묻게 하므로 낡은 답을 받지 않는다(받는 쪽도 `cache: 'no-store'` 로 묻는다). 이 답에 비밀은 없다 —
 * 그 사람의 권한으로 읽은 사이드바라 `private`.
 */
const NO_CACHE = { 'cache-control': 'private, no-cache' }

/** `?since=` — 0 이상의 정수(ms)만. 아니면 없는 것으로 본다(바뀐 것으로 친다). */
function sinceOf(request: Request): number | null {
  const raw = new URL(request.url).searchParams.get('since')
  return raw !== null && /^\d{1,16}$/.test(raw) ? Number(raw) : null
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return Response.json({ revoked: true }, { status: session.response.status, headers: NO_CACHE })
  let answer
  try {
    answer = await answerTreePoll(session.ctx.workspaceId, session.ctx.userId, sinceOf(request))
  } catch {
    return Response.json({ error: 'unavailable' }, { status: 503, headers: NO_CACHE })
  }
  if (!answer.changed) return Response.json({ changed: false, at: answer.at }, { headers: NO_CACHE })
  // 레이아웃과 같은 차례로(SS-2 — 마지막 수정순을 고른 구역)
  const sidebar = await loadSidebarLive(session.ctx, (await cookies()).get(SIDEBAR_SECTIONS_COOKIE)?.value)
  return Response.json({ changed: true, at: sidebar.at, sidebar }, { headers: NO_CACHE })
}
