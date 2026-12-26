/**
 * 블록 메뉴의 하위 메뉴가 설 자리 — BM-1 · F-01-08 (순수 · 화면 좌표)
 *
 * 블록 메뉴는 길면 안에서 구른다(`overflow-y: auto`). 하위 메뉴를 그 안에 `position: absolute` 로 세우면 스크롤 상자에 잘려, 하위 메뉴를
 * 열 때마다 메뉴 전체가 옆으로 굴렀다. 그래서 화면 기준(`position: fixed`)으로 세우고 자리를 여기서 센다.
 *
 *   · 메뉴의 오른쪽 — 자리가 없으면 왼쪽 — 둘 다 없으면(좁은 화면) 오른쪽 끝에 맞춰 메뉴 위에 겹친다
 *   · 위아래는 그 항목의 높이에서 시작하고, 화면 밖으로 나가면 안으로 당긴다
 */

export type Box = { readonly top: number; readonly left: number; readonly right: number }
export type Size = { readonly width: number; readonly height: number }

/** 화면 끝과 두는 틈. */
const EDGE = 8
/** 메뉴와 하위 메뉴 사이. */
const GAP = 2
/** 하위 메뉴의 안쪽 여백 — 첫 항목이 연 항목과 같은 높이에 서게 올린다. */
const PADDING = 4

/** 블록 핸들 한 줄의 높이 — 블록 메뉴는 이 줄 바로 밑에 선다(`block-gutter.tsx`). */
export const HANDLE_HEIGHT_PX = 24

/**
 * 블록 메뉴 자신을 화면 안에 세우려면 옮길 거리(MV-2) — 메뉴는 핸들 줄 바로 밑(프레임 기준)에 서므로, 좁은 화면에서는 왼쪽이 · 화면 아래쪽 블록에서는
 * 끝이 화면 밖으로 나갔다.
 *
 *   · 아래에 자리가 없으면 핸들 줄 **위**에 선다 — 줄을 덮으면 마우스 밑에 항목이 놓여 누르려던 적 없는 것이 골라진다
 *   · 위에도 없으면 화면 안으로 당기고, 메뉴가 화면보다 크면 왼쪽 위 끝을 맞춘다
 *
 * @param reserve 늦게 붙을 줄("마지막 편집")의 높이 — 미리 비워 둔다. 연 뒤에 메뉴가 움직이면 누르려던 항목이 바뀐다
 */
export function placeMenu(menu: Box & { readonly bottom: number }, viewport: Size, reserve: number): { x: number; y: number } {
  const x = Math.max(Math.min(0, viewport.width - EDGE - menu.right), EDGE - menu.left)
  const height = menu.bottom - menu.top + reserve
  if (menu.top + height <= viewport.height - EDGE) return { x, y: 0 }
  const above = menu.top - HANDLE_HEIGHT_PX - height
  const top = above >= EDGE ? above : Math.max(EDGE, viewport.height - EDGE - height)
  return { x, y: Math.min(0, top - menu.top) }
}

export function placeSubmenu(row: Pick<Box, 'top'>, menu: Omit<Box, 'top'>, size: Size, viewport: Size): { top: number; left: number } {
  const right = menu.right + GAP
  const left = menu.left - GAP - size.width
  const x = right + size.width <= viewport.width - EDGE ? right : left >= EDGE ? left : viewport.width - EDGE - size.width
  const y = Math.min(row.top - PADDING, viewport.height - EDGE - size.height)
  return { top: Math.max(EDGE, y), left: Math.max(EDGE, x) }
}
