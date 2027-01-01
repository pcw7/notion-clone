/**
 * 페이지 본문 → HTML 문서 — F-09-14 (HTML 익스포트 · EX-2)
 *
 * 정본: 00-canonical-data-model.md [보강 EX-2] · 09-api-integrations.md F-09-14
 *
 * ──────────────────────────────────────────────────────────────────────
 * Markdown 과 같은 판단을 쓴다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 무엇을 남기고 무엇을 뺄 것인가 · 무엇을 손실로 세는가는 형식과 무관하다. 그 판단은 `markdown.ts` 가 내보내는 것을 그대로 쓴다 —
 * 같은 층 펴기(`flattenNonContainers`) · 이미지 · 파일 · 하위 페이지 · 북마크의 남김/뺌(`resolve*Block`) · 블록 색 · 글자 서식과 링크 소독
 * (`richTextToHtml`). 이 파일은 그 결과를 HTML 로 옮기는 일만 한다. 그래서 같은 입력의 손실 수는 두 형식이 같다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 보안 — 파일은 우리 앱 밖의 브라우저가 연다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   - 모든 글은 이스케이프한다. 속성값은 큰따옴표로 감싸고 `"` · `&` · `<` · `>` 를 이스케이프한다
 *   - `href` · `src` 는 `isSafeLinkUrl` 을 지난 것만 쓴다. 아니면 글만 남기고 `unsafeLink` 로 센다(`javascript:` · `data:` 등)
 *   - `<script>` · 이벤트 속성 · `style` 속성이 없다. 사용자 값은 `class` 에도 들어가지 않는다(언어 이름은 `[a-z0-9_+#.-]` 로 거른다)
 *   - 스타일은 고정된 `<style>` 하나다. 외부 자원(글꼴 · 스크립트 · 스타일시트)을 부르지 않는다
 *
 * 첨부 · 그림의 주소는 Markdown 내보내기가 정한 그대로다(`MarkdownLinks`) — 새 주소를 만들지 않는다.
 */

