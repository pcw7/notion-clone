/**
 * 표의 여러 행 고르기 — MR-1 (F-04-02 · 순수 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 MR-1]
 *
 * 고른 행은 **화면 상태**다(저장하지 않는다). 고를 수 있는 것은 화면에 서 있는 행뿐이다 — 불러오지 않은 행 · 접힌 하위 항목 · 접힌 그룹의
 * 행은 들어가지 않고, 필터 · 정렬 · 델타로 화면에서 사라진 행은 고름에서도 빠진다(보이지 않는 행을 지우지 않는다).
 *
 * 표가 여럿(그룹 덩이)이면 저장소 하나를 나눠 쓴다 — 표는 참여자로 올리고, 보이는 순서는 참여자의 `rank` 차례로 이어 붙인다.
 */

import type { RowJson } from './http.ts'

export type SelectionState = {
  readonly ids: ReadonlySet<string>
  /** `Shift` 로 사이를 고를 때의 한쪽 끝 — 마지막으로 하나를 고른 · 푼 행. */
  readonly anchor: string | null
}

export const EMPTY_SELECTION: SelectionState = { ids: new Set(), anchor: null }

/** 하나를 고르거나 푼다. */
export function toggleRow(state: SelectionState, id: string): SelectionState {
  const ids = new Set(state.ids)
  if (ids.has(id)) ids.delete(id)
  else ids.add(id)
  return { ids, anchor: id }
}

/** 앞서 고른 행(`anchor`)부터 이 행까지 보이는 순서대로 더한다. 앞선 행이 화면에 없으면 이 행 하나를 고른다. 끝점은 그대로 둔다. */
export function selectRange(state: SelectionState, id: string, order: readonly string[]): SelectionState {
  const to = order.indexOf(id)
  if (to < 0) return state
  const from = state.anchor === null ? -1 : order.indexOf(state.anchor)
  if (from < 0) return { ids: new Set([...state.ids, id]), anchor: id }
  const span = order.slice(Math.min(from, to), Math.max(from, to) + 1)
  return { ids: new Set([...state.ids, ...span]), anchor: state.anchor }
}

export type HeaderState = 'none' | 'some' | 'all'

/** 머리의 체크 상자 — `ids` 는 그 표에 지금 서 있는 행. */
export function headerState(state: SelectionState, ids: readonly string[]): HeaderState {
  const picked = ids.filter((id) => state.ids.has(id)).length
  if (picked === 0) return 'none'
  return picked === ids.length ? 'all' : 'some'
}

/** 머리의 체크 상자를 눌렀다 — 다 골라져 있으면 그 행들을 풀고, 아니면 모두 고른다. */
export function toggleAll(state: SelectionState, ids: readonly string[]): SelectionState {
  const next = new Set(state.ids)
  if (headerState(state, ids) === 'all') for (const id of ids) next.delete(id)
  else for (const id of ids) next.add(id)
  return { ids: next, anchor: null }
}

/** 화면에 없는 행을 고름에서 뺀다. 바뀐 것이 없으면 **같은 객체**를 돌려준다. */
export function pruneSelection(state: SelectionState, visible: readonly string[]): SelectionState {
  if (state.ids.size === 0 && state.anchor === null) return state
  const seen = new Set(visible)
  const kept = [...state.ids].filter((id) => seen.has(id))
  const anchor = state.anchor !== null && seen.has(state.anchor) ? state.anchor : null
  if (kept.length === state.ids.size && anchor === state.anchor) return state
  return { ids: new Set(kept), anchor }
}

// ── 막대의 글 ─────────────────────────────────────────────────────────

/** 고른 수 — 더 불러올 행이 남았으면 "불러온 것 가운데"라고 말한다(불러오지 않은 행은 고르지 않는다). */
export function selectedText(count: number, loaded: number, hasMore: boolean): string {
  return hasMore ? `불러온 ${loaded}개 중 ${count}개 고름` : `${count}개 고름`
}

export function overLimitText(count: number, max: number): string {
  return `한 번에 ${max}개까지입니다 — ${count - max}개를 풀어 주세요.`
}

export function overDuplicateLimitText(count: number, max: number): string {
  return `복제는 한 번에 ${max}개까지입니다 — ${count - max}개를 풀어 주세요.`
}

export function trashedRowsText(done: number, skipped: number): string {
  return `${done}개를 휴지통으로 보냈습니다.${skipped > 0 ? ` ${skipped}개는 이미 없어 건너뛰었습니다.` : ''}`
}

export function skippedText(skipped: number): string {
  return skipped > 0 ? `${skipped}개는 이미 없어 건너뛰었습니다.` : ''
}

// ── 속성 바꾸기가 받는 유형 ───────────────────────────────────────────

/** 여러 행에 한꺼번에 쓸 수 있는 셀 타입 — 제목 · 계산 · 자동 속성 · relation · 파일 · 장소는 없다. */
export const BULK_SET_TYPES = [
  'rich_text',
  'number',
  'checkbox',
  'date',
  'select',
  'multi_select',
  'status',
  'url',
  'email',
  'phone_number',
  'people',
] as const

export type BulkSetType = (typeof BULK_SET_TYPES)[number]

export function isBulkSetType(type: unknown): type is BulkSetType {
  return (BULK_SET_TYPES as readonly unknown[]).includes(type)
}

// ── 저장소 ────────────────────────────────────────────────────────────

