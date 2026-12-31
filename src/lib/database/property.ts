/**
 * 프로퍼티 스키마 관리 — W8-a (F-03-02)
 *
 * 정본: 00-canonical-data-model.md §3.5 (`property`, 불변식 P1~P5)
 *       03-database-core.md F-03-02
 *
 * ──────────────────────────────────────────────────────────────────────
 * 스키마 변경은 셀 쓰기와 다른 무게를 갖는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-03-02: *"스키마는 셀보다 충돌 비용이 크다. 스키마 변경은 **서버 직렬화 +
 * 낙관적 잠금(version)** 권고."*
 *
 * 그래서 모든 변경이 `data_source` 행을 `FOR UPDATE` 로 잠그고 `schema_version`
 * 을 올린다. 두 사람이 동시에 컬럼을 추가해도 순서가 정해지고, 낡은 스키마를
 * 들고 있던 클라이언트의 셀 쓰기는 버전 비교로 막힌다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 삭제는 soft delete 다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-03-02 데이터 모델 함의: *"프로퍼티 삭제는 **soft delete**(`deleted_at`) 로
 * 두어 복원과 undo 를 지원한다."* 셀 값(`page_property_value`)은 **지우지 않는다** —
 * 지우면 복원이 "빈 컬럼을 되살리는 것"이 되어 의미가 없다.
 *
 * 그 결정의 대가가 마이그레이션 0013 의 `[정정]` 이다: 이름 UNIQUE 가 살아있는
 * 행에만 걸려야 지운 이름을 다시 쓸 수 있다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * `title` 은 특별하다
 * ──────────────────────────────────────────────────────────────────────
 *
 * API 문서 명시: *"Every data source has exactly one `title` property. Its type
 * cannot be changed to something else, and no other property can be changed to
 * `title`."*
 *
 * 세 규칙 전부를 여기서 막는다. DB 도 절반을 막지만(`ux_property_one_title` ·
 * `ck_property_title_alive`) 그건 **마지막 방어선**이고, 사용자에게 제약 위반
 * 오류 대신 이유를 말해 주는 것은 이 계층의 일이다.
 *
 * 결과의 타입 · 잠금 · 읽기는 `property-schema.ts`, select 옵션은 `property-options.ts` 다(HC-9).
 */

