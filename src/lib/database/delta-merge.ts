/**
 * 바뀐 행만 화면의 목록에 합친다 — DB 실시간 동기화 RT-2조각 (F-05-16 · F-05-06 · DB 를 모르는 모듈)
 *
 * 정본: 00-canonical-data-model.md 판결 X-5 [보강] "X-5 의 단계" — 1단계 ⑨(화면의 합치기 · RT-2)
 *       05-collaboration-sync.md F-05-16 *"전체 재조회 금지 → 행 단위 델타 · 변경 행이 필터를 벗어나면 목록에서 제거"*
 *
 * 델타(`…/changes/delta` · `row-delta.ts`)는 바뀐 행마다 지금 값 · 뷰에 서는가(`inView`) · 그 뷰의 차례에서 바로 앞 · 바로 뒤 행
 * (`place.before` · `place.after`) · 화면이 아직 읽지 않은 범위인가(`place.beyond`)를 준다. 여기는 그것을 화면의 평평한 목록에 맞춘다 —
 * 정렬을 다시 평가하지 않는다(평가기 두 벌 — 정본 X-5 [보강] ①). **확신이 없으면 합치지 않는다**: 부르는 쪽이 처음부터 다시 읽는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 자리 — 이웃이 화면에서도 이웃이어야 끼운다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 바뀐 행을 먼저 모두 뺀다(남는 것 = 안 바뀐 행). 뷰에 서는 바뀐 행은 `before` · `after` 로 이어 **사슬**을 만든다(바뀐 행끼리 붙어 있으면
 * 한 사슬). 사슬의 앞(P = 머리의 `before`)과 뒤(S = 꼬리의 `after`)가 남은 목록에서도 바로 이웃이면 그 사이에 끼운다. 아니면 화면의
 * 목록이 서버의 지금과 어긋났다(델타의 창 뒤에 커밋된 다른 변경이 이미 순서를 바꿨다 등) — 끼우면 엉뚱한 자리에 남으므로 다시 읽는다.
 * 그 행들의 변경은 다음 델타에 온다(커서의 뜻 — 정본 ④).
 *
 *   P 가 null        사슬이 맨 앞이다 — S 는 남은 목록의 첫 행이어야 한다
 *   S 가 null        사슬이 맨 끝이다 — P 뒤에 남은 행이 없어야 한다
 *   S 가 목록에 없다  "더 보기"가 남았고(`hasMore`) P 가 남은 목록의 끝이면 S 는 아직 읽지 않은 범위다 — 끼운다. 아니면 어긋남
 *
 * 화면이 목록의 앞부분만 들고 있으면(`hasMore`) 서버가 화면의 "더 보기" 커서로 `beyond` 를 판정한다 — 그 행은 아직 읽지 않은 범위라 빼고
 * (더 보기가 가져온다) 끼우지 않는다. 같은 keyset 술어라 더 보기와 어긋나지 않는다(두 번 서거나 빠지지 않는다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 다시 읽기와 같은 규칙 — 내가 고친 행 · 늦게 온 옛 값
 * ──────────────────────────────────────────────────────────────────────
 *
 * 내가 고친 행(`touched`)이 뷰 밖이 되면(`inView` 거짓 · 휴지통) 옛 자리에 남기고 "조건 밖"을 단다(`live-rows.ts` 의 `mergeReloaded` 와
 * 같다 — 04 F-04-24). 남이 고친 행은 뺀다. 화면의 행이 더 새 버전이면 그 값을 지킨다(#468 — 같은 버전이면 델타의 것). 내가 고친 행이
 * 아직 읽지 않은 범위로 옮겨 가면 다시 읽기에 맡긴다(그 규칙이 이미 있다).
 *
 * 카드(보드 · 갤러리)는 조건 밖을 남기지 않는다. 다만 **방금 만든 카드**(`made` · IB-5a)는 목록의 끝에 붙는데, "더 보기"가 남았으면 서버의 자리는
 * 그 너머(`beyond`)다 — 빼면 이름을 짓자마자 사라진다(본문의 보드는 열마다 열 장이라 흔하다). 그래서 목록 끝에 이어진 만든 카드는 남기고 값만
 * 바꾸며, 이웃을 볼 때는 없는 것으로 친다(서버의 차례에서 그 자리가 아니다). "더 보기"(`appendPage`)가 닿으면 제자리에 선다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 편집 중인 행 — 그 행만 붙든다 (RT-4 · 정본 ⑲)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 칸 편집기가 열린 행(H)의 기록이 델타에 오면 H 는 화면의 자리에 남고(값만 새것) **떠 있다** — 서버의 차례에 없는 행처럼 이웃을 셀 때
 * 건너뛴다(조건 밖과 같다). 다른 행의 이웃이 H 면 같은 델타가 준 H 의 자리를 건너 잇는다(H 의 앞 · 뒤). 그렇게 설 틈에 H 가 화면에서도 있으면
 * 서버의 차례대로 H 의 위 · 아래로 갈라 선다(FX-39). 떠 있는 H 가 이번 델타에 없는데 남의 이웃이 H 면 서버의 H 자리를 모른다 — 다시 읽는다. 받은 H 의 기록(`heldEntry`)은 부르는 쪽이 들고 있다가 편집이 끝나면 그 자리로 놓는다
 * (`releaseEntry` — 값은 화면의 것 · 자리만 받은 것). 다시 읽기는 `pinHeld` 로 H 를 옛 자리에 두고 `heldPlaceIn` 으로 서버의 자리를 받아 둔다.
 */

