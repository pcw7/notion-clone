/**
 * 파일 내려주기를 미리 서명한 URL 로 302 — F-12-09 · 정본 [보강 R2-2]
 *
 * S3 호환 드라이버(R2 · SeaweedFS)는 서버가 바이트를 중계하지 않고 **그 자리에서 만든** 서명 URL 로 브라우저를 보낸다(서명 URL 은 저장하지 않는다 — FS2).
 * 로컬 드라이버에는 `signedGetUrl` 이 없으니 `null` 을 돌려주고, 부르는 쪽이 지금처럼 바이트를 흘린다.
 *
 * **권한 확인은 이 함수를 부르기 전에 끝나 있어야 한다** — 이 함수는 키만 보고 URL 을 만든다. 부르는 쪽이 판정 전에 부르면 서명 URL 이 샌다.
 */

import { fileStorage } from './storage.ts'

/** 서명 URL 의 만료(초). 302 의 캐시(`REDIRECT_MAX_AGE_SEC`)보다 길어야 브라우저가 죽은 URL 로 가지 않는다. */
export const FILE_URL_EXPIRES_SEC = 900

/** 302 응답의 기본 캐시(초) — 서명 만료보다 **짧다.** 바이트 응답의 `immutable · 1년` 을 302 에 붙이면 안 된다. */
export const REDIRECT_MAX_AGE_SEC = 600

export type StorageRedirectOptions = {
  /** 저장소 URL 의 만료(초). 기본 `FILE_URL_EXPIRES_SEC`. 부르는 쪽의 링크가 먼저 죽으면 그보다 짧게 준다(공개 API 서명 주소). */
  readonly expiresSec?: number
  /** 302 의 `cache-control`. 기본 `private, max-age=600`. 만료(900초)보다 짧아야 한다. */
  readonly cacheControl?: string
  /** 302 에 더 싣는 머리(`x-robots-tag` · `referrer-policy` 등). */
  readonly headers?: Readonly<Record<string, string>>
}

/** 드라이버가 서명 URL 을 만들 수 있으면 302 응답 · 아니면 null(바이트를 흘린다). */
export function storageRedirect(
  key: string,
  overrides: { readonly contentType: string; readonly contentDisposition: string },
  options: StorageRedirectOptions = {},
): Response | null {
  const storage = fileStorage()
  if (storage.signedGetUrl === undefined) return null
  const url = storage.signedGetUrl(key, {
    expiresSec: options.expiresSec ?? FILE_URL_EXPIRES_SEC,
    contentType: overrides.contentType,
    contentDisposition: overrides.contentDisposition,
  })
  return new Response(null, {
    status: 302,
    headers: {
      ...options.headers,
      location: url,
      'cache-control': options.cacheControl ?? `private, max-age=${REDIRECT_MAX_AGE_SEC}`,
    },
  })
}
