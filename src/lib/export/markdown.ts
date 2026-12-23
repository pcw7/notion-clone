/**
 * 페이지 본문 → Markdown — F-09-14 (Markdown 익스포트) · F-09-22 (직렬화기)
 *
 * 정본: 09-api-integrations.md F-09-14 · F-09-22
 *       01-block-editor.md F-01-02 (enhanced markdown) · F-01-12 (색 내보내기)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 표준 트랙이다 — 노션 enhanced markdown 을 그대로 쓰지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 01 문서는 노션의 enhanced markdown(`<callout>` · `{color="…"}` · 탭 들여쓰기)을
 * *"그대로 채택하는 것이 가장 저렴하다"* 고 하고, 이 기능을 소유한 09 문서는
 * F-09-22 클론 대안에서 *"커스텀 태그를 만들지 말고 표준 문법을 채택해 기존 마크다운
 * 생태계 도구를 그대로 쓴다"* 고 한다. 소유 문서(09)를 따른다. 이유는 받는 쪽이다 —
 * 익스포트 파일을 여는 것은 우리 앱이 아니라 GitHub · 에디터 · 다른 노트 앱이고,
 * 그 도구들에서 `{color="red"}` 는 글자로, 탭 들여쓰기는 **코드 블록**으로 보인다.
 *
 * 그래서 CommonMark + GFM(취소선 · 할 일) 에, 모든 렌더러가 통과시키는 HTML 블록
 * 셋(`<details>` 토글 · `<aside>` 콜아웃 · `<u>` 밑줄)만 더한다. 노션 자신의 Markdown
 * 익스포트가 쓰는 모양과 같다(F-09-14: *"노션의 export ZIP 레이아웃을 그대로 채택"*).
 *
 * 표현할 수 없는 것은 버리되 **조용히 버리지 않는다.** `losses` 로 센다 —
 * F-09-14 가 가장 크게 경고한 실패가 *"백업이라 믿었는데 구멍이 있는 상태"* 이고,
 * 익스포트 보고서(`_export_report.json`)가 이 숫자를 싣는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 클립보드 평문(`plainTextForBlocks`)과 왜 따로인가
 * ──────────────────────────────────────────────────────────────────────
 *
 * 그쪽은 **사람이 평문 입력칸에 붙여 넣을 글자**라 이스케이프하지 않는다 — 메모장에
 * `\*` 가 보이면 안 된다. 이쪽은 **파서가 읽는 파일**이라 이스케이프하지 않으면 `*별*`
 * 이라고 쓴 글자가 기울임이 되고 `1. ` 로 시작한 문장이 목록이 된다. 계약이 다르다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 굵게를 `**` 로 쓸 수 없는 자리가 있다 (실측)
 * ──────────────────────────────────────────────────────────────────────
 *
 * CommonMark 의 강조 구분자는 양옆 글자로 여닫힘이 정해진다(flanking 규칙).
 * `**"인용"**입니다` 는 닫는 `**` 앞이 문장부호이고 뒤가 글자라 **닫히지 않는다** —
 * micromark 로 실측하면 별표가 그대로 보인다. 한국어는 조사가 붙어 이 모양이 흔하다.
 * 그런 자리에서만 `<strong>` 으로 떨어뜨린다. 늘 HTML 로 쓰면 안전하지만 파일을
 * 사람이 읽을 수 없게 되고, `**중요**합니다` 처럼 되는 자리까지 버릴 이유가 없다.
 *
 * DOM 도 DB 도 모른다. 링크를 어디로 걸지는 호출자(`MarkdownLinks`)가 정한다 —
 * 같은 페이지가 ZIP 안에서는 상대 경로, 범위 밖에서는 웹 주소가 되기 때문이다.
 */

