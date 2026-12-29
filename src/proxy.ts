/**
 * Proxy(옛 Middleware · Next 16) — 하는 일 둘.
 *
 * ① `/w/` 주소의 id 정규화(10n-58 · F-07-17 · HANDOFF §3.2-295) — 하이픈 없는 32자리 hex · `제목-32자리 hex` 로 들어온 워크스페이스 주소를
 *    하이픈 있는 uuid 의 주소로 보낸다(308 — 쿼리는 그대로 · 조각(`#`)은 브라우저가 이어 붙인다). 규칙은 `lib/nav/id-url.ts`. 권한 · 세션은
 *    보지 않는다 — 옮긴 주소에서 페이지가 다시 묻는다. API(`/api/…`)는 옮기지 않는다 — 하이픈 있는 uuid 만 받는 지금 계약 그대로다.
 * ② 공개 화면의 방문자 쿠키(조회 분석 VA-1 · 정본 §3.8 [보강 VA-0] ⑧) — 공개 **문서** 경로(`/p/{토큰}(/{페이지})` ·
 *    `/s/{주소}/{슬러그}(/{페이지})`)에 `nc_visitor` 가 없거나 모양이 틀리면 만들어 응답에 심고 **그 요청에도 싣는다** — 화면이 첫 조회부터
 *    같은 방문자로 센다. 하위 파일 · 신고 경로에는 만들지 않는다. DB 를 보지 않는다(게이트는 화면이 남길 때 본다).
 * ③ `/w/…` 요청의 원래 주소 머리(`x-notion-path` · LR-1) — 클라이언트가 보낸 같은 이름의 머리는 버리고 이 요청의 경로 + 쿼리로 덮어쓴다.
 * ④ 공개 페이지 복제 화면(`/p/{토큰}/duplicate` · DU-2)은 틀(iframe) 안에서 열리지 않는다 — 그 밖의 공개 화면의 머리는 그대로다.
 */

import { NextResponse, type NextRequest } from 'next/server'
import { isPublicDocumentPath, isVisitorKey, newVisitorKey, VISITOR_COOKIE, VISITOR_COOKIE_DAYS } from '@/lib/analytics/visitor'
import { withOriginalPath } from '@/lib/auth/next-path'
import { canonicalWorkspacePath } from '@/lib/nav/id-url'
import { isDuplicateScreenPath } from '@/lib/publish/duplicate-path'

export function proxy(request: NextRequest): NextResponse {
  const pathname = canonicalWorkspacePath(request.nextUrl.pathname)
  if (pathname !== null) {
    const url = request.nextUrl.clone()
    url.pathname = pathname
    return NextResponse.redirect(url, 308)
  }
  if (isDuplicateScreenPath(request.nextUrl.pathname)) {
    const response = NextResponse.next()
    response.headers.set('content-security-policy', "frame-ancestors 'none'")
    response.headers.set('x-frame-options', 'DENY')
    return response
  }
  if (isPublicDocumentPath(request.nextUrl.pathname) && !isVisitorKey(request.cookies.get(VISITOR_COOKIE)?.value)) {
    const key = newVisitorKey()
    // 요청의 Cookie 머리를 고쳐 화면에 넘긴다(`request.cookies.set` 이 머리를 다시 쓴다)
    request.cookies.set(VISITOR_COOKIE, key)
    const response = NextResponse.next({ request: { headers: request.headers } })
    response.cookies.set(VISITOR_COOKIE, key, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production', // 개발은 http 라 false(세션 쿠키와 같다)
      path: '/',
      maxAge: VISITOR_COOKIE_DAYS * 24 * 60 * 60,
    })
    return response
  }
  // ③ `/w/…` 요청에 원래 주소 머리를 언제나 덮어써서 화면에 넘긴다(LR-1) — 세션이 없을 때 `?next=` 로 로그인에 싣는다.
  if (request.nextUrl.pathname.startsWith('/w/')) {
    return NextResponse.next({
      request: { headers: withOriginalPath(request.headers, request.nextUrl.pathname, request.nextUrl.search) },
    })
  }
  return NextResponse.next()
}

export const config = {
  matcher: ['/w/:path*', '/p/:path*', '/s/:path*'],
}