import type { Calculations } from './calculate.ts'
import type { CalculationResult } from './calculations.ts'
import type { CardCovers } from './gallery-covers.ts'
import type { RowJson } from './http.ts'
import { MAX_QUERY_PAGINATION } from './limits.ts'

export type DeltaPlace = { readonly before: string | null; readonly after: string | null; readonly beyond: boolean }
/** 그룹 안의 자리(RT-5 · `grouped-delta-merge.ts`) — 그 행의 그룹 키와 그 그룹 안의 이웃. */
export type DeltaGroupPlace = DeltaPlace & { readonly key: string }
/** 그룹 머리(RT-5) — 그룹 읽기의 머리와 같은 목록 · 차례 · 개수 · 머리의 계산. */
export type DeltaGroupHead = { readonly key: string; readonly count: number; readonly hidden: boolean; readonly calculation: CalculationResult | null }

export type DeltaRowJson =
  | (RowJson & { readonly kind: 'row_upsert'; readonly inView: boolean; readonly place?: DeltaPlace; readonly group?: DeltaGroupPlace })
  | { readonly id: string; readonly kind: 'row_delete'; readonly inView: false }

/** 델타 응답(`…/changes/delta` — `row-delta.ts` 의 `RowDelta`)의 화면 쪽 모양. */
export type DeltaJson = {
  readonly cursor: string
  readonly reset: boolean
  readonly behind: boolean
  readonly schemaChanged: boolean
  readonly viewChanged: boolean
  readonly orderChanged: boolean
  /** 내 개인 필터 · 정렬이 커서 뒤로 바뀌었다(RT-3 — 옛 서버는 싣지 않는다 · 없으면 거짓). */
  readonly personalChanged?: boolean
  readonly placed?: boolean
  readonly rows: readonly DeltaRowJson[]
  readonly calculations?: Calculations
  /** 그룹 자리를 물었을 때(RT-5) — 뷰에 서는 행마다 `group` 이 있다. */
  readonly groupPlaced?: boolean
  readonly groups?: readonly DeltaGroupHead[]
  readonly groupCalculations?: Readonly<Record<string, Calculations>>
  /** 새로 선 카드의 미리보기(갤러리 — RT-5). */
  readonly covers?: CardCovers
}

const isPlace = (v: unknown): v is DeltaPlace => {
  if (typeof v !== 'object' || v === null) return false
  const p = v as Record<string, unknown>
  const idOrNull = (x: unknown) => x === null || typeof x === 'string'
  return idOrNull(p.before) && idOrNull(p.after) && typeof p.beyond === 'boolean'
}
const isGroupPlace = (v: unknown): v is DeltaGroupPlace => isPlace(v) && typeof (v as Record<string, unknown>).key === 'string'
const isGroupHead = (v: unknown): v is DeltaGroupHead => {
  if (typeof v !== 'object' || v === null) return false
  const h = v as Record<string, unknown>
  return typeof h.key === 'string' && typeof h.count === 'number' && typeof h.hidden === 'boolean' && (h.calculation === null || typeof h.calculation === 'object')
}
const isRecord = (v: unknown): v is Record<string, never> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * 응답 → 델타. 모양이 틀리면 null — 커서가 없다 · 모르는 종류의 행 · 깃발이 불리언이 아니다. 부르는 쪽은 다시 읽는다(모르는 것을 반쯤
 * 합치지 않는다).
 */