import { randomBytes, randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { orderKeyBetween, orderKeysBetween } from '../block/order-key.ts'
import { isUuid } from '../ids.ts'
import { entitlement } from '../billing/entitlement.ts'
import {
  DEFAULT_PROPERTY_TYPE,
  STATUS_DEFAULT_OPTIONS,
  STATUS_GROUP_KINDS,
  isAppPropertyType,
  isAutoMetaType,
  isMvpPropertyType,
  type AppPropertyType,
  type AutoMetaType,
  type MvpPropertyType,
  type StatusGroupKind,
} from './property-types.ts'
import { isNumberFormat } from './number-format.ts'
import { storedGaugeChoiceIn, storedResultKindIn } from './derived-shape.ts'
import { parseShowAs } from './gauge.ts'
import {
  bumpSchema,
  fail,
  isFailure,
  isSchemaFailure,
  lockSchema,
  normalizeName,
  readSchema,
  schemaChange,
  type PropertyResult,
} from './property-schema.ts'
import { addPropertyToViews, type PropertyPlace } from './view.ts'
export type { PropertyPlace } from './view.ts'
import { fillUniqueIds } from './unique-id.ts'
import { normalizeUniqueIdPrefix } from './unique-id-format.ts'
import { formulaGraphProblem } from './formula-graph.ts'
import { pruneViewConditions } from './view-prune.ts'
import { MAX_PROPERTY_DESCRIPTION_LENGTH } from './description.ts'

/**
 * data_source 당 프로퍼티 상한.
 *
 * 마스터 문서 §"추가 상수 고정": `프로퍼티 500/DS`. 정본은 `[확인필요]` 로 뒀지만
 * 상한이 없으면 스키마 질의가 한 행에 500열을 그리려 들 때 화면이 먼저 죽는다.
 */
export const MAX_PROPERTIES_PER_DATA_SOURCE = 500

/** `property.id` 길이. nanoid(21, base62) — 정본 C-4. */
export const PROPERTY_ID_LENGTH = 21

export { MAX_PROPERTY_DESCRIPTION_LENGTH }

const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/**
 * `property.id` 를 만든다.
 *
 * `nanoid` 를 의존성으로 넣지 않았다 — 필요한 것이 "base62 21자"뿐이고
 * `node:crypto` 로 열 줄이다. 새 의존성은 라이선스 확인과 공급망 표면을 늘린다
 * (CLAUDE.md 절대 제약 1 의 정신).
 *
 * **모듈로 편향을 피한다.** `randomBytes(21)` 의 각 바이트를 `% 62` 하면 앞쪽
 * 문자가 더 자주 나온다. 62 * 4 = 248 이므로 248 이상인 바이트는 버리고 다시 뽑는다.
 */
export function newPropertyId(): string {
  let out = ''
  while (out.length < PROPERTY_ID_LENGTH) {
    for (const b of randomBytes(PROPERTY_ID_LENGTH)) {
      if (b >= 248) continue
      out += BASE62[b % 62]
      if (out.length === PROPERTY_ID_LENGTH) break
    }
  }
  return out
}

/** 지운 속성 목록의 상한(PR-1) — 최근에 지운 것부터 이만큼. 영구 삭제 · 보존 기한은 이 조각 밖이다. */
export const MAX_DELETED_PROPERTIES_LISTED = 100

/** 지운 속성 한 줄(PR-1 · F-03-02) — 되살리기 목록이 읽는 것. */
export type DeletedPropertySummary = {
  readonly id: string
  readonly name: string
  readonly type: AppPropertyType
  /** 지운 때(ISO 8601). */
  readonly deletedAt: string
}

/**
 * 이 표의 지운 속성(PR-1 · F-03-02) — 최근에 지운 것부터 · 상한 `MAX_DELETED_PROPERTIES_LISTED`.
 *
 * 권한은 지우기 · 되살리기와 **같은 문**이다(`lockSchema` — `edit_structure` + 데이터베이스 잠금 · 잠그지 않고 같은 판정만).
 * 볼 수만 있는 사람은 `forbidden` · 못 보는 사람은 `not_found`.
 */
export async function listDeletedProperties(
  ctx: SessionContext,
  dataSourceId: string,
): Promise<PropertyResult<readonly DeletedPropertySummary[]>> {
  if (!isUuid(dataSourceId)) return fail('not_found')
  return withReadTransaction(async (tx) => {
    const ds = await lockSchema(tx, ctx, dataSourceId, undefined, false)
    if (isFailure(ds)) return ds
    const rows = await tx.query<{ id: string; name: string; type: string; deleted_at: Date | string }>(
      `SELECT id, name, type, deleted_at
         FROM property
        WHERE data_source_id = $1 AND deleted_at IS NOT NULL
        ORDER BY deleted_at DESC, id
        LIMIT $2`,
      [dataSourceId, MAX_DELETED_PROPERTIES_LISTED],
    )
    return {
      ok: true,
      value: rows.map((r) => ({
        id: r.id,
        name: r.name,
        type: isAppPropertyType(r.type) ? r.type : DEFAULT_PROPERTY_TYPE,
        deletedAt: new Date(r.deleted_at).toISOString(),
      })),
    } as const
  })
}

// ── 추가 ──────────────────────────────────────────────────────────────

export type AddPropertyInput = {
  readonly name: string
  /**
   * 셀 타입 · 고유 ID · 버튼. relation · rollup 은 그 모듈의 명령으로 만든다(config 가 다른 프로퍼티를 가리킨다). 버튼은 automation 이
   * 함께 생긴다(액션 0개 — `automation/button-property.ts` 가 고친다 · 정본 §3.10 [보강] 자동화 엔진 · 버튼 속성 ②).
   */
  readonly type?: MvpPropertyType | AutoMetaType | 'unique_id' | 'button' | 'verification'
  readonly description?: string
  readonly config?: Record<string, unknown>
  /** 고유 ID 의 접두사(`normalizeUniqueIdPrefix` 가 다듬는다). 다른 타입에 주면 `invalid_config`. */
  readonly prefix?: unknown
  /** 이 뷰에서 설 자리(HM-1) — 다른 뷰에는 맨 뒤. */
  readonly place?: PropertyPlace
  /** 주면 낙관적 잠금이 된다. */
  readonly expectedVersion?: string
}

/**
 * 프로퍼티를 추가한다. **맨 뒤**에 붙는다(표 우측 끝 `+` 의 위치 그대로).
 */
export async function addProperty(
  ctx: SessionContext,
  dataSourceId: string,
  input: AddPropertyInput,
): Promise<PropertyResult> {
  return withCommandTransaction((tx) => addPropertyIn(tx, ctx, dataSourceId, input))
}

/**
 * 같은 일을 **주어진 트랜잭션 안에서** 한다 — 공개 API 의 구조 쓰기(API-4b · `api/schema-writes.ts`)가 한 요청의 속성 변경을 한
 * 트랜잭션에 묶는다(하나라도 거부되면 아무것도 바뀌지 않는다 — 부르는 쪽이 `withCommandTransaction` 이다). 아래의 `…In` 이 모두 같은 까닭이다.
 */
export async function addPropertyIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  input: AddPropertyInput,
): Promise<PropertyResult> {
  const name = normalizeName(input.name)
  if (name === null) return fail('invalid_name')

  const type = input.type ?? DEFAULT_PROPERTY_TYPE
  // ★ `title` 을 추가로 만들 수 없다. data_source 를 만들 때 하나가 생기고
  //   그것이 전부다(불변식 P1). DB 도 막지만 이유를 말해 주는 쪽이 낫다.
  if (type === 'title') return fail('title_immutable')
  if (!isMvpPropertyType(type) && !isAutoMetaType(type) && type !== 'unique_id' && type !== 'button' && type !== 'verification') return fail('unsupported_type')
  // 고유 ID 의 설정은 접두사 하나다(data source 에 저장한다 — 정본 ⑦). config 로 받지 않는다. 버튼의 설정은 automation 의 액션이다.
  if ((type === 'unique_id' || type === 'button' || type === 'verification' || isAutoMetaType(type)) && input.config !== undefined) return fail('invalid_config')
  if (type === 'number' && input.config !== undefined && !isValidNumberConfig(input.config)) return fail('invalid_config')
  if (type !== 'unique_id' && input.prefix !== undefined) return fail('invalid_config')
  const prefix = input.prefix === undefined ? null : normalizeUniqueIdPrefix(input.prefix)
  if (prefix !== null && !prefix.ok) return fail('invalid_config')

  if (
    input.description !== undefined &&
    (typeof input.description !== 'string' ||
      input.description.length > MAX_PROPERTY_DESCRIPTION_LENGTH)
  ) {
    return fail('invalid_name')
  }

  const ds = await lockSchema(tx, ctx, dataSourceId, input.expectedVersion)
  if (isFailure(ds)) return ds
  // U1 — DB 의 부분 UNIQUE 도 막지만 그쪽은 23505 를 던질 뿐이다. 이유를 말한다.
  if (type === 'unique_id' && (await hasLiveUniqueId(tx, dataSourceId))) return fail('unique_id_exists')

  // 검증 속성(VF-1) — 플랜 · 표에 하나 · 소유자 사람 속성을 같은 트랜잭션에서 잇는다(config 는 받지 않고 여기서 만든다).
  let verificationConfig: Record<string, unknown> | null = null
  if (type === 'verification') {
    if (!(await entitlement(ctx.workspaceId, 'database.verification', tx))) return fail('plan_required')
    if (await hasLiveVerification(tx, dataSourceId)) return fail('verification_exists')
    const owner = await ensureVerificationOwner(tx, dataSourceId)
    if (typeof owner !== 'string') return owner
    verificationConfig = { owner_property_id: owner }
  }

  const inserted = await insertPropertyIn(tx, dataSourceId, {
    name,
    type,
    description: input.description ?? null,
    // status 의 config 는 받지 않는다 — 기본 옵션 id 는 아래에서 만든 옵션에서 나온다.
    config: verificationConfig ?? (type === 'status' ? {} : (input.config ?? {})),
    ...(input.place === undefined ? {} : { place: input.place }),
  })
  if (isSchemaFailure(inserted)) return inserted
  if (type === 'status') await seedStatus(tx, inserted)
  // 버튼 — 속성마다 automation 하나(액션 0개). 실행 주체 판정이 아니라 기록이다 — 버튼은 누르는 사람으로 실행한다(정본 ③).
  if (type === 'button') {
    await tx.query(
      `INSERT INTO automation (id, workspace_id, kind, host_property_id, created_by) VALUES ($1, $2, 'button_property', $3, $4)`,
      [randomUUID(), ctx.workspaceId, inserted, ctx.userId],
    )
  }
  if (type === 'unique_id') {
    // 접두사를 안 보냈으면 그대로 둔다 — 지웠다 다시 더한 ID 프로퍼티가 옛 접두사를 되찾는다(번호와 같은 규칙 · 정본 ⑤).
    if (prefix !== null && prefix.ok) await setUniqueIdPrefix(tx, dataSourceId, prefix.prefix)
    await fillUniqueIds(tx, dataSourceId)
  }

  await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'created', inserted))
  return { ok: true, value: await readSchema(tx, dataSourceId) } as const
}

