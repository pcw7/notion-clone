/**
 * 이 페이지에서 내 조회 기록 — GET · PUT `/api/workspaces/[workspaceId]/pages/[pageId]/analytics/view-history` (61번 트랙 조회 분석 VA-1 · F-17-03)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑤ — 노션의 Analytics → Settings → My view history(나만 · 이 페이지만).
 *
 *   GET → { ok, record, blockedBy }            `record` 는 이 페이지의 내 설정 · `blockedBy` 는 지금 막는 첫 층(없으면 null — 남는다)
 *   PUT { record: boolean } → { ok, record, blockedBy }
 *
 * 볼 수 있는 사람이면 누구나(편집 권한을 묻지 않는다). 없거나 볼 수 없으면 404 · `record` 가 참거짓이 아니면 400 · 로그인 세션이 아니면 403.
 */

import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { readPageViewHistory, setPageViewHistory, type ViewHistoryFailure, type ViewHistoryResult } from '@/lib/analytics/page-view'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/analytics/view-history'>

const STATUS: Readonly<Record<ViewHistoryFailure, number>> = { not_found: 404, session_required: 403 }

const reply = (result: ViewHistoryResult): Response =>
  result.ok ? Response.json({ ok: true, ...result.value }) : Response.json({ error: result.reason }, { status: STATUS[result.reason] })

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  return reply(await readPageViewHistory(session.ctx, pageId))
}

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const record = (parsed.body as { record?: unknown } | null)?.record
  if (typeof record !== 'boolean') return Response.json({ error: 'invalid_record' }, { status: 400 })
  return reply(await setPageViewHistory(session.ctx, pageId, record))
}
