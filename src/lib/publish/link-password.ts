/**
 * 공개 링크 암호의 길이(UL-1) — 화면(게시 탭 · 암호 화면)과 서버가 함께 쓴다. DB · node 모듈을 읽지 않는다.
 *
 * 공유용 암호라 계정 비밀번호의 정책을 쓰지 않는다. 앞뒤 공백은 지우지 않는다. 길이는 HTML 의 `minlength` · `maxlength` 와 같게 센다.
 */

export const LINK_PASSWORD_MIN = 4
export const LINK_PASSWORD_MAX = 128

export function isLinkPassword(value: unknown): value is string {
  return typeof value === 'string' && value.length >= LINK_PASSWORD_MIN && value.length <= LINK_PASSWORD_MAX
}
