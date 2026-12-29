/**
 * 프로퍼티 스키마의 바닥 — 결과의 타입 · 잠금과 버전 · 읽기 (W8-a · F-03-02 · HC-9 에서 `property.ts` 에서 나눴다)
 *
 * `property.ts`(추가 · 수정 · 순서 · 삭제 · 복원 · status)와 `property-options.ts`(select 옵션)가 함께 딛는 것이다.
 * 이 파일은 그 둘을 부르지 않는다(순환 import 금지).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import type { SchemaAction } from '../api/webhook-aggregate.ts'
import { emitSchemaChangedIn, type WebhookActor } from '../api/webhook-emit.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { isLocked } from '../permissions/lock.ts'
import { isUuid } from '../ids.ts'
import {
  DEFAULT_PROPERTY_TYPE,
  isAppPropertyType,
  hasOptionRegistry,
  type AppPropertyType,
  type SelectOption,
} from './property-types.ts'
import { readOptionsOf } from './options.ts'

export const MAX_PROPERTY_NAME_LENGTH = 200

// ── 결과 ──────────────────────────────────────────────────────────────

export type PropertySummary = {
  readonly id: string
  readonly name: string
  readonly description: string | null
  /** 셀 타입 7종 + 엣지 타입(`relation`). 모르는 타입은 읽기에서 `rich_text` 로 접는다(`toSummary`). */
  readonly type: AppPropertyType
  readonly config: Record<string, unknown>
  readonly orderKey: string
  /**
   * select · status 의 옵션(`options.ts` 의 순서). 다른 타입에는 없다.
   *
   * **옵션은 스키마다** — status 는 만드는 순간 옵션 셋이 함께 생기므로, 스키마 응답에 없으면 방금 더한 상태 컬럼의
   * 편집기가 새로고침 전까지 비어 있다.
   */
  readonly options?: readonly SelectOption[]
  /**
   * 고유 ID 의 접두사(2a-1 · 정본 §3.5 [보강] 고유 ID ⑦). `unique_id` 프로퍼티에만 있다 — 없으면 null.
   *
   * 저장은 프로퍼티가 아니라 **data source** 다(`data_source.unique_id_prefix` — 카운터와 같은 주인). ID 프로퍼티는 표에 하나뿐이라
   * 스키마에서는 그 프로퍼티에 실어 준다 — 화면이 속성 편집에서 읽는 자리가 거기다.
   */
  readonly prefix?: string | null
}

export type SchemaSnapshot = {
  readonly dataSourceId: string
  /** 낡은 스키마로 셀을 쓰는 것을 막는 축. 클라이언트가 들고 다닌다. */
  readonly schemaVersion: string
  /** `order_idx` 순. 살아있는 것만. */
  readonly properties: readonly PropertySummary[]
}

export type PropertyFailure =
  | 'not_found'
  /** 볼 수는 있지만 스키마를 고칠 수 없다. */
  | 'forbidden'
  | 'duplicate_name'
  | 'invalid_name'
  | 'unsupported_type'
  /** `title` 은 삭제·타입 변경이 불가하고, 다른 것을 `title` 로 바꿀 수도 없다. */
  | 'title_immutable'
  | 'too_many_properties'
  /** 클라이언트가 낡은 스키마를 들고 있다. 다시 읽어야 한다. */
  | 'schema_conflict'
  /** 옵션 색이 `option_color` ENUM 에 없다. */
  | 'invalid_color'
  /** 옵션의 그룹이 틀렸다 — status 가 아닌데 그룹을 줬거나, 세 범주에 없는 값이다. */
  | 'invalid_group'
  /** 옵션을 놓을 자리가 틀렸다(OP-1) — 앞 · 뒤를 둘 다 줬거나 하나도 안 줬다 · status 의 다른 그룹 옵션을 기준으로 줬다. */
  | 'invalid_position'
  /** status 의 `config.default_option_id` 가 이 프로퍼티의 옵션이 아니다(또는 모르는 키가 있다). */
  | 'invalid_config'
  /** relation 의 대상 data_source 가 없거나 볼 수 없다 — 둘을 구분하지 않는다(존재가 샌다). */
  | 'invalid_target'
  /** 데이터베이스(구조) · 행 페이지가 잠겼다(7f-2 · F-06-16) — 풀어야 고친다. */
  | 'locked'
  /** 이 표에 살아 있는 ID 프로퍼티가 이미 있다(불변식 U1 · 2a-1) — 하나뿐이다. */
  | 'unique_id_exists'
  /** 기능이 관리하는 속성이다(하위 항목 짝 · 2b-1 · 종속 관계 짝 · 2b-3) — 따로 지우지 않고 그 기능을 끈다. */
  | 'managed_property'
  /** 수식이 읽히지 않는다(문법 · 없는 속성 · 타입 — 2i-2 · F-03-12). `formulaError` 가 위치와 이유를 든다. */
  | 'invalid_formula'
  /** 수식끼리 서로를 읽는다(순환 — 2i-2). */
  | 'formula_cycle'
  /** 수식이 수식을 읽는 깊이가 15 를 넘는다(2i-2 · 03 F-03-12). */
  | 'formula_too_deep'
  /** 요금제가 허락하지 않는다 — 검증 속성을 더하기(VF-1 · `database.verification`). 지우기 · 있던 값의 읽기는 무관하다. */
  | 'plan_required'
  /** AI 자동 채우기 — 그 속성이 이미 다른 자동 채우기 · 에이전트의 것이다(AF-4 · 한 속성은 한 자동 채우기의 것). */
  | 'target_taken'
  /** 이 표에 살아 있는 검증 속성이 이미 있다(VF-1 ② — 하나뿐이다). */
  | 'verification_exists'
  /** 검증 속성이 가리키는 소유자 속성이다(VF-1 ②) — 검증 속성을 먼저 지운다. */
  | 'owner_linked'

