'use client'

/**
 * 늦게 받는 조각 — 기다리는 동안 아무것도 그리지 않고 **다른 갱신을 막지 않는다** (FX-24).
 *
 * `next/dynamic` 은 `ssr: false` 나 `loading` 이 없으면 기다림의 경계(Suspense)를 두지 않는다. 그런 조각이 처음 그려지면 받을 때까지 화면의 급한
 * 갱신이 **모두** 멈추고, React 는 그사이 입력칸에 친 글을 옛 값으로 되돌린다 — 코멘트에 `@` 를 처음 치면 앞에 친 글이 사라졌다.
 * 경계를 두면 그 일은 없지만 첫 표시가 0.3초까지 밀린다(React 가 대체 화면을 잇달아 갈지 않으려고 늦춘다). 여기서는 둘 다 없다.
 *
 * **글을 치는 동안 저절로 뜨는 조각**에 쓴다(후보 목록 · 블록 손잡이 · 서식 막대 · 마우스가 스치면 뜨는 카드). 눌러서 여는 메뉴 · 창은 `dynamic`
 * 그대로 둔다 — 받을 때까지 옛 화면을 두었다가 한 번에 바꾸는 것에 포커스 처리가 맞춰져 있다. 서버에서는 아무것도 그리지 않는다.
 *
 * 받지 못하면(네트워크 · 새 배포) 비워 둔다 — 다음에 설 때 다시 받는다.
 */

import { useEffect, useReducer, type ComponentType } from 'react'

export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  const box: { part: ComponentType<P> | null } = { part: null }
  return function LazyPart(props: P) {
    const [, arrived] = useReducer((n: number) => n + 1, 0)
    const Part = box.part
    useEffect(() => {
      if (box.part !== null) return
      let alive = true
      load().then(
        (part) => {
          box.part = part
          if (alive) arrived()
        },
        () => undefined,
      )
      return () => {
        alive = false
      }
    }, [])
    return Part === null ? null : <Part {...props} />
  }
}
