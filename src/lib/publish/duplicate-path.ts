/**
 * 공개 페이지 복제 화면의 주소 (DU-2 · F-06-08 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-2]
 *
 * 신고 화면과 같은 규칙이다 — 사이트 주소(`/s/…`)로 열었어도 토큰 경로이고, 게시 루트가 아니면 `?page=` 로 뿌리를 고른다.
 */

/** 복제 화면의 주소. `rootId` 와 같은 페이지면 `?page=` 를 붙이지 않는다. */
export function duplicateScreenPath(token: string, pageId: string | undefined, rootId?: string): string {
  return pageId === undefined || pageId === rootId ? `/p/${token}/duplicate` : `/p/${token}/duplicate?page=${pageId}`
}

const SCREEN = /^\/p\/[^/]+\/duplicate\/?$/

/**
 * 복제 화면인가 — 이 경로만 바깥 사이트의 틀(iframe) 안에서 열리지 않게 한다(남의 클릭을 가로채 복제시키는 것). 인코딩된 글자
 * (`dupl%69cate`)가 같은 화면으로 풀려도 막히도록 푼 주소로 본다.
 */
export function isDuplicateScreenPath(pathname: string): boolean {
  let decoded = pathname
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    // 풀 수 없는 주소는 그대로 본다
  }
  return SCREEN.test(decoded)
}
