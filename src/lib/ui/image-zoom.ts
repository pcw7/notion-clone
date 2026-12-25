/**
 * 이미지 크게 보기의 확대 · 끌기 셈 (IZ-1 · F-01-15 · 정본 §3.4 [보강 IZ-1])
 *
 * 배율은 **원본 픽셀 기준**이다(1 = 원본 크기). 아래 끝은 맞춤(화면에 들어가는 값 · 원본보다 키우지 않으니 1 이하), 위 끝은 400%.
 * 자리(`x` · `y`)와 가리킨 점은 **보는 칸의 가운데에서 잰** px 다 — 그림은 가운데에 놓이고 그만큼 옮겨진다.
 */

export type Size = { readonly w: number; readonly h: number }
export type Point = { readonly x: number; readonly y: number }
export type ZoomView = { readonly scale: number; readonly x: number; readonly y: number }

export const MAX_SCALE = 4

/** 칸에 맞추는 배율 — 원본보다 키우지 않는다. 크기를 모르면(0) 1. */
export function fitScale(natural: Size, box: Size): number {
  if (natural.w <= 0 || natural.h <= 0 || box.w <= 0 || box.h <= 0) return 1
  return Math.min(1, box.w / natural.w, box.h / natural.h)
}

export function clampScale(scale: number, fit: number): number {
  return Math.min(Math.max(MAX_SCALE, fit), Math.max(fit, scale))
}

/** 끌기의 한계 — 칸보다 큰 쪽만 옮길 수 있고, 그림의 가장자리가 칸 안으로 들어오지 않는다. 작은 쪽은 가운데. */
export function clampPan(view: ZoomView, natural: Size, box: Size): ZoomView {
  const limit = (size: number, room: number) => Math.max(0, (size * view.scale - room) / 2)
  const hold = (value: number, max: number) => (max === 0 ? 0 : Math.min(max, Math.max(-max, value)))
  return { scale: view.scale, x: hold(view.x, limit(natural.w, box.w)), y: hold(view.y, limit(natural.h, box.h)) }
}

/** 배율을 바꾼다 — `point` 아래의 그림 점이 제자리에 있고(한계 안에서), 배율은 맞춤~400%. */
export function zoomTo(view: ZoomView, scale: number, point: Point, natural: Size, box: Size): ZoomView {
  const next = clampScale(scale, fitScale(natural, box))
  const ratio = view.scale > 0 ? next / view.scale : 1
  return clampPan({ scale: next, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio }, natural, box)
}
