/**
 * 뷰 탭 끌기의 규칙 — §7 정리 10n-19 (F-04-01 *"탭 드래그 재정렬"*, DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 뷰 탭 순서 바꾸기 ⑤ · [보강 OV-2] ②
 *
 * 화면은 탭의 가로 자리(왼쪽 · 폭)와 포인터의 x 만 넘긴다. 이 함수가 놓을 자리를 정한다 — 서버의 명령(`moveView`)이 받는 모양 그대로
 * ("이 뷰를 `before` 앞에" · null 이면 무리의 맨 뒤).
 *
 * **무리(OV-2)** — 공유 탭이 먼저, 내 나만 보는 탭이 그 뒤에 선다. 두 무리는 따로 차례를 매기고 옮기기는 같은 무리 안에서만이다(서버가 다른 무리의 탭
 * 앞을 400 `invalid_position` 으로 거부한다). 그래서 놓을 자리 · 메뉴의 한 칸 옮기기는 **끌고 있는 탭의 무리 안의 탭만** 후보로 센다 — 포인터가 다른 무리
 * 위에 있어도 놓는 자리는 자기 무리의 끝에서 멈춘다(놓은 뒤 거부되는 화면을 만들지 않는다).
 */

/** 탭 하나의 가로 자리 — 화면의 `getBoundingClientRect` 에서. `personal` 은 나만 보는 탭(없으면 공유). */
export type TabBox = { readonly id: string; readonly left: number; readonly width: number; readonly personal?: boolean }

/** 이만큼 움직여야 끌기다 — 그 전에 놓으면 탭을 여는 클릭이다. */
export const TAB_DRAG_THRESHOLD = 4

/** 같은 무리인가 — `personal` 이 없는 것은 공유다. */
const sameGroup = (a: { readonly personal?: boolean }, b: { readonly personal?: boolean }): boolean => (a.personal === true) === (b.personal === true)

/**
 * 놓을 자리 — 끌고 있는 탭의 무리에서 그 탭을 뺀 나머지 중 가운데가 포인터보다 오른쪽인 첫 탭의 앞(없으면 그 무리의 맨 뒤 = null). **제자리면
 * undefined** — 보내지 않는다. `tabs` 는 화면의 차례(왼쪽부터)다.
 */
export function tabDropBefore(tabs: readonly TabBox[], draggedId: string, pointerX: number): string | null | undefined {
  const dragged = tabs.find((t) => t.id === draggedId)
  if (dragged === undefined) return undefined
  const group = tabs.filter((t) => sameGroup(t, dragged))
  const from = group.findIndex((t) => t.id === draggedId)
  const others = group.filter((t) => t.id !== draggedId)
  const at = others.findIndex((t) => t.left + t.width / 2 > pointerX)
  const index = at < 0 ? others.length : at
  // 제자리 — 끌고 있는 탭이 원래 있던 칸(나머지의 같은 자리)
  if (index === from) return undefined
  return others[index]?.id ?? null
}

/**
 * 끄는 동안 세로 줄을 그릴 x — 놓일 자리의 왼쪽 경계(무리의 맨 뒤면 그 무리의 마지막 탭의 오른쪽 경계). 제자리면 null(줄을 그리지 않는다).
 */
export function tabDropLineX(tabs: readonly TabBox[], draggedId: string, pointerX: number): number | null {
  const before = tabDropBefore(tabs, draggedId, pointerX)
  if (before === undefined) return null
  if (before === null) {
    const dragged = tabs.find((t) => t.id === draggedId)
    const last = tabs.filter((t) => t.id !== draggedId && dragged !== undefined && sameGroup(t, dragged)).at(-1)
    return last === undefined ? null : last.left + last.width
  }
  return tabs.find((t) => t.id === before)!.left
}

/**
 * 메뉴의 "왼쪽으로 · 오른쪽으로 옮기기"가 보낼 `before` — 같은 무리 안의 이웃 한 칸. 갈 곳이 없는 쪽(무리의 끝)이면 **undefined**(항목이 서지 않는다).
 * 오른쪽으로 한 칸은 이웃의 다음 탭 앞이고 그 무리의 맨 뒤면 null 이다(다음 탭이 다른 무리면 그 탭의 앞이 아니다 — 서버가 400).
 */
export function tabStepBefore(
  tabs: readonly { readonly id: string; readonly personal?: boolean }[],
  id: string,
  direction: -1 | 1,
): string | null | undefined {
  const me = tabs.find((t) => t.id === id)
  if (me === undefined) return undefined
  const group = tabs.filter((t) => sameGroup(t, me))
  const at = group.findIndex((t) => t.id === id)
  if (direction < 0) return at > 0 ? group[at - 1].id : undefined
  return at < group.length - 1 ? (group[at + 2]?.id ?? null) : undefined
}
