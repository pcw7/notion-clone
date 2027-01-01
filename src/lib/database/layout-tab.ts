/**
 * 관련 데이터베이스 탭 — LT-1 (F-16-08 · F-16-06)
 *
 * 정본: 00-canonical-data-model.md §3.6 `view`(VW1 · VW2) · `layout_tab` · [보강 LT-1]
 *       16-item-layout.md F-16-06(구조는 파생) · F-16-08(탭 = 저장된 linked view + `current_page` 필터) · F-16-12(전체 교체 · 낙관적 잠금)
 *
 * 이 파일이 `kind='linked_view'` 탭과 그 뷰(`owner_kind='layout_tab'`)를 쓰는 **유일한 곳**이다.
 *
 *   · **양방향 relation 만 탭이 된다** — 이 소스의 relation 속성 P 가 대상 소스 T 를 가리키고 `synced_property_id`(T 쪽 짝 Q)가 서로를
 *     가리켜야 한다(`relation_not_two_way`). 탭 뷰의 자동 조건은 **T 의 Q 에 대한 보통 relation 조건**(`contains` + `current_page` 노드)이라
 *     필터 평가기는 새 노드 하나만 더한다(16 R3 — 두 벌로 만들지 않는다)
 *   · **자동 조건은 지우지 못한다** — 뷰의 저장된 필터는 늘 `AND(자동 조건, …사용자 조건)` 이고, 사용자는 **자기 조건만** 보낸다(`filter`).
 *     그래서 지울 입력 자체가 없다. 읽을 때도 지금의 Q 로 자동 조건을 다시 앞에 붙인다(속성 삭제의 조건 정리 · 손으로 고친 행에도 닫혀 있다)
 *   · 탭 정의 · 탭 뷰 · `page_layout`(lazy)은 **한 트랜잭션**이다. 낙관적 잠금은 기존 레이아웃과 **같은 장치**(`page_layout.version` ·
 *     `openForWrite`)이고 권한도 같다(`edit_structure` · 잠기면 `locked`)
 *   · **그릴 때는 보는 사람 기준**이다(16 의 핵심 경고) — 목록은 보는 사람마다 다시 판정해 대상 T 를 볼 수 없으면 탭을 **빼고**(이름도
 *     정보다), 구성 오류 · 접근 불가는 편집자에게만 보인다. 탭 뷰의 행 질의는 현재 행이 **이 레이아웃의 소스의 행**이고 **보는 사람이 볼 수
 *     있는 행**이어야 한다(아니면 `not_found` — 그러지 않으면 볼 수 없는 행의 relation 을 캐낼 수 있다). 결과는 캐시하지 않는다
 *   · 상태(`state`) — `ok` · `config_error`(P 가 지워졌다 · Q 가 없다 · 한쪽이 됐다) · `inaccessible`(T 가 휴지통). **자동으로 지우지 않는다**
 *   · 구조(F-16-06)는 저장하지 않고 파생한다 — 보는 사람에게 보이는 linked_view 탭이 하나라도 있으면 `tabbed`, 아니면 `simple`
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { parsePageIconInput, type PageIcon } from '../block/page-icon.ts'
import { orderKeyBetween, orderKeysBetween } from '../block/order-key.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import type { ValidationIssue } from '../contracts/rich-text.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { CURRENT_PAGE_NODE, isCurrentPageNode, validateFilter, validateSorts, isGroup, type FilterNode, type SortKey } from './filter.ts'
import { filterLeaves, filterPeopleIds, filterRowIds } from './filter-draft.ts'
import { ensureLayout, openForWrite, type LayoutResult } from './layout.ts'
import { readRelationConfig } from './property-types.ts'
import { queryRows, readPropertyTypes, type QueriedRow } from './query.ts'
import { titleFromPlainText } from '../block/page.ts'
import { getDatabase, type DatabaseAccess } from './database.ts'
import { formulaPlanOf, type FormulaPlan } from './formula-plan.ts'
import { NO_DATABASE_ACCESS } from './linked-access.ts'
import { loadPeopleNames, peopleIdsOf } from './people.ts'
import { canViewDataSource, linkRowsIn, loadRelationLabels, relationIdsIn, type RelationLabelSet } from './relation.ts'
import { computeRollups } from './rollup.ts'
import { EMPTY_ROLLUP_PAGE, MAX_ROLLUP_ROWS, type RollupPage } from './rollup-functions.ts'
import { createRowIn, type RowSummary } from './row.ts'
import { filterColumnsOf, type ViewColumn } from './view-columns.ts'
import { columnFor } from './view-column-settings.ts'
import { seedViewProperties } from './view.ts'
import { readView, type ViewDetail } from './view-read.ts'

/** 한 레이아웃의 관련 탭 상한 — 탭마다 뷰 하나 · 행 페이지를 열 때마다 목록을 판정한다. */
export const MAX_LAYOUT_TABS = 20
const MAX_TAB_NAME_LENGTH = 200

export type LayoutTabFailure =
  | 'not_found'
  /** 볼 수는 있지만 구조를 고칠 수 없다(`edit_structure`). */
  | 'forbidden'
  | 'locked'
  /** 다른 사람이 먼저 적용했다 — `currentVersion` 이 함께 간다. */
  | 'layout_conflict'
  /** 입력이 틀렸다 — 남의 소스의 속성 · relation 이 아닌 속성 · 이름 · 아이콘 · 순서 목록. */
  | 'invalid_tab'
  /** 한쪽 relation 이거나 짝이 맞지 않는다. */
  | 'relation_not_two_way'
  | 'invalid_filter'
  | 'invalid_sorts'
  | 'too_many_tabs'