import { codeCaptionRuns, codeLanguageOf, fencedCode } from '../block/code.ts'
import { ensureListMarkers, type ListMarker } from '../block/list-marker.ts'
import { imageAltText, readImageSource, type ImageSource } from '../block/image.ts'
import { FILE_TYPE, externalFileName, readFileSource, type FileSource } from '../block/file-block.ts'
import { VIDEO_TYPE } from '../block/video-block.ts'
import { AUDIO_TYPE } from '../block/audio-block.ts'
import { PDF_TYPE } from '../block/pdf-block.ts'
import { BOOKMARK_TYPE, bookmarkTitle, readBookmarkUrl } from '../block/bookmark-block.ts'
import { EMBED_TYPE, readEmbedUrl } from '../block/embed-block.ts'
import { TOC_TYPE, headingsOfBlocks, tocEntries, type TocEntry } from '../block/toc.ts'
import { BREADCRUMB_TYPE } from '../block/breadcrumb.ts'
import { EQUATION_TYPE, equationDisplayLines } from '../block/equation.ts'
import { BUTTON_TYPE, buttonPlainText } from '../block/button.ts'
import { calloutEmojiOf } from '../block/callout.ts'
import { cellsOf, TABLE_TYPE } from '../block/table.ts'
import { isSyncedCopyProps, SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { isSafeLinkUrl } from '../contracts/link-url.ts'
import { DATABASE_TYPE, isToggleableHeading, PAGE_TYPE, UNSUPPORTED_TYPE } from '../block/types.ts'
import {
  DEFAULT_ANNOTATIONS,
  textRun,
  toPlainText,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { isUuid } from '../ids.ts'

// ── 계약 ──────────────────────────────────────────────────────────────

export type PageLinkTarget = {
  /** 문서에 넣을 주소. ZIP 안이면 상대 경로다. `null` 이면 링크 없이 제목 글만 남긴다(하위 페이지를 뺀 내보내기 · EX-2) — 손실로 세지 않는다. */
  readonly href: string | null
  /** 링크 글자. 권한을 통과한 제목이어야 한다 — 호출자가 고른다. */
  readonly title: string
}

export type MarkdownLinks = {
  /** 하위 페이지 · 인라인 데이터베이스(I-4a) 참조를 어디로 잇는가. `null` 이면 그 참조를 문서에서 **뺀다**. */
  readonly page: (pageId: string) => PageLinkTarget | null
  /** 이미지 주소. `null` 이면 그 이미지를 뺀다. */
  readonly image: (source: ImageSource) => string | null
  /** 파일 블록(F-1a)의 자리와 이름. `null` 이면 그 파일을 뺀다. 없으면 바깥 주소만 싣고 올린 파일은 뺀다. */
  readonly file?: (source: FileSource) => { readonly href: string; readonly name: string } | null
  /** 북마크의 제목(F-4b — 메타 캐시) · 없거나 null 이면 주소가 제목이다. */
  readonly bookmarkTitle?: (url: string) => string | null
  /**
   * 본문 글자에 건 링크의 주소를 바꾼다(10n-66) — 이 앱의 주소가 이 내보내기 안의 페이지를 가리키면 ZIP 안의 상대 경로로(`plan.ts`). 주지
   * 않으면 그대로. 안전한 주소인지는 바꾼 **뒤에** 본다(상대 경로는 안전하다 · 바꾸지 못한 `javascript:` 는 여전히 뺀다).
   */
  readonly href?: (url: string) => string | null // null — 링크 없이 글자만 남긴다(손실로 세지 않는다 · MD-4: 이 ZIP 밖 페이지의 멘션)
  /**
   * 위 `page` · `image` · `file` 이 뺀 자리에 **남길 한 줄**(MD-1 · 공개 API) — 주석 한 줄이다. 없거나 null 이면 아무것도 남기지 않는다(ZIP 의
   * 익스포트는 `losses` 로만 센다). API 는 빈 곳이 조용히 생기지 않게 사유를 적는다.
   */
  readonly omitted?: (kind: 'page' | 'image' | 'file', id: string) => string | null
}

/** 글자 링크의 주소를 바꾸는 함수 — 기본은 그대로. */
type LinkRewrite = (url: string) => string | null
const keepLink: LinkRewrite = (url) => url

/** Markdown 으로 옮기지 못한 것. 전부 0 이면 무손실이다. */
export type MarkdownLosses = {
  /** 글자색 · 배경색 · 블록 색. 표준 마크다운에는 색이 없다(F-01-12). */
  readonly color: number
  /** 문단 · 제목 밑에 있던 자식 블록. 마크다운은 문단을 들여 쓸 수 없어 같은 층으로 폈다. */
  readonly flattened: number
  /** `http` · `https` · `mailto` · `tel` 이 아닌 링크. 글자만 남겼다. */
  readonly unsafeLink: number
  /** 이 앱이 모르는 블록. 타입과 id 를 주석으로 남겼다. */
  readonly unsupported: number
  /** `links.page` 가 뺀 하위 페이지 · 인라인 데이터베이스 참조. */
  readonly omittedPages: number
  /** `links.image` 가 뺀 이미지. 출처가 없는 빈 이미지 블록은 세지 않는다. */
  readonly omittedImages: number
  /** `links.file` 이 뺀 파일(F-1a). 출처가 없는 빈 파일 블록은 세지 않는다. */
  readonly omittedFiles: number
  /** 원본을 읽을 수 없거나 없는 동기화 블록 사본(SB-5 · ⑰). 주석 한 줄만 남겼다. */
  readonly omittedSyncedBlocks: number
  /** 번호 목록의 글자 · 로마 숫자 모양(LN-1) — 마크다운에 없어 숫자로 썼다(목록 하나에 1). HTML 은 잃지 않는다. */
  readonly listFormat: number
}

/** 손실을 세는 가변 판 — Markdown · HTML 렌더러가 함께 쓴다(EX-2). */
export type Counters = { -readonly [K in keyof MarkdownLosses]: number }

export function emptyLosses(): MarkdownLosses {
  return { color: 0, flattened: 0, unsafeLink: 0, unsupported: 0, omittedPages: 0, omittedImages: 0, omittedFiles: 0, omittedSyncedBlocks: 0, listFormat: 0 }
}

/**
 * 블록 하나가 글의 어느 구간인가 (MD-2 · 정본 [보강 MD-2] ③) — 글 안의 글자 위치. 구간은 포함 관계로 중첩한다(부모 ⊃ 자식).
 * `start` 는 첫 줄의 **줄 머리**(들여쓰기 · 인용 표지 포함) · `end` 는 마지막 줄의 끝(줄바꿈 앞).
 */
export type BlockSpan = {
  readonly id: string
  readonly start: number
  readonly end: number
  /** 이 블록의 모든 줄 앞에 붙은 들여쓰기 · 인용 표지(`> ` · 공백) — 떼어 내면 혼자 읽는 글이 된다. */
  readonly prefix: string
  /** 자리 표시 주석 한 줄뿐인 블록(지원 안 함 · 볼 수 없음 · 사본 생략) — 글로 건드릴 수 없다. */
  readonly opaque: boolean
}

/** 글 속의 "볼 수 없는 멘션" 자리(`MENTION_OPEN n MENTION_CLOSE` 표지를 걷어 낸 글자 구간) — 원래 멘션으로 되돌리려고 번호를 남긴다. */
export type HiddenRange = { readonly start: number; readonly end: number; readonly index: number }

export type MarkdownResult = {
  readonly markdown: string
  readonly losses: MarkdownLosses
  /** `options.map` 일 때만 — 블록마다의 구간(글 순서). */
  readonly spans?: readonly BlockSpan[]
  readonly hidden?: readonly HiddenRange[]
}

/** 볼 수 없는(또는 없는) 페이지를 멘션한 자리의 글자 — 저장된 제목을 쓰지 않는다(MD-1). */
export const INACCESSIBLE_MENTION_TEXT = '(inaccessible page)'

/** 구간 맵용 표지 줄 — 렌더 중에만 끼우고 곧 걷어 낸다. */
const MAP_MARK = '\u0001'
/** 볼 수 없는 멘션의 글 앞에 붙이는 표지(사설 영역 문자) — `OPEN 번호 CLOSE`. 맵 모드에서만. */
export const MENTION_OPEN = ''
export const MENTION_CLOSE = ''

export type MarkdownPage = {
  readonly title: readonly RichTextRun[]
  readonly doc: EditorDoc
}

/**
 * 페이지 하나를 Markdown 파일 내용으로.
 *
 * 첫 줄은 `# 제목` 이다(노션 익스포트와 같다 — 파일 이름이 잘려도 제목이 남는다).
 * 같은 입력이면 같은 글자가 나온다. 끝은 줄바꿈 하나다.
 */
export function pageToMarkdown(
  page: MarkdownPage,
  links: MarkdownLinks,
  options: {
    readonly untitled: string
    /** `false` 면 첫 줄 `# 제목` 을 쓰지 않는다 — 본문만(공개 API 의 `markdown` · 제목은 페이지 객체의 것이다). 기본 `true`. 빈 본문은 빈 글. */
    readonly heading?: boolean
    /** 블록마다의 구간 맵을 함께 낸다(MD-2) — 글은 이 옵션이 없을 때와 한 글자도 다르지 않다. */
    readonly map?: boolean
  },
): MarkdownResult {
  const losses = emptyLosses() as Counters
  let toc: readonly TocEntry[] | null = null
  const ctx: Ctx = {
    links,
    losses,
    rewrite: links.href ?? keepLink,
    toc: () => (toc ??= tocEntries(headingsOfBlocks(page.doc.blocks))),
    mapped: options.map === true,
    markers: new Map(),
  }

  const body = renderSiblings(page.doc.blocks, ctx).lines
  let lines: string[]
  if (options.heading === false) {
    lines = body
  } else {
    const title = toPlainText(page.title).trim() === '' ? [textRun(options.untitled)] : page.title
    lines = [headingLine(1, title, ctx), ...(body.length > 0 ? ['', ...body] : [])]
  }
  if (!ctx.mapped) return { markdown: lines.length === 0 ? '' : `${lines.join('\n')}\n`, losses: { ...losses } }
  const mapped = stripMarks(lines)
  return { markdown: mapped.lines.length === 0 ? '' : `${mapped.lines.join('\n')}\n`, losses: { ...losses }, spans: mapped.spans, hidden: mapped.hidden }
}

const MARK_LINE = /^([ >]*)\u0001([SE])(.*)$/
const OPEN_MARK = new RegExp(`${MENTION_OPEN}(\\d+)${MENTION_CLOSE}`, 'g')
const PLACEHOLDER_LINE = /^[ >]*<!-- (?:unsupported block|unknown block|synced block omitted)/

/** 표지 줄과 멘션 표지를 걷어 내고 블록 구간을 모은다 — 걷어 낸 글은 표지 없이 그린 글과 같다. */
function stripMarks(input: readonly string[]): { lines: string[]; spans: BlockSpan[]; hidden: HiddenRange[] } {
  const lines: string[] = []
  const lineStart: number[] = []
  const hidden: HiddenRange[] = []
  const open: { id: string; line: number; prefix: string; slot: number }[] = []
  const spans: (BlockSpan | null)[] = []
  let pos = 0
  for (const raw of input) {
    const mark = MARK_LINE.exec(raw)
    if (mark !== null) {
      if (mark[2] === 'S') {
        open.push({ id: mark[3]!, line: lines.length, prefix: mark[1]!, slot: spans.length })
        spans.push(null)
      } else {
        const at = open.findLastIndex((o) => o.id === mark[3])
        const o = open[at]
        if (o === undefined) continue
        open.splice(at, 1)
        const last = lines.length - 1
        if (last < o.line) continue
        const opaque = last === o.line && PLACEHOLDER_LINE.test(lines[o.line]!)
        spans[o.slot] = { id: o.id, start: lineStart[o.line]!, end: lineStart[last]! + lines[last]!.length, prefix: o.prefix, opaque }
      }
      continue
    }
    let line = raw
    if (line.includes(MENTION_OPEN)) {
      let removed = 0
      line = raw.replace(OPEN_MARK, (whole, n: string, offset: number) => {
        const start = pos + offset - removed
        hidden.push({ start, end: start + INACCESSIBLE_MENTION_TEXT.length, index: Number(n) })
        removed += whole.length
        return ''
      })
    }
    lineStart.push(pos)
    lines.push(line)
    pos += line.length + 1
  }
  return { lines, spans: spans.filter((s): s is BlockSpan => s !== null), hidden }
}

// ── 글자 분류 ─────────────────────────────────────────────────────────
//
// micromark(`micromark-util-character`)와 같은 정의다: 공백은 `\s`, 문장부호는
// 유니코드 P · S 범주. 다르게 두면 "우리는 닫힌다고 봤는데 렌더러는 안 닫힌다"가 생긴다.

const WHITESPACE = /\s/u
const PUNCTUATION = /[\p{P}\p{S}]/u

function isPunctuation(ch: string | undefined): boolean {
  return ch !== undefined && PUNCTUATION.test(ch)
}

/** 공백도 문장부호도 아닌 글자. 줄 끝·문서 끝(`undefined`)은 공백으로 친다. */
function isWordLike(ch: string | undefined): boolean {
  return ch !== undefined && !WHITESPACE.test(ch) && !PUNCTUATION.test(ch)
}

function firstChar(s: string): string | undefined {
  return s === '' ? undefined : String.fromCodePoint(s.codePointAt(0) ?? 0)
}

function lastChar(s: string): string | undefined {
  if (s === '') return undefined
  const code = s.charCodeAt(s.length - 1)
  // 이모지 같은 서로게이트 쌍은 두 칸이 한 글자다.
  return code >= 0xdc00 && code <= 0xdfff && s.length >= 2 ? s.slice(-2) : s.slice(-1)
}

// ── 이스케이프 ────────────────────────────────────────────────────────

/**
 * 줄 어디서든 서식으로 읽힐 수 있는 글자.
 *
 * `~` 는 하나만 있어도 GFM 취소선이다(`~one~` → 실측 `<del>`). `|` 는 문단의 마지막
 * 줄을 표 머리로 만들 수 있다. `>` · `#` 처럼 **줄머리에서만** 뜻이 있는 것은
 * `escapeLineStart` 가 따로 본다 — 여기 넣으면 `a > b` 가 `a \> b` 로 읽기 싫어진다.
 */
const INLINE_SPECIAL = /[\\`*_[\]<~|]/g
/** `&copy;` · `&#35;` 는 문자 참조로 풀린다. 참조처럼 생긴 `&` 만 막는다. */
const ENTITY_LIKE = /&(?=#?[A-Za-z0-9]+;)/g

function escapeText(text: string): string {
  return text.replace(INLINE_SPECIAL, '\\$&').replace(ENTITY_LIKE, '\\&')
}

/**
 * 한 줄의 머리. 블록 머리와 줄바꿈(Shift+Enter) 뒤가 여기 온다.
 *
 * 우리가 만드는 문법(`*` `~` `<` `[` `` ` `` `\` `!`)은 이 규칙에 걸리는 글자로
 * 시작하지 않으므로, 서식을 입힌 **뒤의** 줄에 적용해도 된다.
 */
function escapeLineStart(line: string): string {
  // 줄머리 공백은 지워지거나 네 칸이면 코드 블록이 된다. 첫 칸을 문자 참조로 바꿔
  // 글자로 남긴다(실측: `&#32;   네 칸` → 공백 네 개가 보인다).
  if (line.startsWith(' ')) return `&#32;${line.slice(1)}`
  if (line.startsWith('\t')) return `&#9;${line.slice(1)}`
  // 제목 · 인용 · 목록 · setext 밑줄
  if (/^[#>+=-]/.test(line)) return `\\${line}`
  // 번호 목록. `1.` 과 `1)` 둘 다다.
  return line.replace(/^(\d+)([.)])/, '$1\\$2')
}

function escapeLineStarts(text: string): string {
  return text.split('\n').map(escapeLineStart).join('\n')
}

/** 줄바꿈 → 역슬래시 강제 줄바꿈. 문단 끝의 역슬래시는 줄바꿈이 아니라 글자라서 양끝은 떼어낸다. */
function hardBreaks(text: string): string {
  return text.replace(/\n/g, '\\\n')
}

function trimBreaks(inline: string): string {
  return inline.replace(/^(?:\\\n)+/, '').replace(/(?:\\\n)+$/, '')
}

export function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 코드 스팬. 내용 안의 가장 긴 백틱 줄보다 한 개 긴 울타리를 쓴다.
 *
 * 줄바꿈은 공백으로 바꾼다 — 렌더러도 그렇게 읽고, 그대로 두면 목록 들여쓰기가
 * 코드 내용 안에 끼어든다.
 */
function codeSpan(content: string): string {
  const text = content.replace(/\n/g, ' ')
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longest + 1)
  // 양끝이 백틱이면 울타리와 붙는다. 양끝이 모두 공백이면 렌더러가 한 칸씩 벗긴다.
  const pad =
    text.startsWith('`') ||
    text.endsWith('`') ||
    (text.length >= 2 && text.startsWith(' ') && text.endsWith(' ') && text.trim() !== '')
      ? ' '
      : ''
  return `${fence}${pad}${text}${pad}${fence}`
}

// ── 링크 ──────────────────────────────────────────────────────────────

/**
 * 파일에 링크로 남겨도 되는 주소인가 — 편집기의 링크와 같은 규칙(`contracts/link-url.ts`).
 *
 * 익스포트 파일은 우리 앱 밖의 렌더러가 연다. `javascript:` 링크를 그대로 두면 그
 * 렌더러의 소독에 기대게 된다. 스킴이 없는 주소(상대 경로 · `#앵커`)는 받는다.
 */
export { isSafeLinkUrl }

/** 링크 목적지. 공백 · 괄호 · 꺾쇠 · 역슬래시 · 따옴표 · 제어 문자를 퍼센트 인코딩한다. */
export function linkDestination(url: string): string {
  let out = ''
  for (const ch of url) {
    const code = ch.charCodeAt(0)
    out +=
      code <= 0x20 || code === 0x7f || '()<>\\"'.includes(ch)
        ? `%${code.toString(16).toUpperCase().padStart(2, '0')}`
        : ch
  }
  return out
}

// ── 인라인 ────────────────────────────────────────────────────────────

type Emphasis = 'bold' | 'italic' | 'strike'

const MD_DELIMITER: Readonly<Record<Emphasis, string>> = { bold: '**', italic: '*', strike: '~~' }
const HTML_TAG: Readonly<Record<Emphasis, string>> = { bold: 'strong', italic: 'em', strike: 'del' }

type RunParts = {
  /** 구분자 밖으로 뺀 앞뒤 공백. `** 굵게**` 는 굵게로 읽히지 않는다. */
  readonly lead: string
  readonly core: string
  readonly trail: string
  readonly code: boolean
  /** 바깥 → 안 순서. */
  readonly emphasis: readonly Emphasis[]
  readonly underline: boolean
  readonly link: string | null
}

function partsOf(run: RichTextRun, losses: Counters, rewrite: LinkRewrite = keepLink): RunParts | null {
  const annotations = { ...DEFAULT_ANNOTATIONS, ...run.annotations }
  let code = annotations.code
  let content: string
  if (run.type === 'equation') {
    // 수식은 표준 마크다운이 없다. 코드 스팬에 `$…$` 로 남기면 렌더러가 건드리지 않고
    // 사람이 알아본다(`$` 만 쓰면 식 안의 `*` · `_` 가 강조로 읽힌다).
    content = `$${run.equation?.expression ?? run.plain_text ?? ''}$`
    code = true
  } else if (run.type === 'text') {
    content = run.text?.content ?? ''
  } else {
    content = run.plain_text ?? ''
  }
  content = content.replace(/\r\n?/g, '\n')
  if (content === '') return null

  if (annotations.color !== 'default') losses.color += 1

  let link = run.type === 'text' ? (run.text?.link?.url ?? null) : null
  // 앱 안의 링크를 ZIP 안의 상대 경로로(10n-66) — 안전한지는 바꾼 뒤에 본다
  if (link !== null) link = rewrite(link)
  if (link !== null && !isSafeLinkUrl(link)) {
    losses.unsafeLink += 1
    link = null
  }

  const emphasis: Emphasis[] = []
  if (annotations.bold) emphasis.push('bold')
  if (annotations.italic) emphasis.push('italic')
  if (annotations.strikethrough) emphasis.push('strike')

  if (emphasis.length === 0) {
    return { lead: '', core: content, trail: '', code, emphasis, underline: annotations.underline, link }
  }
  const lead = /^\s*/u.exec(content)?.[0] ?? ''
  const rest = content.slice(lead.length)
  const trail = /\s*$/u.exec(rest)?.[0] ?? ''
  const core = rest.slice(0, rest.length - trail.length)
  // 공백뿐인 런에 건 굵게는 보이지 않는다. 구분자를 쓸 자리도 없다.
  if (core === '') {
    return { lead: '', core: content, trail: '', code, emphasis: [], underline: annotations.underline, link }
  }
  return { lead, core, trail, code, emphasis, underline: annotations.underline, link }
}

/**
 * 이 런이 출력에 **글자로 시작하는가** — 앞 런의 닫는 구분자가 성립하는지 가른다.
 *
 * 서식 · 링크 · 코드가 있으면 출력은 문법 글자(`*` `[` `<` `` ` ``)로 시작하므로
 * 어느 쪽으로 쓰든 문장부호다. 그래서 앞 런은 뒤 런의 결정을 기다리지 않아도 된다.
 */
function startsWordLike(parts: RunParts | undefined): boolean {
  if (parts === undefined || parts.lead !== '') return false
  if (parts.code || parts.link !== null || parts.underline || parts.emphasis.length > 0) return false
  return isWordLike(firstChar(escapeText(parts.core)))
}

function leadingRunLength(s: string): number {
  let n = 0
  while (n < s.length && s[n] === s[0]) n += 1
  return n
}

/**
 * 가장 바깥 구분자열이 CommonMark 에서 **실제로 여닫히는가**.
 *
 * 같은 글자의 구분자는 하나로 붙는다(`**` + `*` → `***`). 그 덩어리의 여닫힘은
 * 덩어리 **바로 옆** 글자로 정해진다 — 안쪽이 다른 글자의 구분자(`~~`)면 그것이
 * 옆 글자이고, 아니면 내용의 첫 · 끝 글자다.
 */
function delimitersHold(
  md: readonly Emphasis[],
  inner: string,
  before: string | undefined,
  afterIsWordLike: boolean,
): boolean {
  const open = md.map((e) => MD_DELIMITER[e]).join('')
  const close = [...md].reverse().map((e) => MD_DELIMITER[e]).join('')
  // 앞 출력이 같은 글자로 끝나면(앞 런의 닫는 `**`) 두 구분자열이 붙어 짝이 뒤섞인다.
  if (before === open[0]) return false

  const openRun = leadingRunLength(open)
  const afterOpen = openRun < open.length ? open[openRun] : firstChar(inner)
  const closeRun = leadingRunLength([...close].reverse().join(''))
  const beforeClose = closeRun < close.length ? close[close.length - closeRun - 1] : lastChar(inner)

  // left-flanking: 뒤가 문장부호면 앞은 공백이나 문장부호여야 한다.
  const opens = !(isPunctuation(afterOpen) && isWordLike(before))
  // right-flanking: 앞이 문장부호면 뒤는 공백이나 문장부호여야 한다.
  const closes = !(isPunctuation(beforeClose) && afterIsWordLike)
  return opens && closes
}

/** RichText[] → 인라인 Markdown. 줄머리 이스케이프는 블록이 한다(줄의 시작을 블록만 안다). */
export function richTextToMarkdown(
  runs: readonly RichTextRun[],
  losses: MarkdownLosses = emptyLosses(),
  rewrite: LinkRewrite = keepLink,
): string {
  const counters = losses as Counters
  const parts = runs.map((run) => partsOf(run, counters, rewrite)).filter((p): p is RunParts => p !== null)

  let out = ''
  parts.forEach((p, i) => {
    const inner = p.code ? codeSpan(p.core) : hardBreaks(escapeText(p.core))
    const md = [...p.emphasis]
    const html: Emphasis[] = []

    // 밑줄 · 링크로 감싸면 구분자 옆은 `<u>` · `[` 같은 문장부호라 늘 성립한다.
    // 실제 이웃 글자와 맞닿는 것은 그것들이 없을 때의 가장 바깥 구분자뿐이다.
    if (!p.underline && p.link === null) {
      const before = p.lead !== '' ? lastChar(p.lead) : lastChar(out)
      const afterIsWordLike = p.trail === '' && startsWordLike(parts[i + 1])
      while (md.length > 0 && !delimitersHold(md, inner, before, afterIsWordLike)) {
        // 바깥 하나를 HTML 로. 그 안쪽 구분자는 `<strong>` 의 꺾쇠와 맞닿아 성립한다.
        html.push(md.shift() as Emphasis)
      }
    }

    let body = inner
    for (const e of [...md].reverse()) body = `${MD_DELIMITER[e]}${body}${MD_DELIMITER[e]}`
    for (const e of [...html].reverse()) body = `<${HTML_TAG[e]}>${body}</${HTML_TAG[e]}>`
    if (p.underline) body = `<u>${body}</u>`
    if (p.link !== null) body = `[${body}](${linkDestination(p.link)})`

    out += hardBreaks(p.lead) + body + hardBreaks(p.trail)
  })
  return out
}

/**
 * RichText[] → 인라인 HTML. HTML 블록 **안**(`<summary>`)은 마크다운이 해석되지 않는다.
 *
 * 줄바꿈은 `<br>` 이어야 한다 — 빈 줄이 생기면 그 자리에서 HTML 블록이 끝난다.
 */
export function richTextToHtml(
  runs: readonly RichTextRun[],
  losses: MarkdownLosses = emptyLosses(),
  rewrite: LinkRewrite = keepLink,
): string {
  const counters = losses as Counters
  const text = (s: string): string => escapeHtml(s).replace(/\n/g, '<br>')

  let out = ''
  for (const run of runs) {
    const p = partsOf(run, counters, rewrite)
    if (p === null) continue
    let body = p.code ? `<code>${escapeHtml(p.core.replace(/\n/g, ' '))}</code>` : text(p.core)
    for (const e of [...p.emphasis].reverse()) body = `<${HTML_TAG[e]}>${body}</${HTML_TAG[e]}>`
    if (p.underline) body = `<u>${body}</u>`
    if (p.link !== null) body = `<a href="${escapeHtml(linkDestination(p.link))}">${body}</a>`
    out += text(p.lead) + body + text(p.trail)
  }
  return out
}

// ── 블록 ──────────────────────────────────────────────────────────────

type Ctx = {
  readonly links: MarkdownLinks
  readonly losses: Counters
  /** 글자 링크의 주소 바꾸기(10n-66 — `links.href` · 없으면 그대로). */
  readonly rewrite: LinkRewrite
  /** 이 페이지의 목차 줄(8b-1) — 목차 블록이 있을 때만 한 번 센다. 편집기와 같은 규칙이다(`block/toc.ts`). */
  readonly toc: () => readonly TocEntry[]
  /** 구간 맵을 낸다(MD-2) — 블록마다 표지 줄을 끼운다. */
  readonly mapped: boolean
  /** 번호 항목의 번호 · 모양(LN-1) — 편집기와 같은 규칙. */
  readonly markers: Map<EditorBlock, ListMarker>
}

/** 같은 목록으로 이어지는 표지. 할 일과 글머리표는 둘 다 `-` 라 한 목록이 된다. */
const LIST_FAMILY: Readonly<Record<string, '-' | '.'>> = {
  bulleted_list_item: '-',
  to_do: '-',
  numbered_list_item: '.',
}

/**
 * 자식을 자기 안에 둘 수 있는 블록. 나머지(문단 · 제목)의 자식은 같은 층으로 편다. 컬럼 · 표의 자식(컬럼 · 행)은 그 블록이 스스로
 * 그린다 — 펴면 행이 표 밖의 형제가 되고 잃은 것으로 센다(컬럼 목록이 그렇게 세고 있었다 · Phase 2 1d).
 */
const NESTS: ReadonlySet<string> = new Set([
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'toggle',
  'quote',
  'callout',
  'column_list',
  'column',
  'ai_block',
  SYNCED_BLOCK_TYPE,
  TABLE_TYPE,
])

/**
 * 표 셀 하나의 Markdown — 한 줄이어야 한다. 줄바꿈(강제 줄바꿈 포함)은 `<br>`, 이스케이프되지 않은 `|` 는 `\|`(코드 스팬 안도 —
 * GFM 은 표 칸을 나누기 전에 `\|` 를 푼다).
 */
function tableCellMarkdown(runs: readonly RichTextRun[], losses: Counters, rewrite: LinkRewrite): string {
  return richTextToMarkdown(runs, losses, rewrite)
    .replace(/\\\n/g, '<br>')
    .replace(/\n/g, '<br>')
    .replace(/\\?\|/g, (m) => (m === '|' ? '\\|' : m))
    .trim()
}

/**
 * 문단 밑 자식을 같은 층으로 편다.
 *
 * 마크다운에는 **문단을 들여 쓰는 문법이 없다.** 네 칸 들여 쓰면 코드 블록이 되고
 * (노션 enhanced markdown 의 탭 들여쓰기가 다른 렌더러에서 그렇게 보인다), 지우면
 * 같은 층이 된다. 코드 블록으로 보이는 백업보다 층을 잃은 백업이 낫다. 센다.
 */
/** 자식을 펴는 블록인가(문단 · 제목 · 코드 … 밑의 자식) — 글에서는 형제로 보인다. */
export const liftsChildren = (block: EditorBlock): boolean => (block.children ?? []).length > 0 && !nests(block)

/** 자식을 자기 안에 두는가 — `NESTS` 의 타입, 그리고 토글 제목(TH-1 · 제목 + `is_toggleable`). */
function nests(block: EditorBlock): boolean {
  return NESTS.has(block.type) || isToggleableHeading(block.type, block.properties)
}

export function flattenNonContainers(blocks: readonly EditorBlock[], losses: Counters, groups?: Map<EditorBlock, number>): EditorBlock[] {
  const out: EditorBlock[] = []
  for (const block of blocks) {
    const children = block.children ?? []
    if (children.length > 0 && !nests(block)) {
      losses.flattened += children.length
      const copy = { ...block, children: [] }
      const rest = flattenNonContainers(children, losses, groups)
      groups?.set(copy, rest.length)
      out.push(copy, ...rest)
    } else {
      out.push(block)
    }
  }
  return out
}

type Rendered = {
  readonly lines: string[]
  readonly firstType: string | null
  /** 첫 블록이 1 이 아닌 번호로 시작하는 번호 목록이다(LN-1) — CommonMark 는 그런 목록이 문단을 끊고 들어오지 못하게 한다. */
  readonly firstNumbered: boolean
}

function renderSiblings(blocks: readonly EditorBlock[], ctx: Ctx): Rendered {
  const lines: string[] = []
  let firstType: string | null = null
  let last: EditorBlock | null = null
  /** `last` 뒤에 그리지 않은 형제(빈 문단 · 뺀 참조)가 있었는가. */
  let skipped = false
  let firstNumbered = false

  // 번호는 편집기가 보이는 것과 같다(`block/list-marker.ts` — 펴기 전의 트리로 매긴다). 글자 · 로마는 마크다운에 없어 숫자로 쓴다
  ensureListMarkers(blocks, ctx.markers)

  // 구간 맵 — 펴진 자식은 부모의 구간 안에 둔다(부모의 닫는 표지는 마지막 펴진 자손 뒤에 낸다)
  const groups = ctx.mapped ? new Map<EditorBlock, number>() : undefined
  const closers: { id: string; left: number }[] = []
  const closeDone = (): void => {
    for (const c of closers) c.left -= 1
    while (closers.length > 0 && closers[closers.length - 1]!.left <= 0) lines.push(`${MAP_MARK}E${closers.pop()!.id}`)
  }

  for (const block of flattenNonContainers(blocks, ctx.losses, groups)) {
    const marker = ctx.markers.get(block)
    if (marker?.custom) ctx.losses.listFormat += 1
    const own = renderBlock(block, ctx, marker?.number ?? 0)
    if (own.length === 0) {
      skipped = true
      closeDone()
      continue
    }

    if (last !== null) {
      const family = LIST_FAMILY[block.type]
      const sameFamily = family !== undefined && LIST_FAMILY[last.type] === family
      // 편집기에서는 다른 목록인데 글에서는 붙는 경우(문단 밑에서 펴진 자식 뒤의 새 목록)도 주석으로 끊는다
      const restart = marker?.head === true && family === '.' && sameFamily
      if ((sameFamily && skipped) || restart) {
        // 빈 줄만 두면 두 목록이 **하나로 합쳐진다**(번호도 이어진다). 주석이 목록을 끊는다.
        lines.push('', '<!-- -->', '')
      } else if (!sameFamily) {
        // 목록 항목끼리만 붙여 쓴다(빈 줄을 두면 목록이 느슨해져 항목마다 문단이 된다).
        //
        // 앞 항목이 토글로 끝나도 붙여 써도 된다. `</details>` 는 들여 쓴 **항목 안**에 있고,
        // 들여쓰기가 모자란 다음 `- 항목` 줄이 그 항목을 닫는다 — 게으른 이어짐은 문단에만
        // 있어서 HTML 블록이 다음 항목을 삼킬 수 없다. (처음에는 여기서 띄웠는데 그 분기를
        // 빼도 검사가 전부 통과했다. 반사실이 그 주장이 틀렸다는 것을 보여줬다.)
        lines.push('')
      }
    } else {
      firstType = block.type
      firstNumbered = marker !== undefined && marker.number !== 1
    }

    if (ctx.mapped) {
      lines.push(`${MAP_MARK}S${block.id}`, ...own)
      const desc = groups?.get(block) ?? 0
      // 자식이 없으면 바로 닫고, 있으면 마지막 펴진 자손 뒤에 닫는다. 앞서 연 부모들은 이 블록도 세어 한 칸 줄이고, 다 센 부모는 이 블록 뒤에 닫는다
      if (desc === 0) lines.push(`${MAP_MARK}E${block.id}`)
      closeDone()
      if (desc > 0) closers.push({ id: block.id, left: desc })
    } else {
      lines.push(...own)
    }
    last = block
    skipped = false
  }

  return { lines, firstType, firstNumbered }
}

/** 블록 제목을 줄 단위 Markdown 으로. 비었으면 빈 배열. */
function textLines(block: EditorBlock, ctx: Ctx): string[] {
  const inline = trimBreaks(richTextToMarkdown(block.title ?? [], ctx.losses, ctx.rewrite))
  return inline === '' ? [] : escapeLineStarts(inline).split('\n')
}

function headingLine(level: number, title: readonly RichTextRun[], ctx: Ctx): string {
  // ATX 제목은 한 줄이다. 줄바꿈은 공백으로 접는다.
  const inline = richTextToMarkdown(title, ctx.losses, ctx.rewrite).replace(/\\\n/g, ' ').trim()
  const hashes = '#'.repeat(level)
  if (inline === '') return hashes
  // 끝의 ` #` 은 닫는 표지로 읽혀 사라진다(`# C #` → "C").
  const content = escapeLineStart(inline).replace(/([ \t])(#+)([ \t]*)$/, '$1\\$2$3')
  return `${hashes} ${content}`
}

function indentLines(lines: readonly string[], pad: string): string[] {
  return lines.map((line) => (line === '' ? '' : pad + line))
}

function listItem(marker: string, block: EditorBlock, ctx: Ctx): string[] {
  // 목록 항목의 내용은 표지 뒤 칸에서 시작한다. 이어지는 줄과 자식은 그 칸에 맞춘다.
  // 할 일의 `[ ] ` 는 내용이므로 들여쓰기는 `- ` 두 칸이다.
  const pad = ' '.repeat(marker.startsWith('- [') ? 2 : marker.length)
  const text = textLines(block, ctx)
  const head =
    text.length === 0 ? [marker.trimEnd()] : [marker + text[0], ...indentLines(text.slice(1), pad)]

  const children = renderSiblings(block.children ?? [], ctx)
  if (children.lines.length === 0) return head
  // 목록은 문단을 끊고 들어올 수 있다. 그 밖의 자식 앞에 빈 줄이 없으면 항목 글자의
  // 이어지는 줄로 읽힌다(`- a` 다음 `  문단` → "a 문단").
  const gap = children.firstType !== null && LIST_FAMILY[children.firstType] !== undefined && !children.firstNumbered ? [] : ['']
  return [...head, ...gap, ...indentLines(children.lines, pad)]
}

function renderBlock(block: EditorBlock, ctx: Ctx, number: number): string[] {
  const { links, losses } = ctx
  noteBlockColor(block, losses)

  switch (block.type) {
    case 'paragraph':
      // 빈 문단은 표현할 수 없다 — 빈 줄은 몇 개든 하나로 접힌다.
      return textLines(block, ctx)

    case 'heading_1':
    case 'heading_2':
    case 'heading_3': {
      const level = Number(block.type.slice(-1))
      if (!isToggleableHeading(block.type, block.properties)) return [headingLine(level, block.title ?? [], ctx)]
      // 토글 제목(TH-1) — 토글과 같은 `<details>` 의 요약 칸에 그 수준의 `<hN>`(다시 읽으면 같은 블록 · `import/markdown.ts`)
      const summary = `<summary><h${level}>${richTextToHtml(block.title ?? [], losses, ctx.rewrite)}</h${level}></summary>`
      const children = renderSiblings(block.children ?? [], ctx).lines
      return children.length === 0
        ? ['<details>', summary, '</details>']
        : ['<details>', summary, '', ...children, '', '</details>']
    }

    case 'bulleted_list_item':
      return listItem('- ', block, ctx)

    case 'numbered_list_item':
      return listItem(`${number}. `, block, ctx)

    case 'to_do': {
      const checked = (block.properties as { checked?: unknown } | undefined)?.checked === true
      return listItem(`- [${checked ? 'x' : ' '}] `, block, ctx)
    }

    case 'toggle': {
      const summary = `<summary>${richTextToHtml(block.title ?? [], losses, ctx.rewrite)}</summary>`
      const children = renderSiblings(block.children ?? [], ctx).lines
      // 자식은 빈 줄로 HTML 블록과 떨어져야 마크다운으로 해석된다.
      return children.length === 0
        ? ['<details>', summary, '</details>']
        : ['<details>', summary, '', ...children, '', '</details>']
    }

    case 'quote': {
      const text = textLines(block, ctx)
      const children = renderSiblings(block.children ?? [], ctx).lines
      const body = text.length > 0 && children.length > 0 ? [...text, '', ...children] : [...text, ...children]
      return (body.length === 0 ? [''] : body).map((line) => (line === '' ? '>' : `> ${line}`))
    }

    case 'callout': {
      // 아이콘(디자인-4c) — **저장된 것만** 첫 줄 앞에 이모지와 공백(노션의 내보내기와 같다). 기본 💡 는 쓰지 않는다(없는 값을 만들지 않는다).
      const lines = textLines(block, ctx)
      const emoji = calloutEmojiOf(block.properties)
      const text = emoji === null ? lines : lines.length > 0 ? [`${emoji} ${lines[0]}`, ...lines.slice(1)] : [emoji]
      const children = renderSiblings(block.children ?? [], ctx).lines
      const body = text.length > 0 && children.length > 0 ? [...text, '', ...children] : [...text, ...children]
      return body.length === 0 ? ['<aside>', '</aside>'] : ['<aside>', '', ...body, '', '</aside>']
    }

    case 'divider':
      return ['---']

    case BREADCRUMB_TYPE:
      // breadcrumb(8b-2)은 쓰지 않는다 — ZIP 의 폴더 구조가 곧 경로이고, 이 렌더러는 조상의 제목을 모른다(권한으로 거른 조상은
      // 보는 사람의 것이다). 잃은 것으로 세지 않는다 — 저장된 내용이 없다.
      return []

    case 'column_list':
      // 컬럼(Phase 2 1c · F-01-12 *"컬럼은 표현 불가 → 순차 나열로 평탄화"*) — 컬럼마다 그 블록들을 차례로. 잃은 것으로 세지 않는다
      // (내용은 다 있고 배치만 없다 — 노션의 내보내기도 같다).
      return (block.children ?? []).flatMap((column, k) => {
        const lines = renderSiblings(column.children ?? [], ctx).lines
        return k > 0 && lines.length > 0 ? ['', ...lines] : lines
      })

    case 'column':
      // 컬럼 목록 밖의 컬럼은 정규화가 풀므로 오지 않는다 — 와도 자식을 그대로.
      return renderSiblings(block.children ?? [], ctx).lines

    case 'ai_block':
      // AI 블록(AI-5 · F-10-04) — 결과(자식)만 보통의 블록으로. 머리(종류 · 지시 · 단추)는 쓰지 않는다 — 잃은 것으로 세지 않는다(지시는
      // 결과를 만든 도구이지 페이지의 글이 아니다).
      return renderSiblings(block.children ?? [], ctx).lines

    case SYNCED_BLOCK_TYPE:
      // 동기화 블록(SB-1 · SB-5 · 정본 [보강 SB-0] ⑰) — 원본도, 내보내기가 펼친 사본(자식 = 원본의 내용 — 내보내는 사람이 원본을 읽을 수 있을
      // 때만 단다 · `snapshot.ts`)도 컬럼처럼 감싸개 없이 내용을 편다(잃은 것이 아니다). 자식이 없는 사본(못 읽거나 없는 원본)은 주석 한 줄이고
      // 생략으로 센다(원본의 id 를 싣지 않는다). 노션의 `<synced_block>` 은 쓰지 않는다(우리 가져오기가 읽지 못한다).
      if (isSyncedCopyProps(block.properties) && (block.children ?? []).length === 0) {
        losses.omittedSyncedBlocks += 1
        return ['<!-- synced block omitted -->']
      }
      return renderSiblings(block.children ?? [], ctx).lines

    case TABLE_TYPE: {
      // 심플 테이블(Phase 2 1d · F-01-18 *"호환 내보내기는 GFM"*) — GFM 파이프 표. GFM 은 머리 줄이 필수라 첫 행을 머리로 쓴다(머리
      // 줄을 끈 표도). 머리 열은 표현할 수 없지만 내용은 다 있다 — 세지 않는다. 행이 없는 표는 검증이 막는다.
      const rows = (block.children ?? []).map((row) => cellsOf(row.properties).map((cell) => tableCellMarkdown(cell, losses, ctx.rewrite)))
      if (rows.length === 0) return []
      const width = Math.max(1, ...rows.map((cells) => cells.length))
      const line = (cells: readonly string[]): string => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`
      return [line(rows[0]!), line(Array.from({ length: width }, () => '---')), ...rows.slice(1).map(line)]
    }

    case EQUATION_TYPE:
      // 블록 수식(Phase 2 1a · F-01-20 *"마크다운은 `$$...$$`"*) — 울타리 줄 사이에 식. 빈 식은 쓰지 않는다(저장된 내용이 없다).
      return equationDisplayLines((block.properties ?? {}) as Record<string, unknown>)

    case BUTTON_TYPE:
      // 버튼 블록(자동화 5e-1) — 마크다운에 단추가 없다. 라벨을 `[버튼: …]` 한 줄로 남긴다(액션은 파일에 담지 않는다 — 세지 않는다:
      // 액션은 본문의 내용이 아니다).
      return [buttonPlainText((block.properties ?? {}) as Record<string, unknown>)]

    case TOC_TYPE: {
      // 목차(8b-1 · F-01-16 *"내보내기 시점에 동일 계산을 수행해 정적 목차 생성"*) — 헤딩의 글자를 목록으로. 링크는 달지 않는다
      // (헤딩의 앵커 규칙은 렌더러마다 다르다). 표지는 `*` — 글머리표 목록(`-`)이 바로 앞에 있어도 한 목록으로 합쳐지지 않는다.
      // 들여쓰기는 한 칸씩만 들어간다(제목 1 다음 곧바로 제목 3 이어도 목록이 끊기지 않게). 글자의 손실은 헤딩 줄이 이미 셌다.
      const lines: string[] = []
      let previous = -1
      for (const entry of ctx.toc()) {
        const depth = Math.min(entry.depth, previous + 1)
        previous = depth
        const inline = richTextToMarkdown(entry.title, emptyLosses()).replace(/\\\n/g, ' ').trim()
        lines.push(`${'  '.repeat(depth)}* ${escapeLineStart(inline)}`)
      }
      return lines
    }

    case 'code': {
      // 코드 블록(8a-1) — 울타리 · 언어. 글자는 이스케이프하지 않는다(코드 안은 마크다운이 아니다). 울타리는 코드 안의 가장
      // 긴 백틱 줄보다 길다(`markdownFence`). 캡션(8a-2)은 울타리 뒤의 문단이다 — 이스케이프를 지난다(버리면 losses 없이 잃는다).
      const fence = fencedCode(toPlainText(block.title ?? []), codeLanguageOf(block.properties))
      const caption = trimBreaks(richTextToMarkdown(codeCaptionRuns(block.properties), ctx.losses, ctx.rewrite))
      return caption === '' ? fence : [...fence, '', ...escapeLineStarts(caption).split('\n')]
    }

    case 'image': {
      const image = resolveImageBlock(block, links, losses)
      if (image.kind === 'none') return []
      if (image.kind === 'omitted') return gapLines(image.note)
      return [`![${escapeText(image.value.alt)}](${linkDestination(image.value.href)})`]
    }
    // 비디오(F-2) · 오디오(AU-1) — 마크다운에는 둘 다 없어 파일과 같은 링크로(정본 §3.4 [보강 F-2] ⑤ · [보강 AU-1] ⑥)
    case FILE_TYPE:
    case VIDEO_TYPE:
    case AUDIO_TYPE:
    case PDF_TYPE: {
      // 파일 블록(F-1a · 정본 §3.4 [보강 F-1] ⑥) — `[이름](주소)`. 올린 파일은 `links.file` 이 첨부의 자리를 준다(없으면 뺀다) ·
      // 바깥 주소는 그대로. 출처가 없는 빈 블록은 잃은 것이 없다.
      const file = resolveFileBlock(block, links, losses)
      if (file.kind === 'none') return []
      if (file.kind === 'omitted') return gapLines(file.note)
      return [`[${escapeText(file.value.name)}](${linkDestination(file.value.href)})`]
    }

    case BOOKMARK_TYPE:
    case EMBED_TYPE: {
      // 북마크(F-3 · 정본 §3.4 [보강 F-3] ④) — `[제목](주소)` 한 줄 · 캡션은 그 뒤의 문단(코드 캡션과 같은 이스케이프). 주소는 http · https 뿐이다.
      // 임베드(EM-1 · [보강 EM-1] ⑤)는 같은 모양이고 제목이 주소다.
      const card = resolveLinkCardBlock(block, links)
      if (card === null) return []
      const line = `[${escapeText(card.title)}](${linkDestination(card.url)})`
      const caption = trimBreaks(richTextToMarkdown(card.caption, ctx.losses, ctx.rewrite))
      return caption === '' ? [line] : [line, '', ...escapeLineStarts(caption).split('\n')]
    }
    // 인라인 데이터베이스(I-4a)도 하위 페이지와 같이 링크 한 줄 — 표는 그 옆의 CSV 다(노션의 Markdown & CSV 내보내기와 같다)
    case PAGE_TYPE:
    case DATABASE_TYPE: {
      const page = resolvePageBlock(block, links, losses)
      if (page.kind !== 'ok') return gapLines(page.kind === 'omitted' ? page.note : null)
      const label = escapeText(page.value.title)
      // href 가 null — 하위 페이지를 뺀 내보내기(EX-2): 링크 없이 제목 글만. 줄머리 이스케이프를 지난다
      return [page.value.href === null ? escapeLineStart(label) : `[${label}](${linkDestination(page.value.href)})`]
    }

    case UNSUPPORTED_TYPE: {
      const original = (block.properties as { original_type?: unknown } | undefined)?.original_type
      losses.unsupported += 1
      return [unsupportedComment(typeof original === 'string' ? original : '', block.id)]
    }

    default:
      // `rowsToDoc` 가 모르는 타입을 `unsupported` 로 바꾸므로 여기 오면 계약 밖의 값이다.
      // 버리지 않고 같은 표시를 남긴다.
      losses.unsupported += 1
      return [unsupportedComment(block.type, block.id)]
  }
}

const gapLines = (line: string | null | undefined): string[] => (line === null || line === undefined ? [] : [line])

// ── 블록 판단 — Markdown · HTML 렌더러가 함께 쓴다(EX-2) ──────────────────
//
// "무엇을 남기고 무엇을 뺄 것인가 · 무엇을 손실로 세는가" 는 형식과 무관하다. 글자로 옮기는 일만 렌더러마다 다르다.

/** 판단의 결과 — 비어 있다(정상) · 뺐다(손실로 셌고 자리에 남길 주석이 있을 수 있다) · 남긴다. */
export type Resolved<T> =
  | { readonly kind: 'none' }
  | { readonly kind: 'omitted'; readonly note: string | null }
  | { readonly kind: 'ok'; readonly value: T }

/** 블록 색은 어느 형식에도 옮기지 않는다 — 센다. */
export function noteBlockColor(block: EditorBlock, losses: Counters): void {
  const blockColor = block.format?.block_color
  if (blockColor !== undefined && blockColor !== 'default') losses.color += 1
}

export function resolveImageBlock(block: EditorBlock, links: MarkdownLinks, losses: Counters): Resolved<{ href: string; alt: string }> {
  const source = readImageSource(block.properties)
  // 출처가 없는 이미지 블록은 정상 상태다(빈 블록). 잃은 것이 없다.
  if (source === null) return { kind: 'none' }
  const href = links.image(source)
  if (href === null) {
    losses.omittedImages += 1
    return { kind: 'omitted', note: links.omitted?.('image', block.id) ?? null }
  }
  // 대체 텍스트(10d-1a) — 장식이면 빈 말 · 있으면 그것 · 없으면 캡션(편집기 · 공개 화면과 같은 함수)
  return { kind: 'ok', value: { href, alt: imageAltText(block.format, block.properties).replace(/\s+/g, ' ').trim() } }
}

export function resolveFileBlock(block: EditorBlock, links: MarkdownLinks, losses: Counters): Resolved<{ href: string; name: string }> {
  const source = readFileSource(block.properties)
  if (source === null) return { kind: 'none' }
  const target =
    links.file !== undefined
      ? links.file(source)
      : source.kind === 'external'
        ? { href: source.url, name: externalFileName(source.url) }
        : null
  if (target === null) {
    losses.omittedFiles += 1
    return { kind: 'omitted', note: links.omitted?.('file', block.id) ?? null }
  }
  return { kind: 'ok', value: { href: target.href, name: target.name.replace(/\s+/g, ' ').trim() || '파일' } }
}

/** 하위 페이지 · 인라인 데이터베이스 참조. `href` 가 null 이면 제목 글만(손실이 아니다). */
export function resolvePageBlock(block: EditorBlock, links: MarkdownLinks, losses: Counters): Resolved<{ href: string | null; title: string }> {
  const target = links.page(block.id)
  if (target === null) {
    losses.omittedPages += 1
    return { kind: 'omitted', note: links.omitted?.('page', block.id) ?? null }
  }
  return { kind: 'ok', value: { href: target.href, title: target.title.replace(/\s+/g, ' ').trim() } }
}

/** 북마크 · 임베드 — 주소 · 보일 제목 · 캡션. 주소가 없으면 빈 블록이다. */
export function resolveLinkCardBlock(block: EditorBlock, links: MarkdownLinks): { url: string; title: string; caption: readonly RichTextRun[] } | null {
  if (block.type === BOOKMARK_TYPE) {
    const url = readBookmarkUrl(block.properties)
    return url === null ? null : { url, title: bookmarkTitle(url, links.bookmarkTitle?.(url)), caption: codeCaptionRuns(block.properties) }
  }
  const url = readEmbedUrl(block.properties)
  return url === null ? null : { url, title: url, caption: codeCaptionRuns(block.properties) }
}

/**
 * 모르는 블록의 흔적. 렌더러에는 보이지 않고, 임포터(F-09-12)가 원본을 찾을 단서가 된다
 * (F-09-22 클론 대안: *"미지원 블록은 주석으로 보존"*).
 *
 * 타입 이름은 저장된 문자열이라 `-->` 가 들어 있으면 주석 밖으로 나온다. 모양을 강제한다.
 */
export function unsupportedComment(type: string, id: string): string {
  const safeType = /^[a-z0-9_]{1,64}$/.test(type) ? type : 'unknown'
  const safeId = isUuid(id) ? ` id="${id}"` : ''
  return `<!-- unsupported block type="${safeType}"${safeId} -->`
}
