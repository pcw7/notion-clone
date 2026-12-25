/**
 * 채팅 첨부 파일 글 뽑기 — 파일 → 모델에 줄 글 (서버 전용 · 순수 — PDF 만 `pdf-text` 의 파서를 부른다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] · [FI-1] · [FI-2] · 10-ai-features.md F-10-16
 *
 *   · 형식은 **마지막 확장자**로 정하고(대소문자 무시) 내용으로 다시 확인한다 — 선언된 MIME 은 믿지 않는다
 *   · 글 형식(txt · md · csv · tsv · json) — UTF-8(BOM 포함) · UTF-16(BOM) · 그 밖에는 UTF-8 로 안 읽히면 CP949(한국어 엑셀 CSV).
 *     알려진 바이너리 머리말(PK · PDF · PNG · JPEG · GIF · CFB · 7z · RAR)이거나 NUL 이 섞여 있으면 `content_mismatch`
 *   · OOXML(docx · pptx · xlsx) — `PK` 머리말이어야 한다. CFB 머리말이면 암호 건 문서(`encrypted`). 읽기는 `ooxml-text`
 *   · PDF(FI-2) — 앞 1,024바이트 안에 `%PDF-` 가 있어야 한다(없으면 `content_mismatch`). 글 층만 읽는다(`pdf-text`) — 쪽마다 머리 줄
 *     `[페이지 N]` + 그 쪽의 글 · 글 없는 쪽은 이어진 것끼리 한 줄(`[페이지 3–5: 글 없음]`) · 앞 `CHAT_PDF_PAGES_MAX` 쪽까지(넘으면 꼬리표 ·
 *     잘림) · `CHAT_PDF_TIMEOUT_MS` 안(넘으면 `timeout`). 글이 한 줄도 없으면 `no_text_layer`(스캔한 문서 — 빈 글로 가지 않는다) · 빈 암호로
 *     열리지 않으면 `encrypted` · 읽지 못하면 `corrupt`
 *   · 옛 형식(doc · xls · ppt)은 읽지 않는다(`legacy_office`) · 그 밖의 확장자(zip · xlsm …)는 `unsupported_type` — 그림(png · jpg · gif ·
 *     webp · svg)은 여기 오지 않는다(FI-3 · `chat-image.ts` 가 먼저 가른다)
 *   · 글은 정리한다 — 줄바꿈 `\n` · 탭과 줄바꿈 말고 제어 문자 삭제 · 줄 끝 공백 삭제 · 빈 줄 연속은 하나로 · 앞뒤 공백 삭제. 남는 글이 없으면 `empty`
 *   · 너무 길면 앞부분만 두고 꼬리표를 붙인다(`CHAT_FILE_TEXT_MAX` 글자 이내 · 마지막 2,000자 안의 줄 끝에서 자른다 · 서로게이트 쌍은 쪼개지 않는다)
 *   · 던지지 않는다 — 실패는 이유로 돌려준다
 */

import { decodeCp949 } from '../import/cp949.ts'
import type { ChatImageFormat } from './chat-shared.ts'
import { extractOoxmlText } from './ooxml-text.ts'
import { readPdfPages } from './pdf-text.ts'

/** 글로 읽는 형식(FI-1 · FI-2) — 줄에 읽은 글을 둔다. */
export type ChatTextFormat = 'text' | 'markdown' | 'csv' | 'tsv' | 'json' | 'docx' | 'pptx' | 'xlsx' | 'pdf'
/** 붙인 파일의 형식 — 글 형식 + 그림 넷(FI-3 · `chat-image.ts` — 줄에 바이트를 둔다). */
export type ChatFileFormat = ChatTextFormat | ChatImageFormat
export const CHAT_FILE_FORMATS: readonly ChatFileFormat[] = ['text', 'markdown', 'csv', 'tsv', 'json', 'docx', 'pptx', 'xlsx', 'pdf', 'png', 'jpeg', 'gif', 'webp']

export type ChatFileFailure =
  | 'unsupported_type'
  | 'legacy_office'
  | 'content_mismatch'
  | 'encrypted'
  | 'corrupt'
  | 'empty'
  | 'too_large_unzipped'
  /** PDF 에 글 층이 없다 — 스캔한 문서(그림 읽기는 FI-3 · FI-2). */
  | 'no_text_layer'
  /** PDF 를 읽는 데 `CHAT_PDF_TIMEOUT_MS` 를 넘었다(FI-2). */
  | 'timeout'

