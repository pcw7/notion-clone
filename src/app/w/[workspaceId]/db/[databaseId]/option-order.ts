/**
 * 고르개의 옵션 줄 순서 바꾸기 — 놓을 자리 · 한 칸 옮기기 · 화면의 새 차례(OP-1 · F-03-04 · 정본 §3.5 [보강 OP-1]).
 *
 * 순수 함수만 둔다(DOM 을 모른다). 목록은 서버가 읽어 주는 차례(status 는 그룹 → 순서 키)이고, **status 는 같은 그룹 안에서만** 옮긴다 —
 * 다른 그룹의 줄은 기준이 될 수 없다(서버도 `invalid_position` 으로 거부한다).
 */

import type { SelectOption } from '@/lib/database/property-types'

/** 옮길 자리 — 기준 옵션의 앞 또는 뒤(서버 `POST …/options/<id>/move` 의 몸체와 같다). */
export type OptionPlace = { readonly beforeOptionId: string } | { readonly afterOptionId: string }

/** 줄 하나의 세로 범위(뷰포트 좌표) — 화면이 모아 넘긴다. */
export type OptionSpan = { readonly id: string; readonly top: number; readonly bottom: number }

/** 이 거리(px)보다 덜 움직이고 떼면 끌기가 아니라 클릭이다 — 컬럼 끌기와 같다. */
export const OPTION_DRAG_THRESHOLD_PX = 4

const baseOf = (place: OptionPlace): string => ('beforeOptionId' in place ? place.beforeOptionId : place.afterOptionId)

/** 같은 그룹인가(select 는 그룹이 없어 모두 같다). */
const sameGroup = (a: SelectOption, b: SelectOption): boolean => a.group === b.group

/**
 * `optionId` 를 `place` 로 옮긴 새 목록. 제자리 · 자기 자신 기준 · 모르는 id · 다른 그룹 기준이면 **같은 배열**(`===`)을 돌려준다.
 */
export function moveOption(options: readonly SelectOption[], optionId: string, place: OptionPlace): readonly SelectOption[] {
  const moving = options.find((o) => o.id === optionId)
  const base = options.find((o) => o.id === baseOf(place))
  if (moving === undefined || base === undefined || base.id === optionId || !sameGroup(moving, base)) return options
  const rest = options.filter((o) => o.id !== optionId)
  const at = rest.findIndex((o) => o.id === base.id) + ('afterOptionId' in place ? 1 : 0)
  const next = [...rest.slice(0, at), moving, ...rest.slice(at)]
  return next.every((o, i) => o === options[i]) ? options : next
}

/** 메뉴의 "위로 · 아래로 옮기기" — 같은 그룹의 바로 위 · 아래 옵션 앞 · 뒤. 갈 곳이 없으면(맨 위 · 맨 아래 · 모르는 id) `undefined`. */
export function stepPlace(options: readonly SelectOption[], optionId: string, direction: 'up' | 'down'): OptionPlace | undefined {
  const moving = options.find((o) => o.id === optionId)
  if (moving === undefined) return undefined
  const peers = options.filter((o) => sameGroup(o, moving))
  const at = peers.findIndex((o) => o.id === optionId)
  if (direction === 'up') return at > 0 ? { beforeOptionId: peers[at - 1]!.id } : undefined
  return at < peers.length - 1 ? { afterOptionId: peers[at + 1]!.id } : undefined
}

/**
 * 포인터의 세로 위치 `y` 에서 `draggedId` 를 놓을 자리와 표시선 — 같은 그룹의 줄 가운데에서, 줄의 윗절반이면 그 줄 앞 · 아랫절반이면 그
 * 줄 뒤. 제자리이거나 갈 자리가 없으면 `null`. 표시선은 `markId` 줄의 `side` 쪽 가장자리다.
 */
export function optionDropAt(
  options: readonly SelectOption[],
  spans: readonly OptionSpan[],
  draggedId: string,
  y: number,
): { readonly place: OptionPlace; readonly markId: string; readonly side: 'before' | 'after' } | null {
  const dragged = options.find((o) => o.id === draggedId)
  if (dragged === undefined) return null
  const peers = spans.filter((s) => options.find((o) => o.id === s.id)?.group === dragged.group)
  if (peers.length < 2 || !peers.some((s) => s.id === draggedId)) return null

  // 가장 가까운 줄의 중간점으로 앞 · 뒤를 가른다 — 같은 그룹의 첫 줄보다 위는 맨 앞, 마지막 줄보다 아래는 맨 뒤
  let target = peers[peers.length - 1]!
  let side: 'before' | 'after' = 'after'
  for (const s of peers) {
    if (y < (s.top + s.bottom) / 2) {
      target = s
      side = 'before'
      break
    }
  }
  if (target.id === draggedId) return null
  const place: OptionPlace = side === 'before' ? { beforeOptionId: target.id } : { afterOptionId: target.id }
  // 제자리(목록이 그대로다)는 요청하지 않는다
  if (moveOption(options, draggedId, place) === options) return null
  return { place, markId: target.id, side }
}
