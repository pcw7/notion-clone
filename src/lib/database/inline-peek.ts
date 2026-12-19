/**
 * 본문 위에 뜬 행 피크가 어느 표의 행인가 — 그 표와 이전 · 다음 행 (IB-4 · F-04-14 · F-02-20 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 IB-1] ㉛ · §3.6 [보강] 페이지 열기 모드 ⑧
 *
 * 데이터베이스 화면은 서버가 첫 화면의 차례로 이웃을 정하지만, 본문의 표는 화면이 스스로 읽은 것이라(고른 탭 · 검색 · 더 불러 둔 행) 서버가 그 차례를
 * 모른다. 그래서 **지금 보이는 차례**에서 화면이 정한다. 같은 행이 여러 표에 보일 수 있다(연결된 뷰) — 마지막으로 든 표가 이긴다.
 */

import { peekNeighbors } from './open-pages.ts'

export type PeekTable<K> = {
  readonly key: K
  /** 지금 보여 주는 행 id — 위에서 아래(여러 그룹에 든 행은 여러 번 나온다). */
  readonly rows: readonly string[]
}

export type PeekSpot<K> = { readonly key: K; readonly prev: string | null; readonly next: string | null }

/**
 * `tables` 는 본문의 차례 · `last` 는 마지막으로 포커스나 누름이 든 표. 어느 표에도 보이지 않으면 null(이전 · 다음이 없다).
 * `pageId` 는 바깥 페이지 — 행 페이지 본문의 표에는 그 행 자신도 있을 수 있는데, 자신은 피크로 열리지 않으므로 이웃에서 건너뛴다.
 */
export function findPeekSpot<K>(tables: readonly PeekTable<K>[], last: K | null, rowId: string, pageId: string): PeekSpot<K> | null {
  const showing = tables.filter((table) => table.rows.includes(rowId))
  const table = showing.find(({ key }) => key === last) ?? showing[0]
  if (table === undefined) return null
  // 같은 행이 두 그룹에 있으면 처음 자리만 — 남기면 "다음"이 두 행 사이를 맴돈다
  const order = [...new Set(table.rows)].filter((id) => id !== pageId)
  return { key: table.key, ...peekNeighbors(order, rowId) }
}
