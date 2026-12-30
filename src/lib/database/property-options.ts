/**
 * select · status · multi_select 의 옵션 — 더하기 · 고치기 · 순서 · 지우기 (F-03-04 · HC-9 에서 `property.ts` 에서 나눴다)
 *
 * 정본: 00-canonical-data-model.md §3.5. 문은 스키마 변경과 같다(`property-schema.ts` 의 `lockSchema` · `schema_version`).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { orderKeyBetween, orderKeysBetween } from '../block/order-key.ts'
import { isUuid } from '../ids.ts'
import { sortOptionsByName } from './option-name-order.ts'
import {
  OPTION_COLORS,
  emptyValue,
  isOptionColor,
  hasOptionRegistry,
  isStatusGroupKind,
  type MvpPropertyType,
  type OptionColor,
  type SelectOption,
  type StatusGroupKind,
} from './property-types.ts'
import { toSelectOption } from './options.ts'
import {
  bumpSchema,
  fail,
  isFailure,
  isSchemaFailure,
  lockSchema,
  normalizeName,
  schemaChange,
  type PropertyResult,
} from './property-schema.ts'

// ── select 옵션 ───────────────────────────────────────────────────────

export type AddSelectOptionInput = {
  readonly name: string
  /** 생략하면 팔레트를 돌아가며 준다. */
  readonly color?: OptionColor
  /** status 옵션의 범주. 생략하면 `todo`. select 에 주면 거부한다(`invalid_group` · 불변식 SG3). */
  readonly group?: StatusGroupKind
}

export type SelectOptionResult = {
  readonly option: SelectOption
  /** `false` 면 같은 이름(대소문자 무시)의 옵션이 이미 있어서 그것을 돌려준 것이다. */
  readonly created: boolean
  readonly schemaVersion: string
}

/**
 * select 프로퍼티에 옵션을 추가한다 — F-03-04 의 *"`XXX` 생성"*.
 *
 * **옵션은 스키마다.** 셀이 아니라 `select_option` 레지스트리에 들어가고, 그 컬럼을
 * 쓰는 모든 행이 같은 목록을 본다. 그래서 `lockSchema`(= `edit_structure`)를 지나고
 * `schema_version` 을 올린다. `edit_content` 만 가진 사람은 **기존 옵션을 고를 수는
 * 있지만 새 옵션을 만들 수 없다.** 노션이 이 경우를 어떻게 다루는지 1차 출처로
 * 확인하지 못했으므로 좁은 쪽을 골랐다 — 나중에 넓히는 것은 규칙 한 줄이지만,
 * 넓게 열었다가 좁히면 이미 만들어진 옵션을 되돌릴 수 없다.
 *
 * **같은 이름이면 새로 만들지 않고 있는 것을 돌려준다.** 옵션 이름 유니크는
 * 대소문자 무시다(`ux_select_option_name`). F-03-04 동시편집 엣지 케이스: *"A 가
 * 옵션 생성, B 가 같은 이름 옵션 생성 → 서버에서 이름 정규화 후 병합, 두 id 중
 * 하나로 수렴."* 거부하면 B 의 화면은 "생성 실패" 를 띄우지만, B 가 원한 것(그
 * 이름의 옵션을 이 셀에 넣기)은 이미 가능하다.
 */
export async function addSelectOption(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  input: AddSelectOptionInput,
): Promise<PropertyResult<SelectOptionResult>> {
  return withCommandTransaction((tx) => addSelectOptionIn(tx, ctx, dataSourceId, propertyId, input))
}

