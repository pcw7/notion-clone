/**
 * GET /api/workspaces/[workspaceId]/pages/[pageId]/trail — 열린 페이지의 머리 경로 (ST-5 · F-07-16 · F-01-16)
 *
 * 트리 신호(`nc:tree-changed`)가 오면 머리의 경로 부품이 지연 모듈로 이것을 묻는다 — 화면 전체를 다시 읽지 않는다(ST-4). 줄은 페이지 화면과
 * **같은 함수**(`loadPageTrail`)가 만든다: 이 사람이 볼 수 있는 조상만 · 행이면 데이터베이스가 부모 자리 · teamspace 는 멤버에게만.
 *
 * 볼 수 없는 페이지 · 없는 페이지 · uuid 가 아닌 id 는 모두 404 다 — 가르면 존재가 새어나간다.
 * 응답은 `private, no-cache` 다 — `no-store` 를 쓰면 Chrome 이 JS 요청으로 그것을 받은 페이지를 뒤로 가기 캐시에 넣지 않는다([보강 ST-2] ⑧ · FX-16).
 */

import { asBlockId } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { loadPageTrail } from '@/lib/block/page-trail'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/trail'>

const NO_CACHE = { 'cache-control': 'private, no-cache' }

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: raw } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404, headers: NO_CACHE })
  }

  const trail = await loadPageTrail(session.ctx, pageId)
  if (trail === null) return Response.json({ error: 'not_found' }, { status: 404, headers: NO_CACHE })
  return Response.json({ trail }, { headers: NO_CACHE })
}
