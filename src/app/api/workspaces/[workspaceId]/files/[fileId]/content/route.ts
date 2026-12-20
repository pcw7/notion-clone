/**
 * GET /api/workspaces/[workspaceId]/files/[fileId]/content — 파일 내용 (F-12-09)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 문서에는 이 **안정적인 경로**가 들어간다. 서명 URL 이 아니다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본 §3.10: *"서명 URL 은 저장하지 않고 조회 시점에 생성한다(저장하면 만료 관리가
 * 불가능)."* F-12-09 는 그 이유를 못박는다 — 노션의 서명 URL 은 1시간 뒤 죽고,
 * *"정적 사이트 생성기·캐시·이메일 알림에 URL 을 박아 넣으면 반드시 깨진다."*
 *
 * 그래서 블록에는 **파일 id** 만 두고 화면은 이 경로를 가리킨다. 이 경로는 만료되지
 * 않고, 인증은 URL 에 실린 서명이 아니라 **세션**이 한다 — 유출된 링크가 한 시간 동안
 * 유효한 bearer 가 되는 문제(F-09-08 엣지 케이스)가 아예 생기지 않는다.
 *
 * S3 호환 드라이버(R2 · SeaweedFS)면 바이트를 흘리는 대신 **그 자리에서 만든 서명 URL 로
 * 302** 한다(R2-2). 문서에 들어가는 값은 그대로다. 본문은 `lib/file/file-response.ts`.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { workspaceFileResponse } from '@/lib/file/file-response'

export async function GET(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/files/[fileId]/content'>,
): Promise<Response> {
  const { workspaceId, fileId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  // 부분 요청(`Range` — AU-1)과 `?download=1` 은 세션 · 파일 판정이 끝난 뒤에 본다
  return workspaceFileResponse(session.ctx, fileId, request)
}