/** 저장하는 글의 상한(글자 · 꼬리표 포함). */
export const CHAT_FILE_TEXT_MAX = 204_800
/** 읽는 ZIP 부품의 선언된 풀린 크기 합 상한. */
export const CHAT_FILE_UNZIPPED_MAX = 64 * 1024 * 1024
/**
 * PDF 에서 읽는 쪽의 상한(FI-2) — 글이 많은 쪽(1,500 ~ 3,000자)이면 글자 상한이 70 ~ 140쪽에서 먼저 걸리므로 이것은 글이 드문 문서(슬라이드 ·
 * 서식 · 스캔이 섞인 것)의 일을 묶는다. 넘으면 앞 500쪽만 읽고 잘렸다고 적는다(거부하지 않는다 — 앞부분도 쓸모가 있다).
 */
export const CHAT_PDF_PAGES_MAX = 500
/**
 * PDF 읽기의 시간 상한(FI-2) — 파서가 서버의 주 스레드에서 돈다(워커 스레드 없음). 보통 수백 쪽이 1초 안이다 — 이것은 병적인 파일(거대한 글
 * 흐름 · 깊은 객체)을 끊는다. 넘으면 문서를 닫고 `timeout` 으로 거부한다.
 */
export const CHAT_PDF_TIMEOUT_MS = 15_000

export type ChatFileExtract =
  | { readonly ok: true; readonly format: ChatTextFormat; readonly text: string; readonly truncated: boolean }
  | { readonly ok: false; readonly reason: ChatFileFailure }

const BY_EXTENSION: Readonly<Record<string, ChatTextFormat | 'legacy_office'>> = {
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
  pdf: 'pdf',
  doc: 'legacy_office',
  xls: 'legacy_office',
  ppt: 'legacy_office',
}

/** 마지막 확장자로 글 형식을 정한다. 모르면 null(그림의 확장자는 `chat-image.ts` 가 먼저 가른다). */
export function chatFileFormatOf(name: string): ChatTextFormat | 'legacy_office' | null {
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

// ── PDF 의 쪽(FI-2) ───────────────────────────────────────────────────

/** PDF 한 쪽의 머리 줄 — 출처의 쪽(`pdfPageAt`)은 이것으로 센다. */
export const pdfPageMarker = (page: number): string => `[페이지 ${page}]`
/** 이어진 글 없는 쪽의 한 줄 — 모델이 그 쪽을 읽지 못했다는 것을 안다. */
const pdfBlankPagesLine = (from: number, to: number): string => `[페이지 ${from === to ? from : `${from}–${to}`}: 글 없음]`
/** 쪽 상한을 넘은 PDF 의 꼬리표(잘림 — 앞 `read` 쪽까지). */
export const pdfPagesCapMarker = (total: number, read: number): string => `[… PDF 가 ${total.toLocaleString('en-US')}쪽이라 앞 ${read}쪽까지만 읽었습니다]`
/** 쪽 머리 줄 · 글 없는 쪽의 줄(첫 쪽 번호를 잡는다). 줄 전체가 이것일 때만이다. */
const PDF_PAGE_LINE = /^\[페이지 (\d+)(?:–\d+)?(?:: 글 없음)?\]$/

/**
 * 글자 자리 `at`(출처의 `at` — 줄이 시작하는 자리)가 든 PDF 의 쪽 — 그 자리까지의 마지막 쪽 머리 줄의 번호. 머리 줄이 없으면(PDF 가 아니다)
 * null. 쪽의 글 안에 머리 줄과 같은 줄이 있으면 읽을 때 괄호를 바꿔 두었으므로 쪽을 속이지 못한다.
 */
export function pdfPageAt(text: string, at: number): number | null {
  let page: number | null = null
  let pos = 0
  for (const line of text.split('\n')) {
    if (pos > at) break
    const m = PDF_PAGE_LINE.exec(line)
    if (m !== null) page = Number(m[1])
    pos += line.length + 1
  }
  return page
}

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] // %PDF-

