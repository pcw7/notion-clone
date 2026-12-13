/**
 * GET /api/workspaces/[workspaceId]/pages/[pageId]/versions/[versionId]/diff — 이 버전으로 되돌리면 바뀌는 블록 수 (80번 트랙 VH-1 · F-11-02)
 *
 * 읽기 전용 — 묻는 상자가 "블록 N개가 바뀝니다(더해짐 · 지워짐 · 고쳐짐)"를 말하는 재료. 지금 본문과 그 버전의 본문을 블록 id 로 견준다
 * (하위 페이지 · 인라인 데이터베이스 참조는 셈에서 빠진다 · 큰 본문은 `many`). 권한은 미리보기와 같다 — 고칠 수 있는 사람만(볼 수만 있으면 403 ·
 * 볼 수 없거나 없는 페이지 · 버전이면 404 · 지난 버전 410).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { diffVersion } from '@/lib/history/version'
import { versionFailureStatus } from '@/lib/history/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/versions/[versionId]/diff'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId, versionId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const read = await diffVersion(session.ctx, pageId, versionId)
  if (!read.ok) return Response.json({ error: read.reason }, { status: versionFailureStatus(read.reason) })
  return Response.json({ ok: true, diff: read.value })
}
