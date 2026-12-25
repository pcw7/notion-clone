/**
 * 업로드 한도와 검증 — F-12-09 / F-09-08
 *
 * 정본: 12-platform-ux.md F-12-09, 09-api-integrations.md F-09-08
 *
 * ──────────────────────────────────────────────────────────────────────
 * 한도는 하나가 아니라 **4개 축**이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-12-09 가 "출처 간 상충"으로 보이던 숫자들을 축으로 갈라 정리했다.
 *
 *   ① 저장     — Free 5 MiB / 유료 5 GiB (파일당)
 *   ② 인라인 렌더 — 이미지 5MB · PDF 20MB 수준
 *   ③ 임포트    — Free 5MB / 유료 50MB
 *   ④ 전송 본문 — 500KB 초과 시 413
 *
 * *"5GiB 는 저장 가능한 한도, 5MB/20MB 는 블록으로 렌더해 보여줄 수 있는 한도"* 다.
 * 여기서 거는 것은 ①이고, 값은 **Free 의 5 MiB** 다 — 플랜별 엔타이틀먼트
 * (`plan_entitlement`)가 아직 스키마에 없기 때문이다. 그 표가 들어오면 이 상수 대신
 * `entitlement(workspace_id, 'file.max_bytes')` 를 묻는다(불변식 PE1: `if (plan ===
 * 'business')` 를 코드에 흩뿌리지 않는다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * MVP 는 이미지만이었다 — 파일 블록(F-1a · 정본 §3.4 [보강 F-1])은 `kind='file'` 로 무엇이든 받는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `00-feature-ownership.md` 13번: F-01-15 를 *"(a) image 업로드만(F-12-09 와 한 묶음).
 * file/bookmark/video/embed 는 Phase 1"* 로 축소했다. 정본이 지원 포맷으로 열거한
 * HEIC·SVG·PDF·MP4 … 는 그래서 아직 받지 않는다.
 *
 * **SVG 는 목록에서 의도적으로 뺐다.** 이미지처럼 보이지만 스크립트를 품을 수 있어서,
 * 같은 출처로 서빙하면 저장형 XSS 가 된다. 넣으려면 sanitize 가 먼저다.
 */

/** 받는 MIME. 브라우저가 보낸 값을 그대로 믿지 않고 이 목록으로 좁힌다. */
export const ALLOWED_IMAGE_MIME = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const

export type AllowedMime = (typeof ALLOWED_IMAGE_MIME)[number]

/** F-12-09 ① 저장 축, Free 워크스페이스 값. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

/** F-12-09: "파일명 최대 길이 900 bytes(확장자 포함)". `file` 테이블의 CHECK 과 같은 값이다. */
export const MAX_FILENAME_BYTES = 900

export type UploadRejection =
  /** 0바이트 — 정본 엣지 케이스: "0바이트 파일 업로드 → 400". */
  | 'empty_file'
  | 'too_large'
  | 'unsupported_type'
  | 'name_too_long'

/**
 * 올리는 쪽이 말하는 쓰임(F-1a · 정본 §3.4 [보강 F-1] ②) — `image` 는 받는 4종만 · `file` 은 MIME 을 제한하지 않는다(서빙이 내려받기로만
 * 연다 · `serve.ts`). 크기 · 이름 한도는 둘이 같다.
 */
export type UploadKind = 'image' | 'file' | 'video' | 'audio' | 'pdf'

export function isUploadKind(value: unknown): value is UploadKind {
  return value === 'image' || value === 'file' || value === 'video' || value === 'audio' || value === 'pdf'
}

/** PDF(PD-1 · 정본 §3.4 [보강 PD-1] ②) — 저장하는 이름은 이것 하나뿐이고 **머리 바이트 `%PDF-` 로 가린 것**이다. */
export const PDF_MIME = 'application/pdf'

export function isPdfMime(mime: string): boolean {
  return mime === PDF_MIME
}

/** 같은 형식을 다르게 부르는 이름(받을 때만 · 저장은 `application/pdf`) — 빈 MIME 은 바이트에 맡긴다. */
export function isPdfDeclared(declared: string): boolean {
  const mime = declared.split(';')[0].trim().toLowerCase()
  return mime === PDF_MIME || mime === 'application/x-pdf'
}