export function parseDelta(body: Record<string, unknown>): DeltaJson | null {
  if (typeof body.cursor !== 'string' || body.cursor === '') return null
  for (const flag of ['reset', 'behind', 'schemaChanged', 'viewChanged', 'orderChanged'] as const) {
    if (typeof body[flag] !== 'boolean') return null
  }
  if (body.placed !== undefined && typeof body.placed !== 'boolean') return null
  if (body.personalChanged !== undefined && typeof body.personalChanged !== 'boolean') return null
  if (body.groupPlaced !== undefined && typeof body.groupPlaced !== 'boolean') return null
  if (body.groups !== undefined && !(Array.isArray(body.groups) && body.groups.every(isGroupHead))) return null
  if (!Array.isArray(body.rows)) return null
  const rows: DeltaRowJson[] = []
  for (const raw of body.rows as unknown[]) {
    if (typeof raw !== 'object' || raw === null) return null
    const row = raw as Record<string, unknown>
    if (typeof row.id !== 'string') return null
    if (row.kind === 'row_delete') {
      rows.push({ id: row.id, kind: 'row_delete', inView: false })
      continue
    }
    if (row.kind !== 'row_upsert' || typeof row.inView !== 'boolean' || typeof row.version !== 'string') return null
    if (row.place !== undefined && !isPlace(row.place)) return null
    if (row.group !== undefined && !isGroupPlace(row.group)) return null
    rows.push(row as unknown as DeltaRowJson)
  }
  return {
    cursor: body.cursor,
    reset: body.reset as boolean,
    behind: body.behind as boolean,
    schemaChanged: body.schemaChanged as boolean,
    viewChanged: body.viewChanged as boolean,
    orderChanged: body.orderChanged as boolean,
    personalChanged: body.personalChanged === true,
    ...(body.placed === undefined ? {} : { placed: body.placed as boolean }),
    rows,
    ...(typeof body.calculations === 'object' && body.calculations !== null ? { calculations: body.calculations as Calculations } : {}),
    ...(body.groupPlaced === undefined ? {} : { groupPlaced: body.groupPlaced as boolean }),
    ...(body.groups === undefined ? {} : { groups: body.groups as DeltaGroupHead[] }),
    ...(isRecord(body.groupCalculations) ? { groupCalculations: body.groupCalculations as Record<string, Calculations> } : {}),
    ...(isRecord(body.covers) ? { covers: body.covers as CardCovers } : {}),
  }
}

export type FullReason = 'reset' | 'schema' | 'view' | 'personal' | 'unplaced'

/**
 * 델타로 합칠 수 없는 까닭 — 없으면 null. 처음부터 다시 읽는다:
 *   reset    서버가 델타를 줄 수 없다(커서 없음 · 24시간 창 밖 · 바뀐 행이 상한 초과)
 *   schema   속성 · 옵션이 바뀌었다 — 컬럼을 다시 세워야 한다
 *   view     이 뷰(필터 · 정렬 · 컬럼)가 바뀌었다 — 목록의 차례 자체가 바뀐다
 *   personal 내 개인 필터 · 정렬이 바뀌었다(RT-3 — 다른 탭 · 기기) — 차례가 바뀌고 도구줄(내 필터 칩)도 새로 그린다
 *   unplaced 뷰에 서는 행의 자리가 없다(하위 항목 트리 · 카드의 부모만 · 더 보기 커서가 정렬에 맞지 않는다)
 * 손으로 둔 순서(`orderChanged`)는 까닭이 아니다 — 옮긴 행이 `rows` 에 자리와 함께 온다.
 */
export function deltaFallback(delta: DeltaJson): FullReason | null {
  if (delta.personalChanged === true) return 'personal'
  if (delta.reset) return 'reset'
  if (delta.schemaChanged) return 'schema'
  if (delta.viewChanged) return 'view'
  const needsPlace = delta.rows.some((r) => r.kind === 'row_upsert' && r.inView)
  if (needsPlace && (delta.placed !== true || delta.rows.some((r) => r.kind === 'row_upsert' && r.inView && r.place === undefined))) return 'unplaced'
  return null
}

export type MergeFailure = 'stale' | 'beyond_touched' | 'cap'

export type MergedDelta =
  | {
      readonly ok: true
      readonly rows: RowJson[]
      readonly outside: Set<string>
      /** 화면에서 무엇이든 바뀌었는가(행 · 자리 · 조건 밖 표시). */
      readonly changed: boolean
      /** 붙든 행(`held`)의 기록이 이 델타에 왔다 — 놓을 때의 자리 · 뷰에 서는가(RT-4 · 머리말). */
      readonly heldEntry?: DeltaRowJson
    }
  | { readonly ok: false; readonly reason: MergeFailure }

/** 붙든 행 — 칸 편집기가 열린 행(RT-4 · 머리말). `floating` 은 앞선 합치기에서 이미 떠 있다(서버의 자리가 화면과 다를 수 있다). */
export type HeldRow = { readonly id: string; readonly floating: boolean }