/** 이 표에 살아 있는 검증 속성이 있는가(VF-1 ②). */
async function hasLiveVerification(tx: Tx, dataSourceId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM property WHERE data_source_id = $1 AND type = 'verification' AND deleted_at IS NULL`,
    [dataSourceId],
  )
  return row !== null
}

/** 검증 속성의 소유자 — 이미 "소유자" 라는 살아 있는 사람 속성이 있으면 그것, 없으면 만든다(VF-1 ② · 03 "Owner 자동 동반 생성"). */
export async function ensureVerificationOwner(tx: Tx, dataSourceId: string): Promise<string | PropertyResult<never>> {
  const found = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM property WHERE data_source_id = $1 AND name = '소유자' AND type = 'people' AND deleted_at IS NULL`,
    [dataSourceId],
  )
  if (found !== null) return found.id
  return insertPropertyIn(tx, dataSourceId, { name: '소유자', type: 'people', description: null, config: {} })
}

/** 이 표에 살아 있는 ID 프로퍼티가 있는가(불변식 U1). */
async function hasLiveUniqueId(tx: Tx, dataSourceId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM property WHERE data_source_id = $1 AND type = 'unique_id' AND deleted_at IS NULL`,
    [dataSourceId],
  )
  return row !== null
}

async function setUniqueIdPrefix(tx: Tx, dataSourceId: string, prefix: string | null): Promise<void> {
  await tx.query(`UPDATE data_source SET unique_id_prefix = $2, updated_at = now() WHERE id = $1`, [dataSourceId, prefix])
}

/**
 * 프로퍼티 행 하나를 **맨 뒤에** 넣는다 — 이름 중복 · 상한 검사 · 뷰 시딩까지. 잠금과 버전 올리기는 호출자의 일이다.
 *
 * `relation.ts` 가 함께 쓴다: 양방향 relation 은 프로퍼티 **둘**을(때로는 서로 다른 data_source 에) 한 트랜잭션에서
 * 만들고 서로의 id 를 config 에 적는다 — 그래서 id 를 미리 받아 둘 수 있다.
 */
export async function insertPropertyIn(
  tx: Tx,
  dataSourceId: string,
  input: {
    readonly id?: string
    /** 이미 `normalizeName` 을 지난 이름. */
    readonly name: string
    readonly type: AppPropertyType
    readonly description: string | null
    readonly config: Record<string, unknown>
    /** 한 뷰에서 설 자리(HM-1) — 없으면 모든 뷰의 맨 뒤. */
    readonly place?: PropertyPlace
  },
): Promise<string | PropertyResult<never>> {
  const slot = await checkPropertySlots(tx, dataSourceId, [input.name])
  if (slot !== null) return slot

  const last = await tx.queryMaybe<{ order_idx: string }>(
    `SELECT order_idx FROM property
      WHERE data_source_id = $1 AND deleted_at IS NULL
      ORDER BY order_idx DESC LIMIT 1`,
    [dataSourceId],
  )

  const propertyId = input.id ?? newPropertyId()
  await tx.query(
    `INSERT INTO property (id, data_source_id, name, description, type, config, order_idx,
                           created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5::property_type, $6::jsonb, $7, now(), now())`,
    [
      propertyId,
      dataSourceId,
      input.name,
      input.description,
      input.type,
      JSON.stringify(input.config),
      orderKeyBetween(last?.order_idx ?? null, null),
    ],
  )

  // ★ 새 컬럼은 이 data_source 의 **모든 뷰**에 나타나야 한다.
  //   `view_property.visible` 기본값이 `false` 이고 행이 없으면 조인에서
  //   빠지므로, 시딩하지 않으면 "컬럼을 추가했는데 표에 없다" 가 된다.
  await addPropertyToViews(tx, dataSourceId, propertyId, input.place)
  return propertyId
}

/**
 * 이 이름들로 프로퍼티를 더 만들 수 있는가 — 이름 중복(있는 것과 · 서로) · 상한. 만들 수 있으면 null.
 *
 * ★ **쓰기 전에 전부 검사한다.** 프로퍼티를 여럿 만드는 명령(양방향 relation)이 첫 프로퍼티를 넣은 뒤에 역방향의 이름이
 *   겹친다는 것을 알면 안 된다 — 이것으로 먼저 전부 묻는다. 거부를 돌려주면 롤백되는 안전망(`withCommandTransaction` ·
 *   HANDOFF §3.3-158)이 있지만 검사를 앞에 두는 것이 먼저다.
 */
export async function checkPropertySlots(
  tx: Tx,
  dataSourceId: string,
  names: readonly string[],
): Promise<PropertyResult<never> | null> {
  if (new Set(names).size !== names.length) return fail('duplicate_name')
  const counts = await tx.queryOne<{ n: string; dup: string }>(
    `SELECT count(*) AS n,
            count(*) FILTER (WHERE name = ANY($2::text[])) AS dup
       FROM property
      WHERE data_source_id = $1 AND deleted_at IS NULL`,
    [dataSourceId, names],
  )
  // F-03-02: 노션 UI 는 동명을 허용하는 것으로 보이지만 *"formula 의
  // `prop("이름")` 해석이 모호해지므로 클론에서는 **금지 권고**"* 다.
  // DB 의 부분 UNIQUE 도 막지만 그쪽은 23505 를 던질 뿐이다.
  if (Number(counts.dup) > 0) return fail('duplicate_name')
  if (Number(counts.n) + names.length > MAX_PROPERTIES_PER_DATA_SOURCE) return fail('too_many_properties')
  return null
}

/** 이름을 검사하고 정리한다(`relation.ts` 가 같은 규칙을 쓴다). 틀리면 null. */
export function normalizePropertyName(raw: unknown): string | null {
  return normalizeName(raw)
}

// ── 수정 ──────────────────────────────────────────────────────────────

export type UpdatePropertyInput = {
  readonly name?: string
  readonly description?: string | null
  readonly config?: Record<string, unknown>
  /** 고유 ID 의 접두사(2a-1). `null` · 빈 문자열이면 지운다. ID 프로퍼티가 아니면 `invalid_config`. */
  readonly prefix?: unknown
  /**
   * status 의 기본 옵션(10n-21 · 정본 [보강] 옵션 고치기 · 지우기 ⑨) — 그 속성의 옵션 id 또는 null. status 가 아니거나 `config` 와
   * 함께 보내면 `invalid_config`. 라우트가 config 를 통째로 열지 않고 이것만 연다(다른 타입의 config 는 검사하지 않는다).
   */
  readonly defaultOptionId?: unknown
  /**
   * 결과가 수인 속성의 표시 형식(NF-1 · DF-2 · 정본 [보강 DF-2]) — `NUMBER_FORMATS` 의 하나, 롤업만 `null`(물려받기). 결과가 수가 아니거나
   * 모르는 이름이거나 `config` 와 함께 보내면 `invalid_config`. config 를 통째로 열지 않고 이것만 연다(다른 칸은 남는다).
   */
  readonly numberFormat?: unknown
  /**
   * 막대 · 고리 설정(NG-1 · 정본 [보강 NG-1]) — `{type, divide_by, color, show_number}` 를 통째로 받거나 `null`("숫자"). 받을 수 없는 속성
   * (`gaugeChoice`)이거나 값이 틀리거나 `config` 와 함께 보내면 `invalid_config`. 모르는 키는 버린다.
   */
  readonly showAs?: unknown
  readonly expectedVersion?: string
}

/**
 * 이름 · 설명 · config · (고유 ID 의) 접두사를 고친다.
 *
 * **타입은 고칠 수 없다.** 타입 변환은 F-03-14(변환 매트릭스 + 손실 경고)이고
 * 모든 셀을 다시 쓰는 작업이라 이 함수의 일이 아니다. 여기서 `type` 을 받으면
 * "이름만 바꾸려다 데이터를 잃는" 경로가 생긴다.
 *
 * 불변식 P2: `id` 는 바뀌지 않는다. 그래서 이름을 바꿔도 formula/rollup 참조와
 * 셀 값이 그대로 살아 있다.
 */
export async function updateProperty(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  input: UpdatePropertyInput,
): Promise<PropertyResult> {
  return withCommandTransaction((tx) => updatePropertyIn(tx, ctx, dataSourceId, propertyId, input))
}

/** 같은 일을 주어진 트랜잭션 안에서(`addPropertyIn` 과 같은 까닭 — 공개 API 의 구조 쓰기). */
export async function updatePropertyIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  input: UpdatePropertyInput,
): Promise<PropertyResult> {
  const name = input.name === undefined ? undefined : normalizeName(input.name)
  if (input.name !== undefined && name === null) return fail('invalid_name')
  if (
    input.description !== undefined &&
    input.description !== null &&
    (typeof input.description !== 'string' ||
      input.description.length > MAX_PROPERTY_DESCRIPTION_LENGTH)
  ) {
    return fail('invalid_name')
  }
  const prefix = input.prefix === undefined ? null : normalizeUniqueIdPrefix(input.prefix)
  if (prefix !== null && !prefix.ok) return fail('invalid_config')

  const ds = await lockSchema(tx, ctx, dataSourceId, input.expectedVersion)
  if (isFailure(ds)) return ds

  const target = await tx.queryMaybe<{ type: string; config: Record<string, unknown> | null }>(
    `SELECT type, config FROM property
      WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
    [propertyId, dataSourceId],
  )
  if (target === null) return fail('not_found')

  // 접두사는 ID 프로퍼티의 설정이다 — 저장은 data source 다(정본 ⑦). 다른 프로퍼티로 보내면 어느 칸의 설정인지 모호하다.
  if (prefix !== null && target.type !== 'unique_id') return fail('invalid_config')

  // relation · rollup 의 config 는 불변식이 걸린 설정이다(대상 표 · 짝 · 함수와 대상 타입). 통째로 덮어쓰는 이 길로는
  // 받지 않는다 — 그 모듈의 명령(`relation.ts` · `rollup.ts`)이 검사하며 쓴다.
  if (input.config !== undefined && !isMvpPropertyType(target.type)) return fail('invalid_config')

  if (target.type === 'status' && input.config !== undefined) {
    if (!(await isValidStatusConfig(tx, propertyId, input.config))) return fail('invalid_config')
  }
  // 기본 옵션(10n-21) — status 만 · 같은 칸을 두 길(config 와 이것)로 함께 쓰지 않는다
  if (input.defaultOptionId !== undefined) {
    if (target.type !== 'status' || input.config !== undefined) return fail('invalid_config')
    if (!(await isValidStatusConfig(tx, propertyId, { default_option_id: input.defaultOptionId }))) return fail('invalid_config')
  }
  // 숫자 표시 형식(NF-1 · DF-2) — 결과가 수인 속성(숫자 · 수식 · 롤업)만 · 아는 이름만. config 를 통째로 받는 길에 실린 형식도 같은 검사를
  // 지난다(DB 의 CHECK 0214 가 최종선). `null` 은 롤업만 — "대상 속성과 같게"
  if (input.numberFormat !== undefined) {
    const inherits = input.numberFormat === null && target.type === 'rollup'
    if (input.config !== undefined || !(inherits || isNumberFormat(input.numberFormat))) return fail('invalid_config')
    if ((await storedResultKindIn(tx, target.type, target.config)) !== 'number') return fail('invalid_config')
  }
  if (target.type === 'number' && input.config !== undefined && !isValidNumberConfig(input.config)) return fail('invalid_config')
  // status 의 config 는 기본 옵션 하나다(`isValidStatusConfig`) — 통째로 갈아 끼워도 잃는 키가 없다
  let config = input.defaultOptionId !== undefined ? { default_option_id: input.defaultOptionId } : input.config
  if (input.numberFormat !== undefined) {
    // `number` 는 없는 것과 같다 — 키를 지운다. 롤업만은 `number` 도 적는다("물려받지 않고 맨 수로") · 지우는 것은 `null`(물려받기)
    const { format: _previous, ...rest } = target.config ?? {}
    void _previous
    const clears = input.numberFormat === null || (input.numberFormat === 'number' && target.type !== 'rollup')
    config = clears ? rest : { ...rest, format: input.numberFormat }
  }
  // 막대 · 고리(NG-1) — 형식을 함께 바꾸면 바꾼 뒤의 설정으로 판단한다(퍼센트의 기본 나눌 값)
  if (input.showAs !== undefined) {
    if (input.config !== undefined) return fail('invalid_config')
    const { show_as: _previous, ...rest } = config ?? target.config ?? {}
    void _previous
    if (input.showAs === null) {
      if (target.type !== 'number' && target.type !== 'formula' && target.type !== 'rollup') return fail('invalid_config')
      config = rest
    } else {
      const choice = await storedGaugeChoiceIn(tx, target.type, rest)
      const showAs = choice === null ? null : parseShowAs(input.showAs, choice.defaultDivideBy)
      if (choice === null || showAs === null) return fail('invalid_config')
      config = { ...rest, show_as: choice.fixedDivide ? { ...showAs, divide_by: 1 } : showAs }
    }
  }
  // config 를 통째로 받는 길(숫자 속성)은 게이지 설정을 넣거나 지우지 않는다 — 있던 것을 그대로 둔다
  if (input.config !== undefined && target.config?.show_as !== undefined) config = { ...input.config, show_as: target.config.show_as }

  if (name !== undefined) {
    const dup = await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM property
        WHERE data_source_id = $1 AND name = $2 AND id <> $3 AND deleted_at IS NULL`,
      [dataSourceId, name, propertyId],
    )
    if (dup !== null) return fail('duplicate_name')
  }

  // 검사를 다 지난 뒤에 쓴다 — 접두사는 data source 의 칸이다.
  if (prefix !== null && prefix.ok) await setUniqueIdPrefix(tx, dataSourceId, prefix.prefix)
  await tx.query(
    `UPDATE property
        SET name = coalesce($3, name),
            -- description 은 null 로 **지울 수 있어야** 하므로 coalesce 로
            -- 접으면 안 된다. "안 보냈다"와 "비워라"를 구분한다.
            description = CASE WHEN $4::boolean THEN $5 ELSE description END,
            -- AI 자동 채우기의 설정(ai_autofill)은 이 길로 넣거나 지우지 않는다 — 켠 사람 · 트리거의 닻은 setAutofill 만 맞춘다(AF-2)
            config = CASE WHEN $6::jsonb IS NULL THEN config
                          ELSE ($6::jsonb - 'ai_autofill')
                               || CASE WHEN config ? 'ai_autofill' THEN jsonb_build_object('ai_autofill', config -> 'ai_autofill') ELSE '{}'::jsonb END
                     END,
            updated_at = now()
      WHERE id = $1 AND data_source_id = $2`,
    [
      propertyId,
      dataSourceId,
      name ?? null,
      input.description !== undefined,
      input.description ?? null,
      config === undefined ? null : JSON.stringify(config),
    ],
  )

  await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated', propertyId))
  return { ok: true, value: await readSchema(tx, dataSourceId) } as const
}

// ── 순서 ──────────────────────────────────────────────────────────────

/**
 * 프로퍼티를 `beforeId` 앞으로 옮긴다. `beforeId` 가 null 이면 맨 뒤로.
 *
 * fractional index 를 쓰므로 **옮기는 행 하나만** 쓴다. 정수 position 이면
 * 한 칸 옮길 때마다 뒤의 전부를 다시 써야 하고, 500개 컬럼에서 그것은 매번
 * 500행 UPDATE 다.
 *
 * 시험용 — 지금은 스키마 순서를 바꾸는 화면 · 라우트가 없어 검사만 부른다(뷰마다의 컬럼 순서는 `moveViewColumn` · 다른 축이다).
 */
export async function moveProperty(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  beforeId: string | null,
  expectedVersion?: string,
): Promise<PropertyResult> {
  return withCommandTransaction(async (tx) => {
    const ds = await lockSchema(tx, ctx, dataSourceId, expectedVersion)
    if (isFailure(ds)) return ds

    const rows = await tx.query<{ id: string; order_idx: string }>(
      `SELECT id, order_idx FROM property
        WHERE data_source_id = $1 AND deleted_at IS NULL
        ORDER BY order_idx, id`,
      [dataSourceId],
    )
    const moving = rows.find((r) => r.id === propertyId)
    if (moving === undefined) return fail('not_found')
    if (beforeId !== null && !rows.some((r) => r.id === beforeId)) return fail('not_found')

    // ★ 자기 앞으로 옮기기는 **아무 일도 아니다.** 아래에서 자신을 목록에서
    //   빼기 때문에 `findIndex` 가 -1 을 돌려주고, 그러면 경계가 둘 다 null 이
    //   되어 **맨 앞으로 날아간다.** 실제로 그 버그를 테스트가 잡았다.
    //
    //   `schema_version` 도 올리지 않는다 — 바뀐 게 없으면 올리지 않는 것이
    //   프로젝터와 같은 규칙이고(X-6), 올리면 남의 낙관적 잠금을 헛되게 깨뜨린다.
    if (beforeId === propertyId) {
      return { ok: true, value: await readSchema(tx, dataSourceId) } as const
    }

    // 옮기는 자신을 뺀 목록에서 자리를 찾는다. 빼지 않으면 "자기 앞으로
    // 옮기기"가 자기 자신을 경계로 써서 키가 제자리에 머문다.
    const others = rows.filter((r) => r.id !== propertyId)
    const at = beforeId === null ? others.length : others.findIndex((r) => r.id === beforeId)
    const prev = at > 0 ? (others[at - 1]?.order_idx ?? null) : null
    const next = at < others.length ? (others[at]?.order_idx ?? null) : null

    await tx.query(`UPDATE property SET order_idx = $3, updated_at = now() WHERE id = $1 AND data_source_id = $2`, [
      propertyId,
      dataSourceId,
      orderKeyBetween(prev, next),
    ])

    // 순서만 바꿨다 — 노션의 구조 변경이 아니다(웹훅을 내지 않는다)
    await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'updated'))
    return { ok: true, value: await readSchema(tx, dataSourceId) } as const
  })
}

// ── 삭제 · 복원 ───────────────────────────────────────────────────────

/**
 * 프로퍼티를 지운다 — **soft delete** 다.
 *
 * 셀 값(`page_property_value`)은 **건드리지 않는다.** 지우면 복원이 빈 컬럼을
 * 되살리는 것이 되어 F-03-02 가 요구한 "복원과 undo"가 성립하지 않는다.
 * 화면에서 사라지는 것은 스키마 조회가 `deleted_at IS NULL` 로 거르기 때문이다.
 */
export async function deleteProperty(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  expectedVersion?: string,
): Promise<PropertyResult> {
  return withCommandTransaction((tx) => deletePropertyIn(tx, ctx, dataSourceId, propertyId, expectedVersion))
}

/** 같은 일을 주어진 트랜잭션 안에서(`addPropertyIn` 과 같은 까닭 — 공개 API 의 구조 쓰기). */
export async function deletePropertyIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  expectedVersion?: string,
): Promise<PropertyResult> {
  const ds = await lockSchema(tx, ctx, dataSourceId, expectedVersion)
  if (isFailure(ds)) return ds

  const target = await tx.queryMaybe<{ name: string; type: string; config: Record<string, unknown> | null }>(
    `SELECT name, type, config FROM property
      WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
    [propertyId, dataSourceId],
  )
  if (target === null) return fail('not_found')
  // 하위 항목 짝의 한쪽만 지우면 짝이 깨진다(2b-1) — 지우는 길은 "하위 항목 끄기"다(`sub-items.ts`).
  if (target.type === 'relation' && target.config !== null && ('sub_items' in target.config || 'dependencies' in target.config)) {
    return fail('managed_property')
  }
  // API 문서 명시: title 은 삭제할 수 없다. DB 의 `ck_property_title_alive` 도
  // 막지만 그쪽은 CHECK 위반을 던질 뿐이라 이유가 화면에 닿지 않는다.
  if (target.type === 'title') return fail('title_immutable')
  // 검증 속성이 가리키는 소유자 속성은 지우지 못한다(VF-1 ②) — 검증 속성을 먼저 지운다. 검증 속성 자신은 지울 수 있다.
  if (
    await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM property
        WHERE data_source_id = $1 AND type = 'verification' AND deleted_at IS NULL AND config ->> 'owner_property_id' = $2`,
      [dataSourceId, propertyId],
    )
  ) {
    return fail('owner_linked')
  }

  await tx.query(
    `UPDATE property SET deleted_at = now(), updated_at = now()
      WHERE id = $1 AND data_source_id = $2`,
    [propertyId, dataSourceId],
  )
  // 이 속성을 가리키는 필터 · 정렬 조건만 뺀다 — 공유 층 · 모든 사람의 개인 층 · 알림(RT-3 · F-05-16 · `view-prune.ts`)
  const own = (leaf: { readonly property_id: string }) => leaf.property_id === propertyId
  await pruneViewConditions(tx, ctx, {
    dataSourceId,
    propertyId,
    propertyName: target.name,
    reason: 'property_deleted',
    drop: { leaf: own, sort: own },
  })

  await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'deleted', propertyId))
  return { ok: true, value: await readSchema(tx, dataSourceId) } as const
}

/**
 * 지운 프로퍼티를 되살린다. 셀 값이 그대로 돌아온다.
 *
 * 그 사이에 같은 이름의 프로퍼티가 생겼으면 `duplicate_name` 이다 — 이름을
 * 자동으로 바꿔 주지 않는다. 사용자가 의도하지 않은 이름이 생기는 것보다
 * 거부하고 묻는 편이 낫다.
 */
export async function restoreProperty(
  ctx: SessionContext,
  dataSourceId: string,
  propertyId: string,
  expectedVersion?: string,
): Promise<PropertyResult> {
  return withCommandTransaction(async (tx) => {
    const ds = await lockSchema(tx, ctx, dataSourceId, expectedVersion)
    if (isFailure(ds)) return ds

    const target = await tx.queryMaybe<{ name: string; type: string }>(
      `SELECT name, type FROM property
        WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NOT NULL`,
      [propertyId, dataSourceId],
    )
    if (target === null) return fail('not_found')
    // U1 — 지운 사이에 새 ID 프로퍼티를 더했으면 되살릴 수 없다(번호는 이미 그쪽이 보여 준다).
    if (target.type === 'unique_id' && (await hasLiveUniqueId(tx, dataSourceId))) return fail('unique_id_exists')
    // 검증 속성도 하나뿐이다(VF-1 ②). 소유자 속성이 그사이 지워졌으면 다시 잇는다(지운 동안은 소유자를 지울 수 있었다).
    if (target.type === 'verification') {
      if (await hasLiveVerification(tx, dataSourceId)) return fail('verification_exists')
      const cfg = await tx.queryOne<{ config: { owner_property_id?: string } }>(`SELECT config FROM property WHERE id = $1`, [propertyId])
      const live = await tx.queryMaybe<{ one: number }>(
        `SELECT 1 AS one FROM property WHERE id = $2 AND data_source_id = $1 AND type = 'people' AND deleted_at IS NULL`,
        [dataSourceId, cfg.config.owner_property_id ?? ''],
      )
      if (live === null) {
        const owner = await ensureVerificationOwner(tx, dataSourceId)
        if (typeof owner !== 'string') return owner
        await tx.query(`UPDATE property SET config = $2::jsonb WHERE id = $1`, [propertyId, JSON.stringify({ owner_property_id: owner })])
      }
    }

    const dup = await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM property
        WHERE data_source_id = $1 AND name = $2 AND deleted_at IS NULL`,
      [dataSourceId, target.name],
    )
    if (dup !== null) return fail('duplicate_name')

    // 맨 뒤로 되살린다. 원래 자리의 `order_idx` 가 그 사이 다른 프로퍼티에게
    // 점유됐을 수 있고, 충돌하면 `UNIQUE` 가 아니라 **순서가 조용히 뒤섞인다**.
    const last = await tx.queryMaybe<{ order_idx: string }>(
      `SELECT order_idx FROM property
        WHERE data_source_id = $1 AND deleted_at IS NULL
        ORDER BY order_idx DESC LIMIT 1`,
      [dataSourceId],
    )
    await tx.query(
      `UPDATE property SET deleted_at = NULL, order_idx = $3, updated_at = now()
        WHERE id = $1 AND data_source_id = $2`,
      [propertyId, dataSourceId, orderKeyBetween(last?.order_idx ?? null, null)],
    )

    // 뷰에도 다시 넣는다. 지우는 동안 `view_property` 행은 남아 있었지만
    // (폭·숬서 설정이 돌아오라고 그러다) 그 사이 만들어진 뷰에는 행이 없다.
    await addPropertyToViews(tx, dataSourceId, propertyId)
    // 지운 동안 만든 행은 번호가 없다(ID 프로퍼티가 살아 있을 때만 준다) — 되살리면서 채운다(정본 ③ · ⑤).
    if (target.type === 'unique_id') await fillUniqueIds(tx, dataSourceId)
    // 수식을 되살리면 그래프에 노드가 돌아온다 — 지운 동안 다른 수식이 이것을 거쳐 돌아오는 길을 만들었을 수 있다(2i-2 · `formula-graph.ts`).
    // 되살린 뒤의 그래프로 보고, 고리 · 깊이 초과면 되살리지 않는다(명령 거부 = 롤백).
    if (target.type === 'formula') {
      const bad = await formulaGraphProblem(tx, dataSourceId)
      if (bad !== null) return fail(bad)
    }

    // 되살린 속성은 받는 쪽에게 다시 생긴 것이다
    await bumpSchema(tx, dataSourceId, schemaChange(ctx, 'created', propertyId))
    return { ok: true, value: await readSchema(tx, dataSourceId) } as const
  })
}

