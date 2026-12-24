/**
 * 여백을 끌어 블록 고르기 — **시작해도 되는 자리** (MQ-1 · F-01-09 · 정본 [보강 MQ-1])
 *
 * 판단은 여기 하나다: 누른 요소가 **본문을 감싸는 빈 상자**인가. 막을 것(단추 · 입력 · 링크 · 글 · 표 · 제목 · 속성 줄 · 댓글 · 손잡이)을 늘어놓지
 * 않는다 — 그것들은 모두 본문의 **조상이 아니므로** 저절로 빠진다. 새 단추가 생겨도 고칠 것이 없다.
 *
 *   ① `zone` 밖(사이드바 · 상단 바 · 커버)은 아니다.
 *   ② 편집기의 조상(편집기 자신 포함) — 누른 것이 그 상자 자신이라면 그 자리에는 다른 것이 없다(여백 · 아래 빈 자리).
 *   ③ 편집기 안 — 배치 상자(블록 그룹 · 컨테이너 · 컬럼)만. 글 · 내용 노드는 글자 선택의 것이다.
 *   ④ 편집기 아래의 빈 줄(상태 안내 자리처럼 아무것도 담지 않은 것).
 *
 * DOM 전역을 쓰지 않는다 — node 테스트가 가짜 요소로 부른다.
 */

export type MarqueeElement = {
  contains(other: never): boolean
  readonly classList: { contains(name: string): boolean }
  readonly childNodes: { readonly length: number }
  readonly tagName: string
}

/** 편집기 안에서 누를 수 있는 배치 상자 — 들여쓰기 자리 · 컬럼 사이 틈이 여기에 떨어진다. */
export const MARQUEE_LAYOUT_CLASSES = ['blk-group', 'blk-container', 'blk-column', 'blk-column_list'] as const

export function canStartMarquee<E extends MarqueeElement>(target: E, zone: E, editor: E, section: E): boolean {
  const has = (outer: E, inner: E): boolean => outer.contains(inner as never)
  if (!has(zone, target)) return false
  if (has(target, editor)) return true
  if (has(editor, target)) return MARQUEE_LAYOUT_CLASSES.some((name) => target.classList.contains(name))
  return has(section, target) && target.childNodes.length === 0 && (target.tagName === 'P' || target.tagName === 'DIV')
}
