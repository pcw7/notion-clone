/**
 * 표 머리의 컬럼 순서 끌기 — 놓을 자리 계산(CW-1 · F-04-02).
 *
 * 순수 함수만 둔다(DOM 을 모른다) — 화면은 머리 칸(`th`)의 가로 범위를 모아 넘기고, 돌아온 `beforeId` 를 그대로
 * `PATCH …/columns/<id>` 의 `beforeId` 로 보낸다. `beforeId` 는 **화면에서 바로 뒤의 보이는 컬럼**이다(숨긴 컬럼은 화면에 없고,
 * 그 사이의 순서 키는 서버가 계산한다 — `moveViewColumn`).
 */

/** 머리 칸 하나의 가로 범위(뷰포트 좌표). */
export type HeaderSpan = { readonly id: string; readonly left: number; readonly right: number }

/** 이 거리(px)보다 덜 움직이고 떼면 끌기가 아니라 클릭이다 — 보드의 카드 끌기와 같다. */
export const COLUMN_DRAG_THRESHOLD_PX = 4

export type ColumnDrop = {
  /** 끌던 컬럼이 들어갈 자리 — 이 컬럼의 앞. `null` 이면 맨 뒤. */
  readonly beforeId: string | null
  /** 표시선이 서는 머리 칸 — `side` 쪽 가장자리. */
  readonly markId: string
  readonly side: 'before' | 'after'
}

/**
 * 포인터의 가로 위치 `x` 에서 `draggedId` 를 놓을 자리. 칸의 왼쪽 절반이면 그 칸 앞, 오른쪽 절반이면 그 칸 뒤.
 * 제자리(자기 앞 · 자기 뒤)이거나 칸이 하나뿐이면 `null` — 옮길 것이 없다.
 */
export function columnDropAt(spans: readonly HeaderSpan[], draggedId: string, x: number): ColumnDrop | null {
  const from = spans.findIndex((s) => s.id === draggedId)
  if (from < 0 || spans.length < 2) return null

  // 삽입 자리 — 중간점보다 왼쪽인 첫 칸의 앞, 없으면 맨 뒤
  let at = spans.length
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i]!
    if (x < (s.left + s.right) / 2) {
      at = i
      break
    }
  }
  // 자기 앞(at === from) · 자기 뒤(at === from + 1)는 같은 자리다
  if (at === from || at === from + 1) return null

  const before = spans[at]
  if (before !== undefined) return { beforeId: before.id, markId: before.id, side: 'before' }
  return { beforeId: null, markId: spans[spans.length - 1]!.id, side: 'after' }
}

/** 컬럼 id 목록에서 `id` 를 `beforeId` 앞으로(`null` 이면 맨 뒤) 옮긴 새 목록. 모르는 id 면 그대로. */
export function reorderIds(ids: readonly string[], id: string, beforeId: string | null): string[] {
  if (!ids.includes(id) || (beforeId !== null && !ids.includes(beforeId)) || beforeId === id) return [...ids]
  const rest = ids.filter((x) => x !== id)
  const at = beforeId === null ? rest.length : rest.indexOf(beforeId)
  return [...rest.slice(0, at), id, ...rest.slice(at)]
}

/**
 * 메뉴의 "왼쪽 · 오른쪽으로 옮기기" — 한 칸 옮기는 `beforeId`. 갈 곳이 없으면(양 끝 · 모르는 id) `undefined`
 * (`null` 은 "맨 뒤로"라는 값이므로 없음과 구분한다).
 */
export function stepBeforeId(ids: readonly string[], id: string, direction: 'left' | 'right'): string | null | undefined {
  const at = ids.indexOf(id)
  if (at < 0) return undefined
  if (direction === 'left') return at === 0 ? undefined : ids[at - 1]
  if (at === ids.length - 1) return undefined
  return ids[at + 2] ?? null
}