/** 일괄 명령이 끝난 뒤 표들이 받는 것. */
export type BulkChange =
  | { readonly kind: 'trashed'; readonly ids: readonly string[] }
  | { readonly kind: 'set'; readonly propertyId: string; readonly rows: readonly RowJson[]; readonly names: Readonly<Record<string, string>> }
  | { readonly kind: 'duplicated'; readonly copies: readonly { readonly sourceId: string; readonly row: RowJson }[] }
  | { readonly kind: 'reload' }
  /** 고른 것을 함께 끌어 옮겼다(MR-3) — 화면은 `patch` 에 제 덩이(가로줄) 키를 주고 받은 것을 그린다. `ids` 가 비면 지금 것을 묻는 것뿐이다. */
  | { readonly kind: 'moved'; readonly ids: readonly string[] }

/**
 * 답을 카드의 상태에 반영하는 셈(MR-2 · `row-selection-apply.ts`) — 막대(늦게 받는다)가 함께 건넨다. 갤러리 · 보드의 처음 받는 JS 에 싣지 않는다.
 * `reload` 에는 없는 것과 같다(그대로 돌려준다).
 */
export type BulkPatch = {
  /** `key` — 덩이의 키(함께 끌기 `moved` 만 읽는다). */
  readonly rows: (rows: readonly RowJson[], key?: string) => readonly RowJson[]
  /** `lane` — 가로줄의 키(`moved` 만 읽는다). */
  readonly groups: <G extends { readonly rows: readonly RowJson[]; readonly count: number }>(groups: readonly G[], lane?: string) => readonly G[]
}

export type SelectionParticipant = {
  /** 화면에 선 차례(그룹 덩이의 자리). */
  readonly rank: () => number
  /** 지금 서 있는 행 — 접힌 그룹이면 빈 목록. */
  readonly ids: () => readonly string[]
  readonly hasMore: () => boolean
  readonly apply: (change: BulkChange, patch: BulkPatch) => void
}

export type SelectionSnapshot = SelectionState & {
  /** 지금 서 있는 행의 수. */
  readonly loaded: number
  /** 더 불러올 행이 남았는가. */
  readonly hasMore: boolean
}

export const EMPTY_SNAPSHOT: SelectionSnapshot = { ...EMPTY_SELECTION, loaded: 0, hasMore: false }

export type RowSelectionStore = ReturnType<typeof createRowSelectionStore>

export function createRowSelectionStore() {
  const participants = new Set<SelectionParticipant>()
  const listeners = new Set<() => void>()
  let snapshot: SelectionSnapshot = EMPTY_SNAPSHOT

  const ordered = () => [...participants].sort((a, b) => a.rank() - b.rank())
  // 여러 값 그룹(다중 선택 · 사람)은 같은 행이 여러 덩이 · 열에 선다 — 고름은 행의 것이라 한 번만 센다(겹친 id 는 서버가 거부한다)
  const visible = (): string[] => [...new Set(ordered().flatMap((p) => p.ids()))]

  /** 새 상태를 화면의 행에 맞춰 놓는다 — 바뀐 것이 없으면 알리지 않는다. */
  const put = (state: SelectionState) => {
    const ids = visible()
    const pruned = pruneSelection(state, ids)
    const hasMore = [...participants].some((p) => p.hasMore())
    if (pruned.ids === snapshot.ids && pruned.anchor === snapshot.anchor && ids.length === snapshot.loaded && hasMore === snapshot.hasMore) return
    snapshot = { ids: pruned.ids, anchor: pruned.anchor, loaded: ids.length, hasMore }
    for (const listener of listeners) listener()
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot: (): SelectionSnapshot => snapshot,
    register(participant: SelectionParticipant) {
      participants.add(participant)
      return () => {
        participants.delete(participant)
        put(snapshot)
      }
    },
    /** 표의 행이 바뀌었다 — 사라진 행을 뺀다. */
    sync: () => put(snapshot),
    toggle: (id: string) => put(toggleRow(snapshot, id)),
    /** `order` 를 주면 그 안에서만 사이를 고른다(보드의 한 열 — 앞서 고른 행이 거기 없으면 이 행만). */
    range: (id: string, order?: readonly string[]) => put(selectRange(snapshot, id, order ?? visible())),
    toggleAll: (ids: readonly string[]) => put(toggleAll(snapshot, ids)),
    /** 더해 고른다(열의 카드 모두 · 불러온 것 모두). */
    add: (ids: readonly string[]) => put({ ids: new Set([...snapshot.ids, ...ids]), anchor: snapshot.anchor }),
    addAll: () => put({ ids: new Set([...snapshot.ids, ...visible()]), anchor: snapshot.anchor }),
    clear: () => put(EMPTY_SELECTION),
    /** 고른 행 — 화면에 선 차례대로. */
    selected: (): string[] => visible().filter((id) => snapshot.ids.has(id)),
    /** 이 행을 잡아 끌면 함께 가는 것(MR-3) — 고른 것이고 둘 이상이면 고른 것 모두(화면의 차례) · 아니면 잡은 것 하나. */
    dragging: (id: string): readonly string[] => (snapshot.ids.size > 1 && snapshot.ids.has(id) ? visible().filter((v) => snapshot.ids.has(v)) : [id]),
    broadcast(change: BulkChange, patch: BulkPatch) {
      for (const participant of ordered()) participant.apply(change, patch)
    },
  }
}
