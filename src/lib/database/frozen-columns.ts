/**
 * 표 뷰의 컬럼 고정 "여기까지 고정" — 경계 포인터 (FZ-1 · F-04-02 · DB 를 모르는 모듈 — 화면도 읽는다)
 *
 * 정본: 00-canonical-data-model.md §3.6 결정표 12번(C-6 부속) · 불변식 V2 · [보강 FZ-1]
 *
 * 저장은 `view.frozen_upto_property_id` 다(0015 · FK ON DELETE SET NULL) — **이 뷰의 컬럼 순서에서 맨 앞부터 그 속성의 자리까지 보이는
 * 컬럼**을 고정한다. 컬럼을 옮기면 경계는 그 컬럼을 따른다(포인터). 그 속성이 이 뷰에서 숨겨져 있으면 그 자리 앞의 보이는 컬럼까지이고,
 * 지운 속성(soft delete)이거나 뷰에 없으면 고정하지 않는다(저장값은 그대로 — 되살리면 돌아온다).
 *
 * 그리는 규칙(`frozenOffsets`): 좁은 화면(md 미만)이면 고정하지 않고, 고정한 폭의 합이 표 상자 폭의 60% 를 넘어도 그리지 않는다(화면이
 * 고정 컬럼으로 막히지 않게). 저장값은 그대로 둔다 — 상자가 넓어지면 다시 선다.
 */

/** 고정한 폭의 합이 표 상자 폭의 이 몫을 넘으면 고정하지 않는다. */
export const FROZEN_MAX_SHARE = 0.6

/** 이 폭(px) 미만의 화면에서는 고정하지 않는다 — Tailwind `md`. */
export const FROZEN_MIN_VIEWPORT = 768

/**
 * 저장된 경계 속성에서 **마지막으로 고정되는 보이는 컬럼**의 id 를 구한다. 고정이 없으면 null.
 *
 * - `columns` — 이 뷰의 컬럼을 뷰 순서로(숨긴 것 포함 · 지운 속성은 들어 있지 않다)
 * - `pointer` — 저장된 `frozen_upto_property_id`
 *
 * 경계가 보이면 그 컬럼 자신, 숨겨져 있으면 그 앞의 보이는 컬럼(없으면 null). 뷰에 없으면(지웠다 · 다른 뷰의 것) null.
 */
export function frozenEdge(columns: readonly { readonly propertyId: string; readonly visible: boolean }[], pointer: string | null): string | null {
  if (pointer === null) return null
  const at = columns.findIndex((c) => c.propertyId === pointer)
  if (at < 0) return null
  for (let i = at; i >= 0; i -= 1) {
    if (columns[i]!.visible) return columns[i]!.propertyId
  }
  return null
}

/**
 * 고정할 컬럼마다 왼쪽 오프셋(앞 컬럼 폭의 합)을 돌려준다. 고정하지 않으면 null.
 *
 * - `widths` — 보이는 컬럼의 폭(px · 순서대로). 자동 폭은 타입별 기본 폭을 그대로 그리므로(`table-fixed`) 그 폭이 실제 폭이다
 * - `frozen` — 고정할 보이는 컬럼 수(경계 컬럼의 자리 + 1). 보이는 수보다 크면 보이는 수로 자른다
 * - `boxWidth` — 표 상자(가로 스크롤 상자)의 보이는 폭 · `wide` — 화면이 md 이상인가
 */
export function frozenOffsets(
  widths: readonly number[],
  frozen: number,
  boxWidth: number,
  wide: boolean,
): readonly number[] | null {
  const n = Math.min(Math.max(Math.trunc(frozen), 0), widths.length)
  if (n <= 0 || !wide || !(boxWidth > 0)) return null
  const offsets: number[] = []
  let left = 0
  for (let i = 0; i < n; i += 1) {
    offsets.push(left)
    left += widths[i]!
  }
  return left > boxWidth * FROZEN_MAX_SHARE ? null : offsets
}
