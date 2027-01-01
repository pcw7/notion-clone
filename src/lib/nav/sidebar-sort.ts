/**
 * 사이드바 구역을 마지막 수정순으로 (SS-2 · F-02-03 · 정본 [보강 SS-2]) — 순수 함수만(DOM · DB 없음).
 *
 * 맨 위 줄만 늘어놓는다(하위 페이지는 본문 순서 — SO-1). 시각은 화면에 싣지 않는다 — 서버가 늘어놓은 차례만 간다.
 */

import type { SidebarSections } from './sidebar-branches.ts'
import type { SectionKey } from './sidebar-sections.ts'

/** 늘어놓을 것 — 트리의 네 구역과 즐겨찾기의 줄. */
export type SortableSidebar = SidebarSections & { readonly favorites: readonly { readonly id: string }[] }

/** 마지막 수정이 늦은 것부터 — 같으면 원래 차례 · 시각을 모르는 줄은 뒤(서로는 원래 차례). */
export function sortByEdited<T extends { readonly id: string }>(rows: readonly T[], editedAt: ReadonlyMap<string, number>): T[] {
  const at = (row: T): number => editedAt.get(row.id) ?? Number.NEGATIVE_INFINITY
  return [...rows].sort((a, b) => {
    const x = at(a)
    const y = at(b)
    return x === y ? 0 : x > y ? -1 : 1
  })
}

/** 켠 구역의 맨 위 줄 id — 시각을 읽을 것. 켠 구역이 없으면 빈 목록. */
export function editedSortIds(data: SortableSidebar, edited: readonly SectionKey[]): string[] {
  const on = new Set(edited)
  const rows = [
    ...(on.has('favorites') ? data.favorites : []),
    ...(on.has('teamspaces') ? data.teamspaces.flatMap((t) => t.pages) : []),
    ...(on.has('shared') ? data.shared : []),
    ...(on.has('private') ? data.privatePages : []),
    ...(on.has('workspace') ? data.tree : []),
  ]
  return [...new Set(rows.map((row) => row.id))]
}

/** 켠 구역만 늘어놓은 값 — 나머지 목록은 받은 그대로(같은 객체). teamspace 끼리의 차례는 그대로다. */
export function sortSidebarByEdited<T extends SortableSidebar>(data: T, edited: readonly SectionKey[], editedAt: ReadonlyMap<string, number>): T {
  const on = new Set(edited)
  const sorted = <R extends { readonly id: string }>(key: SectionKey, rows: R[]): R[] => (on.has(key) ? sortByEdited(rows, editedAt) : rows)
  return {
    ...data,
    favorites: sorted('favorites', data.favorites as T['favorites'][number][]),
    tree: sorted('workspace', data.tree),
    privatePages: sorted('private', data.privatePages),
    shared: sorted('shared', data.shared),
    teamspaces: on.has('teamspaces') ? data.teamspaces.map((t) => ({ ...t, pages: sortByEdited(t.pages, editedAt) })) : data.teamspaces,
  }
}
