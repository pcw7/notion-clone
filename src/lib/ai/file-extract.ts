/**
 * 채팅 첨부 파일 글 뽑기 — 파일 → 모델에 줄 글 (서버 전용 · 순수 · 의존성 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] · [FI-1] · 10-ai-features.md F-10-16
 *
 *   · 형식은 **마지막 확장자**로 정하고(대소문자 무시) 내용으로 다시 확인한다 — 선언된 MIME 은 믿지 않는다
 *   · 글 형식(txt · md · csv · tsv · json) — UTF-8(BOM 포함) · UTF-16(BOM) · 그 밖에는 UTF-8 로 안 읽히면 CP949(한국어 엑셀 CSV).
 *     알려진 바이너리 머리말(PK · PDF · PNG · JPEG · GIF · CFB · 7z · RAR)이거나 NUL 이 섞여 있으면 `content_mismatch`
 *   · OOXML(docx · pptx · xlsx) — `PK` 머리말이어야 한다. CFB 머리말이면 암호 건 문서(`encrypted`). 읽기는 `ooxml-text`
 *   · 옛 형식(doc · xls · ppt)은 읽지 않는다(`legacy_office`) · 그 밖의 확장자(pdf · 그림 · zip · xlsm …)는 `unsupported_type`
 *   · 글은 정리한다 — 줄바꿈 `\n` · 탭과 줄바꿈 말고 제어 문자 삭제 · 줄 끝 공백 삭제 · 빈 줄 연속은 하나로 · 앞뒤 공백 삭제. 남는 글이 없으면 `empty`
 *   · 너무 길면 앞부분만 두고 꼬리표를 붙인다(`CHAT_FILE_TEXT_MAX` 글자 이내 · 마지막 2,000자 안의 줄 끝에서 자른다 · 서로게이트 쌍은 쪼개지 않는다)
 *   · 던지지 않는다 — 실패는 이유로 돌려준다
 */

import { extractOoxmlText } from './ooxml-text.ts'

export type ChatFileFormat = 'text' | 'markdown' | 'csv' | 'tsv' | 'json' | 'docx' | 'pptx' | 'xlsx'
export const CHAT_FILE_FORMATS: readonly ChatFileFormat[] = ['text', 'markdown', 'csv', 'tsv', 'json', 'docx', 'pptx', 'xlsx']

export type ChatFileFailure =
  | 'unsupported_type'
  | 'legacy_office'
  | 'content_mismatch'
  | 'encrypted'
  | 'corrupt'
  | 'empty'
  | 'too_large_unzipped'

/** 저장하는 글의 상한(글자 · 꼬리표 포함). */
export const CHAT_FILE_TEXT_MAX = 204_800
/** 읽는 ZIP 부품의 선언된 풀린 크기 합 상한. */
export const CHAT_FILE_UNZIPPED_MAX = 64 * 1024 * 1024

export type ChatFileExtract =
  | { readonly ok: true; readonly format: ChatFileFormat; readonly text: string; readonly truncated: boolean }
  | { readonly ok: false; readonly reason: ChatFileFailure }

const BY_EXTENSION: Readonly<Record<string, ChatFileFormat | 'legacy_office'>> = {
  txt: 'text',
  text: 'text',
  log: 'text',
  md: 'markdown',
  markdown: 'markdown',
  csv: 'csv',
  tsv: 'tsv',
  tab: 'tsv',
  json: 'json',
  docx: 'docx',
  pptx: 'pptx',
  xlsx: 'xlsx',
  doc: 'legacy_office',
  xls: 'legacy_office',
  ppt: 'legacy_office',
}

/** 마지막 확장자로 형식을 정한다. 모르면 null. */
export function chatFileFormatOf(name: string): ChatFileFormat | 'legacy_office' | null {
  const dot = name.lastIndexOf('.')
  if (dot === -1) return null
  const ext = name.slice(dot + 1).trim().toLowerCase()
  return Object.hasOwn(BY_EXTENSION, ext) ? (BY_EXTENSION[ext] ?? null) : null
}

/** 잘렸을 때 글 끝에 붙는 꼬리표. `kept` 는 남긴 글자 수. */
export function truncationMarker(kept: number): string {
  return `\n\n[… 파일이 길어 앞 ${kept.toLocaleString('en-US')}자까지만 읽었습니다]`
}