/** 바이트의 머리가 `%PDF-` 인가(PD-1) — HTML 을 `application/pdf` 라고 속여 올린 것을 거른다. */
export function sniffPdf(bytes: Uint8Array): boolean {
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d
}

/** 받는 비디오(F-2 · 정본 §3.4 [보강 F-2] ②) — 머리 바이트로 가린다(`sniffVideoMime`). */
export const ALLOWED_VIDEO_MIME = ['video/mp4', 'video/webm'] as const

export type VideoMime = (typeof ALLOWED_VIDEO_MIME)[number]

export function isVideoMime(mime: string): mime is VideoMime {
  return (ALLOWED_VIDEO_MIME as readonly string[]).includes(mime)
}

/** 받는 오디오(AU-1 · 정본 §3.4 [보강 AU-1] ②) — 머리 바이트로 가린다(`sniffAudioMime`). 저장하는 것은 이 다섯 이름뿐이다. */
export const ALLOWED_AUDIO_MIME = ['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/ogg', 'audio/flac'] as const

export type AudioMime = (typeof ALLOWED_AUDIO_MIME)[number]

export function isAudioMime(mime: string): mime is AudioMime {
  return (ALLOWED_AUDIO_MIME as readonly string[]).includes(mime)
}

/** 같은 형식을 브라우저 · 운영체제가 부르는 다른 이름 — 받을 때만 쓴다(저장은 가린 바이트의 이름). */
const AUDIO_ALIAS: Readonly<Record<string, AudioMime>> = {
  'audio/mp3': 'audio/mpeg',
  'audio/x-mp3': 'audio/mpeg',
  'audio/x-mpeg': 'audio/mpeg',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'audio/wave': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/x-pn-wav': 'audio/wav',
  'audio/vnd.wave': 'audio/wav',
  'audio/opus': 'audio/ogg',
  'application/ogg': 'audio/ogg',
  'audio/x-flac': 'audio/flac',
}

/** 말한 MIME 이 받는 오디오의 이름(다른 이름 포함)이면 그 형식 · 아니면 null. 대소문자 · 매개변수는 보지 않는다. */
export function audioMimeOf(declared: string): AudioMime | null {
  const mime = declared.split(';')[0].trim().toLowerCase()
  return isAudioMime(mime) ? mime : Object.hasOwn(AUDIO_ALIAS, mime) ? AUDIO_ALIAS[mime] : null
}

/** 브라우저가 MIME 을 주지 않은 파일(F-1a)의 MIME · 이미지가 아닌 파일을 내려주는 MIME. */
export const OCTET_STREAM = 'application/octet-stream'

export function isAllowedMime(mime: string): mime is AllowedMime {
  return (ALLOWED_IMAGE_MIME as readonly string[]).includes(mime)
}

/**
 * 업로드를 받을지 판단한다. 받지 않을 이유가 있으면 그 이유를, 없으면 null.
 *
 * 파일명은 **바이트**로 센다(글자 수가 아니라). 한글은 글자당 3바이트라 글자 수로
 * 세면 900자까지 받아들이고 DB 의 CHECK 에서 터진다.
 */
export function validateUpload(
  input: {
    mime: string
    size: number
    originalName: string | null
  },
  kind: UploadKind = 'image',
): UploadRejection | null {
  // 이미지 · 비디오 · 오디오만 MIME 을 가린다 — 파일(F-1a)은 무엇이든 받고 서빙이 내려받기로만 연다(`serve.ts`)
  if (kind === 'image' && !isAllowedMime(input.mime)) return 'unsupported_type'
  if (kind === 'video' && !isVideoMime(input.mime)) return 'unsupported_type'
  // 오디오(AU-1)는 이름이 여럿이고 아예 비기도 한다(운영체제가 확장자를 모를 때) — 빈 것은 바이트에 맡긴다(`storedMimeOf`)
  if (kind === 'audio' && input.mime.trim() !== '' && audioMimeOf(input.mime) === null) return 'unsupported_type'
  // PDF(PD-1)도 같다 — 빈 MIME 은 바이트(`%PDF-`)에 맡긴다
  if (kind === 'pdf' && input.mime.trim() !== '' && !isPdfDeclared(input.mime)) return 'unsupported_type'
  if (input.size <= 0) return 'empty_file'
  if (input.size > MAX_UPLOAD_BYTES) return 'too_large'
  if (input.originalName !== null && new TextEncoder().encode(input.originalName.normalize('NFC')).length > MAX_FILENAME_BYTES) {
    return 'name_too_long'
  }
  return null
}

