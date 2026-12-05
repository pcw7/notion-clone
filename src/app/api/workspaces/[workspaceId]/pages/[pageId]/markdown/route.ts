/**
 * GET `/api/workspaces/[workspaceId]/pages/[pageId]/markdown` — 앱의 "Markdown 으로 복사" (MD-5 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-5]
 *
 * 응답: `{ markdown, truncated }` — 첫 줄 `# 제목` · 공개 API · MCP `fetch` 와 같은 직렬화기(`copyPageMarkdown` → `readPageMarkdown`).
 * 볼 수 없는 페이지 · 없는 페이지 · 휴지통은 같은 404 · 내보내기 정책이 멤버의 반출을 막았으면 403 `policy_disabled`.
 * 글이 사람마다 다르므로(권한 · 멘션) 캐시하지 않는다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { apiLinks } from '@/lib/api/pages'
import { copyPageMarkdown } from '@/lib/export/page-markdown-copy'

const NO_STORE = { 'cache-control': 'no-store' } as const

export async function GET(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/markdown'>,
): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const copied = await copyPageMarkdown(session.ctx, pageId, apiLinks(session.ctx, request))
  if (!copied.ok) {
    return Response.json(
      { error: copied.reason },
      { status: copied.reason === 'policy_disabled' ? 403 : 404, headers: NO_STORE },
    )
  }
  return Response.json({ markdown: copied.markdown, truncated: copied.truncated }, { headers: NO_STORE })
}
