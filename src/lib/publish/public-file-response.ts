/**
 * 공개 화면의 파일 응답 — `GET /p/{token}/blocks/{blockId}/{kind}` · `…/emoji/{emojiId}` 의 몸 (정본 [보강 R2-2])
 *
 * 판정(`findPublicBlockFile` · `findPublicEmojiFile` — 토큰 · 열린 페이지 · 블록이 지금 가리키는 파일)이 **먼저** 끝나야 한다. 열 수 없으면 이유 없이 404 —
 * 부분 요청(`Range` — AU-1)도 같다. 그 뒤에 S3 드라이버면 서명 URL 로 302 · 로컬이면 바이트(`storedBytesResponse` — 앱과 같은 함수). 캐시는 둘 다
 * `private, max-age=60`(해제 · 정책 · 휴지통이 곧 닿아야 한다 — 서명 만료 900초보다 짧다). 공용 캐시(CDN)가 서명 URL 을 오래 들고 있지 않게 `private` 이다.
 */

import { storedBytesResponse } from '../file/bytes-response.ts'
import { storageRedirect } from '../file/redirect.ts'
import { fileOverrides, fileResponseHeaders, wantsPdfView } from '../file/serve.ts'
import { findPublicBlockFile, findPublicEmojiFile, robotsHeaderOf, type PublicFileKind, type PublicFileRef } from './public-file.ts'
import type { Unlocks } from './public-unlock.ts'

/** 공개 응답의 캐시(초) — 서명 만료(`FILE_URL_EXPIRES_SEC`)보다 짧다. */
export const PUBLIC_FILE_MAX_AGE_SEC = 60
const CACHE = `private, max-age=${PUBLIC_FILE_MAX_AGE_SEC}`

const notFound = (): Response => new Response(null, { status: 404, headers: { 'x-robots-tag': 'noindex, nofollow' } })

async function respond(
  file: PublicFileRef,
  overrides: { contentType: string; contentDisposition: string },
  bodyHeaders: Record<string, string>,
  request: Request | undefined,
): Promise<Response> {
  const extra = { 'x-robots-tag': robotsHeaderOf(file), 'referrer-policy': 'no-referrer' }
  const redirect = storageRedirect(file.storageKey, overrides, { cacheControl: CACHE, headers: extra })
  if (redirect !== null) return redirect
  return (await storedBytesResponse(file, { ...bodyHeaders, 'cache-control': CACHE, ...extra }, request)) ?? notFound()
}

/** `propertyId` 는 `card`(GF-1)만 · `request` 는 부분 요청의 머리(AU-1 — 없으면 전체). */
export async function publicBlockFileResponse(
  token: string,
  unlocks: Unlocks,
  blockId: string,
  kind: PublicFileKind,
  propertyId?: string,
  request?: Request,
): Promise<Response> {
  const file = await findPublicBlockFile(token, unlocks, blockId, kind, propertyId)
  if (file === null) return notFound()
  // 이미지 · 아이콘 · 비디오 · 오디오는 inline · 파일 블록(F-1a)은 무엇이 들었든 내려받기(octet-stream · attachment — 정본 §3.4 [보강 F-1] ⑤ · 카드의 뜻)
  const download = kind === 'file'
  // PDF 블록(`kind=pdf` · PD-1)은 `?view=pdf` 가 있을 때만 펼친다 — 파일 블록의 `kind=file` 은 질의를 들어도 늘 내려받기다
  const viewPdf = kind === 'pdf' && wantsPdfView(request)
  return respond(file, fileOverrides(file, download, viewPdf), fileResponseHeaders(file, download, viewPdf), request)
}

export async function publicEmojiFileResponse(token: string, unlocks: Unlocks, blockId: string, emojiId: string): Promise<Response> {
  const file = await findPublicEmojiFile(token, unlocks, blockId, emojiId)
  if (file === null) return notFound()
  return respond(
    file,
    fileOverrides(file),
    {
      'content-type': file.mime,
      'x-content-type-options': 'nosniff',
      'content-disposition': 'inline',
    },
    undefined,
  )
}
