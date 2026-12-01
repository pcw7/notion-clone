/**
 * 속성의 AI 자동 채우기 설정 — PUT `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/autofill`
 * (62번 트랙 AF-1 · F-10-05)
 *
 * 본문 `{ settings: { kind, language?, sourcePropertyId?, instruction? } | null }` — null 이면 끈다. 그 표의 구조를 고칠 수 있는 사람만(다른 속성
 * 설정과 같은 문 — `edit_structure` · 데이터베이스 잠금) · 게스트는 못 한다 · 텍스트 · 선택 · 다중 선택 · 숫자 · 날짜 속성(AF-3)만. 저장은
 * 속성 config 의 `ai_autofill` 한 키다(판 올림). 답 `{ ok, autofill, schemaVersion }`. 실패는 다른 속성 명령과 같은 상태(`propertyFailureStatus`)
 * — 모양 · 타입 · 그 타입에 맞지 않는 종류(`AUTOFILL_KINDS_BY_TYPE` — 선택에 요약 등) · 번역의 원본 칸이 틀리면 400 `invalid_config`.
 *
 * 본문의 `settings.trigger`(AF-2) — `manual`(기본) · `create`(페이지를 만들 때) · `edit`(페이지를 고칠 때). 자동이면 저장한 사람으로 켜진다
 * (다시 저장하면 그 사람으로 다시 켜진다 — 꺼진 까닭이 지워진다).
 *
 * GET — 자동 실행의 상태(AF-2) · 활동(AF-4) `{ status: { kind, trigger, author, enabled, disabledReason, pending, nextAt, nextScheduledAt, today,
 * lastRun, hold, activity } }` — 그 표를 볼 수 있는 사람만(아니면 · 설정이 없으면 404).
 *
 * PATCH — 자동 실행의 일시정지 · 다시 시작(AF-4) `{ paused: boolean }` → `{ ok, paused }`. 설정을 고칠 수 있는 사람만(PUT 과 같은 문) · 자동
 * 트리거가 있어야 한다(수동이면 400 `invalid_config`). 수동 채우기는 멈춰도 된다.
 *
 * 에이전트(AF-4) — 본문의 `settings` 가 `{ kind: 'agent', instruction, targets?, trigger?, schedule?, dailyCap? }` 다. 대상이 이미 다른 자동
 * 채우기 · 에이전트의 것이거나 이 속성이 다른 에이전트의 대상이면 409 `target_taken`.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ① · [AF-2] · [AF-4]
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { setAutofill, setAutofillPaused } from '@/lib/ai/autofill'
import { readAutofillStatus } from '@/lib/ai/autofill-dispatch'
import { failureResponse, propertyFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/autofill'>

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })
  const status = await readAutofillStatus(session.ctx, dataSourceId, propertyId)
  if (status === null) return Response.json({ error: 'not_found' }, { status: 404 })
  return Response.json({ ok: true, status })
}

export async function PUT(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { settings?: unknown }
  if (!('settings' in body)) return Response.json({ error: 'invalid_config' }, { status: 400 })

  const result = await setAutofill(session.ctx, dataSourceId, propertyId, body)
  if (!result.ok) return failureResponse(propertyFailureStatus(result.reason), result)
  return Response.json({ ok: true, autofill: result.value.autofill, schemaVersion: result.value.schemaVersion })
}

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })
  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { paused?: unknown }
  if (typeof body.paused !== 'boolean') return Response.json({ error: 'invalid_config' }, { status: 400 })

  const result = await setAutofillPaused(session.ctx, dataSourceId, propertyId, body.paused)
  if (!result.ok) return failureResponse(propertyFailureStatus(result.reason), result)
  return Response.json({ ok: true, paused: result.value.paused })
}
