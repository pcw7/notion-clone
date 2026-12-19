/**
 * 끄는 동안 가장자리에서 저절로 굴리는 공용 프레임 루프 — SD-3 (사이드바) · AS-1 (데이터베이스 · F-04-03)
 *
 * 사이드바와 데이터베이스의 끌기는 전부 포인터 이벤트로 직접 만든 것이라(dnd-kit 을 쓰지 않는다 — HANDOFF §3.2-28) 브라우저 DnD 의 자동 스크롤이 없다.
 * 이 루프 하나가 그 대신 한다: 끌기가 **시작된 뒤**(문턱을 넘은 뒤) 켜고, 프레임마다 마지막 포인터 위치로 상자마다 속도를 구해 굴린다(`edgeScrollDelta`
 * — `lib/dom/edge-scroll.ts`). **실제로 굴렀을 때만** `scrolled` 를 부른다 — 포인터가 가만해도 아래 내용이 움직였으니 놓을 자리를 다시 판정하라는 신호다
 * (끝에 닿아 못 굴렀으면 부르지 않는다). 끝나면(놓기 · 취소 · Esc · 언마운트) 돌려받은 `stop` 을 부른다. 사용자가 휠로 굴리는 것은 막지 않는다 —
 * 그 스크롤 이벤트(캡처)에도 같은 `scrolled` 를 불러 굴린 뒤의 자리를 다시 판정한다(지금까지 없던 어긋남 — 휠로 굴리면 표시가 낡았다).
 *
 * - 가로 상자는 포인터가 그 상자의 **세로 범위 안**일 때만 · 세로 상자는 **가로 범위 안**일 때만 굴린다 — 보드 위가 아닌 곳으로 나간 포인터가 보드를
 *   굴리지 않게(사이드바 → 본문도 같다). 상자의 가장자리 밖으로 나간 포인터는 최대 속도(`edgeScrollDelta` 가 끝값으로 묶는다).
 * - 문서 전체가 굴러가는 상자(`document.scrollingElement`)는 창의 크기를 상자로 본다. 요소 상자는 창과 겹치는 부분만.
 * - 지연 모듈 경계: 사이드바의 끌기(`sidebar-tree-drag.ts`)는 이미 지연 로드이고, 데이터베이스는 보드 · 표 · 갤러리가 이 파일을 정적으로 받는다
 *   (아주 작다 — `check:bundle` 이 지킨다).
 */

import { edgeScrollDelta } from '@/lib/dom/edge-scroll'

/** 가장자리에서 이 px 안이면 굴리고, 가장자리에서 한 프레임에 이 px(가운데 쪽으로 갈수록 느리다) — 사이드바(SD-3)에서 정한 값 그대로. */
export const EDGE_SCROLL_ZONE = 48
export const EDGE_SCROLL_MAX = 18

export type ScrollTarget = {
  /** 굴릴 상자 — 문서 전체면 `document.scrollingElement`. */
  readonly element: Element
  readonly axis: 'x' | 'y'
}

export type EdgeScrollOptions = {
  /** 지금 굴릴 상자들 — 프레임마다 읽는다(상자가 그사이 바뀔 수 있다). */
  readonly targets: () => readonly ScrollTarget[]
  /** 마지막 포인터 위치(화면 좌표). */
  readonly point: () => { readonly x: number; readonly y: number }
  /** 굴렀다 — 놓을 자리를 마지막 포인터 위치로 다시 판정한다. */
  readonly scrolled: () => void
}

function boxOf(element: Element): { left: number; top: number; right: number; bottom: number } {
  const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  if (element === document.scrollingElement || element === document.documentElement || element === document.body) return viewport
  const rect = element.getBoundingClientRect()
  return {
    left: Math.max(rect.left, viewport.left),
    top: Math.max(rect.top, viewport.top),
    right: Math.min(rect.right, viewport.right),
    bottom: Math.min(rect.bottom, viewport.bottom),
  }
}

/** 한 프레임 — 상자마다 굴리고, 하나라도 실제로 굴렀으면 true. */
function step(targets: readonly ScrollTarget[], point: { readonly x: number; readonly y: number }): boolean {
  let moved = false
  for (const { element, axis } of targets) {
    const box = boxOf(element)
    const options = { zone: EDGE_SCROLL_ZONE, max: EDGE_SCROLL_MAX }
    if (axis === 'y') {
      if (point.x < box.left || point.x > box.right) continue
      const delta = edgeScrollDelta(point.y, box.top, box.bottom, options)
      if (delta === 0) continue
      const before = element.scrollTop
      element.scrollTop = before + delta
      if (element.scrollTop !== before) moved = true
    } else {
      if (point.y < box.top || point.y > box.bottom) continue
      const delta = edgeScrollDelta(point.x, box.left, box.right, options)
      if (delta === 0) continue
      const before = element.scrollLeft
      element.scrollLeft = before + delta
      if (element.scrollLeft !== before) moved = true
    }
  }
  return moved
}

/** 루프를 켠다 — 돌려받은 함수가 멈춘다(몇 번 불러도 같다). */
export function startEdgeScroll(options: EdgeScrollOptions): () => void {
  let frame: number | undefined
  let stopped = false
  const tick = (): void => {
    frame = undefined
    if (stopped) return
    if (step(options.targets(), options.point())) options.scrolled()
    if (!stopped) frame = requestAnimationFrame(tick)
  }
  // 사용자가 휠로 굴려도(어느 상자든 — 캡처) 같은 판정을 다시 한다 — 굴린 뒤의 자리가 화면의 표시와 어긋나지 않게
  const onScroll = (): void => {
    if (!stopped) options.scrolled()
  }
  window.addEventListener('scroll', onScroll, true)
  frame = requestAnimationFrame(tick)
  return () => {
    stopped = true
    window.removeEventListener('scroll', onScroll, true)
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
}