export type LayoutTabResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: LayoutTabFailure; readonly currentVersion?: string; readonly issues?: readonly ValidationIssue[] }

const fail = (reason: LayoutTabFailure, extra: { currentVersion?: string; issues?: readonly ValidationIssue[] } = {}): LayoutTabResult<never> => ({
  ok: false,
  reason,
  ...extra,
})

export type LayoutTabState = 'ok' | 'config_error' | 'inaccessible'

export type LayoutTab = {
  readonly id: string
  readonly name: string
  readonly icon: PageIcon | null
  readonly state: LayoutTabState
  /** 이 소스의 relation 속성 P — 지워졌으면 null. */
  readonly relationPropertyId: string | null
  /** 대상 표 T. */
  readonly targetDataSourceId: string
  /** 이 탭의 뷰(`owner_kind='layout_tab'`). 뷰 목록 · 뷰 API 에는 없다 — 탭 경로(`…/layout/tabs/{tabId}`)로만 읽고 고친다. */
  readonly viewId: string
  /** 사용자가 더한 조건 — 자동 조건은 들어 있지 않다(서버가 늘 앞에 붙인다). */
  readonly filter: FilterNode | null
  readonly sorts: readonly SortKey[]
}

export type LayoutTabList = {
  /** 낙관적 잠금 — 머리가 없으면 `'0'`. */
  readonly version: string
  /** F-16-06 — 파생이다. 보는 사람에게 보이는 탭이 하나라도 있으면 `tabbed`. */
  readonly structure: 'simple' | 'tabbed'
  /** 구조를 고칠 수 있는 사람인가(화면이 편집 길을 열지 말지) — 판정은 쓰는 쪽이 다시 한다. */
  readonly canEdit: boolean
  readonly tabs: readonly LayoutTab[]
}

/** 탭의 자동 조건 — T 의 Q 가 "현재 행"을 품는다. */
export const autoCondition = (counterpartPropertyId: string): FilterNode => ({
  property_id: counterpartPropertyId,
  operator: 'contains',
  value: CURRENT_PAGE_NODE,
})

/** 같은 자동 조건인가 — jsonb 는 키 순서를 바꾸므로 글로 견주지 않고 세 칸을 본다. */
const sameJson = (a: FilterNode, b: FilterNode): boolean =>
  !isGroup(a) && !isGroup(b) && a.property_id === b.property_id && a.operator === b.operator && isCurrentPageNode(a.value) && isCurrentPageNode(b.value)

/** 저장된 필터의 사용자 몫 — 앞의 자동 조건(Q 가 같을 때)을 뺀다. */
function userPartOf(stored: FilterNode | null, auto: FilterNode | null): FilterNode | null {
  if (stored === null) return null
  if (auto !== null && isGroup(stored) && stored.op === 'and' && stored.children.length > 0 && sameJson(stored.children[0], auto)) {
    const rest = stored.children.slice(1)
    if (rest.length === 0) return null
    return rest.length === 1 ? rest[0]! : { op: 'and', children: rest }
  }
  return auto !== null && sameJson(stored, auto) ? null : stored
}

/** 자동 조건 + 사용자 조건 → 저장할 필터. 사용자 조건이 AND 묶음이면 펴서 깊이를 아낀다. */
function composeFilter(auto: FilterNode, user: FilterNode | null): FilterNode {
  if (user === null) return { op: 'and', children: [auto] }
  return { op: 'and', children: [auto, ...(isGroup(user) && user.op === 'and' ? user.children : [user])] }
}

type Diagnosis =
  | { readonly state: 'ok'; readonly counterpartId: string }
  | { readonly state: 'config_error' }
  | { readonly state: 'inaccessible'; readonly counterpartId: string }

type TabRow = {
  id: string
  name: string | null
  icon: unknown
  view_id: string
  relation_property_id: string | null
  order_idx: string
  target_ds: string
  filter: unknown
  sorts: unknown
}

/**
 * 탭이 아직 서는가 — P 가 살아 있고 이 소스의 relation 이며 T 를 가리키고, Q 가 T 의 살아 있는 relation 으로 P 를 되가리킨다.
 * 구성이 맞으면 T 가 살아 있는지(휴지통이면 `inaccessible`)를 본다. 구성이 먼저다 — 속성이 지워진 탭은 T 가 돌아와도 구성 오류다.
 */
