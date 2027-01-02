/**
 * 표의 칸 범위에 붙여넣기 · 비우기 · 되돌리기 — CB-1 (F-03-16)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 CB-1]
 *
 * 칸 쓰기 · 행 만들기의 규칙은 여기 없다 — 단건 명령의 본체(`writeCellsIn` · `createRowIn` · `linkRowsIn` · `trashRowIn`)를 **한 트랜잭션**에서
 * 행마다 한 번 부른다. 여기가 정하는 것.
 *
 *   · 전부 아니면 전무 — 거부가 하나라도 있으면 트랜잭션이 되돌아간다. 사이에 남이 버린 행만 건너뛰고 수를 돌려준다.
 *   · 잠금 순서 — 손대는 행(연결할 상대 행까지)을 **id 순**으로 한 번에 먼저 잡는다(`row-bulk.ts` 와 같은 규칙).
 *   · 읽지 못한 값은 그 칸만 두고 센다. 글을 읽는 규칙은 `cell-paste-read.ts`.
 *   · 되돌리기 — **지금 값이 붙인 값과 같은 칸만** 전 값으로. 만든 행은 그 뒤에 아무도 고치지 않았을 때만 휴지통으로.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { canListMembers } from '../workspace/list.ts'
import { readCell, sameValue } from './cell-format.ts'
import { missingOptionNames, readPastedText, type PasteLookup } from './cell-paste-read.ts'
import type { DateTextContext } from './date-from-text.ts'
import { fileIssuesIn } from './file-cells.ts'
import { MAX_PASTE_CELLS, MAX_PASTE_NEW_OPTIONS, MAX_PASTE_ROWS } from './limits.ts'
import { optionIssuesIn, readOptionsOf, withoutMissingOptions } from './options.ts'
import { peopleIssuesIn, withoutLeftPeople } from './people.ts'
import { addSelectOptionIn } from './property-options.ts'
import {
  emptyValue,
  isEmptyValue,
  isMvpPropertyType,
  readRelationValue,
  validateCellValue,
  type CellValue,
  type MvpPropertyType,
  type SelectOption,
} from './property-types.ts'
import type { FilterNode } from './filter.ts'
import { lockTargets } from './row-bulk.ts'
import { linkPrefilledIn, linkRowsIn, visibleLinksOf, MAX_LINKS_PER_REQUEST } from './relation.ts'
import { createRowIn, isRowFailure, openDataSource, readRow, readRows, trashRowIn, writeCellsIn, type RowCell, type RowFailure, type RowSummary } from './row.ts'
import { holdRowWriteSource, readRowWriteBatch } from './row-write-batch.ts'
import { toPlainText, type ValidationIssue } from '../contracts/rich-text.ts'

/** 칸 하나 — 글(이 속성의 타입으로 읽는다) 또는 값(같은 소스에서 복사한 우리 형식 · 다시 검사한다). */
export type PasteCell = { readonly propertyId: string; readonly text?: string; readonly value?: unknown }
export type PasteRowInput = { readonly rowId: string; readonly cells: readonly PasteCell[] }
export type PasteInput = {
  readonly rows: readonly PasteRowInput[]
  readonly creates: readonly { readonly cells: readonly PasteCell[] }[]
  /** 새 행을 만드는 뷰의 필터(`새로 만들기` 와 같은 채움) — 새 행이 없으면 없어도 된다. */
  readonly viewFilter?: FilterNode | null
  /** 글을 날짜로 읽는 문맥(DE-2) — 그 사람의 시간대 · 오늘 · 주의 시작. 라우트가 서버에서 정한다(본문이 아니다). 없으면 해가 적힌 날짜 · UTC. */
  readonly dates?: PasteDates
}

export type PasteDates = Omit<DateTextContext, 'words'>

/** 되돌리기의 재료 — 칸마다 붙이기 전 값과 붙인 값. relation 은 `{ type: 'relation', relation: [{ id }] }`. */
export type CellChange = { readonly propertyId: string; readonly before: unknown; readonly after: unknown }
export type RowChange = { readonly rowId: string; readonly cells: readonly CellChange[] }
export type CreatedRowMark = { readonly rowId: string; readonly version: string; readonly lastEditedAt: string }