/** 같은 일을 주어진 트랜잭션 안에서(`addPropertyIn` 과 같은 까닭 — 공개 API 의 구조 쓰기). */
export async function addSelectOptionIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  input: AddSelectOptionInput,
): Promise<PropertyResult<SelectOptionResult>> {
  const name = normalizeName(input.name)
  if (name === null) return fail('invalid_name')
  if (input.color !== undefined && !isOptionColor(input.color)) return fail('invalid_color')
  if (input.group !== undefined && !isStatusGroupKind(input.group)) return fail('invalid_group')

  const ds = await lockSchema(tx, ctx, dataSourceId)
  if (isFailure(ds)) return ds

  const target = await tx.queryMaybe<{ type: string }>(
    `SELECT type FROM property
      WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
    [propertyId, dataSourceId],
  )
  if (target === null) return fail('not_found')
  // select · status · multi_select 가 같은 레지스트리를 쓴다(0013 머리말 · PT-1)
  if (!hasOptionRegistry(target.type)) return fail('unsupported_type')
  // 불변식 SG3: status 옵션은 그룹이 있고, 그 밖의 옵션은 없다. DB 트리거도 막지만 이유를 말해 주는 쪽이 낫다.
  if (target.type !== 'status' && input.group !== undefined) return fail('invalid_group')

  const groupKind: StatusGroupKind | null = target.type === 'status' ? (input.group ?? 'todo') : null
  const group =
    groupKind === null
      ? null
      : await tx.queryOne<{ id: string }>(
          `SELECT id FROM status_group WHERE property_id = $1 AND kind = $2::status_group_kind`,
          [propertyId, groupKind],
        )

  const stats = await tx.queryOne<{ n: string; last: string | null }>(
    `SELECT count(*) AS n, max(order_idx) AS last FROM select_option WHERE property_id = $1`,
    [propertyId],
  )
  // F-03-04 현실적 대안: "색상은 고정 10색 팔레트 라운드로빈". 개수로 돌리므로
  // 결정적이다 — 무작위면 같은 조작을 두 번 했을 때 테스트가 다른 색을 본다.
  const color = input.color ?? OPTION_COLORS[Number(stats.n) % OPTION_COLORS.length]

  const inserted = await tx.queryMaybe<{ id: string; name: string; color: string }>(
    `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx)
     VALUES ($1, $2, $3, $4::option_color, $5, $6)
     ON CONFLICT (property_id, lower(name)) DO NOTHING
     RETURNING id, name, color::text AS color`,
    [randomUUID(), propertyId, name, color, group?.id ?? null, orderKeyBetween(stats.last, null)],
  )

  if (inserted !== null) {
    return {
      ok: true,
      value: {
        option: toSelectOption({ ...inserted, group_kind: groupKind }),
        created: true,
        schemaVersion: await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId)),
      },
    } as const
  }

  // 같은 이름이 이미 있다 — 그것으로 수렴한다. 바뀐 것이 없으므로 버전을 올리지
  // 않는다(`moveProperty` 의 자기 앞 이동과 같은 규칙: 올리면 남의 낙관적 잠금을
  // 헛되게 깨뜨린다).
  // status 면 있는 옵션의 **그룹도 그대로** 돌려준다 — 요청한 그룹으로 옮기지 않는다(옮기기는 다른 명령이다).
  const existing = await tx.queryOne<{ id: string; name: string; color: string; group_kind: string | null }>(
    `SELECT o.id, o.name, o.color::text AS color, g.kind::text AS group_kind
       FROM select_option o
       LEFT JOIN status_group g ON g.id = o.group_id
      WHERE o.property_id = $1 AND lower(o.name) = lower($2)`,
    [propertyId, name],
  )
  return {
    ok: true,
    value: { option: toSelectOption(existing), created: false, schemaVersion: ds.schema_version },
  } as const
}

// ── 옵션 고치기 · 지우기 (10n-6 · 정본 §3.5 [보강] 옵션 고치기 · 지우기) ─────────────

export type UpdateSelectOptionInput = {
  readonly name?: unknown
  readonly color?: unknown
  /** status 옵션의 그룹(10n-20 · 정본 [보강] 옵션 고치기 · 지우기 ⑧) — 옮긴 옵션은 새 그룹의 맨 뒤에 선다. select 에 주면 `invalid_group`. */
  readonly group?: unknown
}

export type UpdatedSelectOption = { readonly option: SelectOption; readonly schemaVersion: string }

/**
 * 이 속성의 옵션 하나 — 고치기 · 지우기가 읽는다. 옵션 타입이 아니면 `unsupported_type`.
 *
 * 속성 · 옵션 행을 **잠그지 않는다** — 스키마 조작끼리는 `lockSchema` 가 이미 줄을 세운다. 지우기가 셀 쓰기와 줄을 서는 곳은 하나뿐이어야
 * 한다(`deleteSelectOption` 의 "옵션 행을 먼저 지운다"). 처음엔 둘 다 `FOR UPDATE` 로 잡았다가 반사실 C3(순서를 바꿈)이 두 번 살아남았다
 * (HANDOFF §3.3-474):
 *   - 옵션 행의 `FOR UPDATE` 가 쓰기의 `FOR SHARE` 와 먼저 부딪혀 그 순서가 아무 일도 하지 않았다
 *   - 속성 행의 `FOR UPDATE` 는 셀 쓰기의 INSERT 가 외래 키로 거는 `FOR KEY SHARE` 와 부딪힌다 — 쓰기가 옵션 확인과 INSERT 사이에 있을 때
 *     지우기가 속성을 잡으면 지우기는 옵션의 공유 잠금을, 쓰기는 속성 잠금을 기다리는 **교착**이 된다
 */
async function optionOf(
  tx: Tx,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
): Promise<{ type: string; config: Record<string, unknown> | null; option: { id: string; name: string; color: string; group_kind: string | null } } | PropertyResult<never>> {
  const property = await tx.queryMaybe<{ type: string; config: Record<string, unknown> | null }>(
    `SELECT type, config FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
    [propertyId, dataSourceId],
  )
  if (property === null) return fail('not_found')
  if (!hasOptionRegistry(property.type)) return fail('unsupported_type')
  const option = await tx.queryMaybe<{ id: string; name: string; color: string; group_kind: string | null }>(
    `SELECT o.id, o.name, o.color::text AS color, g.kind::text AS group_kind
       FROM select_option o
       LEFT JOIN status_group g ON g.id = o.group_id
      WHERE o.id = $1 AND o.property_id = $2`,
    [optionId, propertyId],
  )
  if (option === null) return fail('not_found')
  return { ...property, option }
}

