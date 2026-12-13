/**
 * 모달의 포커스 가두기 — 순수 판정 (FT-1 · F-12 · DOM 을 모르는 모듈)
 *
 * 정본: 00-canonical-data-model.md [보강 FT-1] 모달의 포커스
 *
 * 화면을 덮는 배경이 깔린 대화 상자(`aria-modal="true"`)는 Tab 이 상자 밖으로 나가면 안 된다. 어디로 옮길지만 여기서 정하고, 실제
 * 포커스 이동 · 보이는 항목 거르기는 `src/app/use-focus-trap.ts` 가 한다.
 */

/** Tab 정지점이 될 수 있는 것들(disabled · tabindex=-1 제외). 보이는지는 부르는 쪽이 따로 거른다. */
export const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"]):not([disabled])',
  '[contenteditable="true"]',
].join(', ')

/** 옮길 자리 — `first` 첫 항목 · `last` 마지막 항목 · `box` 상자 자체(항목이 없을 때) · null 은 브라우저가 알아서(키를 그대로 둔다). */
export type TrapTarget = 'first' | 'last' | 'box' | null

/**
 * Tab 한 번에 포커스를 어디로 옮기는가.
 *
 * `count` 는 보이는 항목 수 · `activeIndex` 는 지금 포커스가 항목 중 몇 번째인지(항목이 아니면 -1 — 상자 자체 포함) ·
 * `inside` 는 포커스가 상자 안(상자 자체 포함)에 있는가.
 */
export function trapTarget({ count, activeIndex, shift, inside }: { count: number; activeIndex: number; shift: boolean; inside: boolean }): TrapTarget {
  if (count <= 0) return 'box'
  // 상자 밖이거나 항목이 아닌 자리(상자 자체) — 안쪽 끝으로 끌어들인다
  if (!inside || activeIndex < 0) return shift ? 'last' : 'first'
  if (shift && activeIndex === 0) return 'last'
  if (!shift && activeIndex === count - 1) return 'first'
  return null
}