/** `a` 가 `b` 보다 새 버전인가 — 버전은 정수 문자열(bigint)이다. 읽을 수 없으면 새롭다고 하지 않는다(델타의 것을 쓴다). */
function newerVersion(a: string, b: string): boolean {
  try {
    return BigInt(a) > BigInt(b)
  } catch {
    return false
  }
}

/** 델타의 행에서 화면의 행으로 — 종류 · 자리 표시를 뗀다. */
function rowOf(delta: DeltaRowJson & { kind: 'row_upsert' }): RowJson {
  const row: Record<string, unknown> = { ...delta }
  delete row.kind
  delete row.inView
  delete row.place
  delete row.group
  return row as unknown as RowJson
}

/** 화면의 행과 델타의 행 중 지킬 것 — 화면의 것이 더 새 버전이면 그것(#468). */
function keepNewer(current: RowJson | undefined, incoming: DeltaRowJson & { kind: 'row_upsert' }): RowJson {
  return current !== undefined && newerVersion(current.version, incoming.version) ? current : rowOf(incoming)
}

/** 목록 끝에 이어진 만든 카드(머리말)가 시작하는 자리 — 없으면 목록의 길이. */
function madeTailAt(rows: readonly RowJson[], made: ReadonlySet<string>): number {
  let at = rows.length
  while (at > 0 && made.has(rows[at - 1]!.id)) at -= 1
  return at
}

/**
 * "더 보기" 로 읽은 장을 카드 목록에 잇는다. 이미 있는 행은 두 번 세우지 않는다 — 끝에 떠 있던 만든 카드(머리말)가 이 장에 있으면 제자리에 서고,
 * 아직 너머면 다시 끝이다.
 */
export function appendPage(current: readonly RowJson[], page: readonly RowJson[], made: ReadonlySet<string>): RowJson[] {
  const tailAt = madeTailAt(current, made)
  const head = current.slice(0, tailAt)
  const seen = new Set(head.map((row) => row.id))
  const arrived = new Set(page.map((row) => row.id))
  return [...head, ...page.filter((row) => !seen.has(row.id)), ...current.slice(tailAt).filter((row) => !arrived.has(row.id))]
}

/**
 * 델타를 평평한 목록에 합친다(머리말). 하위 항목 트리(깊이가 있는 목록)에는 쓰지 않는다 — 부르는 쪽이 다시 읽는다.
 *
 * @param input.previous 지금 화면의 목록(조건 밖으로 남긴 행 포함)
 * @param input.outside  조건 밖으로 남긴 행
 * @param input.touched  이 화면에서 고친 행
 * @param input.rows     델타의 행 — 뷰에 서는 것은 `place` 가 있어야 한다(`deltaFallback` 이 먼저 본다)
 * @param input.hasMore  화면이 목록의 앞부분만 들고 있다("더 보기"가 남았다)
 * @param input.cap      목록의 상한(F-03-17 — 넘으면 다시 읽기가 상한까지 읽는다)
 * @param input.held     칸 편집기가 열린 행(RT-4) — 자리를 지키고 떠 있을 수 있다(머리말)
 * @param input.made     이 화면에서 만든 카드 — 목록 끝에 떠 있는 것은 "더 보기" 너머여도 남긴다(머리말)
 */
