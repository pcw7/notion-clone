/**
 * 표 뷰의 세로 구분선(VL-1 · F-04-02 · 04 `show_vertical_lines` · 정본 [보강 VL-1]).
 *
 * 처음 모양이 긋는 것이라 **끈 것만** `false` 로 적고 켜면 키를 지운다.
 */
export type VerticalLinesConfig = { readonly show_vertical_lines?: false }

/** `view.configuration` 에서 읽는다 — 적힌 것이 `false` 일 때만 긋지 않는다. */
export const showsVerticalLines = (configuration: unknown): boolean =>
  (configuration as { show_vertical_lines?: unknown } | null)?.show_vertical_lines !== false
