/**
 * GET /p/[token]/blocks/[blockId]/[kind] — 공개 화면의 파일 (게시 · 공유 6a-2b · F-06-08 · F-17-11)
 *
 *   kind = image — 본문 이미지 블록의 파일 · icon — 페이지의 이미지 아이콘 · video · audio — 플레이어의 파일(부분 요청 `Range` 를 받는다 · AU-1)
 *
 * 세션이 없다 — 블록 id 로 연다(파일 id 로 열지 않는다). 판정은 `publish/public-file.ts` 가 한다(정본 [보강] 공개 화면 ⑨).
 * 열 수 없으면 이유 없이 404. 응답은 `publish/public-file-response.ts` — S3 드라이버면 판정 뒤에 서명 URL 로 302(R2-2) · 로컬이면 바이트.
 *
 *   · 캐시는 짧고 개인적이다 — 해제 · 정책 · 휴지통이 곧 닿아야 한다(앱의 파일은 id 로 불변이라 1년이지만 공개 여부는 바뀐다)
 *   · `X-Robots-Tag` 는 링크의 색인 설정 · `Referrer-Policy: no-referrer` · `nosniff`(이미지라 하고 HTML 을 흘리지 않게 — 바이트 응답)
 */

import { isPublicFileKind } from '@/lib/publish/public-file'
import { publicBlockFileResponse } from '@/lib/publish/public-file-response'
import { requestUnlocks } from '@/lib/publish/request-unlocks'

export async function GET(request: Request, ctx: RouteContext<'/p/[token]/blocks/[blockId]/[kind]'>): Promise<Response> {
  const { token, blockId, kind } = await ctx.params
  if (!isPublicFileKind(kind)) return new Response(null, { status: 404 })
  // `card`(GF-1 — 갤러리 카드의 파일 속성 미리보기)만 `?p=<속성 id>` 를 읽는다
  const propertyId = kind === 'card' ? (new URL(request.url).searchParams.get('p') ?? undefined) : undefined
  return publicBlockFileResponse(token, await requestUnlocks(), blockId, kind, propertyId, request)
}