export function mergeDelta(input: {
  readonly previous: readonly RowJson[]
  readonly outside: ReadonlySet<string>
  readonly touched: ReadonlySet<string>
  readonly rows: readonly DeltaRowJson[]
  readonly hasMore: boolean
  readonly cap?: number
  readonly held?: HeldRow | null
  readonly made?: ReadonlySet<string>
}): MergedDelta {
  const cap = input.cap ?? MAX_QUERY_PAGINATION
  const shown = new Map(input.previous.map((row) => [row.id, row]))
  const byId = new Map(input.rows.map((row) => [row.id, row]))
  const outside = new Set(input.outside)
  let changed = false

  // 붙든 행(RT-4) — 화면에 있을 때만. 이 델타에 그 기록이 왔으면 이제부터 떠 있다
  const heldId = input.held != null && shown.has(input.held.id) ? input.held.id : null
  const heldEntry = heldId === null ? undefined : byId.get(heldId)
  const floating = heldId !== null && (input.held!.floating || heldEntry !== undefined)
  // 떠 있는 H 의 서버 자리 — 같은 델타의 것만 믿는다(같은 스냅샷). 없으면 H 를 이웃으로 든 행은 끼울 수 없다
  const heldPlace = heldEntry?.kind === 'row_upsert' && heldEntry.inView ? heldEntry.place : undefined
  const STALE = Symbol('stale')
  const skipHeld = (id: string | null, side: 'before' | 'after'): string | null | typeof STALE => {
    if (!floating || id !== heldId) return id
    if (heldPlace === undefined) return STALE
    return heldPlace[side]
  }

  // ① 바뀐 행을 뺀다 — 뷰 밖이 된 내 행은 옛 자리에 남기고 "조건 밖" · 붙든 행은 값만 바꿔 제자리에
  const kept: RowJson[] = []
  // 목록 끝에 떠 있는 만든 카드는 따로 — 아직 너머면 끝에 남고, 읽은 범위 안이면 ② 가 제자리에 세운다
  const tailAt = input.hasMore && input.made !== undefined ? madeTailAt(input.previous, input.made) : input.previous.length
  const tail: RowJson[] = []
  for (const row of input.previous.slice(tailAt)) {
    const delta = byId.get(row.id)
    if (delta === undefined) tail.push(row)
    else {
      changed = true
      if (delta.kind === 'row_upsert' && delta.inView && delta.place?.beyond === true) tail.push(keepNewer(row, delta))
    }
  }
  for (const row of input.previous.slice(0, tailAt)) {
    const delta = byId.get(row.id)
    if (delta === undefined) {
      kept.push(row)
      continue
    }
    changed = true
    if (row.id === heldId) {
      kept.push(delta.kind === 'row_upsert' ? keepNewer(row, delta) : row)
      continue
    }
    if (delta.inView) continue // ② 에서 제자리에 선다(또는 아직 읽지 않은 범위로 빠진다)
    if (input.touched.has(row.id)) {
      kept.push(delta.kind === 'row_upsert' ? keepNewer(row, delta) : row)
      outside.add(row.id)
    } else outside.delete(row.id)
  }

  // ② 뷰에 서는 바뀐 행 — 아직 읽지 않은 범위는 빼고, 나머지는 자리에(붙든 행을 이웃으로 들면 그 너머로)
  const placed = new Map<string, { readonly row: RowJson; readonly place: DeltaPlace }>()
  for (const delta of input.rows) {
    if (delta.kind !== 'row_upsert' || !delta.inView || delta.id === heldId) continue
    const place = delta.place
    if (place === undefined) return { ok: false, reason: 'stale' }
    outside.delete(delta.id)
    if (place.beyond) {
      // 내가 고친 행이 더 보기 너머로 — 다시 읽기의 규칙(남긴다)에 맡긴다
      if (input.touched.has(delta.id) && shown.has(delta.id)) return { ok: false, reason: 'beyond_touched' }
      continue
    }
    const before = skipHeld(place.before, 'before')
    const after = skipHeld(place.after, 'after')
    if (before === STALE || after === STALE) return { ok: false, reason: 'stale' }
    placed.set(delta.id, { row: keepNewer(shown.get(delta.id), delta), place: { before, after, beyond: false } })
    changed = true
  }

  // ③ 사슬 — 바뀐 행끼리 이웃이면 한 줄로
  const chains: string[][] = []
  const chained = new Set<string>()
  for (const [id, { place }] of placed) {
    if (place.before !== null && placed.has(place.before)) continue // 머리가 아니다
    const chain = [id]
    chained.add(id)
    let at = place
    while (at.after !== null && placed.has(at.after)) {
      const next = at.after
      // 순환 · 서로 맞지 않는 이웃 — 한 스냅샷이면 생기지 않는다
      if (chained.has(next) || placed.get(next)!.place.before !== chain[chain.length - 1]) return { ok: false, reason: 'stale' }
      chain.push(next)
      chained.add(next)
      at = placed.get(next)!.place
    }
    chains.push(chain)
  }
  if (chained.size !== placed.size) return { ok: false, reason: 'stale' }

  // ④ 사슬의 앞뒤가 남은 목록에서도 이웃인가 — 조건 밖으로 남긴 행 · 떠 있는 붙든 행은 서버의 차례에 없으니 건너뛴다
  const viewRows = kept.filter((row) => !outside.has(row.id) && !(floating && row.id === heldId))
  const indexInView = new Map(viewRows.map((row, i) => [row.id, i]))
  const keptIds = new Set(kept.map((row) => row.id))
  const after = new Map<string | null, string[]>()
  for (const chain of chains) {
    const p = placed.get(chain[0]!)!.place.before
    const s = placed.get(chain[chain.length - 1]!)!.place.after
    const at = p === null ? -1 : indexInView.get(p)
    if (at === undefined) return { ok: false, reason: 'stale' }
    const next = viewRows[at + 1]
    const fits = next !== undefined ? s === next.id : s === null || (input.hasMore && !keptIds.has(s))
    if (!fits || after.has(p)) return { ok: false, reason: 'stale' }
    after.set(p, chain)
  }

  // 떠 있는 H 가 화면에서도 그 사슬이 설 틈에 있으면 서버의 차례대로 H 를 사이에 두고 가른다 — 통째로 앞에 세우면 아래 행이 편집 칸 위로
  // 올라와, Enter 가 마지막 줄로 알고 아래 칸으로 가지 않는다(FX-39)
  let belowHeld: readonly string[] = []
  if (floating && heldPlace !== undefined && heldPlace.after !== null) {
    let i = kept.findIndex((row) => row.id === heldId) - 1
    while (i >= 0 && !indexInView.has(kept[i]!.id)) i -= 1
    const p = i < 0 ? null : kept[i]!.id
    const chain = after.get(p)
    const cut = chain?.indexOf(heldPlace.after) ?? -1
    if (chain !== undefined && cut >= 0) {
      after.set(p, chain.slice(0, cut))
      belowHeld = chain.slice(cut)
    }
  }

  // ⑤ 짓는다
  const rows: RowJson[] = []
  const put = (chain: readonly string[] | undefined) => {
    if (chain !== undefined) for (const id of chain) rows.push(placed.get(id)!.row)
  }
  put(after.get(null))
  for (const row of kept) {
    rows.push(row)
    put(row.id === heldId ? [...belowHeld, ...(after.get(row.id) ?? [])] : after.get(row.id))
  }
  rows.push(...tail)
  if (rows.length > cap) return { ok: false, reason: 'cap' }
  if (!changed && outside.size !== input.outside.size) changed = true
  return { ok: true, rows, outside, changed, ...(heldEntry === undefined ? {} : { heldEntry }) }
}

