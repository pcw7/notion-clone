/**
 * 공개 화면의 익명 방문자 (61번 트랙 조회 분석 VA-1 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑧
 *
 * 방문자 = 쿠키 `nc_visitor`(128비트 난수 · base64url 22자). proxy(`src/proxy.ts`)가 공개 **문서** 경로에서 없거나 모양이 틀리면 만들고 그
 * 요청에도 실어 보낸다 — 첫 조회부터 같은 방문자다. 저장하는 것은 워크스페이스마다 다른 해시뿐이다(`visitorHash` — 쿠키 값 · IP 는 남기지
 * 않는다 · 워크스페이스를 건너 같은 사람으로 이을 수 없다). 쿠키를 막은 브라우저는 볼 때마다 새 난수 — 새 고유 조회자(노션 그대로).
 *
 * proxy 가 읽는 모듈이다 — DB 를 읽지 않는다.
 */

import { createHash, randomBytes } from 'node:crypto'

export const VISITOR_COOKIE = 'nc_visitor'
export const VISITOR_COOKIE_DAYS = 365

const VISITOR_KEY = /^[A-Za-z0-9_-]{22}$/
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
/** `/p/{토큰}(/{페이지})` · `/s/{주소}/{슬러그}(/{페이지})` — 하위 파일(`/p/{토큰}/blocks/…`) · 신고(`/p/{토큰}/report`)는 아니다. */
const PUBLIC_DOCUMENT = new RegExp(`^/(?:p/[^/]+|s/[^/]+/[^/]+)(?:/${UUID})?/?$`)

/** 공개 화면의 문서 경로인가 — 방문자 쿠키를 여기서만 만든다. */
export const isPublicDocumentPath = (pathname: string): boolean => PUBLIC_DOCUMENT.test(pathname)

/** 우리가 만든 모양의 방문자 열쇠인가 — 아니면 없는 것과 같다(새로 만든다). */
export const isVisitorKey = (value: string | null | undefined): value is string => typeof value === 'string' && VISITOR_KEY.test(value)

/** 새 방문자 열쇠 — 128비트 난수. */
export const newVisitorKey = (): string => randomBytes(16).toString('base64url')

/** 저장하는 방문자 — `sha256('page_view:' ‖ 워크스페이스 ‖ ':' ‖ 열쇠)` hex(0161 의 CHECK 가 모양을 본다). */
export function visitorHash(workspaceId: string, key: string): string {
  return createHash('sha256').update(`page_view:${workspaceId}:${key}`, 'utf8').digest('hex')
}
