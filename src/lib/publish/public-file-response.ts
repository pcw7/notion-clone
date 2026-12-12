/**
 * 공개 화면의 파일 응답 — `GET /p/{token}/blocks/{blockId}/{kind}` · `…/emoji/{emojiId}` 의 몸 (정본 [보강 R2-2])
 *
 * 판정(`findPublicBlockFile` · `findPublicEmojiFile` — 토큰 · 열린 페이지 · 블록이 지금 가리키는 파일)이 **먼저** 끝나야 한다. 열 수 없으면 이유 없이 404.
 * 그 뒤에 S3 드라이버면 서명 URL 로 302 · 로컬이면 바이트. 캐시는 둘 다 `private, max-age=60`(해제 · 정책 · 휴지통이 곧 닿아야 한다 — 서명 만료 900초보다 짧다).
 * 공용 캐시(CDN)가 서명 URL 을 오래 들고 있지 않게 `private` 이다.
 */

import { storageRedirect } from '../file/redirect.ts'
import { fileOverrides, fileResponseHeaders } from '../file/serve.ts'
import { fileStorage } from '../file/storage.ts'
import { findPublicBlockFile, findPublicEmojiFile, robotsHeaderOf, type PublicFileKind, type PublicFileRef } from './public-file.ts'

/** 공개 응답의 캐시(초) — 서명 만료(`FILE_URL_EXPIRES_SEC`)보다 짧다. */
export const PUBLIC_FILE_MAX_AGE_SEC = 60
const CACHE = `private, max-age=${PUBLIC_FILE_MAX_AGE_SEC}`

const notFound = (): Response => new Response(null, { status: 404, headers: { 'x-robots-tag': 'noindex, nofollow' } })

async function respond(file: PublicFileRef, overrides: { contentType: string; contentDisposition: string }, bodyHeaders: Record<string, string>): Promise<Response> {
  const extra = { 'x-robots-tag': robotsHeaderOf(file), 'referrer-policy': 'no-referrer' }
  const redirect = storageRedirect(file.storageKey, overrides, { cacheControl: CACHE, headers: extra })
  if (redirect !== null) return redirect
  const bytes = await fileStorage().read(file.storageKey)
  if (bytes === null) return notFound()
  return new Response(bytes as BodyInit, {
    headers: { ...bodyHeaders, 'content-length': String(file.sizeBytes), 'cache-control': CACHE, ...extra },
  })
}

export async function publicBlockFileResponse(token: string, blockId: string, kind: PublicFileKind, propertyId?: string): Promise<Response> {
  const file = await findPublicBlockFile(token, blockId, kind, propertyId)
  if (file === null) return notFound()
  // 이미지 · 아이콘은 inline · 파일 블록(F-1a)은 내려받기(octet-stream · attachment — 정본 §3.4 [보강 F-1] ③ ⑤)
  return respond(file, fileOverrides(file), fileResponseHeaders(file))
}

export async function publicEmojiFileResponse(token: string, blockId: string, emojiId: string): Promise<Response> {
  const file = await findPublicEmojiFile(token, blockId, emojiId)
  if (file === null) return notFound()
  return respond(file, fileOverrides(file), {
    'content-type': file.mime,
    'x-content-type-options': 'nosniff',
    'content-disposition': 'inline',
  })
}
