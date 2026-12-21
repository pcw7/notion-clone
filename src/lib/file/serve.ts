/**
 * 파일 응답의 머리 — 같은 출처에서는 이미지 · 비디오 · 오디오만 그대로 열고 그 밖은 내려받기 (F-1a · 정본 §3.4 [보강 F-1] ③)
 *
 * 별도 도메인이 없으니 HTML · SVG 가 이 출처에서 **렌더되는 길을 아예 두지 않는다**: 저장된 MIME 이 inline 목록(매직 바이트로 가린 것)이면
 * `inline`, 아니면 `application/octet-stream` + `attachment`. `nosniff` 는 늘 함께다. 앱의 파일 경로와 공개 파일 경로가 같은 함수를 쓴다.
 * 단 하나의 예외 — PDF(PD-1): 질의 `?view=pdf` 가 있고 행의 MIME 이 `application/pdf` 일 때만 `application/pdf` + `inline` + `frame-ancestors 'self'`.
 *
 * ⚠ 오디오(AU-1)가 목록에 들기 전에 파일 길로 올린 행은 **확인 없이** `audio/mpeg` 라고 적혀 있을 수 있다. 그래도 오디오 MIME + `nosniff` 라 브라우저는
 * 재생기로만 연다 — HTML 로 읽지 않는다(정본 [보강 AU-1] ② — 그런 행을 만들어 브라우저로 확인했다).
 *
 * 순수 모듈이다 — 테스트가 머리만 본다.
 */

import { isAllowedMime, isAudioMime, isPdfMime, isVideoMime, OCTET_STREAM, PDF_MIME } from './limits.ts'

export { OCTET_STREAM }

/** `?download=1` — inline 목록의 파일도 내려받기로 준다(AU-1). 302 로 저장소에 가면 `<a download>` 가 듣지 않아(다른 출처) 서버가 말해야 한다. */
export const DOWNLOAD_PARAM = 'download'

type ServedFile = { readonly mime: string; readonly originalName: string | null }

/** 같은 출처에서 그대로 열어도 되는 MIME — 받는 이미지 4종 · 비디오 2종(F-2) · 오디오 5종(AU-1) — 저장할 때 바이트로 가린 것(`storedMimeOf`). */
export function servesInline(mime: string): boolean {
  return isAllowedMime(mime) || isVideoMime(mime) || isAudioMime(mime)
}

/**
 * `Content-Disposition: attachment` — RFC 6266 · 5987. `filename*=UTF-8''…`(percent-encoding) 과 ASCII 폴백 `filename="…"` 을 함께 둔다.
 * 이름이 없으면 `file`. 따옴표 · 줄바꿈 · 제어 문자는 폴백에서 뺀다.
 */
export function attachmentDisposition(name: string | null | undefined): string {
  const raw = (name ?? '').trim()
  const safe = raw !== '' ? raw : 'file'
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`
}

/**
 * `?view=pdf` — PDF 를 **청할 때만** inline 으로 준다(PD-1 · 정본 §3.4 [보강 PD-1] ②). 질의가 없으면 PDF 도 전과 같이 내려받기다(파일 카드의 뜻 그대로).
 * 행의 MIME 이 `application/pdf` 일 때만 듣는다 — 다른 MIME 에 붙은 `?view=pdf` 는 없는 것과 같다.
 */
export const VIEW_PARAM = 'view'
export const VIEW_PDF = 'pdf'

/** 요청이 PDF 를 펼쳐 달라고 청했는가(`?view=pdf`). 요청이 없으면 아니다. */
export function wantsPdfView(request: Request | undefined): boolean {
  return request !== undefined && new URL(request.url).searchParams.get(VIEW_PARAM) === VIEW_PDF
}

/** 우리 화면만 PDF 를 틀(iframe)에 담을 수 있다 — 다른 사이트가 이 주소를 제 틀에 넣지 못한다. */
export const PDF_FRAME_ANCESTORS = "frame-ancestors 'self'"

function pdfInlineDisposition(name: string | null | undefined): string {
  return attachmentDisposition(name).replace(/^attachment/, 'inline')
}

/**
 * 파일 응답의 머리 — content-type · content-disposition · nosniff(PDF 를 펼칠 때는 `frame-ancestors` 도). 길이 · 범위 · 캐시는 부르는 쪽이 더한다.
 * `download` 면 무엇이든 내려받기다. `viewPdf` 는 **MIME 이 `application/pdf` 일 때만** 듣는다.
 */
export function fileResponseHeaders(file: ServedFile, download = false, viewPdf = false): Record<string, string> {
  if (!download && servesInline(file.mime)) {
    return { 'content-type': file.mime, 'content-disposition': 'inline', 'x-content-type-options': 'nosniff' }
  }
  if (!download && viewPdf && isPdfMime(file.mime)) {
    return {
      'content-type': PDF_MIME,
      'content-disposition': pdfInlineDisposition(file.originalName),
      'x-content-type-options': 'nosniff',
      'content-security-policy': PDF_FRAME_ANCESTORS,
    }
  }
  return { 'content-type': OCTET_STREAM, 'content-disposition': attachmentDisposition(file.originalName), 'x-content-type-options': 'nosniff' }
}

/**
 * 서명 URL 로 302 할 때 저장소에 시키는 덮어쓰기(`response-content-type` · `response-content-disposition` — R2-2).
 * `fileResponseHeaders` 에서 뽑아 **같은 형식 · 같은 내려받기 이름**을 낸다(이미지 · 비디오 · 오디오만 inline · 그 밖은 octet-stream + attachment).
 * `nosniff` 는 실을 수 없다 — 저장소 응답의 머리는 저장소가 정한다(다른 출처라 앱 출처의 위험이 아니다 · 정본 [보강 R2-2]).
 */
export function fileOverrides(file: ServedFile, download = false, viewPdf = false): { readonly contentType: string; readonly contentDisposition: string } {
  const headers = fileResponseHeaders(file, download, viewPdf)
  return { contentType: headers['content-type']!, contentDisposition: headers['content-disposition']! }
}