async function diagnose(tx: Tx, layoutDataSourceId: string, tab: Pick<TabRow, 'relation_property_id' | 'target_ds'>): Promise<Diagnosis> {
  if (tab.relation_property_id === null) return { state: 'config_error' }
  const pair = await relationPair(tx, layoutDataSourceId, tab.relation_property_id)
  if (pair === null || pair.targetDataSourceId !== tab.target_ds) return { state: 'config_error' }
  const target = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM data_source ds JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND ds.lifecycle = 'live' AND b.lifecycle = 'live'`,
    [tab.target_ds],
  )
  return target === null ? { state: 'inaccessible', counterpartId: pair.counterpartId } : { state: 'ok', counterpartId: pair.counterpartId }
}

/** P → (T, Q). 양방향으로 맞물려 있을 때만 — 아니면 null(그 까닭은 호출자가 안다). */
async function relationPair(
  tx: Tx,
  layoutDataSourceId: string,
  propertyId: string,
): Promise<{ readonly targetDataSourceId: string; readonly counterpartId: string } | null> {
  const p = await tx.queryMaybe<{ config: unknown }>(
    `SELECT config FROM property WHERE id = $1 AND data_source_id = $2 AND type = 'relation' AND deleted_at IS NULL`,
    [propertyId, layoutDataSourceId],
  )
  const config = p === null ? null : readRelationConfig(p.config)
  if (config === null || config.synced_property_id === undefined) return null
  const q = await tx.queryMaybe<{ config: unknown }>(
    `SELECT config FROM property WHERE id = $1 AND data_source_id = $2 AND type = 'relation' AND deleted_at IS NULL`,
    [config.synced_property_id, config.target_data_source_id],
  )
  const back = q === null ? null : readRelationConfig(q.config)
  if (back === null || back.synced_property_id !== propertyId || back.target_data_source_id !== layoutDataSourceId) return null
  return { targetDataSourceId: config.target_data_source_id, counterpartId: config.synced_property_id }
}

const TAB_COLUMNS = `t.id, t.name, t.icon, t.view_id, t.relation_property_id, t.order_idx, v.data_source_id AS target_ds, v.filter, v.sorts`

async function readTabRows(tx: Tx, layoutDataSourceId: string, tabId?: string): Promise<TabRow[]> {
  return tx.query<TabRow>(
    `SELECT ${TAB_COLUMNS}
       FROM layout_tab t JOIN view v ON v.id = t.view_id AND v.owner_kind = 'layout_tab'
      WHERE t.data_source_id = $1 AND t.kind = 'linked_view' ${tabId === undefined ? '' : 'AND t.id = $2'}
      ORDER BY t.order_idx, t.id`,
    tabId === undefined ? [layoutDataSourceId] : [layoutDataSourceId, tabId],
  )
}

async function readVersion(tx: Tx, dataSourceId: string): Promise<string> {
  const head = await tx.queryMaybe<{ version: string }>(`SELECT version::text AS version FROM page_layout WHERE data_source_id = $1`, [dataSourceId])
  return head?.version ?? '0'
}

/** 소스의 주인 데이터베이스에서 구조를 고칠 수 있는가 — 잠김은 묻지 않는다(보이는 것의 판정이다). */
async function canEditStructure(tx: Tx, ctx: SessionContext, dataSourceId: string): Promise<boolean> {
  const ds = await tx.queryMaybe<{ container_id: string }>(
    `SELECT ds.owner_database_id AS container_id FROM data_source ds JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'`,
    [dataSourceId, ctx.workspaceId],
  )
  return ds !== null && can(await effectiveCaps(tx, ctx, ds.container_id), 'edit_structure')
}

/**
 * 보는 사람 기준의 탭 목록 — 호출자가 레이아웃의 소스를 볼 수 있음을 이미 확인했다.
 * 대상 T 를 볼 수 없는 탭은 빠진다 · 구성 오류와 접근 불가는 편집자에게만 보인다.
 */
async function listFor(tx: Tx, ctx: SessionContext, dataSourceId: string): Promise<LayoutTabList> {
  const version = await readVersion(tx, dataSourceId)
  const editor = await canEditStructure(tx, ctx, dataSourceId)
  const rows = await readTabRows(tx, dataSourceId)
  const viewable = new Map<string, boolean>()
  const canSee = async (id: string) => {
    const known = viewable.get(id)
    if (known !== undefined) return known
    const seen = await canViewDataSource(tx, ctx, id)
    viewable.set(id, seen)
    return seen
  }
  const tabs: LayoutTab[] = []
  for (const r of rows) {
    const diagnosis = await diagnose(tx, dataSourceId, r)
    // 구성 오류 · 접근 불가는 편집자만 — 보는 사람에게는 "없는 탭"이다. 정상인 탭도 대상을 볼 수 없으면 뺀다(빈 탭은 "0개"라는 거짓 정보다)
    if (diagnosis.state !== 'ok' && !editor) continue
    if (diagnosis.state === 'ok' && !(await canSee(r.target_ds))) continue
    const auto = diagnosis.state === 'config_error' ? null : autoCondition(diagnosis.counterpartId)
    tabs.push({
      id: r.id,
      name: r.name ?? '',
      icon: readIcon(r.icon),
      state: diagnosis.state,
      relationPropertyId: r.relation_property_id,
      targetDataSourceId: r.target_ds,
      viewId: r.view_id,
      filter: userPartOf((r.filter as FilterNode | null) ?? null, auto),
      sorts: Array.isArray(r.sorts) ? (r.sorts as SortKey[]) : [],
    })
  }
  return { version, structure: tabs.length > 0 ? 'tabbed' : 'simple', canEdit: editor, tabs }
}

function readIcon(raw: unknown): PageIcon | null {
  const parsed = parsePageIconInput(raw)
  return parsed === undefined ? null : parsed
}

/** 관련 탭 목록(F-16-06 · F-16-08) — 레이아웃의 소스를 볼 수 있어야 한다. 보는 사람마다 다르다. */
export async function listLayoutTabs(ctx: SessionContext, dataSourceId: string): Promise<LayoutTabResult<LayoutTabList>> {
  if (!isUuid(dataSourceId)) return fail('not_found')
  return withReadTransaction(async (tx) => {
    if (!(await canViewDataSource(tx, ctx, dataSourceId))) return fail('not_found')
    return { ok: true, value: await listFor(tx, ctx, dataSourceId) } as const
  })
}