// ── 붙든 행 — 다시 읽기 · 놓기 · 그리기 (RT-4 · 정본 ⑲) ─────────────────

/**
 * 다시 읽은 목록에서 붙든 행을 옛 자리에 — 화면에서 바로 앞이던 행 중 남은 것의 뒤(없으면 맨 앞 · 조건 밖의 닻과 같다 · `live-rows.ts`).
 * 값은 읽은 목록의 것(버전 거르기를 지난 것), 읽은 목록에 없으면(뷰 밖) 화면의 것.
 */
export function pinHeld(previous: readonly RowJson[], next: readonly RowJson[], heldId: string): RowJson[] {
  const i = previous.findIndex((row) => row.id === heldId)
  if (i < 0) return [...next]
  const fresh = next.find((row) => row.id === heldId) ?? previous[i]!
  const rest = next.filter((row) => row.id !== heldId)
  let at = 0
  for (let j = i - 1; j >= 0; j--) {
    const k = rest.findIndex((row) => row.id === previous[j]!.id)
    if (k >= 0) {
      at = k + 1
      break
    }
  }
  rest.splice(at, 0, fresh)
  return rest
}

/**
 * 다시 읽은 목록(서버의 차례 그대로)에서 붙든 행의 자리 — 놓을 때 쓴다. 목록에 없으면 뷰 밖으로 친다(필터 밖 · 휴지통 · 읽지 않은 범위 —
 * 놓을 때 내가 고친 행이면 조건 밖 · 아니면 빠지고 더 보기가 가져온다).
 */
export function heldPlaceIn(listed: readonly RowJson[], heldId: string): DeltaRowJson {
  const k = listed.findIndex((row) => row.id === heldId)
  if (k < 0) return { id: heldId, kind: 'row_delete', inView: false }
  return {
    ...listed[k]!,
    kind: 'row_upsert',
    inView: true,
    place: { before: listed[k - 1]?.id ?? null, after: listed[k + 1]?.id ?? null, beyond: false },
  }
}

/**
 * 놓기 — 편집이 끝난 행을 받아 둔 기록의 자리로 옮길 델타 한 줄. 값은 **화면의 것**이다(그사이 내가 저장한 것 — 버전이 같으면 델타의 값이
 * 이기므로 기록의 값을 실으면 덮는다) · 자리 · 뷰에 서는가만 받은 것.
 */
export function releaseEntry(current: RowJson, pending: DeltaRowJson): DeltaRowJson {
  if (pending.kind === 'row_delete') return pending
  return { ...current, kind: 'row_upsert', inView: pending.inView, ...(pending.place === undefined ? {} : { place: pending.place }) }
}

/**
 * 붙든 행을 아래에서 위로 건너간 행 — 화면의 차례에서 그 행 뒤에 있다가 앞으로 온 것. React 는 이 행들 대신 붙든 행의 줄(DOM)을 옮기는데,
 * 옮기면 그 안의 편집기가 포커스를 잃는다. 부르는 쪽이 이 행들을 새로 그린다(키를 바꾼다 — 새 줄을 넣는 것은 다른 줄을 옮기지 않는다).
 */
