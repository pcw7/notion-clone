/**
 * GET /api/workspaces/[workspaceId]/databases/[databaseId]/trail[?template=<id>] — 열린 데이터베이스 · 템플릿 화면의 머리 경로 (ST-6 · F-07-16)
 *
 * 페이지의 `/pages/[pageId]/trail`(ST-5)과 같은 길 — 트리 신호가 오면 머리의 경로 부품이 지연 모듈로 이것을 묻는다. 줄은 화면과 **같은 문**이
 * 만든다: `?template=` 가 없으면 `loadDatabaseTrail`(볼 수 있는 조상만), 있으면 `loadTemplateTrail`(표를 보는 사람 · 이 표의 살아 있는 템플릿만).
 *
 * 볼 수 없는 데이터베이스 · 없는 것 · 이 표의 살아 있는 템플릿이 아닌 것 · uuid 가 아닌 id 는 모두 404 다 — 가르면 존재가 새어나간다.
 * 응답은 `private, no-cache` 다(`no-store` 는 뒤로 가기 캐시를 막는다 · [보강 ST-2] ⑧ · FX-16).
 */

import { isUuid } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { loadDatabaseTrail, loadTemplateTrail } from '@/lib/block/page-trail'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/databases/[databaseId]/trail'>

const NO_CACHE = { 'cache-control': 'private, no-cache' }

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, databaseId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const template = new URL(request.url).searchParams.get('template')
  if (!isUuid(databaseId) || (template !== null && !isUuid(template))) {
    return Response.json({ error: 'not_found' }, { status: 404, headers: NO_CACHE })
  }

  const trail =
    template === null
      ? await loadDatabaseTrail(session.ctx, databaseId)
      : await loadTemplateTrail(session.ctx, databaseId, template)
  if (trail === null) return Response.json({ error: 'not_found' }, { status: 404, headers: NO_CACHE })
  return Response.json({ trail }, { headers: NO_CACHE })
}
