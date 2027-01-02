/**
 * 올려놓는 창의 시간 · 자리 — 본문의 링크 창(LH-1)과 AI 답의 출처 창(SC-1)이 함께 쓴다.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 LH-1] ② · [보강 SC-1] ②
 */

/** 마우스를(키보드 포커스를) 이만큼 두면 선다. */
export const HOVER_OPEN_AFTER_MS = 300
/** 떠나면 이만큼 뒤에 접는다(창 위로 옮기면 남는다). */
export const HOVER_CLOSE_AFTER_MS = 200

export type HoverAnchor = { readonly top: number; readonly bottom: number; readonly left: number }

/** 여러 줄에 걸친 글이면 마우스가 있는 줄의 상자 — 아니면 전체. */
export function rectAt(element: Element, x: number, y: number): DOMRect {
  const rects = [...element.getClientRects()]
  return rects.find((r) => r.left <= x && x <= r.right && r.top <= y && y <= r.bottom) ?? element.getBoundingClientRect()
}

/**
 * 창을 대상의 아래에 — 화면 밖으로 나가지 않게 옆은 안으로 밀고, 아래에 자리가 없으면 위로 올린다. `at` 은 창의 `top` · `left` 가 재는 틀의
 * 좌표다(`left` 는 부르는 쪽이 style 로 준다).
 */
export function placeHoverCard(root: HTMLElement, at: HoverAnchor): void {
  root.style.marginLeft = ''
  root.style.top = `${at.bottom + 4}px`
  const { left, right, bottom, height } = root.getBoundingClientRect()
  const over = right - (document.documentElement.clientWidth - 8)
  if (left < 8 || over > 0) root.style.marginLeft = `${Math.max(-over, 8 - left)}px`
  if (bottom > window.innerHeight - 8) root.style.top = `${at.top - height - 4}px`
}