/**
 * 바이트의 머리로 이미지 형식을 가린다 — 이름도 MIME 도 없이 온 바이트(ZIP 안의 파일 · 잔여 묶음 8m-2b)를 받을 때. 받는 넷이 아니면
 * null. **확장자를 믿지 않는다** — `.png` 라고 적힌 HTML 을 이미지로 저장하지 않는다.
 */
export function sniffImageMime(bytes: Uint8Array): AllowedMime | null {
  const at = (offset: number, ...signature: number[]) => signature.every((b, k) => bytes[offset + k] === b)
  if (at(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (at(0, 0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (at(0, 0x47, 0x49, 0x46, 0x38) && (at(4, 0x37, 0x61) || at(4, 0x39, 0x61))) return 'image/gif'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) return 'image/webp'
  return null
}

/**
 * 바이트의 머리로 비디오 형식을 가린다(F-2) — mp4 는 4~7 바이트의 `ftyp` 상자 · webm 은 EBML 머리 `1A 45 DF A3`. 받는 둘이 아니면 null.
 */
export function sniffVideoMime(bytes: Uint8Array): VideoMime | null {
  const at = (offset: number, ...signature: number[]) => signature.every((b, k) => bytes[offset + k] === b)
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return 'video/mp4'
  if (at(0, 0x1a, 0x45, 0xdf, 0xa3)) return 'video/webm'
  return null
}

/**
 * MPEG 오디오 프레임의 머리인가 — 동기 11비트는 두 바이트뿐이라(`FF E0` 이상) 다른 글과 겹친다. 나머지 칸이 쓸 수 있는 값인지까지 본다:
 * 판(01 은 예약) · 계층 III · II 만 · 비트레이트(0 은 자유 형식 · 15 는 금지) · 표본율(3 은 예약). 계층 I(`11`)은 쓰는 곳이 없고 UTF-16 글의
 * BOM `FF FE` 와 겹쳐 받지 않는다 · 계층 `00`(예약)은 AAC(ADTS)의 머리다.
 */
function isMpegFrame(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || (bytes[1] & 0xe0) !== 0xe0) return false
  const version = (bytes[1] >> 3) & 3
  const layer = (bytes[1] >> 1) & 3
  const bitrate = bytes[2] >> 4
  const sampleRate = (bytes[2] >> 2) & 3
  return version !== 1 && (layer === 1 || layer === 2) && bitrate !== 0 && bitrate !== 15 && sampleRate !== 3
}

/**
 * ID3v2 꼬리표의 머리인가 — `ID3` 세 글자로 시작하는 글이 있어("ID3 tags are …") 판 번호(나온 것은 2 · 3 · 4 — 글에는 없는 제어 문자다)와 크기
 * 넷(위 비트가 늘 0)까지 본다.
 */
function isId3(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33 && bytes[3] >= 2 && bytes[3] <= 4 &&
    [6, 7, 8, 9].every((k) => bytes[k] < 0x80)
  )
}

/**
 * 바이트의 머리로 오디오 형식을 가린다(AU-1) — flac `fLaC` · ogg `OggS` · wav `RIFF`…`WAVE` · m4a 4~7 바이트의 `ftyp` · mp3 는 ID3 꼬리표나
 * MPEG 프레임. 받는 다섯이 아니면 null. `ftyp` 는 비디오와 같은 그릇이라 소리만 든 것인지는 말한 쪽(올린 길 · MIME)을 따른다.
 */
export function sniffAudioMime(bytes: Uint8Array): AudioMime | null {
  const at = (offset: number, ...signature: number[]) => signature.every((b, k) => bytes[offset + k] === b)
  if (at(0, 0x66, 0x4c, 0x61, 0x43)) return 'audio/flac'
  if (at(0, 0x4f, 0x67, 0x67, 0x53)) return 'audio/ogg'
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x41, 0x56, 0x45)) return 'audio/wav'
  if (at(4, 0x66, 0x74, 0x79, 0x70)) return 'audio/mp4'
  if (isId3(bytes) || isMpegFrame(bytes)) return 'audio/mpeg'
  return null
}

