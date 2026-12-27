/**
 * 고르개의 Enter — 친 말의 답에서만 고른다 (FX-26 · 정본 §3.5 [보강 FX-26])
 *
 * 서버에 물어 후보를 받는 고르개는 답이 오기 전까지 **앞 검색어의 목록**을 보여 준다. 그때의 Enter 는 기억해 두었다가 답이 오면 첫 줄을 고른다.
 * 순수한 판정 둘(`enterAction` · `heldAction`)과 그것을 쥐는 훅 하나(`useHeldEnter`)다 — 고르개마다 다시 짜지 않는다.
 */

import { useLayoutEffect, useRef, useState } from 'react'

/** 목록이 어느 검색어의 답인가 — `null` 은 아직 답이 없다. `failed` 는 묻기에 실패했다("없다"가 아니다). */
export type PickerAnswer = { readonly for: string | null; readonly failed?: boolean } | null

export type EnterAction = 'pick' | 'hold' | 'ignore'

/** 지금 목록이 옛것인가 — `aria-busy`. */
export const isStaleList = (current: string, answer: PickerAnswer): boolean => answer?.for !== current

/** Enter 를 눌렀다. `moved` 는 지금 검색어에서 ↑↓ 로 줄을 골랐다. */
export function enterAction(current: string, answer: PickerAnswer, moved: boolean): EnterAction {
  if (moved) return 'pick'
  if (answer?.for === current) return answer.failed ? 'ignore' : 'pick'
  // 빈 검색어(막 열었다)는 기다리지 않는다
  return current === '' ? 'ignore' : 'hold'
}

/** 기억해 둔 Enter(`held` = 누를 때의 검색어)를 어떻게 하는가. `current` 가 null 이면 목록이 닫혔다. */
export function heldAction(held: string, current: string | null, answer: PickerAnswer): 'run' | 'wait' | 'drop' {
  if (held !== current) return 'drop'
  if (answer?.for !== current) return 'wait'
  return answer.failed ? 'drop' : 'run'
}

/**
 * `run` 은 답이 온 렌더의 것이 불린다(그 목록의 첫 줄을 고른다). 돌려주는 객체는 바뀌지 않는다 — `window` 에 다는 처리기에서 써도 낡지 않는다.
 * 글자를 더 치면 · ↑↓ · 누르기 · 포커스를 잃으면 기억을 버린다. 고르개가 내려가면 함께 사라진다.
 */
export function useHeldEnter(current: string | null, answer: PickerAnswer, run: () => void) {
  const box = useRef({ current, answer, held: null as string | null, moved: false })
  useLayoutEffect(() => {
    const s = box.current
    if (s.current !== current) s.moved = false
    s.current = current
    s.answer = answer
    if (s.held === null) return
    const next = heldAction(s.held, current, answer)
    if (next === 'wait') return
    s.held = null
    if (next === 'run') run()
  })
  const [api] = useState(() => ({
    /** ↑↓ — 줄이 있으면 보이는 줄을 고르는 중이다. */
    arrow(hasRows: boolean): void {
      box.current.held = null
      box.current.moved = hasRows
    },
    /** `pick` 이면 강조된 줄을 지금 고른다. 눌러 둔 Enter 의 되풀이는 아무것도 바꾸지 않는다. */
    enter(repeat: boolean): EnterAction {
      const s = box.current
      if (repeat || s.current === null) return 'ignore'
      const action = enterAction(s.current, s.answer, s.moved)
      s.held = action === 'hold' ? s.current : null
      if (s.held !== null) {
        const drop = () => {
          box.current.held = null
        }
        window.addEventListener('pointerdown', drop, { capture: true, once: true })
        document.activeElement?.addEventListener('blur', drop, { once: true })
      }
      return action
    },
  }))
  return api
}