export type PasteFailure = RowFailure | 'too_many_rows' | 'too_many_cells'
export type PasteRefusal = { readonly ok: false; readonly reason: PasteFailure; readonly issues?: readonly ValidationIssue[] }

export type PasteResult =
  | {
      readonly ok: true
      /** 손댄 행과 새 행(다 쓴 뒤의 모습). */
      readonly rows: readonly RowSummary[]
      readonly changes: readonly RowChange[]
      readonly created: readonly CreatedRowMark[]
      /** 읽어서 쓴(이미 같았던 것 포함) 칸 · 읽지 못한 칸 · 사이에 버려져 건너뛴 행. */
      readonly pasted: number
      readonly unreadable: number
      readonly skippedRows: number
      /** 새로 만든 옵션 — 화면이 열의 목록에 더한다. */
      readonly options: readonly { readonly propertyId: string; readonly option: SelectOption }[]
      /** 종속 관계로 따라 옮겨진 행(TL-5) — 되돌리기는 이 행들을 되돌리지 않는다. */
      readonly shifted: readonly string[]
    }
  | PasteRefusal

export type UndoInput = { readonly rows: readonly RowChange[]; readonly created: readonly CreatedRowMark[] }
export type UndoResult =
  | {
      readonly ok: true
      readonly rows: readonly RowSummary[]
      readonly trashed: readonly string[]
      /** 그 사이 남이 고쳐서 둔 칸 · 행(만든 행을 버리지 않았다) · 사라진 행. */
      readonly keptCells: number
      readonly keptRows: number
      readonly skippedRows: number
    }
  | PasteRefusal

const refuse = (reason: PasteFailure, issues?: readonly ValidationIssue[]): PasteRefusal => ({ ok: false, reason, ...(issues ? { issues } : {}) })

type Meta = { readonly id: string; readonly type: string; readonly writable: string }
type Relation = { readonly type: 'relation'; readonly relation: readonly { readonly id: string }[] }
const relationOfIds = (ids: readonly string[]): Relation => ({ type: 'relation', relation: ids.map((id) => ({ id })) })
const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && new Set([...a, ...b]).size === a.length

/** 쓸 수 있는 속성인가 — 계산 · 자동 속성 · 버튼 · 검증은 건너뛴다(열 자리만 차지한다). */
const writable = (meta: Meta): boolean => meta.writable !== 'readonly' && (meta.type === 'relation' || isMvpPropertyType(meta.type))

function checkShape(rowIds: readonly string[], lists: readonly (readonly PasteCell[])[]): PasteRefusal | null {
  if (lists.length > MAX_PASTE_ROWS) return refuse('too_many_rows')
  if (lists.reduce((sum, cells) => sum + cells.length, 0) > MAX_PASTE_CELLS) return refuse('too_many_cells')
  if (lists.length === 0 || !rowIds.every((id) => isUuid(id)) || new Set(rowIds.map((id) => id.toLowerCase())).size !== rowIds.length) return refuse('invalid_value')
  for (const cells of lists) {
    if (new Set(cells.map((c) => c.propertyId)).size !== cells.length) return refuse('invalid_value')
    if (cells.some((c) => (typeof c.text === 'string') === (c.value !== undefined))) return refuse('invalid_value')
  }
  return null
}

/** 값 칸이 가리키는 상대 행 — 함께 잠글 것. */
const linkedIds = (cells: readonly { readonly value?: unknown }[]): string[] =>
  cells.flatMap((c) => readRelationValue(c.value).relation.map((r) => r.id)).filter((id) => isUuid(id))

