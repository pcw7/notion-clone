/**
 * 로그인 뒤 돌아갈 주소(`?next=`)의 안전 검사 — LR-1 · 정본 §3.2 [보강 LR-1].
 *
 * 서버(화면의 `redirect`)와 클라이언트(로그인 화면의 `goNext`)가 **이 한 함수만** 판정한다. 서버 전용 의존성이 없다.
 *
 * 같은 출처의 경로만 통과한다. 거르는 것:
 *   - `/` 하나로 시작하지 않는 것 · `//` 로 시작하는 것(프로토콜 상대 주소 — 바깥)
 *   - 어디든 `\` — 브라우저는 `\` 를 `/` 로 읽는다(`/\evil.com` → `//evil.com`)
 *   - 제어 문자(0x00–0x1F · 0x7F) — URL 파서는 탭 · 줄바꿈을 지운다(`/<TAB>/evil.com` → `//evil.com`)
 *   - 공백으로 시작 · 스킴(`javascript:` · `https:`) · 너무 긴 것
 *   - 로그인 화면 자체(`/login` · `/logout`) — 되돌이 고리
 * 이중 방어로 가짜 출처에 대고 해석해 출처가 그대로인지도 본다. 돌려주는 값은 해석한 `pathname + search + hash` 다.
 */

export const NEXT_MAX_LENGTH = 2048

const FAKE_ORIGIN = 'http://n.invalid'
const CONTROL_OR_BACKSLASH = /[\u0000-\u001f\u007f\\]/
const LOGIN_PATH = /^\/(?:login|logout)(?:[/?#]|$)/i

export function safeNextPath(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > NEXT_MAX_LENGTH) return null
  if (raw[0] !== '/' || raw[1] === '/') return null
  if (CONTROL_OR_BACKSLASH.test(raw)) return null
  let url: URL
  try {
    url = new URL(raw, FAKE_ORIGIN)
  } catch {
    return null
  }
  if (url.origin !== FAKE_ORIGIN) return null
  const resolved = url.pathname + url.search + url.hash
  if (resolved[0] !== '/' || resolved[1] === '/' || resolved.length > NEXT_MAX_LENGTH) return null
  if (LOGIN_PATH.test(resolved)) return null
  return resolved
}

/** `/login?next=…`(`mfa=1` 을 함께). 안전하지 않은 next 는 붙이지 않는다. */
export function loginHref(next: string | null | undefined, options: { readonly mfa?: boolean } = {}): string {
  const params = new URLSearchParams()
  const safe = safeNextPath(next)
  if (safe !== null) params.set('next', safe)
  if (options.mfa === true) params.set('mfa', '1')
  const query = params.toString()
  return query === '' ? '/login' : `/login?${query}`
}

/**
 * 딥링크의 계정 고르기(MA-1)가 "이 계정으로 열기" 뒤에 보낼 곳 — 원래 주소(`x-notion-path`)를 `safeNextPath` 로 다시 검사한 것.
 * 안전하지 않거나 머리가 없으면 그 워크스페이스의 홈.
 */
export function deepLinkDestination(raw: string | null | undefined, workspaceId: string): string {
  return safeNextPath(raw) ?? `/w/${workspaceId}`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 계정 고르기 폼(MA-1)의 POST 가 끝난 뒤 가는 곳(303 의 Location) — 폼이 싣고 온 `next` 를 `safeNextPath` 로 다시 검사한다. 안전하지 않으면 그
 * 워크스페이스 홈(`workspaceId` 도 uuid 일 때만 — 아니면 `/`). 둘째 단계가 남았으면 그 주소를 들고 로그인 화면(`mfa=1`).
 * 바꾸기가 실패해도 같은 주소로 보낸다 — 지금 계정으로 다시 판정된다.
 */
export function formSwitchLocation(input: { readonly next: unknown; readonly workspaceId: unknown; readonly mfaRequired: boolean }): string {
  const home = typeof input.workspaceId === 'string' && UUID.test(input.workspaceId) ? `/w/${input.workspaceId}` : '/'
  const destination = safeNextPath(typeof input.next === 'string' ? input.next : null) ?? home
  return input.mfaRequired ? loginHref(destination, { mfa: true }) : destination
}

/** 요청 머리 — proxy 가 `/w/…` 요청마다 덮어써서 화면에 넘기는 원래 주소(경로 + 쿼리). */
export const ORIGINAL_PATH_HEADER = 'x-notion-path'

/**
 * proxy 가 머리를 만드는 꼴 — 들어온 머리는 버리고(클라이언트가 보낸 것을 믿지 않는다) 이 요청의 경로 + 쿼리로 덮어쓴다.
 * 안전하지 않은 주소면 머리를 지운다. 클라이언트 이동(RSC 요청)의 캐시 키 `_rsc` 는 돌아갈 주소가 아니라서 뺀다.
 */
export function withOriginalPath(headers: Headers, pathname: string, search: string): Headers {
  const next = new Headers(headers)
  next.delete(ORIGINAL_PATH_HEADER)
  const params = new URLSearchParams(search)
  params.delete('_rsc')
  const query = params.toString()
  const safe = safeNextPath(query === '' ? pathname : `${pathname}?${query}`)
  if (safe !== null) next.set(ORIGINAL_PATH_HEADER, safe)
  return next
}