/**
 * 옵션의 이름 · 색을 바꾼다 — 03 F-03-04 시나리오 4(정본 [보강] 옵션 고치기 · 지우기 ①).
 *
 * 더하기와 같은 문이다(`lockSchema` = `edit_structure` · `schema_version` 을 올린다). 셀은 옵션 id 를 가리키므로 모든 칸 · 필터 · 보드의
 * 열이 따라온다. **이름이 겹치면 거부한다**(`duplicate_name`) — 더하기는 같은 이름에 수렴하지만(동시 생성), 바꾸기는 한 옵션을 다른
 * 옵션의 이름으로 만드는 것이라 둘이 하나가 될 수 없다. 대소문자만 바꾸는 것은 된다. 바뀐 것이 없으면 버전을 올리지 않는다.
 */
export async function updateSelectOption(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
  input: UpdateSelectOptionInput,
): Promise<PropertyResult<UpdatedSelectOption>> {
  return withCommandTransaction((tx) => updateSelectOptionIn(tx, ctx, dataSourceId, propertyId, optionId, input))
}

/** 같은 일을 주어진 트랜잭션 안에서(`addPropertyIn` 과 같은 까닭 — 공개 API 의 구조 쓰기). */
export async function updateSelectOptionIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
  input: UpdateSelectOptionInput,
): Promise<PropertyResult<UpdatedSelectOption>> {
  if (input.name === undefined && input.color === undefined && input.group === undefined) return fail('invalid_name')
  const name = input.name === undefined ? undefined : normalizeName(input.name)
  if (name === null) return fail('invalid_name')
  if (input.color !== undefined && !isOptionColor(input.color)) return fail('invalid_color')
  if (input.group !== undefined && !isStatusGroupKind(input.group)) return fail('invalid_group')
  if (!isUuid(optionId)) return fail('not_found')

  const ds = await lockSchema(tx, ctx, dataSourceId)
  if (isFailure(ds)) return ds
  const found = await optionOf(tx, dataSourceId, propertyId, optionId)
  if (isSchemaFailure(found)) return found
  const current = found.option
  // 그룹은 status 옵션에만 있다(SG3) — select 옵션에 주면 거부한다
  if (input.group !== undefined && found.type !== 'status') return fail('invalid_group')

  const nextName = name ?? current.name
  const nextColor = (input.color as OptionColor | undefined) ?? current.color
  const nextGroup = (input.group as StatusGroupKind | undefined) ?? (current.group_kind as StatusGroupKind | null)
  const regroup = nextGroup !== current.group_kind
  if (nextName === current.name && nextColor === current.color && !regroup) {
    return { ok: true, value: { option: toSelectOption(current), schemaVersion: ds.schema_version } } as const
  }
  if (nextName.toLowerCase() !== current.name.toLowerCase()) {
    const taken = await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM select_option WHERE property_id = $1 AND lower(name) = lower($2) AND id <> $3`,
      [propertyId, nextName, optionId],
    )
    if (taken !== null) return fail('duplicate_name')
  }
  // 그룹을 바꾸면 새 그룹의 맨 뒤 — 순서 키를 그 속성의 맨 뒤로(목록 · 보드의 열은 그룹 → 순서 키로 읽는다 · 화면의 `insertOption` 과 같은 자리)
  const placed = regroup
    ? await (async () => {
        const group = await tx.queryOne<{ id: string }>(
          `SELECT id FROM status_group WHERE property_id = $1 AND kind = $2::status_group_kind`,
          [propertyId, nextGroup],
        )
        const last = await tx.queryOne<{ last: string | null }>(`SELECT max(order_idx) AS last FROM select_option WHERE property_id = $1`, [propertyId])
        return { groupId: group.id, orderIdx: orderKeyBetween(last.last, null) }
      })()
    : null
  const updated = await tx.queryOne<{ id: string; name: string; color: string }>(
    `UPDATE select_option SET name = $2, color = $3::option_color,
                             group_id = coalesce($4::uuid, group_id), order_idx = coalesce($5, order_idx)
      WHERE id = $1 RETURNING id, name, color::text AS color`,
    [optionId, nextName, nextColor, placed?.groupId ?? null, placed?.orderIdx ?? null],
  )
  return {
    ok: true,
    value: {
      option: toSelectOption({ ...updated, group_kind: nextGroup }),
      schemaVersion: await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId)),
    },
  } as const
}

// ── 옵션 순서 바꾸기 (OP-1 · F-03-04 · 정본 §3.5 [보강 OP-1]) ───────────────────────

/** 놓을 자리 — 기준 옵션의 앞(`beforeOptionId`) 또는 뒤(`afterOptionId`). 정확히 하나. */
export type MoveSelectOptionPosition = {
  readonly beforeOptionId?: unknown
  readonly afterOptionId?: unknown
}

export type MovedSelectOption = {
  /** 순서가 실제로 바뀌었는가 — 제자리(자기 자신 기준 · 이미 그 자리)면 false 이고 버전도 올리지 않는다. */
  readonly moved: boolean
  readonly schemaVersion: string
}

/**
 * 옵션 하나를 기준 옵션의 앞 · 뒤로 옮긴다 — `order_idx` 하나만 쓴다(fractional index · `moveProperty` 와 같은 꼴).
 *
 * `updateSelectOption` 과 같은 문이다(`lockSchema` = `edit_structure` · 바뀌면 `schema_version` 을 올린다). 바뀐 것이 없으면(자기 자신
 * 기준 · 이미 그 자리) 아무것도 쓰지 않고 성공이다 — 올리면 남의 낙관적 잠금을 헛되게 깨뜨린다.
 *
 * - 기준은 **같은 속성의 옵션**이어야 한다(아니면 `not_found`) · 앞 · 뒤를 둘 다 주거나 하나도 안 주면 `invalid_position`.
 * - **status 는 같은 그룹 안에서만** 옮긴다 — 목록 · 보드의 열은 그룹 → 순서 키로 읽으므로, 다른 그룹의 옵션 옆으로는 갈 자리가 없다.
 *   다른 그룹의 옵션을 기준으로 주면 `invalid_position`(그룹을 바꾸는 것은 `updateSelectOption` 의 `group` 이다). 새 키는 **같은 그룹의
 *   앞 · 뒤 이웃** 사이에서 만든다 — 다른 그룹의 키와는 섞여도 읽는 순서(그룹 → 키)가 같다.
 */
export async function moveSelectOption(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
  position: MoveSelectOptionPosition,
  expectedVersion?: string,
): Promise<PropertyResult<MovedSelectOption>> {
  const { beforeOptionId, afterOptionId } = position
  if ((beforeOptionId === undefined) === (afterOptionId === undefined)) return fail('invalid_position')
  const baseId = beforeOptionId ?? afterOptionId
  if (typeof baseId !== 'string' || !isUuid(baseId) || !isUuid(optionId)) return fail('not_found')
  const after = afterOptionId !== undefined

  return withCommandTransaction(async (tx) => {
    const ds = await lockSchema(tx, ctx, dataSourceId, expectedVersion)
    if (isFailure(ds)) return ds
    const found = await optionOf(tx, dataSourceId, propertyId, optionId)
    if (isSchemaFailure(found)) return found

    if (baseId === optionId) return { ok: true, value: { moved: false, schemaVersion: ds.schema_version } } as const

    const rows = await tx.query<{ id: string; order_idx: string; group_id: string | null }>(
      `SELECT id, order_idx, group_id FROM select_option WHERE property_id = $1 ORDER BY order_idx, id`,
      [propertyId],
    )
    const moving = rows.find((r) => r.id === optionId)
    const base = rows.find((r) => r.id === baseId)
    if (moving === undefined || base === undefined) return fail('not_found')
    if (base.group_id !== moving.group_id) return fail('invalid_position')

    // 같은 그룹(select 는 전부 한 그룹)의 형제들 — 자신을 뺀 목록에서 자리를 찾는다(자기 앞으로 옮기기가 맨 앞으로 날아가지 않게)
    const group = rows.filter((r) => r.group_id === moving.group_id)
    const peers = group.filter((r) => r.id !== optionId)
    const at = peers.findIndex((r) => r.id === baseId) + (after ? 1 : 0)
    if (at === group.findIndex((r) => r.id === optionId)) {
      return { ok: true, value: { moved: false, schemaVersion: ds.schema_version } } as const
    }

    await tx.query(`UPDATE select_option SET order_idx = $2 WHERE id = $1`, [
      optionId,
      orderKeyBetween(peers[at - 1]?.order_idx ?? null, peers[at]?.order_idx ?? null),
    ])
    return {
      ok: true,
      value: { moved: true, schemaVersion: await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId)) },
    } as const
  })
}

// ── 이름순으로 늘어놓기 (OP-2 · F-03-04 · 정본 §3.5 [보강 OP-2]) ─────────────────────

export type SortedSelectOptions = {
  /** 차례가 실제로 바뀌었는가 — 이미 그 차례면 false 이고 버전도 올리지 않는다. */
  readonly sorted: boolean
  readonly schemaVersion: string
}

/**
 * 옵션 전부를 이름순(`desc` 면 거꾸로)으로 늘어놓는다 — 문은 `moveSelectOption` 과 같다. 차례는 `sortOptionsByName` 이 정한다(화면과
 * 같은 함수 · status 는 그룹 안에서만). 바뀌면 순서 키를 처음부터 다시 매겨 한 문장으로 쓴다.
 */
export async function sortSelectOptions(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  direction: unknown,
  expectedVersion?: string,
): Promise<PropertyResult<SortedSelectOptions>> {
  if (direction !== 'asc' && direction !== 'desc') return fail('invalid_position')

  return withCommandTransaction(async (tx) => {
    const ds = await lockSchema(tx, ctx, dataSourceId, expectedVersion)
    if (isFailure(ds)) return ds
    const property = await tx.queryMaybe<{ type: string }>(
      `SELECT type FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
      [propertyId, dataSourceId],
    )
    if (property === null) return fail('not_found')
    if (!hasOptionRegistry(property.type)) return fail('unsupported_type')

    // 지금 차례 — 읽는 곳(`readOptionsOf`)과 같은 순서
    const rows = await tx.query<{ id: string; name: string; group_kind: string | null }>(
      `SELECT o.id, o.name, g.kind::text AS group_kind
         FROM select_option o
         LEFT JOIN status_group g ON g.id = o.group_id
        WHERE o.property_id = $1
        ORDER BY g.kind NULLS FIRST, o.order_idx, o.id`,
      [propertyId],
    )
    const current = rows.map((r) => ({ id: r.id, name: r.name, group: (r.group_kind ?? undefined) as StatusGroupKind | undefined }))
    const next = sortOptionsByName(current, direction)
    if (next === current) return { ok: true, value: { sorted: false, schemaVersion: ds.schema_version } } as const

    await tx.query(
      `UPDATE select_option o SET order_idx = k.key
         FROM unnest($2::uuid[], $3::text[]) AS k(id, key)
        WHERE o.id = k.id AND o.property_id = $1`,
      [propertyId, next.map((o) => o.id), orderKeysBetween(null, null, next.length)],
    )
    return {
      ok: true,
      value: { sorted: true, schemaVersion: await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId)) },
    } as const
  })
}