async function lockAll(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<void> {
  await tx.query(`SELECT id FROM block WHERE id = ANY($1::uuid[]) AND workspace_id = $2 ORDER BY id FOR UPDATE`, [ids, ctx.workspaceId])
}

/** 손대는 행들의 지금 셀 — `행 id/속성 id` → 저장된 값. */
async function storedCells(tx: Tx, rowIds: readonly string[], propertyIds: readonly string[]): Promise<Map<string, unknown>> {
  if (rowIds.length === 0 || propertyIds.length === 0) return new Map()
  const rows = await tx.query<{ page_id: string; property_id: string; value: unknown }>(
    `SELECT page_id, property_id, value FROM page_property_value WHERE page_id = ANY($1::uuid[]) AND property_id = ANY($2::text[])`,
    [rowIds, propertyIds],
  )
  return new Map(rows.map((r) => [`${r.page_id}/${r.property_id}`, r.value]))
}

/** 이름 · 이메일 → 사람 — 멤버 목록을 받을 수 있는 사람에게만(게스트에게 이름을 확인해 주지 않는다). 둘 이상이면 정해지지 않는다. */
export async function peopleLookup(tx: Tx, ctx: SessionContext): Promise<PasteLookup['personId']> {
  if (!canListMembers(ctx.role)) return () => null
  const members = await tx.query<{ id: string; name: string; email: string | null }>(
    `SELECT u.id, u.name, ue.email
       FROM workspace_member m
       JOIN "user" u ON u.id = m.user_id
       LEFT JOIN user_email ue ON ue.id = u.primary_email_id
      WHERE m.workspace_id = $1 AND m.status = 'active'`,
    [ctx.workspaceId],
  )
  const known = new Map<string, Set<string>>()
  for (const m of members) {
    for (const key of [m.name, m.email]) {
      if (key === null || key.trim() === '') continue
      const lower = key.trim().toLowerCase()
      known.set(lower, (known.get(lower) ?? new Set()).add(m.id))
    }
  }
  return (name) => {
    const ids = known.get(name.trim().toLowerCase())
    return ids?.size === 1 ? [...ids][0]! : null
  }
}

/** 읽은 칸 — 셀 값 · 연결 · 읽지 못함 · 건너뜀. `clear` 는 빈 글(있던 칸은 비우고 새 행에는 넣지 않는다). */
type Read =
  | { readonly kind: 'cell'; readonly value: CellValue; readonly clear: boolean }
  | { readonly kind: 'link'; readonly ids: readonly string[] }
  | { readonly kind: 'unreadable' }
  | { readonly kind: 'skip' }

type Reader = (cell: PasteCell, before: unknown) => Promise<Read | PasteRefusal>

/** 이 요청의 글 · 값을 읽는 도구 — 옵션은 필요한 것을 먼저 만든다(그 사람이 옵션을 만들 수 있을 때만 · 상태는 만들지 않는다). */
async function reader(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  properties: ReadonlyMap<string, Meta>,
  cells: readonly PasteCell[],
  dates: PasteDates | undefined,
): Promise<{ read: Reader; made: { propertyId: string; option: SelectOption }[] }> {
  const date = dates === undefined ? {} : { date: { ...dates, words: true } }
  const typeOf = (id: string): string | undefined => properties.get(id)?.type
  const optionProps = [...new Set(cells.filter((c) => c.text !== undefined && ['select', 'status', 'multi_select'].includes(typeOf(c.propertyId) ?? '')).map((c) => c.propertyId))]
  const options = await readOptionsOf(tx, optionProps)
  const byName = new Map([...options].map(([id, list]) => [id, new Map(list.map((o) => [o.name.toLowerCase(), o.id]))]))
  const optionIdOfName = (propertyId: string) => (name: string) => byName.get(propertyId)?.get(name.toLowerCase()) ?? null

  const made: { propertyId: string; option: SelectOption }[] = []
  const tried = new Set<string>()
  for (const cell of cells) {
    const meta = properties.get(cell.propertyId)
    if (cell.text === undefined || meta === undefined || !writable(meta)) continue
    for (const name of missingOptionNames(cell.text, meta.type, optionIdOfName(cell.propertyId))) {
      const key = `${cell.propertyId}/${name.toLowerCase()}`
      if (tried.has(key) || made.length >= MAX_PASTE_NEW_OPTIONS) continue
      tried.add(key)
      // 권한 · 잠금 · 이름이 틀리면 아무것도 쓰지 않고 거절한다 — 그 칸은 읽지 못한 값이 된다
      const added = await addSelectOptionIn(tx, ctx, dataSourceId, cell.propertyId, { name })
      if (!added.ok) continue
      const map = byName.get(cell.propertyId) ?? new Map<string, string>()
      byName.set(cell.propertyId, map.set(name.toLowerCase(), added.value.option.id))
      if (added.value.created) made.push({ propertyId: cell.propertyId, option: added.value.option })
    }
  }

  const needsPeople = cells.some((c) => c.text !== undefined && c.text.trim() !== '' && typeOf(c.propertyId) === 'people')
  const personId = needsPeople ? await peopleLookup(tx, ctx) : () => null

  const read: Reader = async (cell, before) => {
    const meta = properties.get(cell.propertyId)
    if (meta === undefined) return refuse('unknown_property')
    if (!writable(meta)) return { kind: 'skip' }
    if (meta.type === 'relation') {
      if (cell.text !== undefined) return cell.text.trim() === '' ? { kind: 'link', ids: [] } : { kind: 'unreadable' }
      if ((cell.value as { type?: unknown } | null)?.type !== 'relation') return refuse('invalid_value')
      const ids = readRelationValue(cell.value).relation.map((r) => r.id)
      return ids.length <= MAX_LINKS_PER_REQUEST && ids.every((id) => isUuid(id)) ? { kind: 'link', ids: [...new Set(ids)] } : { kind: 'unreadable' }
    }
    const type = meta.type as MvpPropertyType
    if (cell.text !== undefined) {
      const parsed = readPastedText(cell.text, type, { optionId: optionIdOfName(cell.propertyId), personId }, date)
      if (parsed.kind === 'unreadable') return { kind: 'unreadable' }
      return parsed.kind === 'clear' ? { kind: 'cell', value: emptyValue(type), clear: true } : { kind: 'cell', value: parsed.value, clear: false }
    }
    const issues = validateCellValue(type, cell.value, `cells.${cell.propertyId}`)
    if (issues.length > 0) return refuse('invalid_value', issues)
    const value = cell.value as CellValue
    // 지워진 옵션 · 떠난 사람 · 다른 워크스페이스의 파일은 그 칸만 읽지 못한 값이다
    const one = [{ propertyId: cell.propertyId, value }]
    const stored = new Map([[cell.propertyId, before]])
    if (
      (await optionIssuesIn(tx, one)).length > 0 ||
      (await peopleIssuesIn(tx, ctx.workspaceId, one, stored)).length > 0 ||
      (await fileIssuesIn(tx, ctx.workspaceId, one)).length > 0
    ) {
      return { kind: 'unreadable' }
    }
    return { kind: 'cell', value, clear: isEmptyValue(value) }
  }
  return { read, made }
}

const isRefusal = (v: Read | PasteRefusal): v is PasteRefusal => 'ok' in v

/** 지금 글이 붙일 글과 같으면 두고 간다 — 평문으로 다시 만들면 굵게 · 링크가 사라진다(`parseDraft` 와 같은 태도). */
function unchanged(current: CellValue, next: CellValue, fromText: boolean): boolean {
  if (fromText && current.type === 'title' && next.type === 'title') return toPlainText(current.title) === toPlainText(next.title)
  if (fromText && current.type === 'rich_text' && next.type === 'rich_text') return toPlainText(current.rich_text) === toPlainText(next.rich_text)
  return sameValue(current, next)
}

/** 연결 칸을 이 목록으로 — 빼고 더한다. 이을 수 없으면(지워진 대상 · 순환 · 하나만) 읽지 못한 값이다. */
async function setLinks(
  tx: Tx,
  ctx: SessionContext,
  rowId: string,
  propertyId: string,
  current: readonly string[],
  next: readonly string[],
  origin: 'user' | null,
): Promise<'ok' | 'unreadable' | PasteRefusal> {
  const add = next.filter((id) => !current.includes(id))
  const remove = current.filter((id) => !next.includes(id))
  if (add.length === 0 && remove.length === 0) return 'ok'
  // 거부는 쓰기 전에 난다(`linkRowsIn`) — 되돌릴 것이 없다
  const linked = await linkRowsIn(tx, ctx, rowId, propertyId, add, remove, origin)
  if (linked.ok) return 'ok'
  return linked.reason === 'invalid_value' ? 'unreadable' : refuse(linked.reason as PasteFailure)
}

/** 거부를 던져 트랜잭션을 되돌린다 — `withCommandTransaction` 은 `ok: false` 를 돌려주면 되돌린다. */
export async function pasteCells(ctx: SessionContext, dataSourceId: string, input: PasteInput): Promise<PasteResult> {
  const rowIds = input.rows.map((r) => r.rowId)
  const lists = [...input.rows.map((r) => r.cells), ...input.creates.map((r) => r.cells)]
  const bad = checkShape(rowIds, lists)
  if (bad !== null) return bad
  if (!isUuid(dataSourceId)) return refuse('not_found')
  const ids = rowIds.map((id) => id.toLowerCase())

  return withCommandTransaction<PasteResult>(async (tx) => {
    const gate = await openDataSource(tx, ctx, dataSourceId, 'view')
    if (isRowFailure(gate)) return gate as PasteRefusal
    const all = lists.flat()
    const relationProps = [...new Set(all.map((c) => c.propertyId).filter((id) => gate.properties.get(id)?.type === 'relation'))]

    // 손대는 행 · 새로 이을 상대 · 지금 이어져 뺄 상대를 한 번에 id 순으로
    const current =
      relationProps.length === 0 || ids.length === 0
        ? []
        : await tx.query<{ to_page_id: string }>(`SELECT to_page_id FROM relation_edge WHERE from_page_id = ANY($1::uuid[]) AND property_id = ANY($2::text[])`, [ids, relationProps])
    // 옵션 만들기는 소스를 `FOR UPDATE` 로 쥔다 — **행보다 먼저**(소스 → 행 · 뒤에 두면 아래의 `FOR KEY SHARE` 에서 올려 잡다가 두 붙여넣기가
    // 교착한다). 남이 버린 행의 칸으로는 옵션을 만들지 않는다
    const trashedIds = new Set(
      (await tx.query<{ id: string }>(`SELECT id FROM block WHERE id = ANY($1::uuid[]) AND lifecycle <> 'live'`, [ids])).map((r) => r.id),
    )
    const textCells = [...input.rows.filter((_, i) => !trashedIds.has(ids[i]!)).flatMap((r) => r.cells), ...input.creates.flatMap((r) => r.cells)]
    const { read, made } = await reader(tx, ctx, gate.dataSourceId, gate.properties, textCells, input.dates)
    await holdRowWriteSource(tx, ctx, gate.dataSourceId)
    await lockAll(tx, ctx, [...new Set([...ids, ...linkedIds(all), ...current.map((r) => r.to_page_id)])])
    const targets = ids.length === 0 ? [] : await lockTargets(tx, ctx, gate.dataSourceId, ids)
    if ('ok' in targets) return targets as PasteRefusal
    const live = new Set(targets.filter((t) => t.lifecycle === 'live').map((t) => t.id))
    const writes = input.rows.map((r, i) => ({ rowId: ids[i]!, cells: r.cells })).filter((r) => live.has(r.rowId))
    // id 순으로 쓴다 — 잠금은 이미 잡았고, 순서가 같으면 다른 표의 잠금(옵션 · 고유 ID)도 같은 차례다
    writes.sort((a, b) => (a.rowId < b.rowId ? -1 : 1))
    // 옵션을 만든 **뒤에** 읽는다 — 묶음의 스키마가 쓰기가 보는 것이다
    const batch = await readRowWriteBatch(tx, ctx, gate.dataSourceId, writes.map((r) => r.rowId))

    const stored = await storedCells(tx, writes.map((r) => r.rowId), [...new Set(all.map((c) => c.propertyId))])

    const changes: RowChange[] = []
    const touched: string[] = []
    const shifted = new Set<string>()
    const exclude = new Set(ids)
    let pasted = 0
    let unreadable = 0

    for (const row of writes) {
      const cells: RowCell[] = []
      const changed: CellChange[] = []
      for (const cell of row.cells) {
        const meta = gate.properties.get(cell.propertyId)
        const before = stored.get(`${row.rowId}/${cell.propertyId}`)
        const got = await read(cell, before)
        if (isRefusal(got)) return got
        if (got.kind === 'skip') continue
        if (got.kind === 'unreadable') {
          unreadable += 1
          continue
        }
        if (got.kind === 'link') {
          const links = await visibleLinksOf(tx, ctx, row.rowId, cell.propertyId)
          if (!Array.isArray(links)) return refuse(links.ok ? 'not_found' : (links.reason as PasteFailure))
          const done = await setLinks(tx, ctx, row.rowId, cell.propertyId, links, got.ids, 'user')
          if (done === 'unreadable') unreadable += 1
          else if (done !== 'ok') return done
          else {
            pasted += 1
            if (!sameIds(links, got.ids)) {
              changed.push({ propertyId: cell.propertyId, before: relationOfIds(links), after: relationOfIds(got.ids) })
            }
          }
          continue
        }
        pasted += 1
        const now = readCell(meta!.type as MvpPropertyType, before)
        if (unchanged(now, got.value, cell.text !== undefined)) continue
        cells.push({ propertyId: cell.propertyId, value: got.value })
        changed.push({ propertyId: cell.propertyId, before: now, after: got.value })
      }
      if (cells.length > 0) {
        const updated = await writeCellsIn(tx, ctx, row.rowId, { cells, shiftExclude: exclude }, batch)
        if (!updated.ok) return refuse(updated.reason, updated.issues)
        for (const id of updated.value.shifted) shifted.add(id)
      }
      if (changed.length > 0) {
        changes.push({ rowId: row.rowId, cells: changed })
        touched.push(row.rowId)
      }
    }

    const createdIds: string[] = []
    for (const create of input.creates) {
      const cells: RowCell[] = []
      const links: { propertyId: string; ids: readonly string[] }[] = []
      for (const cell of create.cells) {
        const got = await read(cell, undefined)
        if (isRefusal(got)) return got
        if (got.kind === 'unreadable') unreadable += 1
        else if (got.kind === 'link') links.push({ propertyId: cell.propertyId, ids: got.ids })
        else if (got.kind === 'cell') {
          pasted += 1
          // 빈 칸은 넣지 않는다 — 뷰의 필터 · 상태의 기본값이 `새로 만들기` 처럼 채운다
          if (!got.clear) cells.push({ propertyId: cell.propertyId, value: got.value })
        }
      }
      const created = await createRowIn(tx, ctx, gate.dataSourceId, { cells, viewFilter: input.viewFilter })
      if (!created.ok) return refuse(created.reason, created.issues)
      await linkPrefilledIn(tx, ctx, created.value, gate.dataSourceId, input.viewFilter, new Set(links.filter((l) => l.ids.length > 0).map((l) => l.propertyId)))
      for (const link of links) {
        if (link.ids.length === 0) {
          pasted += 1
          continue
        }
        const done = await setLinks(tx, ctx, created.value.id, link.propertyId, [], link.ids, null)
        if (done === 'unreadable') unreadable += 1
        else if (done !== 'ok') return done
        else pasted += 1
      }
      createdIds.push(created.value.id)
    }

    // 다 쓴 뒤의 모습 — 양방향 연결은 앞에서 쓴 행의 칸도 바꾼다
    const rows = await readRows(tx, [...touched, ...createdIds])
    if (rows === null) return refuse('not_found')
    const created: CreatedRowMark[] = rows
      .slice(touched.length)
      .map((row) => ({ rowId: row.id, version: row.version, lastEditedAt: row.lastEditedAt.toISOString() }))
    return { ok: true, rows, changes, created, pasted, unreadable, skippedRows: ids.length - live.size, options: made, shifted: [...shifted] }
  })
}

/**
 * 붙여넣기 · 비우기를 되돌린다 — 지금 값이 붙인 값과 같은 칸만 전 값으로, 만든 행은 아무도 고치지 않았을 때만 휴지통으로. 그 사이 남이 고친 것은
 * 두고 수를 돌려준다. 새로 만든 옵션은 남긴다. 클라이언트가 준 전 값은 보통 쓰기의 검사(권한 · 타입 · 옵션 · 사람)를 그대로 지난다.
 */
export async function undoPasteCells(ctx: SessionContext, dataSourceId: string, input: UndoInput): Promise<UndoResult> {
  const rowIds = [...input.rows.map((r) => r.rowId), ...input.created.map((r) => r.rowId)]
  if (input.rows.length + input.created.length > MAX_PASTE_ROWS) return refuse('too_many_rows')
  if (input.rows.reduce((sum, r) => sum + r.cells.length, 0) > MAX_PASTE_CELLS) return refuse('too_many_cells')
  if (rowIds.length === 0 || !rowIds.every((id) => isUuid(id)) || new Set(rowIds).size !== rowIds.length) return refuse('invalid_value')
  if (!isUuid(dataSourceId)) return refuse('not_found')

  return withCommandTransaction<UndoResult>(async (tx) => {
    const gate = await openDataSource(tx, ctx, dataSourceId, 'view')
    if (isRowFailure(gate)) return gate as PasteRefusal
    const cellsIn = input.rows.flatMap((r) => r.cells)
    const linked = linkedIds(cellsIn.flatMap((c) => [{ value: c.before }, { value: c.after }]))
    await holdRowWriteSource(tx, ctx, gate.dataSourceId)
    await lockAll(tx, ctx, [...new Set([...rowIds, ...linked])])
    const targets = await lockTargets(tx, ctx, gate.dataSourceId, rowIds)
    if ('ok' in targets) return targets as PasteRefusal
    const live = new Set(targets.filter((t) => t.lifecycle === 'live').map((t) => t.id))
    const rows = input.rows.filter((r) => live.has(r.rowId)).sort((a, b) => (a.rowId < b.rowId ? -1 : 1))
    const batch = await readRowWriteBatch(tx, ctx, gate.dataSourceId, rows.map((r) => r.rowId))
    const stored = await storedCells(tx, rows.map((r) => r.rowId), [...new Set(cellsIn.map((c) => c.propertyId))])

    let keptCells = 0
    const touched: string[] = []
    for (const row of rows) {
      const cells: RowCell[] = []
      let linkedSome = false
      for (const change of row.cells) {
        const meta = gate.properties.get(change.propertyId)
        // 그 사이 속성이 지워졌거나 타입이 바뀌었으면 둔다
        if (meta === undefined || !writable(meta)) {
          keptCells += 1
          continue
        }
        if (meta.type === 'relation') {
          const links = await visibleLinksOf(tx, ctx, row.rowId, change.propertyId)
          if (!Array.isArray(links)) return refuse(links.ok ? 'not_found' : (links.reason as PasteFailure))
          if (!sameIds(links, readRelationValue(change.after).relation.map((r) => r.id))) {
            keptCells += 1
            continue
          }
          const done = await setLinks(tx, ctx, row.rowId, change.propertyId, links, readRelationValue(change.before).relation.map((r) => r.id), 'user')
          if (done === 'unreadable') keptCells += 1
          else if (done !== 'ok') return done
          else linkedSome = true
          continue
        }
        const type = meta.type as MvpPropertyType
        if (validateCellValue(type, change.before).length > 0 || validateCellValue(type, change.after).length > 0) {
          keptCells += 1
          continue
        }
        if (!sameValue(readCell(type, stored.get(`${row.rowId}/${change.propertyId}`)), change.after as CellValue)) {
          keptCells += 1
          continue
        }
        // 전 값의 옵션이 지워졌거나 사람이 떠났으면 그 칸은 둔다
        const before = [{ propertyId: change.propertyId, value: change.before as CellValue }]
        const [kept] = await withoutLeftPeople(tx, ctx.workspaceId, await withoutMissingOptions(tx, before))
        if (kept === undefined || !sameValue(kept.value, before[0]!.value)) {
          keptCells += 1
          continue
        }
        cells.push(before[0]!)
      }
      if (cells.length > 0) {
        // 따라 옮기기는 하지 않는다 — 전 값을 그대로 둘 뿐이다
        const updated = await writeCellsIn(tx, ctx, row.rowId, { cells, noShift: true }, batch)
        if (!updated.ok) return refuse(updated.reason, updated.issues)
      }
      if (cells.length > 0 || linkedSome) touched.push(row.rowId)
    }

    const trashed: string[] = []
    let keptRows = 0
    for (const mark of input.created) {
      if (!live.has(mark.rowId)) continue
      const now = await readRow(tx, mark.rowId)
      if (now === null || now.version !== mark.version || now.lastEditedAt.toISOString() !== mark.lastEditedAt) {
        keptRows += 1
        continue
      }
      const gone = await trashRowIn(tx, ctx, mark.rowId)
      if (!gone.ok) return refuse(gone.reason)
      trashed.push(mark.rowId)
    }

    const out = await readRows(tx, touched)
    if (out === null) return refuse('not_found')
    return { ok: true, rows: out, trashed, keptCells, keptRows, skippedRows: rowIds.length - live.size }
  })
}