export function crossedAbove(previous: readonly RowJson[], next: readonly RowJson[], heldId: string): string[] {
  const was = new Map(previous.map((row, i) => [row.id, i]))
  const from = was.get(heldId)
  if (from === undefined) return []
  const crossed: string[] = []
  for (const row of next) {
    if (row.id === heldId) break
    const i = was.get(row.id)
    if (i !== undefined && i > from) crossed.push(row.id)
  }
  return crossed
}

// ── 화면의 셈(HC-11 — 표에서 옮겼다) ─────────────────────────────────────

/** 저장 · 연결의 답(`incoming`)이 화면의 행(`current`)보다 옛것이 아닌가 — 옛 답은 버린다. */
export const notOlder = (incoming: string, current: string): boolean => BigInt(incoming) >= BigInt(current)

/** 맞춘 목록(`next`)에서, 옛 목록의 `at` 번째이던 행이 선 자리 — 빠졌거나 그런 행이 없었으면 -1. */
export function rowIndexAfter(previous: readonly RowJson[], next: readonly RowJson[], at: number): number {
  const id = previous[at]?.id
  return id === undefined ? -1 : next.findIndex((row) => row.id === id)
}

/** 새로 그릴 행(`crossedAbove`)의 차례 수를 하나씩 올린 새 지도. */
export function bumpRowGen(gen: ReadonlyMap<string, number>, ids: readonly string[]): Map<string, number> {
  const bumped = new Map(gen)
  for (const id of ids) bumped.set(id, (gen.get(id) ?? 0) + 1)
  return bumped
}

/** 처음부터 다시 읽을 때 채울 최상위 행의 수 — 지금 들고 있는 만큼(하위 항목은 세지 않는다 · 적어도 1). */
export function topRowsWanted(rows: readonly RowJson[], depthOf: ReadonlyMap<string, number>): number {
  return Math.max(1, rows.filter((row) => (depthOf.get(row.id) ?? 0) === 0).length)
}

// ── 커서 장부 ─────────────────────────────────────────────────────────
//
// 커서의 뜻(정본 X-5 1단계 ④): "이 커서를 받은 **뒤에** 시작한 읽기는 커서 아래의 모든 변경을 본다". 그래서
//   · 델타를 합쳤으면 화면은 그 응답의 커서까지 안다(`applied` = 응답의 커서)
//   · 처음부터 다시 읽었으면 그 읽기 **전에** 받은 커서까지 안다 — 신호(`ready` · `changed`)의 것이나 reset 응답의 것. 없으면 옛 것을 둔다
//     (더 오래된 커서는 안전하다 — 이미 본 변경이 한 번 더 올 뿐이다 · 행은 post-image)
// 처음의 `applied` 는 서버 화면이 **읽기 전에** 받은 렌더 커서(`RenderedChangeCursor`)다. 없으면 null — 첫 신호에 다시 읽는다.

export type SyncLedger = {
  /** 화면이 그 아래의 변경을 다 반영한 커서 — 델타는 이것부터 묻는다. null 이면 델타를 묻지 못한다(다시 읽는다). */
  applied: string | null
  /** 신호(`ready` · `changed`)가 마지막으로 실어 온 커서. */
  signal: string | null
}

export function createSyncLedger(rendered: string | null): SyncLedger {
  return { applied: rendered, signal: null }
}

/** 신호가 커서를 실어 왔다(없으면 그대로). */
export function noteSignal(ledger: SyncLedger, cursor: string | null | undefined): void {
  if (typeof cursor === 'string' && cursor !== '') ledger.signal = cursor
}

/** 다시 읽기를 **시작하기 전에** — 다 읽으면 이 커서까지 안다. `known` 은 reset 응답처럼 손에 든 더 확실한 커서. */
export function fullReadCursor(ledger: SyncLedger, known: string | null = null): string | null {
  return known ?? ledger.signal
}

/** 다시 읽기를 마쳤다 — 시작 전에 받아 둔 커서(`fullReadCursor`)로. 없으면 옛 것을 둔다. */
export function afterFullRead(ledger: SyncLedger, before: string | null): void {
  if (before !== null) ledger.applied = before
}

/** 델타를 합쳤다 — 응답의 커서로. */
export function afterDelta(ledger: SyncLedger, cursor: string): void {
  ledger.applied = cursor
}

/** 맞추기의 종류 — 다시 읽기가 델타보다 세다(미뤄 둔 둘이 겹치면 다시 읽는다). */
export type SyncMode = 'none' | 'delta' | 'full'
export function strongerSync(a: SyncMode, b: SyncMode): SyncMode {
  return a === 'full' || b === 'full' ? 'full' : a === 'delta' || b === 'delta' ? 'delta' : 'none'
}