// ── status ────────────────────────────────────────────────────────────

/**
 * status 프로퍼티의 세 그룹과 기본 옵션 셋을 만들고 첫 옵션을 **기본 옵션**으로 건다 (F-03-05 시나리오 1).
 *
 * 프로퍼티 행이 먼저 있어야 한다 — 그룹 · 옵션이 그것을 FK 로 가리키고, 0023 의 트리거가 그 타입을 읽는다.
 *
 * **기본 옵션은 새 행의 초깃값일 뿐이다**(HANDOFF §3.2-29). F-03-05 는 *"기본 옵션이 있는 동안 셀을 비울 수
 * 없다"* 까지 적었지만(2차 출처) 그 불변식은 이미 있는 행에서 성립하지 않는다 — status 컬럼을 나중에 더하면 기존
 * 행은 값이 없다. 전부 채우려면 스키마 잠금 안에서 행 수만큼 셀을 쓰고 모든 행의 `version` 을 올려야 한다(남의
 * 낙관적 잠금을 전부 깬다). 반만 지키는 불변식을 두지 않았다.
 */
async function seedStatus(tx: Tx, propertyId: string): Promise<void> {
  const groupIds = new Map<StatusGroupKind, string>()
  for (const kind of STATUS_GROUP_KINDS) {
    const id = randomUUID()
    groupIds.set(kind, id)
    await tx.query(
      `INSERT INTO status_group (id, property_id, kind) VALUES ($1, $2, $3::status_group_kind)`,
      [id, propertyId, kind],
    )
  }

  const keys = orderKeysBetween(null, null, STATUS_DEFAULT_OPTIONS.length)
  let defaultOptionId: string | null = null
  for (const [i, option] of STATUS_DEFAULT_OPTIONS.entries()) {
    const id = randomUUID()
    defaultOptionId ??= id
    await tx.query(
      `INSERT INTO select_option (id, property_id, name, color, group_id, order_idx)
       VALUES ($1, $2, $3, $4::option_color, $5, $6)`,
      [id, propertyId, option.name, option.color, groupIds.get(option.group), keys[i]],
    )
  }
  await tx.query(`UPDATE property SET config = $2::jsonb WHERE id = $1`, [
    propertyId,
    JSON.stringify({ default_option_id: defaultOptionId }),
  ])
}

/** 숫자의 config 에 형식이 실리면 아는 이름이어야 한다(NF-1). */
// 게이지 설정(`show_as` · NG-1)은 이 길로 받지 않는다 — `showAs` 하나가 검사하며 쓴다
const isValidNumberConfig = (config: Record<string, unknown>): boolean =>
  !('show_as' in config) && (!('format' in config) || isNumberFormat(config.format))

/** status 의 config 는 `default_option_id`(이 프로퍼티의 옵션 id 또는 null) 하나다. 모르는 키는 거부한다. */
async function isValidStatusConfig(tx: Tx, propertyId: string, config: Record<string, unknown>): Promise<boolean> {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) return false
  if (Object.keys(config).some((key) => key !== 'default_option_id')) return false
  const id = config.default_option_id
  if (id === undefined || id === null) return true
  if (typeof id !== 'string' || !isUuid(id)) return false
  const found = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM select_option WHERE id = $1 AND property_id = $2`,
    [id, propertyId],
  )
  return found !== null
}
