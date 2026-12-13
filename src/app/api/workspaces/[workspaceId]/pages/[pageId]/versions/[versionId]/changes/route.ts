/**
 * GET /api/workspaces/[workspaceId]/pages/[pageId]/versions/[versionId]/changes — 이 버전에서 바뀐 곳 (87번 트랙 VH-2 · F-11-01)
 *
 * 읽기 전용 — 미리보기가 바뀐 블록에 표시를 그리는 재료. 바로 앞(더 오래된) 버전과 견준 더해진 · 고쳐진 블록의 id 와 지워진 블록 수(본문 내용은
 * 싣지 않는다). 권한은 미리보기와 같다 — 고칠 수 있는 사람만(볼 수만 있으면 403 · 볼 수 없거나 없는 페이지 · 버전이면 404 · 지난 버전 410).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { versionChanges } from '@/lib/history/version'
import { versionFailureStatus } from '@/lib/history/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/versions/[versionId]/changes'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId, versionId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const read = await versionChanges(session.ctx, pageId, versionId)
  if (!read.ok) return Response.json({ error: read.reason }, { status: versionFailureStatus(read.reason) })
  return Response.json({ ok: true, changes: read.value })
}