/** 꼬리표를 알아보는 정규식(테스트 · 화면용). */
export const TRUNCATION_MARKER_PATTERN = /\n\n\[… 파일이 길어 앞 [\d,]+자까지만 읽었습니다\]$/

const OOXML_FORMATS: ReadonlySet<ChatFileFormat> = new Set(['docx', 'pptx', 'xlsx'])
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
const PK_MAGIC = [0x50, 0x4b, 0x03, 0x04]
const BINARY_MAGICS: readonly (readonly number[])[] = [
  PK_MAGIC,
  [0x25, 0x50, 0x44, 0x46], // %PDF
  [0x89, 0x50, 0x4e, 0x47], // PNG
  [0xff, 0xd8, 0xff], // JPEG
  [0x47, 0x49, 0x46, 0x38], // GIF8
  CFB_MAGIC,
  [0x37, 0x7a, 0xbc, 0xaf], // 7z
  [0x52, 0x61, 0x72, 0x21], // Rar!
]

const startsWith = (bytes: Uint8Array, magic: readonly number[]): boolean => bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b)

/** 글로 읽는다. UTF-8 BOM · UTF-16 BOM · UTF-8 · (안 되면) CP949. */
function decodeText(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(0, bytes.length & ~1))
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const swapped = new Uint8Array(bytes.length & ~1)
    for (let i = 0; i < swapped.length; i += 2) {
      swapped[i] = bytes[i + 1] ?? 0
      swapped[i + 1] = bytes[i] ?? 0
    }
    return new TextDecoder('utf-16le').decode(swapped)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('euc-kr').decode(bytes)
  }
}

/** 줄바꿈 · 제어 문자 · 줄 끝 공백 · 빈 줄 연속을 정리한다. */
function normalizeText(raw: string): string {
  const cleaned = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F]/g, '')
  const out: string[] = []
  let blank = false
  for (const line of cleaned.split('\n')) {
    const trimmed = line.trimEnd()
    if (trimmed === '') {
      if (blank) continue
      blank = true
    } else blank = false
    out.push(trimmed)
  }
  return out.join('\n').trim()
}

function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) return { text, truncated: false }
  // 꼬리표 길이는 남기는 글자 수의 자릿수에 달렸다 — 안정될 때까지 맞춘다
  let kept = Math.max(0, maxChars - truncationMarker(maxChars).length)
  for (let i = 0; i < 3; i += 1) kept = Math.max(0, maxChars - truncationMarker(kept).length)
  let head = text.slice(0, kept)
  const lastBreak = head.lastIndexOf('\n')
  if (lastBreak > 0 && lastBreak >= head.length - 2000) head = head.slice(0, lastBreak)
  const lastCode = head.charCodeAt(head.length - 1)
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) head = head.slice(0, -1)
  head = head.trimEnd()
  return { text: head + truncationMarker(head.length), truncated: true }
}

const fail = (reason: ChatFileFailure): ChatFileExtract => ({ ok: false, reason })

export function extractChatFile(name: string, bytes: Uint8Array, options: { readonly maxChars?: number } = {}): ChatFileExtract {
  const maxChars = options.maxChars ?? CHAT_FILE_TEXT_MAX
  const format = chatFileFormatOf(name)
  if (format === null) return fail('unsupported_type')
  if (format === 'legacy_office') return fail('legacy_office')
  if (bytes.length === 0) return fail('empty')

  let raw: string
  if (OOXML_FORMATS.has(format)) {
    if (startsWith(bytes, CFB_MAGIC)) return fail('encrypted')
    if (!startsWith(bytes, PK_MAGIC)) return fail('content_mismatch')
    const result = extractOoxmlText(format as 'docx' | 'pptx' | 'xlsx', bytes, {
      budget: maxChars + 4096,
      maxTotalBytes: CHAT_FILE_UNZIPPED_MAX,
    })
    if (!result.ok) return fail(result.reason)
    raw = result.text
  } else {
    if (BINARY_MAGICS.some((magic) => startsWith(bytes, magic))) return fail('content_mismatch')
    raw = decodeText(bytes)
    if (raw.includes('\u0000')) return fail('content_mismatch')
  }

  const normalized = normalizeText(raw)
  if (normalized === '') return fail('empty')
  if (format === 'json' && normalized[0] !== '{' && normalized[0] !== '[') return fail('content_mismatch')
  const { text, truncated } = truncateText(normalized, maxChars)
  return { ok: true, format, text, truncated }
}
