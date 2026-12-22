/**
 * GET /api/workspaces/[workspaceId]/pages/[pageId]/menu — 사이드바 항목 메뉴가 열릴 때 묻는 것 (SM-1 · F-02-03 · F-07-16)
 *
 * 페이지 · 데이터베이스 어느 쪽 id 든 받는다(사이드바 줄은 둘 다 선다). 답은 "이 사람이 이 항목으로 무엇을 할 수 있는가" 한 벌이다 —
 * 즐겨찾기인가 · 복제 · 이름 · 옮기기 · 휴지통 · 마지막 편집(`lib/nav/sidebar-menu.ts` — 각 명령이 쓰는 같은 능력 판정). 볼 수 없으면 404.
 *
 * 표시 전용이다 — 명령이 다시 판정한다(그 사이 권한이 바뀔 수 있다).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readSidebarMenu } from '@/lib/nav/sidebar-menu'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/menu'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const menu = await readSidebarMenu(session.ctx, pageId, await readViewerTimeZone(session.ctx))
  if (menu === null) return Response.json({ error: 'not_found' }, { status: 404 })
  return Response.json({ ok: true, menu }, { headers: { 'cache-control': 'no-store' } })
}