export type PropertyResult<T = SchemaSnapshot> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false
      readonly reason: PropertyFailure
      /** `schema_conflict` 일 때 서버의 현재 버전. */
      readonly currentVersion?: string
      /** `invalid_formula` 일 때 — 식의 어디가 왜 틀렸는지(편집기가 그 자리에 밑줄을 긋는다). */
      readonly formulaError?: { readonly message: string; readonly start: number; readonly end: number }
    }

export const fail = (reason: PropertyFailure, currentVersion?: string): PropertyResult<never> =>
  currentVersion === undefined
    ? ({ ok: false, reason } as const)
    : ({ ok: false, reason, currentVersion } as const)

// ── 공통 ──────────────────────────────────────────────────────────────

type DataSourceRow = { id: string; schema_version: string; container_id: string }

/**
 * data_source 를 잠그고 **스키마를 고칠 권한이 있는지** 본다.
 *
 * 권한의 대상은 data_source 가 아니라 그것을 담은 **블록**이다 — ACL 은 블록
 * 트리에 걸려 있고(`acl_entry.node_id`), data_source 는 그 블록의 확장이다.
 * `owner_database_id` 가 곧 `block.id` 이므로(X-2) 그 id 로 판정한다.
 *
 * 묻는 capability 는 `edit_content` 가 아니라 **`edit_structure`** 다. 정본 §3.3
 * 매트릭스가 그 구분을 이미 갖고 있다 — `database` 의 `edit_content` **레벨**은
 * `['view','comment','edit_content','create_child']` 를 주고 `edit_structure` 는
 * 주지 않는다. 즉 "값은 고칠 수 있지만 컬럼은 못 고치는 사람"이 데이터로 존재한다.
 * 레벨 비교로 추측하지 않고 capability 를 묻는다(규칙 A2).
 *
 * 데이터베이스 노드에 준 `edit_content` 레벨("내용 편집")이 바로 그 사람이다 — 판정이 레벨의 뜻을 레벨로 읽는다(6f-1 ·
 * `permissions/database-levels.db.test.ts` ①).
 */
export async function lockSchema(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  expectedVersion?: string,
  /** `false` 면 잠그지 않고 같은 판정만 한다 — 읽기 트랜잭션에서 "고칠 수 있는 사람만 보는 것"(옵션을 쓰는 행 수 · 10n-6)을 물을 때. */
  lock = true,
): Promise<DataSourceRow | PropertyResult<never>> {
  const ds = await tx.queryMaybe<DataSourceRow>(
    `SELECT ds.id, ds.schema_version, ds.owner_database_id AS container_id
       FROM data_source ds
       JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'
      ${lock ? 'FOR UPDATE OF ds' : ''}`,
    [dataSourceId, ctx.workspaceId],
  )
  if (ds === null) return fail('not_found')

  const caps = await effectiveCaps(tx, ctx, ds.container_id)
  // 못 보는 사람에게는 존재를 알리지 않는다.
  if (!can(caps, 'view')) return fail('not_found')
  if (!can(caps, 'edit_structure')) return fail('forbidden')
  // 데이터베이스 잠금은 구조를 막는다(7f-2) — capability 뒤의 게이트다(`permissions/lock.ts`). 양방향 relation 은 대상 쪽 스키마도
  // 이 문으로 잠그므로 대상 데이터베이스의 잠금도 여기서 걸린다.
  if (await isLocked(tx, ds.container_id)) return fail('locked')

  if (expectedVersion !== undefined && expectedVersion !== ds.schema_version) {
    return fail('schema_conflict', ds.schema_version)
  }
  return ds
}

export function isSchemaFailure(v: unknown): v is PropertyResult<never> {
  return typeof v === 'object' && v !== null && 'ok' in v
}

export function isFailure(v: DataSourceRow | PropertyResult<never>): v is PropertyResult<never> {
  return 'ok' in v
}

/**
 * 무엇을 고쳤나 — 웹훅 `data_source.schema_updated` 의 `updated_properties`(API-9 · 정본 ⑬). 속성이 없으면(순서만 바꿨다) 내지 않는다.
 * 행위자는 고친 사람이다.
 */
