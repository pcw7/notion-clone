/**
 * 본문 안의 표들의 자리 — 어느 표를 켤까(IB-1c) · 본문 위에 뜬 행 피크가 어느 표의 행인가(IB-4 · F-04-14 · F-02-20)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 IB-1] ⑪ ~ ⑬ · ㉛
 *
 * 표(`inline-database.tsx`)와 피크(`page-peek.tsx`)는 서로 다른 나무에 있다(표는 편집기의 DOM 안) — 이 모듈이 둘을 잇는다. 규칙은 DOM 없는 쪽에
 * 있다(`inline-live.ts` · `inline-peek.ts`).
 */

import { createLiveChooser } from '@/lib/database/inline-live'
import { findPeekSpot, type PeekSpot } from '@/lib/database/inline-peek'

const inDocument = (a: Element, b: Element): number => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)

/** 구독할 표 하나 — 이 탭의 화면 하나에 하나다(옆 창의 본문도 같이 센다). 차례는 문서의 차례(위에서 아래). */
export const chooser = createLiveChooser<Element>(inDocument)

/** 바깥 페이지 본문의 표 — 피크 안의 본문에 있는 표는 들지 않는다(그 행은 행 화면으로 연다). */
const tables = new Set<Element>()
const watchers = new Set<() => void>()
/** 바깥 페이지에서 마지막으로 포커스나 누름이 든 표. */
let last: Element | null = null

export function seatOnPage(table: Element): () => void {
  const tell = () => {
    for (const watcher of watchers) watcher()
  }
  tables.add(table)
  tell()
  return () => {
    tables.delete(table)
    if (last === table) last = null
    tell()
  }
}

export function touchOnPage(table: Element): void {
  last = table
}

const byTestId = (...ids: readonly string[]): string => ids.map((id) => `[data-testid="${id}"]`).join()

/** 행 하나가 서는 요소 — 표의 줄 · 보드 · 갤러리의 카드(IB-5a) · 캘린더의 막대 · 타임라인의 줄 · 지도의 핀(IB-5b). */
const ROWS = `tbody tr[data-row-id], ${byTestId('db-board-card', 'db-gallery-card', 'db-cal-event', 'timeline-row', 'db-map-pin')}`

/** 그 안에서 행을 여는 것 — 갤러리 · 캘린더는 카드의 제목 · 타임라인은 막대. 지도의 핀은 자신이다(말풍선을 연다). */
const OPENERS = byTestId('db-row-open', 'db-gallery-open', 'db-cal-event-open', 'timeline-bar')

/**
 * 지금 보이는 행. 접은 그룹 · 가로줄의 것은 DOM 에 있어도 보이지 않는다. 보드는 열마다 위에서 아래로 · 캘린더는 주마다 날짜 차례이고, 여러 자리에 선
 * 것(값이 여럿인 카드 · 주를 넘어 잘린 막대)은 처음 자리로 친다(`findPeekSpot`).
 */
const rowsOf = (table: Element): HTMLElement[] =>
  [...table.querySelectorAll<HTMLElement>(ROWS)].filter(
    (row) => row.closest('[data-testid="db-group"][data-collapsed], [data-testid="db-lane"][data-collapsed]') === null,
  )

const spotOf = (rowId: string, pageId: string): PeekSpot<Element> | null =>
  findPeekSpot(
    [...tables].sort(inDocument).map((key) => ({ key, rows: rowsOf(key).map((row) => row.dataset.rowId ?? '') })),
    last,
    rowId,
    pageId,
  )

/** `useSyncExternalStore` 가 견줄 수 있는 값 — 이전 · 다음 행의 id 를 빈칸으로 이은 글 · 어느 표에도 보이지 않으면 null. */
export function neighborsOf(rowId: string, pageId: string): string | null {
  const spot = spotOf(rowId, pageId)
  return spot === null ? null : `${spot.prev ?? ''} ${spot.next ?? ''}`
}

/** 본문의 표가 섰다 · 행이 바뀌었다(더 불렀다 · 지웠다 · 접었다 · 차례) — 피크가 떠 있는 동안만 본다. */
export function watchTables(listener: () => void): () => void {
  const observer = new MutationObserver(listener)
  const observe = () => {
    observer.disconnect()
    for (const table of tables) observer.observe(table, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-row-id', 'data-collapsed'] })
  }
  const again = () => {
    observe()
    listener()
  }
  observe()
  watchers.add(again)
  return () => {
    observer.disconnect()
    watchers.delete(again)
  }
}

/** 그 행의 표를 켠다 — 피크에서 고친 값이 뒤의 표에 바로 온다(주소로 바로 연 화면에서는 아무도 그 표를 누르지 않았다). */
export function followRow(rowId: string, pageId: string): void {
  const spot = spotOf(rowId, pageId)
  if (spot !== null) chooser.touch(spot.key)
}

/** 그 행의 여는 것으로 포커스를 돌린다 — 표는 굴리지 않는다. */
export function focusRow(rowId: string, pageId: string): void {
  const spot = spotOf(rowId, pageId)
  if (spot === null) return
  const row = rowsOf(spot.key).find((each) => each.dataset.rowId === rowId)
  const opener = row?.matches(byTestId('db-map-pin')) ? row : row?.querySelector<HTMLElement>(OPENERS)
  opener?.focus({ preventScroll: true })
}
