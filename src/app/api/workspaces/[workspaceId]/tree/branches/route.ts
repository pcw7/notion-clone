/**
 * 사이드바의 가지 — GET `/api/workspaces/[workspaceId]/tree/branches?open=<id,id,…>` (SL-3 · F-02-03 · F-07-16)
 *
 * 정본: 00-canonical-data-model.md [보강 SL-3]
 *
 *   답  `{ at, branches: { [부모 id]: 자식 한 층 } }` — 자식에 자식이 있으면 `more: true`
 *   400 `open` 이 없다 · uuid 가 아닌 것이 섞였다 · 200개를 넘는다
 *
 * **볼 수 없는 부모 · 없는 부모 · 사이드바에 서지 않는 부모는 답에서 빠진다** — 가르지 않는다. 권한 필터는 `loadSidebarLive` 와 같은
 * 읽기가 한다(`loadSidebarBranches`). 머리는 `tree/changes` 와 같은 `private, no-cache`(까닭은 그 파일).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { parseOpenIds } from '@/lib/nav/sidebar-branches'
import { loadSidebarBranches } from '@/lib/nav/sidebar-data'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/tree/branches'>

const NO_CACHE = { 'cache-control': 'private, no-cache' }

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const ids = parseOpenIds(new URL(request.url).searchParams.get('open'))
  if (ids === null) return Response.json({ error: 'invalid_open' }, { status: 400, headers: NO_CACHE })
  return Response.json(await loadSidebarBranches(session.ctx, ids), { headers: NO_CACHE })
}