/** `openForWrite` 의 실패를 탭의 실패로. */
const openFailure = (failure: LayoutResult): LayoutTabResult<never> =>
  failure.ok
    ? fail('not_found')
    : fail(
        failure.reason === 'forbidden' || failure.reason === 'locked' || failure.reason === 'layout_conflict' ? failure.reason : 'not_found',
        failure.currentVersion === undefined ? {} : { currentVersion: failure.currentVersion },
      )

async function bumpVersion(tx: Tx, ctx: SessionContext, dataSourceId: string): Promise<void> {
  await tx.query(`UPDATE page_layout SET version = version + 1, updated_at = now(), updated_by = $2 WHERE data_source_id = $1`, [
    dataSourceId,
    ctx.userId,
  ])
}

function normalizeName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const name = raw.replace(/\s+/g, ' ').trim()
  return name.length === 0 || name.length > MAX_TAB_NAME_LENGTH ? null : name
}

export type AddLayoutTabInput = {
  /** 읽은 레이아웃 버전(머리가 없으면 `'0'`). */
  readonly expectedVersion: string
  /** 이 소스의 relation 속성 P. */
  readonly relationPropertyId: string
  /** 탭 이름 — 생략하면 대상 표의 이름. */
  readonly name?: string
}

/**
 * 탭을 만든다(F-16-08) — 머리(lazy) · 뷰(`owner_kind='layout_tab'` · 표 · 자동 조건) · 탭 행을 한 트랜잭션에서. 맨 뒤에 선다.
 * 거부: 남의 소스의 속성 · relation 이 아닌 속성 → `invalid_tab` · 한쪽 relation → `relation_not_two_way` · 대상 표를 볼 수 없다 → `not_found`.
 */