/** PDF 인가 — 앞 1,024바이트 안에 `%PDF-`(Acrobat 과 pdf.js 가 머리말 앞의 군더더기를 이만큼 봐준다). */
export function looksLikePdf(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, 1024) - PDF_MAGIC.length
  for (let i = 0; i <= end; i += 1) if (PDF_MAGIC.every((b, j) => bytes[i + j] === b)) return true
  return false
}

/**
 * PDF 의 쪽들을 한 글로 모은다 — 쪽마다 정리한 글에 머리 줄 · 글 없는 쪽은 이어진 것끼리 한 줄 · 쪽 사이는 빈 줄. `add` 는 모은 글이 `limit`
 * 를 넘으면 false(더 읽지 않는다 — 넘은 만큼은 자르기가 꼬리표와 함께 자른다).
 */
function pdfCollector(limit: number) {
  const parts: string[] = []
  let length = 0
  let blankFrom = 0
  let blankTo = 0
  let hasText = false
  const push = (part: string) => {
    length += (parts.length === 0 ? 0 : 2) + part.length
    parts.push(part)
  }
  const flushBlank = () => {
    if (blankFrom > 0) push(pdfBlankPagesLine(blankFrom, blankTo))
    blankFrom = 0
  }
  return {
    add(raw: string, page: number): boolean {
      const text = normalizeText(raw)
        .split('\n')
        .map((line) => (PDF_PAGE_LINE.test(line) ? `(${line.slice(1, -1)})` : line))
        .join('\n')
      if (text === '') {
        if (blankFrom === 0) blankFrom = page
        blankTo = page
        return true
      }
      flushBlank()
      hasText = true
      push(`${pdfPageMarker(page)}\n${text}`)
      return length <= limit
    },
    finish(): { readonly text: string; readonly hasText: boolean } {
      flushBlank()
      return { text: parts.join('\n\n'), hasText }
    },
  }
}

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
    // Node 의 euc-kr 은 확장 한글(똠 · 햏 …)을 깨뜨린다(`cp949.ts`) — CP949 로도 다 읽히지 않는 파일만 그쪽으로 흘린다
    return decodeCp949(bytes) ?? new TextDecoder('euc-kr').decode(bytes)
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

export type ChatFileExtractOptions = {
  readonly maxChars?: number
  /** PDF 에서 읽는 쪽의 상한(시험이 줄인다 — 기본 `CHAT_PDF_PAGES_MAX`). */
  readonly maxPages?: number
  /** PDF 읽기의 시간 상한(시험이 줄인다 — 기본 `CHAT_PDF_TIMEOUT_MS`). */
  readonly timeoutMs?: number
}

export async function extractChatFile(name: string, bytes: Uint8Array, options: ChatFileExtractOptions = {}): Promise<ChatFileExtract> {
  const maxChars = options.maxChars ?? CHAT_FILE_TEXT_MAX
  const format = chatFileFormatOf(name)
  if (format === null) return fail('unsupported_type')
  if (format === 'legacy_office') return fail('legacy_office')
  if (bytes.length === 0) return fail('empty')

  let raw: string
  let pagesCapped = false
  if (format === 'pdf') {
    if (!looksLikePdf(bytes)) return fail('content_mismatch')
    const maxPages = options.maxPages ?? CHAT_PDF_PAGES_MAX
    const collect = pdfCollector(maxChars)
    const read = await readPdfPages(bytes, { maxPages, timeoutMs: options.timeoutMs ?? CHAT_PDF_TIMEOUT_MS, onPage: (text, page) => collect.add(text, page) })
    if (!read.ok) return fail(read.reason)
    const { text, hasText } = collect.finish()
    // 글 층이 없다 — 스캔한 문서 · 그림만 있는 문서. 빈 글로 조용히 가지 않는다(F-10-16 엣지 케이스 — 모델이 지어낸다)
    if (!hasText) return fail('no_text_layer')
    pagesCapped = read.readPages >= maxPages && read.totalPages > read.readPages
    raw = pagesCapped ? `${text}\n\n${pdfPagesCapMarker(read.totalPages, read.readPages)}` : text
  } else if (OOXML_FORMATS.has(format)) {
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
  return { ok: true, format, text, truncated: truncated || pagesCapped }
}
