/**
 * 행 · 카드를 끄는 동안의 `Esc` — 끌기만 그만둔다. 고른 것은 남는다(MR-3 · 정본 [보강 MR-3] ①).
 *
 * 고름을 푸는 `Esc`(표 · 막대)보다 먼저 받아야 해서 `window` 의 capture 에서 듣는다. 표와 갤러리가 함께 쓴다.
 */

/** 듣기를 걸고, 거두는 함수를 돌려준다. `active` 가 거짓이면 아무것도 하지 않는다(다른 곳의 `Esc` 를 삼키지 않는다). */
export function onDragEscape(active: () => boolean, cancel: () => void): () => void {
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !active()) return
    event.preventDefault()
    cancel()
  }
  window.addEventListener('keydown', onKey, true)
  return () => window.removeEventListener('keydown', onKey, true)
}