export async function addLayoutTab(
  ctx: SessionContext,
  dataSourceId: string,
  input: AddLayoutTabInput,
): Promise<LayoutTabResult<{ readonly tabId: string; readonly list: LayoutTabList }>> {
  if (!isUuid(dataSourceId)) return fail('not_found')
  return withCommandTransaction(async (tx) => {
    const opened = await openForWrite(tx, ctx, dataSourceId, input.expectedVersion)
    if (!opened.ok) return openFailure(opened.failure)

    const own = await tx.queryMaybe<{ type: string }>(
      `SELECT type::text AS type FROM property WHERE id = $1 AND data_source_id = $2 AND deleted_at IS NULL`,
      [input.relationPropertyId, dataSourceId],
    )
    if (own === null || own.type !== 'relation') return fail('invalid_tab')
    const pair = await relationPair(tx, dataSourceId, input.relationPropertyId)
    if (pair === null) return fail('relation_not_two_way')
    const target = pair.targetDataSourceId
    // 만드는 사람이 대상 표를 볼 수 있어야 한다(레이아웃 편집자가 볼 수 있다고 모든 행 뷰어가 볼 수 있는 것은 아니지만, 편집자 자신이 못 보는 표를 붙이게 두지 않는다)
    if (!(await canViewDataSource(tx, ctx, target))) return fail('not_found')

    let name: string
    if (input.name === undefined) {
      const ds = await tx.queryOne<{ name: string }>(`SELECT name FROM data_source WHERE id = $1`, [target])
      name = normalizeName(ds.name) ?? ds.name.slice(0, MAX_TAB_NAME_LENGTH)
    } else {
      const given = normalizeName(input.name)
      if (given === null) return fail('invalid_tab')
      name = given
    }

    // 상한은 머리를 만들기 전에 본다(거부가 머리를 남기지 않는다)
    const existing = await tx.queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM layout_tab WHERE data_source_id = $1 AND kind = 'linked_view'`,
      [dataSourceId],
    )
    if (existing.n >= MAX_LAYOUT_TABS) return fail('too_many_tabs')
    const { created } = await ensureLayout(tx, dataSourceId, ctx.userId)
    const last = await tx.queryOne<{ order_idx: string }>(
      `SELECT order_idx FROM layout_tab WHERE data_source_id = $1 ORDER BY order_idx DESC LIMIT 1`,
      [dataSourceId],
    )

    // 뷰 — 데이터베이스에 붙지 않는다(`database_id` NULL · 0183 ④) · 표 · 자동 조건 · 대상 표의 속성이 모두 보이는 채로
    const viewId = randomUUID()
    await tx.query(
      `INSERT INTO view (id, owner_kind, database_id, data_source_id, name, type, order_idx, filter, configuration, created_at, updated_at)
       VALUES ($1, 'layout_tab', NULL, $2, $3, 'table', $4, $5::jsonb, '{}'::jsonb, now(), now())`,
      [viewId, target, name, orderKeyBetween(null, null), JSON.stringify(composeFilter(autoCondition(pair.counterpartId), null))],
    )
    await seedViewProperties(tx, viewId, target)

    const tabId = randomUUID()
    await tx.query(
      `INSERT INTO layout_tab (id, data_source_id, kind, name, view_id, relation_property_id, order_idx)
       VALUES ($1, $2, 'linked_view', $3, $4, $5, $6)`,
      [tabId, dataSourceId, name, viewId, input.relationPropertyId, orderKeyBetween(last.order_idx, null)],
    )
    // 방금 만든 머리는 이미 첫 버전(1)이다
    if (!created) await bumpVersion(tx, ctx, dataSourceId)
    return { ok: true, value: { tabId, list: await listFor(tx, ctx, dataSourceId) } } as const
  })
}

export type UpdateLayoutTabInput = {
  readonly expectedVersion: string
  readonly name?: string
  /** `null` 은 아이콘 지우기. 이모지 · 외부 주소만 받는다(파일 · 사용자 이모지는 LT-2 가 필요하면 검사를 더한다). */
  readonly icon?: unknown
  /** 사용자 조건 — 자동 조건은 보내지 않는다(서버가 앞에 붙인다). `null` 은 사용자 조건 비우기. */
  readonly filter?: FilterNode | null
  readonly sorts?: readonly SortKey[]
  /** 열 보이기(LT-5) — 데이터베이스 뷰의 열 보이기와 같은 자리(`view_property.visible`) · 같은 규칙(`columnFor`). 차례 · 폭은 안 고친다. */
  readonly columns?: readonly { readonly propertyId: string; readonly visible: boolean }[]
}

/** 탭의 이름 · 아이콘 · 사용자 조건 · 정렬 · 보이는 열을 고친다. 자동 조건은 어떤 입력으로도 빠지지 않는다. */
export async function updateLayoutTab(
  ctx: SessionContext,
  dataSourceId: string,
  tabId: string,
  input: UpdateLayoutTabInput,
): Promise<LayoutTabResult<{ readonly list: LayoutTabList }>> {
  if (!isUuid(dataSourceId) || !isUuid(tabId)) return fail('not_found')
  const columns = input.columns
  if (input.name === undefined && input.icon === undefined && input.filter === undefined && input.sorts === undefined && !columns?.length) {
    return fail('invalid_tab')
  }
  return withCommandTransaction(async (tx) => {
    const opened = await openForWrite(tx, ctx, dataSourceId, input.expectedVersion)
    if (!opened.ok) return openFailure(opened.failure)
    const [tab] = await readTabRows(tx, dataSourceId, tabId)
    if (tab === undefined) return fail('not_found')

    const sets: string[] = []
    const values: unknown[] = [tab.view_id]
    const tabSets: string[] = []
    const tabValues: unknown[] = [tabId]
    if (input.name !== undefined) {
      const name = normalizeName(input.name)
      if (name === null) return fail('invalid_tab')
      tabValues.push(name)
      tabSets.push(`name = $${tabValues.length}`)
      values.push(name)
      sets.push(`name = $${values.length}`)
    }
    if (input.icon !== undefined) {
      const icon = parsePageIconInput(input.icon)
      if (icon === undefined || (icon !== null && icon.type !== 'emoji' && icon.type !== 'external')) return fail('invalid_tab')
      tabValues.push(icon === null ? null : JSON.stringify(icon))
      tabSets.push(`icon = $${tabValues.length}::jsonb`)
    }
    if (input.filter !== undefined || input.sorts !== undefined || columns !== undefined) {
      // 자동 조건은 지금의 짝으로 다시 만든다 — 구성이 깨진 탭에는 조건을 걸 수 없다
      const diagnosis = await diagnose(tx, dataSourceId, tab)
      if (diagnosis.state === 'config_error') return fail('invalid_tab')
      // 대상 표를 못 보는 편집자는 무엇을 보일지도 못 고친다 — 속성이 있는지를 캐낼 수 있다
      if (diagnosis.state === 'ok' && !(await canViewDataSource(tx, ctx, tab.target_ds))) return fail('not_found')
      const types = await readPropertyTypes(tx, tab.target_ds)
      if (input.filter !== undefined) {
        // 깊이 상한은 **사용자 몫**에 건다 — 자동 조건을 감싸는 한 겹까지 세면 패널이 만들 수 있는 3층(또는 루트)이 거부된다
        const issues = input.filter === null ? [] : validateFilter(input.filter, types, 'filter', 1, { allowCurrentPage: true })
        if (issues.length > 0) return fail('invalid_filter', { issues })
        values.push(JSON.stringify(composeFilter(autoCondition(diagnosis.counterpartId), input.filter)))
        sets.push(`filter = $${values.length}::jsonb`)
      }
      if (input.sorts !== undefined) {
        const issues = validateSorts(input.sorts, types)
        if (issues.length > 0) return fail('invalid_sorts', { issues })
        values.push(JSON.stringify(input.sorts))
        sets.push(`sorts = $${values.length}::jsonb`)
      }
      // 대상 표에 없는(지워진) 속성 · 이름 열 끄기는 거부 — 하나라도면 아무것도 쓰지 않는다(거부는 트랜잭션을 되돌린다)
      for (const column of columns ?? []) {
        if (typeof (await columnFor(tx, tab.view_id, column.propertyId, column.visible)) === 'string') return fail('invalid_tab')
        await tx.query(`UPDATE view_property SET visible = $3 WHERE view_id = $1 AND property_id = $2`, [tab.view_id, column.propertyId, column.visible])
      }
    }
    if (sets.length > 0) await tx.query(`UPDATE view SET ${sets.join(', ')}, updated_at = now() WHERE id = $1`, values)
    if (tabSets.length > 0) await tx.query(`UPDATE layout_tab SET ${tabSets.join(', ')} WHERE id = $1`, tabValues)
    await bumpVersion(tx, ctx, dataSourceId)
    return { ok: true, value: { list: await listFor(tx, ctx, dataSourceId) } } as const
  })
}

/**
 * 탭 순서 바꾸기 — `order` 는 이 레이아웃의 **모든** linked_view 탭 id 를 원하는 순서로(빠지거나 모르는 id · 겹침은 `invalid_tab`).
 * content 탭은 늘 맨 앞이다.
 */
export async function reorderLayoutTabs(
  ctx: SessionContext,
  dataSourceId: string,
  input: { readonly expectedVersion: string; readonly order: readonly string[] },
): Promise<LayoutTabResult<{ readonly list: LayoutTabList }>> {
  if (!isUuid(dataSourceId)) return fail('not_found')
  return withCommandTransaction(async (tx) => {
    const opened = await openForWrite(tx, ctx, dataSourceId, input.expectedVersion)
    if (!opened.ok) return openFailure(opened.failure)
    const rows = await readTabRows(tx, dataSourceId)
    const ids = new Set(rows.map((r) => r.id))
    if (input.order.length !== ids.size || new Set(input.order).size !== ids.size || !input.order.every((id) => ids.has(id))) return fail('invalid_tab')
    const content = await tx.queryMaybe<{ order_idx: string }>(
      `SELECT order_idx FROM layout_tab WHERE data_source_id = $1 AND kind = 'content'`,
      [dataSourceId],
    )
    const keys = orderKeysBetween(content?.order_idx ?? null, null, input.order.length)
    await tx.query(
      `UPDATE layout_tab t SET order_idx = x.key
         FROM unnest($2::uuid[], $3::text[]) AS x(id, key)
        WHERE t.id = x.id AND t.data_source_id = $1`,
      [dataSourceId, [...input.order], keys],
    )
    await bumpVersion(tx, ctx, dataSourceId)
    return { ok: true, value: { list: await listFor(tx, ctx, dataSourceId) } } as const
  })
}

/** 탭 지우기 — 탭과 그 뷰를 함께(뷰를 지우면 탭 행이 CASCADE 로 따라간다). */
export async function deleteLayoutTab(
  ctx: SessionContext,
  dataSourceId: string,
  tabId: string,
  input: { readonly expectedVersion: string },
): Promise<LayoutTabResult<{ readonly list: LayoutTabList }>> {
  if (!isUuid(dataSourceId) || !isUuid(tabId)) return fail('not_found')
  return withCommandTransaction(async (tx) => {
    const opened = await openForWrite(tx, ctx, dataSourceId, input.expectedVersion)
    if (!opened.ok) return openFailure(opened.failure)
    const [tab] = await readTabRows(tx, dataSourceId, tabId)
    if (tab === undefined) return fail('not_found')
    await tx.query(`DELETE FROM layout_tab WHERE id = $1`, [tabId])
    await tx.query(`DELETE FROM view WHERE id = $1 AND owner_kind = 'layout_tab'`, [tab.view_id])
    await bumpVersion(tx, ctx, dataSourceId)
    return { ok: true, value: { list: await listFor(tx, ctx, dataSourceId) } } as const
  })
}

export type LayoutTabRows = {
  readonly view: Pick<ViewDetail, 'id' | 'type' | 'columns' | 'sorts' | 'loadLimit' | 'openPagesIn'>
  readonly rows: readonly QueriedRow[]
  readonly hasMore: boolean
  readonly nextCursor: string | null
  /** 보는 사람이 대상 표에 새 행을 만들 수 있는가(현재 행이 있을 때만) — 화면이 `+ 새로 만들기` 를 보일지. 판정은 만들 때 다시 한다. */
  readonly canCreate: boolean
  /** 이 쪽의 행에 든 사람 이름 · 관계 제목 · 롤업 값 — 화면이 그리는 열(뷰에 보이는 열 전부)에 대해서만, 이 쪽의 행에 대해서만(LT-3 · LT-4). */
  readonly extras: TabRowExtras
  /** 대상 표를 이 사람이 어떻게 여는가(LT-4) — 데이터베이스 화면과 같은 `getDatabase` 의 답. 화면 표시용이다(명령은 서버가 다시 묻는다). */
  readonly access: DatabaseAccess
  /** 수식 칸을 계산할 계획(LT-4) — 데이터베이스 화면과 같은 `formulaPlanOf`(숨긴 열까지). */
  readonly formulaPlan: FormulaPlan
}

export type TabRowExtras = {
  readonly relationLabels: RelationLabelSet['labels']
  readonly relationIcons: RelationLabelSet['icons']
  readonly peopleNames: Readonly<Record<string, string>>
  readonly rollups: RollupPage
}

/**
 * 그려질 열의 보조 값 — 사람 이름(`loadPeopleNames` · 활동 중인 사람만) · 관계 제목(`loadRelationLabels` · 권한 · 휴지통을 거른다) · 롤업(`computeRollups` ·
 * 보는 사람 기준). 데이터베이스 표 화면이 첫 화면에 싣는 것과 같은 함수다(권한 규칙을 새로 만들지 않는다). 해당 열이 없으면 질의하지 않는다.
 * 사람 · 관계 **조건의 값**의 이름도 같은 길로 싣는다(LT-5 — 필터 패널이 이름으로 그린다 · 데이터베이스 화면과 같다).
 */
async function extrasFor(
  ctx: SessionContext,
  targetDataSourceId: string,
  columns: readonly ViewColumn[],
  rows: readonly QueriedRow[],
  filter: FilterNode | null,
): Promise<TabRowExtras> {
  const shown = columns.filter((c) => c.visible)
  const idsOf = (type: string) => shown.filter((c) => c.type === type).map((c) => c.propertyId)
  const [relationIds, peopleIds, rollupIds] = [idsOf('relation'), idsOf('people'), idsOf('rollup')]
  const rules = filterLeaves(filter)
  const types = new Map(filterColumnsOf(columns).map((c) => [c.propertyId, c.type]))
  const labelled = [...new Set([...relationIdsIn(rows, relationIds), ...filterRowIds(rules, types)])]
  const relation = labelled.length === 0 ? { labels: {}, icons: {} } : await loadRelationLabels(ctx, labelled)
  const named = [...new Set([...peopleIdsOf(rows.flatMap((row) => peopleIds.map((id) => row.properties[id]))), ...filterPeopleIds(rules, types)])]
  const peopleNames = named.length === 0 ? {} : await loadPeopleNames(ctx, named)
  let rollups: RollupPage = EMPTY_ROLLUP_PAGE
  if (rollupIds.length > 0 && rows.length > 0) {
    const computed = await computeRollups(ctx, targetDataSourceId, rows.slice(0, MAX_ROLLUP_ROWS).map((row) => row.id))
    if (computed.ok) rollups = computed.value
  }
  return { relationLabels: relation.labels, relationIcons: relation.icons, peopleNames, rollups }
}

/**
 * 탭 뷰의 행(F-16-08) — **보는 사람 기준**으로 판정한다.
 *
 *   · 레이아웃의 소스를 볼 수 있어야 한다 · 탭이 `ok` 이고 대상 표 T 를 볼 수 있어야 한다(아니면 `not_found` — 목록에서 빠진 탭과 같은 답)
 *   · `currentPageId` 는 **이 레이아웃의 소스의 행**이고 **보는 사람이 볼 수 있는 행**이어야 한다(아니면 `not_found`). 주지 않으면 자동 조건이
 *     아무것도 맞지 않는다(0행 — 모든 행을 보여 주지 않는다)
 *   · T 의 행은 평소 뷰와 같이 행 단위로 거른다(`queryRows`). 결과는 캐시하지 않는다(키가 행 수만큼 곱해진다 — 16)
 */
export async function readLayoutTabRows(
  ctx: SessionContext,
  dataSourceId: string,
  tabId: string,
  input: { readonly currentPageId?: string | null; readonly cursor?: string | null; readonly limit?: number; readonly today?: string | null },
): Promise<LayoutTabResult<LayoutTabRows>> {
  if (!isUuid(dataSourceId) || !isUuid(tabId)) return fail('not_found')
  const currentPageId = input.currentPageId ?? null
  if (currentPageId !== null && !isUuid(currentPageId)) return fail('not_found')

  const gate = await withReadTransaction(async (tx) => {
    if (!(await canViewDataSource(tx, ctx, dataSourceId))) return null
    const [tab] = await readTabRows(tx, dataSourceId, tabId)
    if (tab === undefined) return null
    const diagnosis = await diagnose(tx, dataSourceId, tab)
    if (diagnosis.state !== 'ok') return null
    if (!(await canViewDataSource(tx, ctx, tab.target_ds))) return null
    if (currentPageId !== null) {
      // 이 레이아웃의 소스의 살아 있는 행 · 템플릿이 아님 · 보는 사람이 볼 수 있다
      const row = await tx.queryMaybe<{ one: number }>(
        `SELECT 1 AS one FROM page p JOIN block b ON b.id = p.id
          WHERE p.id = $1 AND p.data_source_id = $2 AND p.is_template = false AND b.workspace_id = $3 AND b.lifecycle = 'live'`,
        [currentPageId, dataSourceId, ctx.workspaceId],
      )
      if (row === null || !can(await effectiveCaps(tx, ctx, currentPageId), 'view')) return null
    }
    const view = await readView(tx, tab.view_id, null)
    // `+ 새로 만들기` 를 보일지 — 새 행을 만들 때 묻는 것과 같은 권한(`create_child`)과 현재 행 · 잠금 없는 구조
    const canCreate = currentPageId !== null && (await canCreateIn(tx, ctx, tab.target_ds))
    const containerId = await containerOf(tx, ctx, tab.target_ds)
    return view === null || containerId === null ? null : { tab, counterpartId: diagnosis.counterpartId, view, canCreate, containerId }
  })
  if (gate === null) return fail('not_found')
  const database = await getDatabase(ctx, gate.containerId)

  // 저장된 필터가 무엇이든 자동 조건은 지금의 짝으로 다시 앞에 붙는다(지우지 못한다)
  const auto = autoCondition(gate.counterpartId)
  const stored = gate.view.filter
  const page = await queryRows(ctx, gate.tab.target_ds, {
    filter: stored === null ? auto : { op: 'and', children: [auto, stored] },
    sorts: gate.view.sorts,
    manualOrderViewId: gate.view.id,
    limit: input.limit !== undefined && Number.isFinite(input.limit) && input.limit > 0 ? input.limit : gate.view.loadLimit,
    cursor: input.cursor ?? null,
    today: input.today ?? null,
    currentPageId,
  })
  if (!page.ok) return fail('not_found')
  return {
    ok: true,
    value: {
      view: {
        id: gate.view.id,
        type: gate.view.type,
        columns: gate.view.columns,
        sorts: gate.view.sorts,
        loadLimit: gate.view.loadLimit,
        openPagesIn: gate.view.openPagesIn,
      },
      rows: page.value.rows,
      hasMore: page.value.hasMore,
      nextCursor: page.value.nextCursor,
      canCreate: gate.canCreate,
      extras: await extrasFor(ctx, gate.tab.target_ds, gate.view.columns, page.value.rows, userPartOf(stored, auto)),
      access: database.ok ? database.value.access : NO_DATABASE_ACCESS,
      formulaPlan: formulaPlanOf(gate.view.columns, new Date()),
    },
  } as const
}

/** 데이터 소스의 주인 데이터베이스(살아 있는 것) — 없으면 null. */
async function containerOf(tx: Tx, ctx: SessionContext, dataSourceId: string): Promise<string | null> {
  const ds = await tx.queryMaybe<{ container_id: string }>(
    `SELECT ds.owner_database_id AS container_id FROM data_source ds JOIN block b ON b.id = ds.owner_database_id
      WHERE ds.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND ds.lifecycle = 'live'`,
    [dataSourceId, ctx.workspaceId],
  )
  return ds?.container_id ?? null
}

/** 대상 소스에 새 행을 만들 수 있는가 — `createRowIn` 이 묻는 것(주인 데이터베이스의 `create_child`)과 같다. 화면이 버튼을 보일지만 정한다. */
async function canCreateIn(tx: Tx, ctx: SessionContext, dataSourceId: string): Promise<boolean> {
  const containerId = await containerOf(tx, ctx, dataSourceId)
  return containerId !== null && can(await effectiveCaps(tx, ctx, containerId), 'create_child')
}

/**
 * 탭 안의 새 행(F-16-08 *"관련 항목 0개인 행 → `+ New`(생성 시 relation 자동 연결)"* · LT-3) — 대상 표 T 에 행을 만들고, 그 행의 Q(짝)에 현재 행을
 * 넣는다. 양방향이라 현재 행의 P 에도 선다. **한 트랜잭션**이다 — 행 만들기(`createRowIn`)와 잇기(`linkRowsIn`)를 그대로 부른다(권한 규칙을
 * 새로 만들지 않는다 · `relation-create.ts` 와 같은 모양). 하나라도 거부하면 되돌린다(이어지지 않은 행이 남지 않는다).
 *
 * 거부: 탭이 `ok` 가 아니다 · 대상 표를 볼 수 없다 · 현재 행이 이 레이아웃의 소스의 행이 아니거나 볼 수 없다 → `not_found`(행 질의와 같은 확인) ·
 * 대상 표에 만들 수 없다 → `forbidden`(만들기 권한 · 잠금).
 */
export async function createLayoutTabRow(
  ctx: SessionContext,
  dataSourceId: string,
  tabId: string,
  input: { readonly currentPageId: string; readonly title?: unknown },
): Promise<LayoutTabResult<{ readonly rowId: string; readonly row: RowSummary }>> {
  if (!isUuid(dataSourceId) || !isUuid(tabId) || !isUuid(input.currentPageId)) return fail('not_found')
  return withCommandTransaction(async (tx) => {
    if (!(await canViewDataSource(tx, ctx, dataSourceId))) return fail('not_found')
    const [tab] = await readTabRows(tx, dataSourceId, tabId)
    if (tab === undefined) return fail('not_found')
    const diagnosis = await diagnose(tx, dataSourceId, tab)
    if (diagnosis.state !== 'ok') return fail('not_found')
    if (!(await canViewDataSource(tx, ctx, tab.target_ds))) return fail('not_found')
    const row = await tx.queryMaybe<{ one: number }>(
      `SELECT 1 AS one FROM page p JOIN block b ON b.id = p.id
        WHERE p.id = $1 AND p.data_source_id = $2 AND p.is_template = false AND b.workspace_id = $3 AND b.lifecycle = 'live'`,
      [input.currentPageId, dataSourceId, ctx.workspaceId],
    )
    if (row === null || !can(await effectiveCaps(tx, ctx, input.currentPageId), 'view')) return fail('not_found')

    const title = titleFromPlainText(input.title)
    const titleProperty =
      title.length === 0
        ? null
        : await tx.queryMaybe<{ id: string }>(`SELECT id FROM property WHERE data_source_id = $1 AND type = 'title' AND deleted_at IS NULL LIMIT 1`, [
            tab.target_ds,
          ])
    const created = await createRowIn(tx, ctx, tab.target_ds, {
      cells: titleProperty === null ? [] : [{ propertyId: titleProperty.id, value: { type: 'title', title } }],
      // 걸린 조건이 값 하나를 정하면 채운다 — 데이터베이스 표에서 만든 행과 같다(10n-10). 못 정하는 조건이면 조건 밖의 행으로 남는다
      viewFilter: userPartOf(tab.filter as FilterNode | null, autoCondition(diagnosis.counterpartId)),
    })
    if (!created.ok) {
      // 행 만들기의 거부를 탭의 말로 — 만들 수 없다(권한 · 잠금)는 forbidden, 못 본다는 not_found, 나머지는 입력 문제
      const reason = created.reason === 'forbidden' || created.reason === 'locked' ? 'forbidden' : created.reason === 'not_found' ? 'not_found' : 'invalid_tab'
      return fail(reason)
    }
    const linked = await linkRowsIn(tx, ctx, created.value.id, diagnosis.counterpartId, [input.currentPageId], [], null)
    if (!linked.ok) return fail(linked.reason === 'forbidden' ? 'forbidden' : linked.reason === 'not_found' ? 'not_found' : 'invalid_tab')
    // 이은 뒤의 행 — 화면(LT-4)이 표에 바로 끼운다
    return { ok: true, value: { rowId: created.value.id, row: linked.value } } as const
  })
}
