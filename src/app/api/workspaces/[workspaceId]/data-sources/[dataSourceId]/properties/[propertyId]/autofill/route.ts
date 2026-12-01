/**
 * 속성의 AI 자동 채우기 설정 — PUT `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/autofill`
 * (62번 트랙 AF-1 · F-10-05)
 *
 * 본문 `{ settings: { kind, language?, sourcePropertyId?, instruction? } | null }` — null 이면 끈다. 그 표의 구조를 고칠 수 있는 사람만(다른 속성
 * 설정과 같은 문 — `edit_structure` · 데이터베이스 잠금) · 게스트는 못 한다 · 텍스트 속성만. 저장은 속성 config 의 `ai_autofill` 한 키다(판 올림).
 * 답 `{ ok, autofill, schemaVersion }`. 실패는 다른 속성 명령과 같은 상태(`propertyFailureStatus`) — 모양 · 타입 · 번역의 원본 칸이 틀리면 400
 * `invalid_config`.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ①
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { setAutofill } from '@/lib/ai/autofill'
import { failureResponse, propertyFailureStatus } from '@/lib/database/http'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]/autofill'>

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
