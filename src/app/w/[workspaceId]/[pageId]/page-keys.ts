/**
 * 한 화면에 본문이 둘일 때(페이지 + 본문의 표에서 연 행 피크 · IB-4) 페이지 단축키를 받을 쪽 — 하나만 받는다
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강] 페이지 열기 모드 ⑧
 *
 * 편집기마다 `window` 에 거는 단축키(찾기 · 제안 모드)는 둘이 서면 둘 다 움직인다. 규칙: **포커스가 바깥 본문에 있으면 바깥, 아니면 피크**. 피크를
 * 연 자리(표의 "열기" · 그 칸)에 그대로 남은 포커스는 바깥을 고른 것이 아니다 — 막 연 피크의 것이다. 가운데 보기는 모달이라 늘 피크다.
 */

import { containsAcrossLayers } from '../anchored-layer'

/** 피크가 선 때의 포커스 — 열려 있지 않으면 undefined. */
let opener: Element | null | undefined

/** 피크가 섰다 · 다른 행으로 바뀌었다(`true`) · 닫혔다(`false`) — `page-peek.tsx` 가 부른다. */
export function markPeekOpen(open: boolean): void {
  opener = open ? document.activeElement : undefined
}

/** 본문 위에 피크가 떠 있다 — 본문의 표는 이때 Esc 를 쓰지 않고 피크에 넘긴다. */
export const isPeekOpen = (): boolean => opener !== undefined

/** 피크를 연 뒤로 포커스가 움직이지 않았다 — 연 자리(표의 그 칸)에 남아 있다. 주소로 바로 열었으면 연 자리가 없다. */
export const isFocusLeftBehind = (): boolean => opener != null && opener !== document.body && opener === document.activeElement

/** `pageId` 의 화면이 지금 페이지 단축키를 받는가 — 본문이 하나뿐인 화면이면 늘 그렇다. */
export function ownsPageKeys(pageId: string): boolean {
  const outer = document.querySelector('[data-frame="page"]')
  const peek = document.querySelector('[data-frame="peek"]')
  if (outer === null || peek === null) return true
  const outside = peek.closest('[aria-modal="true"]') === null && !isFocusLeftBehind() && containsAcrossLayers(outer, document.activeElement)
  return (outside ? outer : peek).getAttribute('data-frame-page') === pageId
}