/**
 * 저장할 MIME(정본 §3.4 [보강 F-2] ② · [보강 AU-1] ②) — 이미지 길은 말한 4종 그대로 · 비디오 · 오디오 길은 **가린 바이트의 것**(아니면 null —
 * 거절) · 파일 길은 inline 목록의 MIME(이미지 4 · 비디오 2 · 오디오 5 와 그 다른 이름)을 말하면 바이트로 확인해 맞을 때만 그것, 아니면
 * octet-stream · 그 밖은 말한 것(비면 octet-stream). 서빙의 inline 목록이 "가린 바이트만" 이 되게 한다([보강 F-1] ③).
 */
export function storedMimeOf(kind: UploadKind, declared: string, bytes: Uint8Array): string | null {
  if (kind === 'image') return declared
  if (kind === 'video') return sniffVideoMime(bytes)
  if (kind === 'audio') return sniffAudioMime(bytes)
  if (kind === 'pdf') return sniffPdf(bytes) ? PDF_MIME : null
  // 파일 길의 PDF 도 바이트로 확인한다(PD-1) — 맞지 않으면 octet-stream(`?view=pdf` 가 와도 펼치지 않는다)
  if (isPdfDeclared(declared)) return sniffPdf(bytes) ? PDF_MIME : OCTET_STREAM
  if (isAllowedMime(declared)) return sniffImageMime(bytes) === declared ? declared : OCTET_STREAM
  if (isVideoMime(declared)) return sniffVideoMime(bytes) ?? OCTET_STREAM
  if (audioMimeOf(declared) !== null) return sniffAudioMime(bytes) ?? OCTET_STREAM
  return declared.trim() === '' ? OCTET_STREAM : declared
}

const EXTENSION: Readonly<Record<AllowedMime, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
}

/**
 * 확장자는 **MIME 에서 정한다.** F-09-08: *"content_type 을 근거로 확장자가 자동
 * 보정된다."* 사용자가 준 파일명의 확장자를 그대로 쓰면 `.png` 라고 적힌 실행 파일이
 * 그 이름으로 저장된다.
 */
export function extensionFor(mime: AllowedMime): string {
  return EXTENSION[mime]
}

const VIDEO_EXTENSION: Readonly<Record<VideoMime, string>> = { 'video/mp4': 'mp4', 'video/webm': 'webm' }

const AUDIO_EXTENSION: Readonly<Record<AudioMime, string>> = {
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/flac': 'flac',
}

/** inline 목록의 MIME(이미지 4 · 비디오 2 · 오디오 5)이면 그 확장자 · 아니면 null(부르는 쪽이 `bin` 이나 원본 이름의 것을 쓴다). */
export function inlineExtensionFor(mime: string): string | null {
  if (isAllowedMime(mime)) return EXTENSION[mime]
  if (isVideoMime(mime)) return VIDEO_EXTENSION[mime]
  if (isAudioMime(mime)) return AUDIO_EXTENSION[mime]
  return null
}

/**
 * 스토리지 키. **워크스페이스로 접두어를 준다** — 리전·버킷이 갈릴 때 옮기는 단위가
 * 워크스페이스이고, 목록을 보면 어느 워크스페이스 것인지 바로 보인다.
 * 파일 id 가 uuid 라 충돌하지 않으므로 원본 파일명은 키에 넣지 않는다(경로 주입·길이
 * 문제를 아예 없앤다).
 */
export function storageKeyFor(workspaceId: string, fileId: string, mime: string): string {
  // 받는 이미지가 아니면 `bin` — 원본 이름의 확장자를 믿지 않는다(F-09-08 · 정본 [보강 F-1] ②)
  return `${workspaceId}/${fileId}.${inlineExtensionFor(mime) ?? 'bin'}`
}
