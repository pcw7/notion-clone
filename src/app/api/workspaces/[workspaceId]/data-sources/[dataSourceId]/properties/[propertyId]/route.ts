/**
 * 컬럼 하나 — PATCH(이름 · 설명 · 고유 ID 의 접두사) · DELETE(soft delete)
 * `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]`
 *
 * 정본: 00-canonical-data-model.md §3.5 `property`(불변식 P1 · P2) · 03 F-03-02
 *
 * **타입은 여기서 바꾸지 않는다.** 타입 변환은 F-03-14(모든 셀을 다시 쓰는 작업 +
 * 손실 경고)이고, 이름을 고치는 요청에 `type` 을 함께 받으면 "이름만 바꾸려다
 * 데이터를 잃는" 경로가 생긴다(`updateProperty` 머리말).
 *
 * `propertyId` 는 uuid 가 아니다 — nanoid(21) text 다(C-4). 그래서 형식 가드가 없고,
 * 틀린 값은 그냥 "없는 컬럼"으로 떨어진다.
 *
 * `prefix` 는 고유 ID 프로퍼티의 접두사다(2a-1 · F-03-09 — 저장은 data source). `null` · 빈 문자열은 지우기, 영숫자 2~7자가
 * 아니거나 ID 프로퍼티가 아니면 `invalid_config`(400).
 *
 * `defaultOptionId` 는 status 의 기본 옵션이다(10n-21 · 새 행의 초깃값). 그 속성의 옵션 id 또는 null — status 가 아니면 `invalid_config`.
 * **config 를 통째로 받지 않는다** — `updateProperty` 는 status 밖의 config 를 검사하지 않는다(정본 [보강] 옵션 고치기 · 지우기 ⑨).
 *
 * `numberFormat` 은 결과가 수인 속성(숫자 · 수식 · 롤업)의 표시 형식이다(NF-1 · DF-2) — 아홉 이름의 하나 · 결과가 수가 아니면 `invalid_config`. 롤업의 `null` 은 물려받기.
 *
 * `showAs` 는 막대 · 고리 설정이다(NG-1) — 객체 또는 `null`("숫자"). 보일 수 없는 속성이거나 값이 틀리면 `invalid_config`.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { deleteProperty, updateProperty } from '@/lib/database/property'
import { failureResponse, propertyFailureStatus } from '@/lib/database/http'
import { updateFormulaExpression } from '@/lib/database/formula-property'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties/[propertyId]'>

export async function PATCH(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as {
    name?: unknown
    description?: unknown
    prefix?: unknown
    defaultOptionId?: unknown
    numberFormat?: unknown
    showAs?: unknown
    expression?: unknown
    expectedVersion?: unknown
  }

  // 수식의 식 고치기(2i-2) — 이름 · 설명과 따로 보낸다(식을 읽고 의존 그래프를 보는 길이 따로다).
  if ('expression' in body) {
    const changed = await updateFormulaExpression(session.ctx, dataSourceId, propertyId, {
      expression: body.expression,
      ...(typeof body.expectedVersion === 'string' ? { expectedVersion: body.expectedVersion } : {}),
    })
    if (!changed.ok) return failureResponse(propertyFailureStatus(changed.reason), changed)
    return Response.json({ ok: true, schema: changed.value })
  }

  const hasName = typeof body.name === 'string'
  // `description: null` 은 "비워라"다. 키가 없으면 그대로 둔다.
  const hasDescription = typeof body.description === 'string' || body.description === null
  // 접두사도 `null` 이 "비워라"다. 모양은 라이브러리가 판정한다(`normalizeUniqueIdPrefix`).
  const hasPrefix = 'prefix' in body
  const hasDefault = 'defaultOptionId' in body
  // 숫자 표시 형식(NF-1) — 이름은 라이브러리가 판정한다
  const hasFormat = 'numberFormat' in body
  // 막대 · 고리(NG-1) — 객체 또는 null. 모양은 라이브러리가 판정한다
  const hasShowAs = 'showAs' in body
  if (!hasName && !hasDescription && !hasPrefix && !hasDefault && !hasFormat && !hasShowAs) {
    return Response.json({ error: 'invalid_name' }, { status: 400 })
  }

  const updated = await updateProperty(session.ctx, dataSourceId, propertyId, {
    ...(hasName ? { name: body.name as string } : {}),
    ...(hasDescription ? { description: body.description as string | null } : {}),
    ...(hasPrefix ? { prefix: body.prefix } : {}),
    ...(hasDefault ? { defaultOptionId: body.defaultOptionId } : {}),
    ...(hasFormat ? { numberFormat: body.numberFormat } : {}),
    ...(hasShowAs ? { showAs: body.showAs } : {}),
    ...(typeof body.expectedVersion === 'string' ? { expectedVersion: body.expectedVersion } : {}),
  })
  if (!updated.ok) return failureResponse(propertyFailureStatus(updated.reason), updated)
  return Response.json({ ok: true, schema: updated.value })
}

export async function DELETE(_request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId, propertyId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const removed = await deleteProperty(session.ctx, dataSourceId, propertyId)
  if (!removed.ok) return failureResponse(propertyFailureStatus(removed.reason), removed)
  return Response.json({ ok: true, schema: removed.value })
}
