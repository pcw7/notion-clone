/**
 * 코멘트 패널을 여는 DOM 이벤트(BD-1 — `comment-panel.tsx` 에서 떼어 냈다).
 *
 * 본문 편집기는 이 함수 하나만 부른다. 패널 모듈 전체(목록 · 반응 · 답글)를 끌고 오면 패널이 없는 화면(데이터베이스 템플릿 편집)의 첫 JS 가
 * 그만큼 커졌다 — 부르는 쪽과 그리는 쪽이 서로를 모르는 이 방식(검색 오버레이와 같은 규칙)은 그대로다.
 *
 * 어느 페이지의 스레드인지를 함께 싣는다(IB-4) — 본문 위에 행 피크가 뜨면 머리가 둘이라 패널도 둘이다. 패널은 자기 페이지의 것만 받는다.
 */

export const COMMENT_FOCUS_EVENT = 'nc:comment-focus'

export type CommentFocusDetail = { readonly pageId: string; readonly ids: readonly string[] }

/**
 * 패널을 열고 그 스레드를 보여준다 — 본문의 하이라이트를 눌렀을 때 · 방금 만든 스레드.
 *
 * 모듈 스토어를 두지 않고 DOM 이벤트로 알린다(검색 오버레이와 같은 규칙) — 부르는 쪽(본문 편집기)과 그리는 쪽(패널)이
 * 서로를 모르는 것이 이 한 기능에는 충분하고, 상태를 둘로 두지 않는다.
 */
export function openCommentThread(pageId: string, discussionId: string): void {
  window.dispatchEvent(new CustomEvent<CommentFocusDetail>(COMMENT_FOCUS_EVENT, { detail: { pageId, ids: [discussionId] } }))
}

export const COMMENT_REVEAL_EVENT = 'nc:comment-reveal'

export type CommentRevealDetail = { readonly pageId: string; readonly blockId: string }

/**
 * 본문의 그 블록을 화면에 보인다(CL-1 — 댓글 링크로 열었을 때). 편집기가 받아 굴렸으면 참 — 아직 안 붙었거나 그 블록이 아직 없으면 거짓이라
 * 부르는 쪽(패널)이 다시 묻는다.
 */
export function revealCommentBlock(pageId: string, blockId: string): boolean {
  return !window.dispatchEvent(new CustomEvent<CommentRevealDetail>(COMMENT_REVEAL_EVENT, { detail: { pageId, blockId }, cancelable: true }))
}

export const COMMENTS_CHANGED_EVENT = 'nc:comments-changed'

/** 패널에서 코멘트를 쓰고 · 해결하고 · 지웠다 — 편집기가 본문의 표시를 다시 읽는다(KM-1). */
export function announceCommentsChanged(pageId: string): void {
  window.dispatchEvent(new CustomEvent<{ readonly pageId: string }>(COMMENTS_CHANGED_EVENT, { detail: { pageId } }))
}

export const COMMENT_FOCUS_MANY_EVENT = 'nc:comment-focus-many'

/** 겹친 하이라이트를 눌렀다(HL-1) — 그 자리의 스레드 여럿. 패널이 고르개를 세운다. 맨 앞이 처음 열리는 것. */
export function openCommentThreadsAt(pageId: string, discussionIds: readonly string[]): void {
  window.dispatchEvent(new CustomEvent<CommentFocusDetail>(COMMENT_FOCUS_MANY_EVENT, { detail: { pageId, ids: discussionIds } }))
}
