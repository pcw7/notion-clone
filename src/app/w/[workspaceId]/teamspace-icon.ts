/**
 * teamspace 아이콘의 기본 글자(BD-3 — `teamspace-messages.ts` 에서 떼어 냈다 · 순수)
 *
 * 사이드바는 이 한 함수만 필요한데 문구 모듈 전체(공개 범위 · 멤버 레벨 · 실패 문구 · 묶음 후보 …)를 끌어와 모든 `/w` 화면의 첫 JS 에 실렸다.
 */

/** 아이콘이 없을 때의 표시 — 7c-2 부터 사이드바가 쓰던 그 글자. */
export const DEFAULT_TEAMSPACE_ICON = '▣'

export function teamspaceIcon(icon: string | null | undefined): string {
  return icon ?? DEFAULT_TEAMSPACE_ICON
}
