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

export function placeSubmenu(row: Pick<Box, 'top'>, menu: Omit<Box, 'top'>, size: Size, viewport: Size): { top: number; left: number } {
  const right = menu.right + GAP
  const left = menu.left - GAP - size.width
  const x = right + size.width <= viewport.width - EDGE ? right : left >= EDGE ? left : viewport.width - EDGE - size.width
  const y = Math.min(row.top - PADDING, viewport.height - EDGE - size.height)
  return { top: Math.max(EDGE, y), left: Math.max(EDGE, x) }
}