import { codeCaptionRuns, codeLanguageOf } from '../block/code.ts'
import { ensureListMarkers, type ListMarker } from '../block/list-marker.ts'
import { BUTTON_TYPE, buttonPlainText } from '../block/button.ts'
import { BREADCRUMB_TYPE } from '../block/breadcrumb.ts'
import { EQUATION_TYPE, equationDisplayLines } from '../block/equation.ts'
import { FILE_TYPE } from '../block/file-block.ts'
import { VIDEO_TYPE } from '../block/video-block.ts'
import { AUDIO_TYPE } from '../block/audio-block.ts'
import { PDF_TYPE } from '../block/pdf-block.ts'
import { BOOKMARK_TYPE } from '../block/bookmark-block.ts'
import { EMBED_TYPE } from '../block/embed-block.ts'
import { TOC_TYPE, headingsOfBlocks, tocEntries, type TocEntry } from '../block/toc.ts'
import { calloutEmojiOf } from '../block/callout.ts'
import {
  cellColorOf,
  cellsOf,
  COLUMN_COLORS_KEY,
  COLUMN_WIDTHS_KEY,
  columnWidthsStyle,
  COLUMN_HEADER_KEY,
  fitColumnColors,
  fitColumnWidths,
  ROW_COLOR_KEY,
  ROW_HEADER_KEY,
  TABLE_TYPE,
  type TableColor,
} from '../block/table.ts'
import { isSyncedCopyProps, SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { isSafeLinkUrl } from '../contracts/link-url.ts'
import { DATABASE_TYPE, isLargeQuote, isToggleableHeading, PAGE_TYPE, UNSUPPORTED_TYPE } from '../block/types.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { cellPlainText, type CsvColumn } from './csv.ts'
import {
  emptyLosses,
  escapeHtml,
  flattenNonContainers,
  linkDestination,
  noteBlockColor,
  resolveFileBlock,
  resolveImageBlock,
  resolveLinkCardBlock,
  resolvePageBlock,
  richTextToHtml,
  unsupportedComment,
  type Counters,
  type MarkdownLinks,
  type MarkdownLosses,
  type MarkdownPage,
} from './markdown.ts'

export type HtmlResult = {
  readonly html: string
  readonly losses: MarkdownLosses
}

/** 표의 칸 색(TB-2) — 편집기의 밝은 테마 값(`app/editor.css`)과 같다(시험이 견준다). */
export const CELL_COLOR_HEX: Readonly<Record<TableColor, string>> = {
  gray: '#787774',
  brown: '#976d57',
  orange: '#cc772d',
  yellow: '#c29343',
  green: '#548164',
  blue: '#487ca5',
  purple: '#8a67ab',
  pink: '#b35588',
  red: '#c4554d',
  gray_background: '#f0efed',
  brown_background: '#f5ede9',
  orange_background: '#fbebde',
  yellow_background: '#f9f3dc',
  green_background: '#e8f1ec',
  blue_background: '#e5f2fc',
  purple_background: '#f3ebf9',
  pink_background: '#fae9f1',
  red_background: '#fce9e7',
}

/** 댓글 하나(EX-6) — 이름 · 시각의 글은 읽는 쪽(`comments.ts`)이 만든다. 여기는 그리기만 한다. */
export type HtmlComment = {
  readonly author: string
  readonly at: Date
  /** 내보내는 사람의 시간대로 쓴 시각. */
  readonly atText: string
  readonly edited: boolean
  /** 지운 코멘트 — 글 · 파일 · 반응이 없다. */
  readonly deleted: boolean
  readonly richText: readonly RichTextRun[]
  /** 붙은 파일의 이름만(파일은 내보내지 않는다). */
  readonly files: readonly string[]
  readonly reactions: readonly { readonly label: string; readonly count: number }[]
}

/** 스레드 하나(EX-6). */
export type HtmlThread = {
  /** 달린 본문 블록 — 페이지 전체에 달렸으면 null. */
  readonly blockId: string | null
  /** 글자 범위에 달렸으면 그 글. */
  readonly quote: string | null
  /** 가리키던 자리가 본문에서 사라졌다 — 블록에 번호를 세우지 않는다. */
  readonly orphaned: boolean
  readonly resolved: boolean
  readonly comments: readonly HtmlComment[]
}

/** 댓글이 있는 문서에만 얹는 고정 스타일 — 없는 문서의 글자는 그대로다. */
const COMMENT_STYLE = [
  'section.comments{margin-top:3rem;border-top:1px solid #ccc}',
  '.thread{margin:1rem 0;padding:.25rem 1rem;border:1px solid #ddd;border-radius:6px}',
  '.comment{margin:.75rem 0}.comment p{margin:.2rem 0}',
  '.comment-meta{color:#666;font-size:.9em}',
  '.comment-ref{margin:0}sup{line-height:0}',
].join('')

/** 문서 안 고정 스타일 — 사용자 값이 들어가지 않는다. */
const STYLE = [
  'body{font-family:system-ui,-apple-system,"Segoe UI","Noto Sans KR",sans-serif;line-height:1.6;max-width:46rem;margin:2rem auto;padding:0 1rem;color:#222}',
  'h1{font-size:2rem;margin:0 0 1rem}',
  'img{max-width:100%}',
  'pre{background:#f5f5f5;padding:.75rem;overflow:auto;border-radius:4px}',
  'code{background:#f5f5f5;padding:0 .2em;border-radius:3px}pre code{background:none;padding:0}',
  'blockquote{margin:1rem 0;padding-left:1rem;border-left:3px solid #ccc;color:#555}',
  // 큰 인용(BQ-1) — 글만 1.2배(자식 블록은 그대로)
  'blockquote.large>.quote-text{font-size:1.2em}',
  'aside.callout{margin:1rem 0;padding:.75rem 1rem;background:#f5f5f5;border-radius:4px}',
  'table{border-collapse:collapse;margin:1rem 0}th,td{border:1px solid #ccc;padding:.3rem .6rem;text-align:left;vertical-align:top}th[scope]{font-weight:inherit}',
  '.caption{color:#666;font-size:.9em}',
  // 글머리 기호는 이어진 글머리 부모의 깊이로 • → ◦ → ▪ (LN-1 — 브라우저 기본은 사이에 다른 목록이 껴도 깊어진다)
  'ul{list-style-type:disc}ul>li>ul{list-style-type:circle}ul>li>ul>li>ul{list-style-type:square}ul>li>ul>li>ul>li>ul{list-style-type:disc}',
  'ul.todo{list-style:none;padding-left:1rem}',
  '.toc-d1{margin-left:1.5rem}.toc-d2{margin-left:3rem}',
  // 토글 제목(TH-1) — 요약 칸의 제목이 삼각형과 한 줄에 선다
  'summary>h2,summary>h3,summary>h4{display:inline}',
].join('')

/**
 * 인쇄용 덧 스타일(EX-3) — 고정 문자열이다(사용자 값 없음). 브라우저 인쇄 대화상자의 "PDF로 저장"이 이 규칙으로 쪽을 나눈다.
 * 화면 규칙 위에 얹는다: 쪽 여백 · 제목 뒤에서 끊지 않기 · 표 머리 반복 · 그림 · 표가 쪽 안에 들게.
 */
export const PRINT_STYLE = [
  '@page{margin:18mm 16mm}',
  'body{max-width:none;margin:0;padding:0;color:#000}',
  'h1,h2,h3,h4{break-after:avoid;page-break-after:avoid}',
  'img{max-width:100%;break-inside:avoid;page-break-inside:avoid}',
  'pre,blockquote,aside.callout,tr{break-inside:avoid;page-break-inside:avoid}',
  'pre{white-space:pre-wrap;overflow:visible}',
  'table{max-width:100%}thead{display:table-header-group}tfoot{display:table-footer-group}',
  'a{color:inherit;text-decoration:underline}',
].join('')

/** 완결된 HTML 문서 한 장 — `<title>` 은 글자만이다. `extraStyle` 은 고정 문자열만(인쇄용 · EX-3). */
function documentOf(title: string, body: string, extraStyle = ''): string {
  return [
    '<!doctype html>',
    '<html lang="ko">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${STYLE}${extraStyle}</style>`,
    '</head>',
    '<body>',
    body,
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

type Ctx = {
  readonly links: MarkdownLinks
  readonly losses: Counters
  readonly rewrite: (url: string) => string | null
  readonly toc: () => readonly TocEntry[]
  /** 인쇄용인가(EX-3) — 토글 · 토글 제목을 펼쳐 둔다(접힌 채 인쇄하면 안의 글이 종이에 없다 · TH-1). */
  readonly print: boolean
  /** 번호 항목의 번호 · 모양(LN-1). */
  readonly markers: Map<EditorBlock, ListMarker>
  /** 아직 세우지 않은 댓글 번호(EX-6) — 블록 id → 번호 링크. 한 번 가져가면 빠진다(`takeMark`). */
  readonly marks: Map<string, string>
}

/** 이 블록의 댓글 번호 링크 — 없으면 빈 글. */
function takeMark(ctx: Ctx, blockId: string): string {
  const mark = ctx.marks.get(blockId) ?? ''
  ctx.marks.delete(blockId)
  return mark
}

/** 토글의 여는 태그 — 인쇄용이면 펼친 채(`open`). */
function detailsOpen(ctx: Ctx): string {
  return ctx.print ? '<details open>' : '<details>'
}

/** 속성에 넣을 주소 — 안전하지 않으면 null(센다). */
function hrefOf(url: string, losses: Counters): string | null {
  if (!isSafeLinkUrl(url)) {
    losses.unsafeLink += 1
    return null
  }
  return escapeHtml(linkDestination(url))
}

/** 인라인 HTML — 앞뒤의 `<br>` 는 뗀다(Markdown 의 `trimBreaks` 와 같다). */
function inline(runs: readonly RichTextRun[], ctx: Ctx): string {
  return richTextToHtml(runs, ctx.losses, ctx.rewrite).replace(/^(?:<br>)+/, '').replace(/(?:<br>)+$/, '')
}

/** 링크 하나 — 주소가 안전하지 않으면 글만. */
function anchor(url: string, labelHtml: string, ctx: Ctx): string {
  const href = hrefOf(url, ctx.losses)
  return href === null ? labelHtml : `<a href="${href}">${labelHtml}</a>`
}

/**
 * 페이지 하나의 `<article>` — 문서의 `<h1>` 이 제목이고 본문의 제목 1 · 2 · 3 은 `<h2>` · `<h3>` · `<h4>` 다.
 * `id` 는 `<article>` 에 붙이는 값(우리가 만든 것만 · 여러 쪽 인쇄의 안쪽 링크 자리 · PP-1).
 */
function articleOf(
  page: MarkdownPage,
  links: MarkdownLinks,
  options: { readonly untitled: string; readonly print?: boolean; readonly comments?: readonly HtmlThread[] },
  id?: string,
): { readonly title: string; readonly article: string; readonly losses: MarkdownLosses } {
  // 열린 스레드가 먼저 · 해결한 것은 뒤에(EX-6). 번호는 이 순서다
  const threads = [...(options.comments ?? [])].sort((a, b) => Number(a.resolved) - Number(b.resolved))
  const marks = new Map<string, string>()
  threads.forEach((thread, i) => {
    if (thread.blockId === null || thread.orphaned) return
    const n = i + 1
    marks.set(thread.blockId, `${marks.get(thread.blockId) ?? ''}<sup id="댓글-자리-${n}"><a href="#댓글-${n}">[${n}]</a></sup>`)
  })
  const marked = new Set(marks.keys())
  const losses = emptyLosses() as Counters
  let toc: readonly TocEntry[] | null = null
  const ctx: Ctx = {
    links,
    losses,
    rewrite: links.href ?? ((url) => url),
    toc: () => (toc ??= tocEntries(headingsOfBlocks(page.doc.blocks))),
    print: options.print === true,
    markers: new Map(),
    marks,
  }
  const plainTitle = toPlainText(page.title).trim()
  const heading = `<h1>${plainTitle === '' ? escapeHtml(options.untitled) : inline(page.title, ctx)}</h1>`
  const body = renderSiblings(page.doc.blocks, ctx)
  // 본문을 그린 뒤다 — 번호를 실제로 세운 블록(`marks` 에서 빠진 것)만 스레드에서 돌아갈 수 있다
  const section = threads.length === 0 ? '' : commentSection(threads, ctx, (blockId) => marked.has(blockId) && !marks.has(blockId))
  const open = id === undefined ? '<article>' : `<article id="${escapeHtml(id)}">`
  return {
    title: plainTitle === '' ? options.untitled : plainTitle,
    article: [open, heading, ...(body === '' ? [] : [body]), ...(section === '' ? [] : [section]), '</article>'].join('\n'),
    losses: { ...losses },
  }
}

/** 문서 끝의 댓글 묶음(EX-6). 글은 본문과 같은 `inline` — 서식 · 링크 · 소독이 같다. */
function commentSection(threads: readonly HtmlThread[], ctx: Ctx, placed: (blockId: string) => boolean): string {
  const count = threads.reduce((sum, t) => sum + t.comments.filter((c) => !c.deleted).length, 0)
  const lines = ['<section class="comments">', `<h2>댓글 ${count}개</h2>`]
  threads.forEach((thread, i) => {
    const n = i + 1
    const head = [
      `${n}번`,
      ...(thread.resolved ? ['해결됨'] : []),
      // 글자 범위가 없는 고아 — 인용할 글이 없으니 말로
      ...(thread.orphaned && thread.quote === null ? ['(원본 없음)'] : []),
      ...(thread.blockId !== null && placed(thread.blockId) ? [`<a href="#댓글-자리-${n}">본문에서 보기</a>`] : []),
    ]
    lines.push(`<div class="thread" id="댓글-${n}">`, `<p class="comment-meta">${head.join(' · ')}</p>`)
    if (thread.quote !== null) {
      const quote = escapeHtml(thread.quote)
      lines.push(`<blockquote>${thread.orphaned ? `<s>${quote}</s> (원본 없음)` : quote}</blockquote>`)
    }
    for (const comment of thread.comments) lines.push(...commentLines(comment, ctx))
    lines.push('</div>')
  })
  lines.push('</section>')
  return lines.join('\n')
}

function commentLines(comment: HtmlComment, ctx: Ctx): string[] {
  const meta = `<strong>${escapeHtml(comment.author)}</strong> · <time datetime="${comment.at.toISOString()}">${escapeHtml(comment.atText)}</time>${comment.edited ? ' (수정됨)' : ''}`
  const lines = ['<div class="comment">', `<p class="comment-meta">${meta}</p>`]
  if (comment.deleted) return [...lines, '<p class="comment-meta">삭제된 코멘트</p>', '</div>']
  const text = inline(comment.richText, ctx)
  if (text !== '') lines.push(`<p>${text}</p>`)
  if (comment.files.length > 0) lines.push(`<p class="comment-meta">붙은 파일: ${comment.files.map(escapeHtml).join(', ')}</p>`)
  if (comment.reactions.length > 0) lines.push(`<p class="comment-meta">${comment.reactions.map((r) => `${escapeHtml(r.label)} ${r.count}`).join(' · ')}</p>`)
  return [...lines, '</div>']
}

/** 페이지 하나를 완결된 HTML 문서로. 같은 입력이면 같은 글자가 나온다. 끝은 줄바꿈 하나다. */
export function pageToHtml(
  page: MarkdownPage,
  links: MarkdownLinks,
  options: {
    readonly untitled: string
    /** 인쇄용 스타일을 더한다(EX-3). */
    readonly print?: boolean
    /** 이 페이지의 댓글(EX-6) — 없거나 비면 문서는 댓글 없는 것과 글자까지 같다. */
    readonly comments?: readonly HtmlThread[]
  },
): HtmlResult {
  const { title, article, losses } = articleOf(page, links, options)
  const style = `${options.print === true ? PRINT_STYLE : ''}${(options.comments?.length ?? 0) > 0 ? COMMENT_STYLE : ''}`
  return { html: documentOf(title, article, style), losses }
}

/** 여러 페이지를 한 인쇄 문서에 둘 때의 덧 스타일(PP-1) — 둘째 페이지부터 새 쪽에서 시작한다. */
const PRINT_PAGES_STYLE = 'article+article{break-before:page;page-break-before:always}'

/**
 * 여러 페이지를 차례대로 이은 인쇄 문서 하나(PP-1) — 페이지마다 `<article id="p-{pageId}">`, 문서의 제목은 첫 페이지의 것.
 * 안쪽 링크(`#p-{pageId}`)는 호출자의 `links` 가 만든다.
 */
export function pagesToPrintHtml(
  pages: readonly { readonly id: string; readonly page: MarkdownPage; readonly links: MarkdownLinks }[],
  options: { readonly untitled: string },
): HtmlResult {
  const losses = emptyLosses() as Counters
  const articles = pages.map(({ id, page, links }) => {
    const part = articleOf(page, links, { untitled: options.untitled, print: true }, `p-${id}`)
    for (const key of Object.keys(losses) as (keyof Counters)[]) losses[key] += part.losses[key]
    return part
  })
  return {
    html: documentOf(articles[0]?.title ?? options.untitled, articles.map((a) => a.article).join('\n'), PRINT_STYLE + PRINT_PAGES_STYLE),
    losses: { ...losses },
  }
}

/** 데이터베이스(소스 하나)의 표 — 첫 열(제목)은 행 문서로 잇는다(`rowHref` 가 null 이면 글만). 뷰 · 행 고르기는 호출자가 이미 했다. */
export function tableToHtml(
  table: {
    readonly name: string
    readonly columns: readonly CsvColumn[]
    readonly rows: readonly { readonly cells: Readonly<Record<string, unknown>>; readonly href: string | null }[]
  },
  untitled: string,
): string {
  const text = (s: string): string => escapeHtml(s).replace(/\r?\n/g, '<br>')
  const head = table.columns.map((c) => `<th>${text(c.name)}</th>`).join('')
  const rows = table.rows.map((row) => {
    const cells = table.columns.map((column) => {
      const value = text(cellPlainText(column, row.cells[column.propertyId], untitled))
      // 행 문서의 주소는 이름에서 우리가 만든 상대 경로다 — 그래도 같은 소독을 지난다
      const href = column.type === 'title' && row.href !== null && isSafeLinkUrl(row.href) ? escapeHtml(linkDestination(row.href)) : null
      return `<td>${href === null ? value : `<a href="${href}">${value}</a>`}</td>`
    })
    return `<tr>${cells.join('')}</tr>`
  })
  const name = table.name.trim() === '' ? untitled : table.name.trim()
  const body = [
    '<article>',
    `<h1>${escapeHtml(name)}</h1>`,
    '<table>',
    `<thead><tr>${head}</tr></thead>`,
    '<tbody>',
    ...rows,
    '</tbody>',
    '</table>',
    '</article>',
  ].join('\n')
  return documentOf(name, body)
}

// ── 블록 ──────────────────────────────────────────────────────────────

/** 목록으로 묶는 종류 — 같은 종류가 이어지면 한 `<ul>` · `<ol>` 이다. */
const LIST_TAG: Readonly<Record<string, { readonly tag: 'ul' | 'ol'; readonly cls: string }>> = {
  bulleted_list_item: { tag: 'ul', cls: '' },
  to_do: { tag: 'ul', cls: ' class="todo"' },
  numbered_list_item: { tag: 'ol', cls: '' },
}

/** `<ol>` 의 모양 · 시작 번호 — 숫자 · 1 은 적지 않는다. */
const olAttrs = (marker: ListMarker): string =>
  `${marker.format === 'numbers' ? '' : ` type="${marker.format === 'letters' ? 'a' : 'i'}"`}${marker.number === 1 ? '' : ` start="${marker.number}"`}`

function renderSiblings(blocks: readonly EditorBlock[], ctx: Ctx): string {
  const out: string[] = []
  let open: { readonly type: string; readonly tag: 'ul' | 'ol'; readonly items: string[]; readonly cls: string; readonly attrs: string } | null = null
  const flush = (): void => {
    if (open === null) return
    out.push(`<${open.tag}${open.cls}${open.attrs}>`, ...open.items, `</${open.tag}>`)
    open = null
  }

  // 번호 · 모양은 편집기와 같은 규칙(LN-1) — 머리마다 새 `<ol>`
  ensureListMarkers(blocks, ctx.markers)
  for (const block of flattenNonContainers(blocks, ctx.losses)) {
    const list = LIST_TAG[block.type]
    if (list !== undefined) {
      noteBlockColor(block, ctx.losses)
      const marker = ctx.markers.get(block)
      if (open !== null && (open.type !== block.type || marker?.head === true)) flush()
      open ??= { type: block.type, tag: list.tag, cls: list.cls, items: [], attrs: marker === undefined ? '' : olAttrs(marker) }
      open.items.push(listItem(block, ctx))
      continue
    }
    const drawn = renderBlock(block, ctx)
    // 글 줄에 번호를 세우지 못한 블록(그림 · 표 · 코드 …)은 바로 뒤에 따로 — 표는 행에 단 것까지
    const rest = takeMark(ctx, block.id) + (block.type === TABLE_TYPE ? (block.children ?? []).map((row) => takeMark(ctx, row.id)).join('') : '')
    const own = rest === '' ? drawn : [drawn, `<p class="comment-ref">${rest}</p>`].filter((html) => html !== '').join('\n')
    // 빈 문단 · 뺀 참조는 아무것도 내지 않는다 — 목록을 끊지도 않는다
    if (own === '') continue
    flush()
    out.push(own)
  }
  flush()
  return out.join('\n')
}

function listItem(block: EditorBlock, ctx: Ctx): string {
  const checked = block.type === 'to_do' && (block.properties as { checked?: unknown } | undefined)?.checked === true
  const box = block.type === 'to_do' ? `<input type="checkbox" disabled${checked ? ' checked' : ''}> ` : ''
  const mark = takeMark(ctx, block.id)
  const children = renderSiblings(block.children ?? [], ctx)
  return `<li>${box}${inline(block.title ?? [], ctx)}${mark}${children === '' ? '' : `\n${children}\n`}</li>`
}

/** 문단 한 줄. 비었으면 빈 글. `mark` 는 줄 끝의 댓글 번호(EX-6). */
const paragraph = (runs: readonly RichTextRun[], ctx: Ctx, cls = '', mark = ''): string => {
  const html = inline(runs, ctx) + mark
  return html === '' ? '' : `<p${cls}>${html}</p>`
}

/** 블록 하나. 아무것도 낼 것이 없으면 빈 글. */
function renderBlock(block: EditorBlock, ctx: Ctx): string {
  const { links, losses } = ctx
  noteBlockColor(block, losses)

  switch (block.type) {
    case 'paragraph':
      return paragraph(block.title ?? [], ctx, '', takeMark(ctx, block.id))

    case 'heading_1':
    case 'heading_2':
    case 'heading_3': {
      const n = Number(block.type.slice(-1)) + 1
      const heading = `<h${n}>${inline(block.title ?? [], ctx)}${takeMark(ctx, block.id)}</h${n}>`
      if (!isToggleableHeading(block.type, block.properties)) return heading
      // 토글 제목(TH-1) — 토글과 같은 `<details>` 의 요약 칸에 제목 그대로(다시 읽으면 같은 블록 · `import/markdown.ts`)
      const children = renderSiblings(block.children ?? [], ctx)
      return [detailsOpen(ctx), `<summary>${heading}</summary>`, ...(children === '' ? [] : [children]), '</details>'].join('\n')
    }

    case 'toggle': {
      const mark = takeMark(ctx, block.id)
      const children = renderSiblings(block.children ?? [], ctx)
      return [detailsOpen(ctx), `<summary>${inline(block.title ?? [], ctx)}${mark}</summary>`, ...(children === '' ? [] : [children]), '</details>'].join('\n')
    }

    case 'quote': {
      const large = isLargeQuote(block.format)
      const text = paragraph(block.title ?? [], ctx, large ? ' class="quote-text"' : '', takeMark(ctx, block.id))
      const children = renderSiblings(block.children ?? [], ctx)
      return [large ? '<blockquote class="large">' : '<blockquote>', ...(text === '' ? [] : [text]), ...(children === '' ? [] : [children]), '</blockquote>'].join('\n')
    }

    case 'callout': {
      // 아이콘은 저장된 것만(Markdown 과 같다) — 기본 이모지를 만들어 넣지 않는다
      const emoji = calloutEmojiOf(block.properties)
      const text = inline(block.title ?? [], ctx) + takeMark(ctx, block.id)
      const first = emoji === null ? text : text === '' ? escapeHtml(emoji) : `${escapeHtml(emoji)} ${text}`
      const children = renderSiblings(block.children ?? [], ctx)
      return ['<aside class="callout">', ...(first === '' ? [] : [`<p>${first}</p>`]), ...(children === '' ? [] : [children]), '</aside>'].join('\n')
    }

    case 'divider':
      return '<hr>'

    case BREADCRUMB_TYPE:
      return ''

    case 'column_list':
      // 컬럼은 순차 나열(Markdown 과 같다 — 내용은 다 있고 배치만 없다)
      return (block.children ?? []).map((column) => renderSiblings(column.children ?? [], ctx)).filter((html) => html !== '').join('\n')

    case 'column':
    case 'ai_block':
      return renderSiblings(block.children ?? [], ctx)

    case SYNCED_BLOCK_TYPE:
      if (isSyncedCopyProps(block.properties) && (block.children ?? []).length === 0) {
        losses.omittedSyncedBlocks += 1
        return '<!-- synced block omitted -->'
      }
      return renderSiblings(block.children ?? [], ctx)

    case TABLE_TYPE: {
      const rows = (block.children ?? []).map((row) => cellsOf(row.properties).map((cell) => inline(cell, ctx)))
      if (rows.length === 0) return ''
      const width = Math.max(1, ...rows.map((cells) => cells.length))
      // 행 · 열 색(TB-2) — 칸마다. 값은 고정 표(`CELL_COLOR_HEX`)에서만 온다.
      const columnColors = fitColumnColors(block.properties?.[COLUMN_COLORS_KEY], width)
      const styleOf = (r: number, c: number): string => {
        const color = cellColorOf(block.children?.[r]?.properties?.[ROW_COLOR_KEY], columnColors?.[c])
        const css = [color.text && `color:${CELL_COLOR_HEX[color.text]}`, color.background && `background:${CELL_COLOR_HEX[color.background]}`].filter(Boolean)
        return css.length === 0 ? '' : ` style="${css.join(';')}"`
      }
      // 머리 행 · 머리 열은 `th` 와 `scope` — 읽는 도구가 알고, 다시 가져와도 머리다. 모양은 다른 칸과 같다(`th[scope]`)
      const headerRow = block.properties?.[COLUMN_HEADER_KEY] === true
      const headerColumn = block.properties?.[ROW_HEADER_KEY] === true
      const cellOf = (html: string, r: number, i: number): string => {
        const scope = r === 0 && headerRow ? 'col' : i === 0 && headerColumn ? 'row' : null
        return scope === null ? `<td${styleOf(r, i)}>${html}</td>` : `<th scope="${scope}"${styleOf(r, i)}>${html}</th>`
      }
      const line = (cells: readonly string[], r: number): string => `<tr>${Array.from({ length: width }, (_, i) => cellOf(cells[i] ?? '', r, i)).join('')}</tr>`
      // 열 폭(TW-1) — 있으면 고정 배치 + colgroup(열 수에 맞춰 읽는다). 없으면 지금의 모양.
      const widths = columnWidthsStyle(fitColumnWidths(block.properties?.[COLUMN_WIDTHS_KEY], width))
      if (widths === null) return ['<table>', '<tbody>', ...rows.map(line), '</tbody>', '</table>'].join('\n')
      return [
        `<table style="${widths.table}">`,
        `<colgroup>${widths.cols.map((col) => `<col style="${col}">`).join('')}</colgroup>`,
        '<tbody>',
        ...rows.map(line),
        '</tbody>',
        '</table>',
      ].join('\n')
    }

    case EQUATION_TYPE: {
      const lines = equationDisplayLines((block.properties ?? {}) as Record<string, unknown>)
      return lines.length === 0 ? '' : `<pre class="equation">${escapeHtml(lines.join('\n'))}</pre>`
    }

    case BUTTON_TYPE:
      return `<p>${escapeHtml(buttonPlainText((block.properties ?? {}) as Record<string, unknown>))}</p>`

    case TOC_TYPE: {
      const items: string[] = []
      let previous = -1
      for (const entry of ctx.toc()) {
        const depth = Math.min(entry.depth, previous + 1)
        previous = depth
        // 글자의 손실은 헤딩이 이미 셌다
        const label = richTextToHtml(entry.title, emptyLosses()).replace(/<br>/g, ' ').trim()
        items.push(`<li class="toc-d${Math.min(depth, 2)}">${label}</li>`)
      }
      return items.length === 0 ? '' : ['<ul class="toc">', ...items, '</ul>'].join('\n')
    }

    case 'code': {
      const language = codeLanguageOf(block.properties)
      // 언어는 글자 몇 개로 거른 것만 class 에 둔다 — 저장된 값이 속성을 깨지 못하게
      const cls = language !== null && /^[A-Za-z0-9_+#.-]{1,64}$/.test(language) ? ` class="language-${escapeHtml(language.toLowerCase())}"` : ''
      const code = `<pre><code${cls}>${escapeHtml(toPlainText(block.title ?? []))}</code></pre>`
      const caption = paragraph(codeCaptionRuns(block.properties), ctx, ' class="caption"')
      return caption === '' ? code : `${code}\n${caption}`
    }

    case 'image': {
      const image = resolveImageBlock(block, links, losses)
      if (image.kind === 'none') return ''
      if (image.kind === 'omitted') return image.note ?? ''
      const src = hrefOf(image.value.href, losses)
      // 안전하지 않은 그림 주소 — 그림은 쓰지 않고 대체 글만 남긴다(글자로 센 것이 아니라 링크 손실로 센다)
      if (src === null) return image.value.alt === '' ? '' : `<p>${escapeHtml(image.value.alt)}</p>`
      return `<p><img src="${src}" alt="${escapeHtml(image.value.alt)}"></p>`
    }

    // 비디오(F-2) · 오디오(AU-1)는 마크다운처럼 파일과 같은 링크다
    case FILE_TYPE:
    case VIDEO_TYPE:
    case AUDIO_TYPE:
    case PDF_TYPE: {
      const file = resolveFileBlock(block, links, losses)
      if (file.kind === 'none') return ''
      if (file.kind === 'omitted') return file.note ?? ''
      return `<p>${anchor(file.value.href, escapeHtml(file.value.name), ctx)}</p>`
    }

    case BOOKMARK_TYPE:
    case EMBED_TYPE: {
      const card = resolveLinkCardBlock(block, links)
      if (card === null) return ''
      const caption = paragraph(card.caption, ctx, ' class="caption"')
      const line = `<p>${anchor(card.url, escapeHtml(card.title), ctx)}</p>`
      return caption === '' ? line : `${line}\n${caption}`
    }

    case PAGE_TYPE:
    case DATABASE_TYPE: {
      const page = resolvePageBlock(block, links, losses)
      if (page.kind !== 'ok') return page.kind === 'omitted' ? (page.note ?? '') : ''
      // href 가 null — 하위 페이지를 뺀 내보내기(EX-2): 링크 없이 제목 글만
      return `<p>${page.value.href === null ? escapeHtml(page.value.title) : anchor(page.value.href, escapeHtml(page.value.title), ctx)}</p>`
    }

    case UNSUPPORTED_TYPE: {
      const original = (block.properties as { original_type?: unknown } | undefined)?.original_type
      losses.unsupported += 1
      return unsupportedComment(typeof original === 'string' ? original : '', block.id)
    }

    default:
      losses.unsupported += 1
      return unsupportedComment(block.type, block.id)
  }
}