export type DeletedSelectOption = {
  /** 비운 셀 수 — 템플릿 · 휴지통의 행까지. */
  readonly clearedCells: number
  /** status 의 기본 옵션을 지웠으면 새 기본 옵션(남은 것이 없으면 null). 아니면 없다. */
  readonly defaultOptionId?: string | null
  readonly schemaVersion: string
}

/**
 * 옵션을 지운다 — 옵션 행을 지우고 **같은 트랜잭션에서 그 옵션을 가리키는 셀을 비운다**(정본 [보강] 옵션 고치기 · 지우기 ②~⑤).
 *
 * - soft delete 를 하지 않는다 — 셀에 남긴 id 는 화면(빈 칸)과 사이드카(`text_value`)가 어긋나 필터 · 비어 있음 · 정렬 · 검색 · 집계가
 *   다른 행을 본다. 지우기 전에 화면이 쓰는 행 수를 묻는다(`countOptionUsage`).
 * - **옵션 행을 먼저 지운다** — 셀 쓰기의 확인이 그 행을 `FOR SHARE` 로 쥐므로(`options.ts`), 진행 중인 쓰기가 끝나기를 기다리고 그 뒤의
 *   셀 비우기 문이 그 쓰기까지 본다(③).
 * - 그 속성의 모든 셀을 비운다(템플릿 · 휴지통의 행도 — 되살린 행이 지운 id 를 들고 돌아오지 않게). 행의 판은 올리지 않는다(스키마
 *   조작 · 다른 화면은 옵션 · 캐시 트리거의 표 변경 신호로 다시 읽는다).
 * - status 의 기본 옵션이면 남은 첫 옵션으로 옮긴다(④ — 지운 id 를 가리킨 채 두면 새 행 만들기가 옵션 확인에 걸린다).
 * - 보드의 그 열의 수동 순서(`row_position.group_key` = 옵션 id)를 지운다(⑤ — 카드는 "값 없음" 열로 간다).
 */