export type SchemaBump = {
  readonly actor: WebhookActor
  readonly properties: readonly { readonly propertyId: string; readonly action: SchemaAction }[]
}

/** `SchemaBump` 를 짧게 — 한 동작의 속성들. */
export function schemaChange(actor: WebhookActor, action: SchemaAction, ...propertyIds: readonly string[]): SchemaBump {
  return { actor, properties: propertyIds.map((propertyId) => ({ propertyId, action })) }
}

/**
 * 스키마를 고쳤으면 반드시 부른다. 이것이 stale 쓰기 차단의 유일한 축이다 — 그래서 구조가 바뀌었다는 웹훅의 목이기도 하다(API-9 —
 * 무엇을 고쳤는지는 부르는 쪽이 `change` 로 말한다).
 */
export async function bumpSchema(tx: Tx, dataSourceId: string, change: SchemaBump): Promise<string> {
  const row = await tx.queryOne<{ schema_version: string }>(
    `UPDATE data_source SET schema_version = schema_version + 1, updated_at = now()
      WHERE id = $1 RETURNING schema_version`,
    [dataSourceId],
  )
  if (change.properties.length > 0) await emitSchemaChangedIn(tx, change.actor, dataSourceId, change.properties)
  return row.schema_version
}

type PropertyRow = {
  id: string
  name: string
  description: string | null
  type: string
  config: Record<string, unknown> | null
  order_idx: string
}

function toSummary(
  row: PropertyRow,
  optionsOf: ReadonlyMap<string, readonly SelectOption[]>,
  uniqueIdPrefix: string | null,
): PropertySummary {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    // 스키마 ENUM 은 24종이라 MVP 밖 타입이 DB 에 있을 수 있다. 읽기는 관대하게
    // — 모르는 타입 하나가 스키마 조회 전체를 500 으로 만들면 복구할 길이 없다.
    type: isAppPropertyType(row.type) ? row.type : DEFAULT_PROPERTY_TYPE,
    config: row.config ?? {},
    orderKey: row.order_idx,
    ...(hasOptionRegistry(row.type) ? { options: optionsOf.get(row.id) ?? [] } : {}),
    ...(row.type === 'unique_id' ? { prefix: uniqueIdPrefix } : {}),
  }
}

export async function readSchema(tx: Tx, dataSourceId: string): Promise<SchemaSnapshot> {
  const ds = await tx.queryOne<{ schema_version: string; unique_id_prefix: string | null }>(
    `SELECT schema_version, unique_id_prefix FROM data_source WHERE id = $1`,
    [dataSourceId],
  )
  const rows = await tx.query<PropertyRow>(
    `SELECT id, name, description, type, config, order_idx
         FROM property
        WHERE data_source_id = $1 AND deleted_at IS NULL
        ORDER BY order_idx, id`,
    [dataSourceId],
  )
  const optionsOf = await readOptionsOf(tx, rows.filter((r) => hasOptionRegistry(r.type)).map((r) => r.id))
  return {
    dataSourceId,
    schemaVersion: ds.schema_version,
    properties: rows.map((row) => toSummary(row, optionsOf, ds.unique_id_prefix)),
  }
}

export function normalizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  // 개행을 접는다. 컬럼 헤더는 한 줄이고, 개행이 들어가면 표가 들쭉날쭉해진다.
  const name = raw.replace(/\s+/g, ' ').trim()
  if (name.length === 0 || name.length > MAX_PROPERTY_NAME_LENGTH) return null
  return name
}

// ── 조회 ──────────────────────────────────────────────────────────────

export async function getSchema(
  ctx: SessionContext,
  dataSourceId: string,
): Promise<PropertyResult> {
  return withReadTransaction(async (tx) => {
    const ds = await tx.queryMaybe<DataSourceRow>(
      `SELECT ds.id, ds.schema_version, ds.owner_database_id AS container_id
         FROM data_source ds
         JOIN block b ON b.id = ds.owner_database_id
        WHERE ds.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'`,
      [dataSourceId, ctx.workspaceId],
    )
    if (ds === null) return fail('not_found')
    if (!can(await effectiveCaps(tx, ctx, ds.container_id), 'view')) return fail('not_found')

    return { ok: true, value: await readSchema(tx, dataSourceId) } as const
  })
}

/**
 * 이 표의 구조를 고칠 수 있나(10n-49 · HANDOFF §3.2-293) — 고치는 명령이 지나는 문과 같은 판정이다(`lockSchema` 를 잠그지 않고:
 * `edit_structure` + 데이터베이스 잠금). 볼 수 없거나 없는 표도 false. 화면이 미리 끄는 데만 쓴다 — 명령은 저마다 다시 묻는다.
 */
export async function canEditSchema(ctx: SessionContext, dataSourceId: string): Promise<boolean> {
  if (!isUuid(dataSourceId)) return false
  return withReadTransaction(async (tx) => !isSchemaFailure(await lockSchema(tx, ctx, dataSourceId, undefined, false)))
}
