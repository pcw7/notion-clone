/**
 * 댓글 스레드의 주소(CL-1 · F-05-08) — `/w/{ws}/{pageId}?d={discussionId}`. 새 라우트는 없다. 인박스의 댓글 알림도 같은 주소다.
 *
 * 받는 쪽은 `comment-panel-control.tsx` 다: `d` 를 읽어 패널을 열고 주소에서 지운다(새로 고침 · 뒤로 가기마다 다시 열리지 않게).
 */

const PARAM = 'd'

export function commentLinkPath(workspaceId: string, pageId: string, discussionId: string): string {
  return `/w/${workspaceId}/${pageId}?${PARAM}=${encodeURIComponent(discussionId)}`
}

/** 그 주소에서 `d` 만 뺀 것(경로 + 남은 매개변수 + `#블록`). */
export function withoutCommentParam(href: string): string {
  const url = new URL(href)
  url.searchParams.delete(PARAM)
  return url.pathname + url.search + url.hash
}