export async function deleteSelectOption(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
): Promise<PropertyResult<DeletedSelectOption>> {
  return withCommandTransaction((tx) => deleteSelectOptionIn(tx, ctx, dataSourceId, propertyId, optionId))
}

/** 같은 일을 주어진 트랜잭션 안에서(`addPropertyIn` 과 같은 까닭 — 공개 API 의 구조 쓰기). */
export async function deleteSelectOptionIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
): Promise<PropertyResult<DeletedSelectOption>> {
  if (!isUuid(optionId)) return fail('not_found')

  const ds = await lockSchema(tx, ctx, dataSourceId)
  if (isFailure(ds)) return ds
  const found = await optionOf(tx, dataSourceId, propertyId, optionId)
  if (isSchemaFailure(found)) return found

  await tx.query(`DELETE FROM select_option WHERE id = $1`, [optionId])
  // 다중 선택은 칸을 비우지 않고 그 id 만 뺀다(PT-1 ① — 같은 명령의 다중 갈래). 사이드카(공백으로 이은 id)도 다시 쓴다
  const cleared =
    found.type === 'multi_select'
      ? await tx.query<{ page_id: string }>(
          `UPDATE page_property_value v
              SET value = jsonb_build_object('type', 'multi_select', 'multi_select', kept.list),
                  text_value = kept.ids, updated_at = now()
             FROM (
               SELECT w.page_id,
                      coalesce(jsonb_agg(e.x ORDER BY e.n) FILTER (WHERE e.x ->> 'id' <> $2), '[]'::jsonb) AS list,
                      nullif(string_agg(e.x ->> 'id', ' ' ORDER BY e.n) FILTER (WHERE e.x ->> 'id' <> $2), '') AS ids
                 FROM page_property_value w
                CROSS JOIN LATERAL jsonb_array_elements(w.value -> 'multi_select') WITH ORDINALITY e(x, n)
                WHERE w.property_id = $1
                  AND w.value -> 'multi_select' @> jsonb_build_array(jsonb_build_object('id', $2::text))
                GROUP BY w.page_id
             ) kept
            WHERE v.property_id = $1 AND v.page_id = kept.page_id
            RETURNING v.page_id`,
          [propertyId, optionId],
        )
      : await tx.query<{ page_id: string }>(
          `UPDATE page_property_value
              SET value = $3::jsonb, num_value = NULL, text_value = NULL, date_start = NULL, date_end = NULL, bool_value = NULL,
                  updated_at = now()
            WHERE property_id = $1 AND text_value = $2
            RETURNING page_id`,
          [propertyId, optionId, JSON.stringify(emptyValue(found.type as MvpPropertyType))],
        )
  await tx.query(
    `DELETE FROM row_position WHERE group_key = $2 AND view_id IN (SELECT id FROM view WHERE data_source_id = $1)`,
    [dataSourceId, optionId],
  )

  let defaultOptionId: string | null | undefined
  if (found.type === 'status' && found.config?.default_option_id === optionId) {
    const next = await tx.queryMaybe<{ id: string }>(
      `SELECT o.id FROM select_option o
         LEFT JOIN status_group g ON g.id = o.group_id
        WHERE o.property_id = $1
        ORDER BY g.kind NULLS FIRST, o.order_idx, o.id
        LIMIT 1`,
      [propertyId],
    )
    defaultOptionId = next?.id ?? null
    await tx.query(`UPDATE property SET config = $2::jsonb WHERE id = $1`, [
      propertyId,
      JSON.stringify({ default_option_id: defaultOptionId }),
    ])
  }

  return {
    ok: true,
    value: {
      clearedCells: cleared.length,
      ...(defaultOptionId !== undefined ? { defaultOptionId } : {}),
      schemaVersion: await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId)),
    },
  } as const
}

