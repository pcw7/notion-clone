/**
 * 컬럼 목록과 추가 — GET · POST `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties`
 *
 * 정본: 00-canonical-data-model.md §3.5 `property` · 03-database-core.md F-03-02
 *
 * 주소가 **data_source** 다. 데이터베이스가 아니다 — 컬럼을 소유하는 것은
 * data_source 이고(판결 C-5: 소유와 부착은 다른 축), 링크드 DB 의 뷰는 남의
 * data_source 를 보여준다. 데이터베이스 주소로 받으면 "어느 data_source 의
 * 컬럼인가"를 서버가 추측해야 한다.
 */

import { isUuid } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { addProperty, listDeletedProperties, type AddPropertyInput } from '@/lib/database/property'
import { canEditSchema, getSchema } from '@/lib/database/property-schema'
import { failureResponse, placeOf, propertyFailureStatus } from '@/lib/database/http'
import { addFormulaProperty } from '@/lib/database/formula-property'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/properties'>

/**
 * 이 data_source 의 스키마. **다른 표의 것도 읽는다** — rollup 속성을 만들 때 폼이 대상 표의 프로퍼티 목록을 고르게
 * 해야 하는데(rollup 5c-2), 그 표는 이 표가 아니다.
 *
 * 권한은 그 표의 `view` 다(`getSchema`). 볼 수 없으면 없는 것과 같은 답(404) — 스키마는 그 표의 내용이다.
 */
export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  // `?deleted=1` — 지운 속성 목록(PR-1 · F-03-02). 기존 응답 모양은 그대로 두려고 새 경로 대신 이 갈래로 낸다.
  // 권한은 지우기 · 되살리기와 같다(`edit_structure` — 볼 수만 있으면 403).
  if (new URL(request.url).searchParams.get('deleted') === '1') {
    const deleted = await listDeletedProperties(session.ctx, dataSourceId)
    if (!deleted.ok) return failureResponse(propertyFailureStatus(deleted.reason), deleted)
    return Response.json({ ok: true, deleted: deleted.value })
  }

  const schema = await getSchema(session.ctx, dataSourceId)
  if (!schema.ok) return failureResponse(propertyFailureStatus(schema.reason), schema)
  // 구조를 고칠 수 있나(10n-49) — 관계형 폼이 "반대쪽에도 표시"를 미리 끈다(HANDOFF §3.2-293 · 명령은 저마다 다시 묻는다)
  return Response.json({ ok: true, schema: schema.value, canEditStructure: await canEditSchema(session.ctx, dataSourceId) })
}

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return Response.json({ error: 'not_found' }, { status: 404 })

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (parsed.body ?? {}) as { name?: unknown; type?: unknown; prefix?: unknown; expression?: unknown; expectedVersion?: unknown; place?: unknown }

  // 수식(2i-2 · F-03-12)은 식을 함께 받는다 — 식을 읽고 의존 그래프를 보는 길이 따로다(`formula-property.ts`).
  if (body.type === 'formula') {
    const made = await addFormulaProperty(session.ctx, dataSourceId, {
      name: body.name,
      expression: body.expression,
      ...placeOf(body.place),
      ...(typeof body.expectedVersion === 'string' ? { expectedVersion: body.expectedVersion } : {}),
    })
    if (!made.ok) return failureResponse(propertyFailureStatus(made.reason), made)
    const property = made.value.schema.properties.find((p) => p.id === made.value.propertyId)
    return Response.json({ ok: true, schema: made.value.schema, property }, { status: 201 })
  }

  // 타입이 틀린 값은 그대로 넘긴다 — 무엇이 MVP 타입인지는 라이브러리가 판정한다
  // (`title` 은 `title_immutable`, 모르는 값은 `unsupported_type`). 여기서 거르면
  // 판정이 두 곳이 된다. 고유 ID(`unique_id` · 2a-1)는 `prefix` 를 함께 받는다 — 표에 하나뿐이다(`unique_id_exists` · 409).
  const added = await addProperty(session.ctx, dataSourceId, {
    name: typeof body.name === 'string' ? body.name : '',
    ...(body.type !== undefined ? { type: body.type as AddPropertyInput['type'] } : {}),
    ...('prefix' in body ? { prefix: body.prefix } : {}),
    ...placeOf(body.place),
    ...(typeof body.expectedVersion === 'string' ? { expectedVersion: body.expectedVersion } : {}),
  })
  if (!added.ok) return failureResponse(propertyFailureStatus(added.reason), added)

  // 새 속성은 **스키마의 맨 뒤**다(`addProperty` 가 마지막 키 뒤에 붙이고, 스키마는 그 순서로 읽힌다 — `place` 는 뷰의 열 자리만 바꾼다).
  // data_source 를 잠근 채 붙였으므로 사이에 끼어든 것이 없다.
  const props = added.value.properties
  return Response.json(
    { ok: true, schema: added.value, property: props[props.length - 1] },
    { status: 201 },
  )
}
