/**
 * 화면을 연 한 번 — POST `/api/workspaces/[workspaceId]/pages/[pageId]/visit` (59번 트랙 NV-2 · F-07-12 · 61번 트랙 조회 분석 VA-1 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 NV-0] ⑨ [NV-2] · §3.8 [보강 VA-0] ②
 *
 * 화면(`VisitMark`)이 부른다.
 *   · 몸체 없음 — 라우터가 받아 둔 렌더를 다시 그렸을 때(뒤로 · 앞으로) · 브라우저가 문서째 되살렸을 때. 방문 + 조회.
 *   · `{ "fresh": true }` — 부품이 새로 서며 처음 붙인 렌더(새로 연 것). 최근 방문은 그 서버 렌더가 이미 남겼으므로 **조회만**.
 * 같은 화면을 서버가 다시 그린 것(`router.refresh`)은 부르지 않는다. 볼 수 있으면 남기고 `{ ok: true }` · 없거나 볼 수 없으면 둘 다 같은 404 —
 * 이 라우트로 존재를 확인할 수 없다. 404 를 받은 화면은 서버에 다시 묻는다(그 사이 잃은 페이지의 받아 둔 화면을 계속 보이지 않게).
 */

import { asBlockId } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { recordVisitIfViewable } from '@/lib/nav/return-visit'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/visit'>

const NOT_FOUND = () => Response.json({ error: 'not_found' }, { status: 404 })

/** 새로 연 것인가 — 몸체가 없거나 JSON 이 아니면 아니다(되돌아간 열기 · 옛 화면). */
async function isFresh(request: Request): Promise<boolean> {
  try {
    return ((await request.json()) as { fresh?: unknown } | null)?.fresh === true
  } catch {
    return false
  }
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId: raw } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return NOT_FOUND()
  }
  if (!(await recordVisitIfViewable(session.ctx, pageId, { fresh: await isFresh(request) }))) return NOT_FOUND()
  return Response.json({ ok: true })
}