/**
 * 그 옵션을 쓰는 행 수 — 지우기 전에 화면이 묻는다(정본 ② "지우기 전에 그 옵션을 쓰는 행 수를 보여 주고 한 번 더 묻는다"). 살아 있는
 * 행만(템플릿 · 휴지통은 세지 않는다 — 지우기는 그것들도 비운다). 지울 수 있는 사람(`edit_structure`)만 묻는다.
 */
export async function countOptionUsage(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  optionId: string,
): Promise<PropertyResult<{ readonly rows: number }>> {
  if (!isUuid(optionId)) return fail('not_found')
  return withReadTransaction(async (tx) => {
    const ds = await lockSchema(tx, ctx, dataSourceId, undefined, false)
    if (isFailure(ds)) return ds
    const option = await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM select_option o JOIN property p ON p.id = o.property_id
        WHERE o.id = $1 AND o.property_id = $2 AND p.data_source_id = $3 AND p.deleted_at IS NULL`,
      [optionId, propertyId, dataSourceId],
    )
    if (option === null) return fail('not_found')
    const counted = await tx.queryOne<{ n: string }>(
      `SELECT count(*) AS n
         FROM page_property_value v
         JOIN page p ON p.id = v.page_id
         JOIN block b ON b.id = p.id
        WHERE v.property_id = $1 AND p.is_template = false AND b.lifecycle = 'live'
          AND (v.text_value = $2 OR v.value -> 'multi_select' @> jsonb_build_array(jsonb_build_object('id', $2::text)))`,
      [propertyId, optionId],
    )
    return { ok: true, value: { rows: Number(counted.n) } } as const
  })
}