// ── 컬럼이 바뀐 다시 세우기 (정본 X-5 의 단계 ⑫ [W8-b 고침]) ─────────────

/**
 * 다시 읽은 첫 페이지의 컬럼을 화면의 것과 견준 결과 — 다르면 "다른 곳에서 컬럼이 바뀌었다" 로 보고 화면을 새로 세운다(다시 마운트 —
 * 편집 칸 · 초안 · 진행 중인 추가가 사라진다). 모양(`server` · `atStart` · `now`)은 부르는 쪽이 한 함수로 만든 문자열이다.
 *
 *   reread   이 화면이 컬럼을 바꾸는 중이거나 읽는 사이 바꿨다(`mine`) — 아래와 같은 까닭으로 버리고, 바꾸기가 끝난 뒤 다시 읽는다. 모양을
 *            견주기 전에 본다: 만들기의 답과 그것이 실린 이 읽기의 답이 같은 순간에 오면 `now` 는 아직 옛 렌더의 것이라 내 것이 남의
 *            변경으로 보인다(표가 새로 서며 고른 칸 · 포커스가 사라졌다)
 *   same     서버의 것이 **지금** 화면의 것과 같다(또는 응답이 컬럼을 싣지 않았다 — `server` null) — 행을 맞춘다
 *   reread   읽는 사이 이 화면의 컬럼이 바뀌었다(내가 속성을 더했다 · 고쳤다) — 서버의 것이 그 앞인지 뒤인지 가를 수 없다. 버리고 다시 읽는다
 *            (⑪ 의 "묻는 사이 이 화면에서 고쳤으면 버린다" 와 같다)
 *   defer    다른 곳에서 바뀌었는데 편집 · 추가 · 더 보기 중이다 — 끝난 뒤에 새로 세운다(⑲ ⓓ — 이 읽기가 그보다 먼저 출발했어도)
 *   rebuild  다른 곳에서 바뀌었다 — 새로 세운다
 *
 * 견주는 것은 읽는 그때의 화면이다 — 맞추기를 청한 렌더의 컬럼과 견주면 델타를 묻는 사이(RT-2 가 다시 읽기 앞에 한 번 더 묻는다) 내가 더한
 * 속성을 남의 변경으로 본다. W8-b: 셋째 속성을 더한 직후 "+ 새로 만들기" 의 제목 칸이 열리자마자 표가 새로 서며 사라졌다.
 */
export type ColumnsVerdict = 'same' | 'reread' | 'defer' | 'rebuild'
export function columnsVerdict(input: {
  /** 첫 페이지가 실어 온 컬럼의 모양 — 싣지 않았으면 null. */
  readonly server: string | null
  /** 읽기를 시작할 때 화면의 컬럼 모양. */
  readonly atStart: string
  /** 첫 페이지가 온 지금 화면의 컬럼 모양. */
  readonly now: string
  /** 이 화면이 컬럼 · 옵션을 바꾸는 중이거나, 읽기를 시작한 뒤 바꿨다. */
  readonly mine: boolean
  /** 편집 중이다 — 새로 서면 그것이 사라진다. */
  readonly holding: boolean
}): ColumnsVerdict {
  if (input.server !== null && input.mine) return 'reread'
  if (input.server === null || input.server === input.now) return 'same'
  if (input.now !== input.atStart) return 'reread'
  return input.holding ? 'defer' : 'rebuild'
}

/** 옵션을 드는 열 — 표의 `ViewColumn` 중 여기서 보는 것만. */
type OptionColumn = { readonly propertyId: string; readonly options: readonly object[]; readonly defaultOptionId?: string | null }

/**
 * 화면이 든 열에 서버의 옵션(목록 · 차례 · 이름 · 색 · 기본값)을 옮긴다 — 달라진 것이 없으면 같은 배열. 옵션은 행의 모양을 바꾸지 않으므로
 * 표를 새로 세우지 않는다: 새로 세우는 기준(`contentKey`)에도 없어, 남이 만든 옵션이 든 칸은 다시 열 때까지 빈칸으로 보였다.
 */
export function withServerOptions<T extends OptionColumn>(current: T[], server: readonly T[]): T[] {
  const look = (c: OptionColumn) => JSON.stringify([c.options, c.defaultOptionId ?? null])
  const byId = new Map(server.map((c) => [c.propertyId, c]))
  let changed = false
  const next = current.map((column) => {
    const from = byId.get(column.propertyId)
    if (from === undefined || look(from) === look(column)) return column
    changed = true
    return { ...column, options: from.options, defaultOptionId: from.defaultOptionId }
  })
  return changed ? next : current
}
