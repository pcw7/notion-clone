/**
 * 인박스의 페이지 묶음 — 묶는 규칙과 접힘 목록 (IG-1 · F-11-07 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 IG-1]
 *
 * 묶기는 화면의 일이다 — 저장도 서버의 `group_key` 병합도 그대로다. 불러온 줄을 `pageId` 로 묶고, 묶음의 자리는 그 묶음의 **가장 새 줄**의
 * 자리다(서버가 새 것부터 주므로 처음 나온 자리). 묶음 안은 받은 차례 그대로라, "더 보기" 로 온 옛 줄은 이미 있는 묶음의 끝에 붙는다.
 * 페이지가 없는 줄은 묶지 않고 제자리에 홀로 선다.
 */

export type InboxGroup<T> =
  | { readonly kind: 'page'; readonly pageId: string; readonly rows: readonly T[] }
  | { readonly kind: 'single'; readonly row: T }

export function groupInbox<T extends { readonly pageId?: string | null }>(items: readonly T[]): InboxGroup<T>[] {
  const out: InboxGroup<T>[] = []
  const byPage = new Map<string, T[]>()
  for (const item of items) {
    const pageId = item.pageId
    if (!pageId) {
      out.push({ kind: 'single', row: item })
      continue
    }
    const rows = byPage.get(pageId)
    if (rows !== undefined) {
      rows.push(item)
      continue
    }
    const first = [item]
    byPage.set(pageId, first)
    out.push({ kind: 'page', pageId, rows: first })
  }
  return out
}

/** 접어 둔 페이지를 기억하는 수 — 넘으면 오래전에 접은 것부터 버린다. */
export const MAX_FOLDED_PAGES = 200

/** 접거나 편 뒤의 목록 — 새로 접은 것이 뒤로 간다(오래된 것이 앞). */
export function withFolded(folded: Iterable<string>, pageId: string, fold: boolean): string[] {
  const next = [...folded].filter((id) => id !== pageId)
  if (fold) next.push(pageId)
  return next.slice(-MAX_FOLDED_PAGES)
}
