/**
 * 템플릿의 반복 — GET(읽기) · PUT(정하기 · 바꾸기) · DELETE(끄기) `/api/workspaces/[workspaceId]/templates/[templateId]/repeat`
 * (65번 트랙 RP-1 · F-08-04)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ⑨ / 08-templates-automation.md F-08-04
 *
 * 템플릿 하나에 반복 하나다 — 주소가 템플릿 라우트의 아래다(`templates/{id}` 와 같은 규칙 · 어느 표인지는 템플릿이 안다).
 *
 *   PUT 본문  { frequency: 'daily'|'weekly'|'monthly'|'yearly', interval: 1 ~ (365 · 52 · 12 · 10), startDate: 'YYYY-MM-DD', time: 'HH:MM',
 *              timeZone: IANA } — 화면이 그 사람의 시간대를 보낸다(RP-2). 틀리면 400 invalid_value.
 *   응답      { repeat: { …규칙, nextRunAt, lastRunAt, lastPageId, pausedReason, pausedAt, setBy, upcoming: [{ at, date, time }] × 3 } | null }
 *
 * 읽기는 그 표를 볼 수 있는 사람 · 정하기와 끄기는 템플릿을 만들 수 있는 사람(`edit_structure` · 정하기는 행도 만들 수 있어야)이다. 볼 수 없으면
 * 404 · 볼 수 있지만 못 하면 403 · 잠긴 표는 409 · 워크스페이스의 반복이 200개면 409(`too_many`). 세션 쿠키의 길이다 — 공개 API(`/v1`)에는 없다.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { deleteTemplateRepeat, getTemplateRepeat, setTemplateRepeat, type TemplateRepeatView } from '@/lib/database/template-repeat'
import { failureResponse, templateFailureStatus } from '@/lib/database/http'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/templates/[templateId]/repeat'>

function repeatJson(v: TemplateRepeatView) {
  return {
    templateId: v.templateId,
    frequency: v.rule.frequency,
    interval: v.rule.interval,
    startDate: v.rule.startDate,
    time: v.rule.time,
    timeZone: v.rule.timeZone,
    nextRunAt: v.nextRunAt.toISOString(),
    lastRunAt: v.lastRunAt?.toISOString() ?? null,
    lastPageId: v.lastPageId,
    pausedReason: v.pausedReason,
    pausedAt: v.pausedAt?.toISOString() ?? null,
    setBy: v.setBy,
    upcoming: v.upcoming.map((o) => ({ at: o.at.toISOString(), date: o.date, time: o.time })),
  }
}

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, templateId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(templateId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const read = await getTemplateRepeat(session.ctx, templateId)
  if (!read.ok) return failureResponse(templateFailureStatus(read.reason), read)
  return Response.json({ repeat: read.value === null ? null : repeatJson(read.value) })
}

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, templateId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(templateId)) return Response.json({ error: 'not_found' }, { status: 404 })
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response

  // 시간대를 안 보냈으면 이 사람의 시간대(LR-1 — 설정 > 기기 쿠키 > UTC). 보낸 값은 그대로 검사한다
  const body =
    typeof parsed.body === 'object' && parsed.body !== null && !Array.isArray(parsed.body) && (parsed.body as { timeZone?: unknown }).timeZone === undefined
      ? { ...parsed.body, timeZone: await readViewerTimeZone(session.ctx) }
      : parsed.body
  const set = await setTemplateRepeat(session.ctx, templateId, body)
  if (!set.ok) return failureResponse(templateFailureStatus(set.reason), set)
  return Response.json({ repeat: repeatJson(set.value) })
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, templateId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(templateId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const deleted = await deleteTemplateRepeat(session.ctx, templateId)
  if (!deleted.ok) return failureResponse(templateFailureStatus(deleted.reason), deleted)
  return Response.json({ ok: true })
}
