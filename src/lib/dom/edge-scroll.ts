/**
 * 가장자리 자동 스크롤의 순수 부분 — SD-3 (사이드바) · AS-1 (데이터베이스) 가 같이 쓴다. DOM 을 읽는 것은 `scrollerOf` 하나뿐이다.
 *
 * `src/lib/block/tree-drop.ts` 에 있던 `edgeScrollDelta` 를 옮겼다(그 파일은 다시 내보낸다) — 데이터베이스 번들이 트리 판정 전체를 싣지 않게.
 */

/**
 * 가장자리 자동 스크롤(SD-3) — 끄는 포인터가 스크롤 상자의 위 · 아래(가로면 왼 · 오른) `zone` px 안에 있으면 그 프레임에 굴릴 px.
 * 위(왼)는 음수 · 아래(오른)는 양수 · 가장자리에 가까울수록 빠르다(안쪽 끝 0 → 가장자리 `max`) · 상자 밖으로 나간 포인터는 끝값으로 묶는다 ·
 * 영역 밖(가운데)은 0. 상자가 `2 * zone` 보다 작으면 두 영역이 겹치지 않게 `zone` 을 반으로 줄인다.
 * 가로는 `pointer` 에 x · `top`/`bottom` 에 left/right 를 넣는다(AS-1).
 */
export function edgeScrollDelta(pointerY: number, top: number, bottom: number, options: { readonly zone: number; readonly max: number }): number {
  const height = bottom - top
  if (!(height > 0)) return 0
  const zone = Math.min(options.zone, height / 2)
  if (!(zone > 0)) return 0
  const fromTop = top + zone - pointerY
  if (fromTop > 0) return -options.max * Math.min(1, fromTop / zone)
  const fromBottom = pointerY - (bottom - zone)
  if (fromBottom > 0) return options.max * Math.min(1, fromBottom / zone)
  return 0
}

/**
 * 끌기를 시작할 때 잰 좌표(`from` 의 스크롤)에서 굴러간 만큼(`now`)을 포인터에 더해, 시작 때의 좌표계로 옮긴다 — AS-1.
 * 내용이 `dx` 만큼 왼쪽으로 굴렀으면 그 자리 아래의 내용은 시작 때 `dx` 만큼 오른쪽에 있었다. 보드는 카드 사각형을 끌기를 시작할 때 한 번만 재므로(끄는 동안
 * 놓을 자리 표시줄이 끼어 높이가 바뀐다) 굴린 만큼 포인터를 옮겨 같은 판정에 넣는다.
 */
export function contentPoint(
  point: { readonly x: number; readonly y: number },
  from: { readonly left: number; readonly top: number },
  now: { readonly left: number; readonly top: number },
): { readonly x: number; readonly y: number } {
  return { x: point.x + (now.left - from.left), y: point.y + (now.top - from.top) }
}

/** 이 요소를 담은 가장 가까운 세로 스크롤 틀 — 없으면 문서. */
export function scrollerOf(element: HTMLElement): Element {
  for (let node: HTMLElement | null = element.parentElement; node !== null; node = node.parentElement) {
    const overflow = getComputedStyle(node).overflowY
    if ((overflow === 'auto' || overflow === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return document.scrollingElement ?? document.documentElement
}
