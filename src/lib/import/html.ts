/**
 * HTML → 본문 — HI-1 (F-09-12 · 순수 · DB 없음 · **서버 전용**)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 HI-1] · 09-api-integrations.md F-09-12 *"HTML — 1 파일 = 1 페이지, 태그 → 블록 매핑"*
 *
 * 파서는 `parse5`(MIT) — 브라우저와 같은 규칙으로 나무를 만든다(닫지 않은 태그 · 문단 안의 목록). HTML 은 어디에도 저장하거나 그리지 않는다.
 * 나무에서 **허용 목록**의 블록 · 꾸밈 · 주소만 옮긴다. 블록 짓기 · 조각 합치기 · 주소 · 참조는 마크다운 변환기와 같은 것(`doc-build.ts`)이다.
 *
 *   · 노션 · 우리 내보내기의 꼴(콜아웃 · 수식 · 할 일 · 토글 · 목차 · 색 클래스)을 알아본다
 *   · `head` · `script` · `style` · `template` · `noscript` · `svg` · 주석 · `hidden` 은 버리고 세지 않는다
 *   · 끼워 넣기 · 폼은 `losses.embeds`(폼 · 비디오 안의 글은 남긴다)
 *   · 노션의 행 속성 표는 속성 줄 문단으로 · 표지와 아이콘은 버린다
 *   · 병적인 입력 — 겹친 꾸밈 태그는 수를 묶고(`LimitedParser`), 나무가 `MAX_DOM_DEPTH` 보다 깊으면 그 아래는 글자만(재귀가 넘치지 않는다)
 */

import { defaultTreeAdapter, Parser, type DefaultTreeAdapterMap, type DefaultTreeAdapterTypes, type Token } from 'parse5'

import { CALLOUT_ICON_KEY, liftCalloutIcon } from '../block/callout.ts'
import { clampExpression, displayMathOf } from '../block/equation.ts'
import { autoListFormat, LIST_FORMAT_KEY, LIST_START_KEY, listStartOf, type ListFormat } from '../block/list-marker.ts'
import { COLUMN_HEADER_KEY, ROW_HEADER_KEY, TABLE_CELLS_KEY } from '../block/table.ts'
import { TOC_TYPE } from '../block/toc.ts'
import { QUOTE_SIZE_KEY, TOGGLEABLE_KEY, type BlockFormat } from '../block/types.ts'
import { isSingleEmoji } from '../contracts/emoji.ts'
import {
  equationRun,
  isColor,
  MAX_LINK_URL,
  pageMentionRun,
  toPlainText,
  type Annotations,
  type Color,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import {
  codeLanguageFromFence,
  compact,
  emptyImportLosses,
  imageBlock,
  newBlock,
  pageRefBlock,
  SAFE_LINK,
  textRuns,
  type ImportedDoc,
  type ImportLinks,
  type ImportLosses,
  type PageTarget,
} from './doc-build.ts'

type Node = DefaultTreeAdapterTypes.ChildNode
type Element = DefaultTreeAdapterTypes.Element
type ParentNode = DefaultTreeAdapterTypes.ParentNode

/** 이보다 깊은 나무는 글자만 남긴다 — 재귀의 깊이 상한. */
const MAX_DOM_DEPTH = 200
/** 블록의 중첩 상한 — 이보다 깊은 자식은 같은 층에 편다(본문 나무의 상한 100 안). */
const MAX_BLOCK_NESTING = 32
/** 표의 칸 수 상한(행 × 열) — `colspan` · `rowspan` 이 부풀리는 것을 막는다. 넘으면 행마다 문단이다. */
const MAX_TABLE_GRID = 100_000
/** 한 번에 열려 있는 꾸밈 태그의 상한 — 사람이 쓴 문서는 닿지 않는다. */
const MAX_ACTIVE_FORMATTING = 16
/** 요소가 이보다 많이 생기면 꾸밈 태그를 모두 버리고 다시 읽는다(닫지 않은 꾸밈이 문단마다 되살아나 불어난다). */
const MAX_ELEMENTS = 2_000_000

const FORMATTING_TAGS = new Set(['a', 'b', 'big', 'code', 'em', 'font', 'i', 'nobr', 's', 'small', 'strike', 'strong', 'tt', 'u'])
const DROPPED = new Set(['head', 'script', 'style', 'template', 'noscript', 'svg', 'title'])
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'body', 'caption', 'center', 'dd', 'details', 'dialog', 'dir', 'div', 'dl', 'dt', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'html', 'li', 'main', 'menu', 'nav',
  'ol', 'p', 'pre', 'section', 'summary', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
])
const EMBEDDED = new Set(['iframe', 'object', 'embed', 'video', 'audio', 'form'])

// ── 읽기 ──────────────────────────────────────────────────────────────

class TooManyElements extends Error {}

type Options = { readonly formatting: number; readonly budget: number }

class LimitedParser extends Parser<DefaultTreeAdapterMap> {
  private readonly formatting: number

  constructor({ formatting, budget }: Options) {
    let elements = 0
    super({
      treeAdapter: {
        ...defaultTreeAdapter,
        createElement: (tagName, namespaceURI, attrs) => {
          if (++elements > budget) throw new TooManyElements()
          return defaultTreeAdapter.createElement(tagName, namespaceURI, attrs)
        },
      },
    })
    this.formatting = formatting
  }

  override onStartTag(token: Token.TagToken): void {
    if (FORMATTING_TAGS.has(token.tagName)) {
      let active = 0
      for (let e = this.activeFormattingElements.newest; e !== null && 'element' in e && active < this.formatting; e = e.older) active += 1
      if (active >= this.formatting) return
    }
    super.onStartTag(token)
  }
}

function parseWith(source: string, options: Options): ParentNode {
  const parser = new LimitedParser(options)
  parser.tokenizer.write(source, true)
  return parser.document
}

function parseHtml(source: string, losses: ImportLosses): ParentNode {
  try {
    return parseWith(source, { formatting: MAX_ACTIVE_FORMATTING, budget: MAX_ELEMENTS })
  } catch (e) {
    if (!(e instanceof TooManyElements)) throw e
    losses.formatting += 1
    return parseWith(source, { formatting: 0, budget: Number.POSITIVE_INFINITY })
  }
}

// ── 나무 ──────────────────────────────────────────────────────────────

const isElement = (node: Node): node is Element => 'tagName' in node
const childrenOf = (node: Element | ParentNode): Node[] => node.childNodes
const elementsOf = (node: Element): Element[] => node.childNodes.filter(isElement)
const attr = (el: Element, name: string): string | null => el.attrs.find((a) => a.name === name)?.value ?? null
const classesOf = (el: Element): string[] => (attr(el, 'class') ?? '').split(/\s+/).filter((c) => c !== '')
const hasClass = (el: Element, name: string): boolean => classesOf(el).includes(name)
const isDropped = (el: Element): boolean => DROPPED.has(el.tagName) || attr(el, 'hidden') !== null
/** 노션의 쪽 꾸밈 — 아이콘 · 표지. */
const isDecoration = (el: Element): boolean =>
  hasClass(el, 'page-header-icon') || hasClass(el, 'page-cover-image') || (el.tagName === 'img' && hasClass(el, 'icon'))

/** 조건에 맞는 첫 후손(자신 포함) — 재귀 없이. 버리는 가지는 들어가지 않는다. */
function find(root: Element, match: (el: Element) => boolean, enter: (el: Element) => boolean = () => true): Element | null {
  const stack: Element[] = [root]
  while (stack.length > 0) {
    const el = stack.pop()!
    if (match(el)) return el
    if (el !== root && !enter(el)) continue
    for (let i = el.childNodes.length - 1; i >= 0; i -= 1) {
      const child = el.childNodes[i]!
      if (isElement(child) && !isDropped(child)) stack.push(child)
    }
  }
  return null
}

/** 후손의 글 — 재귀 없이. `<br>` 은 줄바꿈 · `blocks` 면 블록의 경계도 줄바꿈. */
function textOf(root: Node, blocks = false): string {
  const parts: string[] = []
  const stack: (Node | string)[] = [root]
  while (stack.length > 0) {
    const node = stack.pop()!
    if (typeof node === 'string') parts.push(node)
    else if (isElement(node)) {
      if (node !== root && isDropped(node)) continue
      if (node.tagName === 'br') parts.push('\n')
      if (blocks && BLOCK_TAGS.has(node.tagName)) {
        parts.push('\n')
        stack.push('\n')
      }
      for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push(node.childNodes[i]!)
    } else if (node.nodeName === '#text') parts.push((node as DefaultTreeAdapterTypes.TextNode).value)
  }
  return parts.join('')
}

const collapse = (text: string): string => text.replace(/[ \t\n\r\f]+/g, ' ').replace(/^ | $/g, '')

// ── 글자 ──────────────────────────────────────────────────────────────

type Marks = Partial<Annotations>
type Style = { readonly marks: Marks; readonly link: string | null }
const PLAIN: Style = { marks: {}, link: null }

type Segment =
  | { readonly kind: 'text'; readonly text: string; readonly style: Style }
  | { readonly kind: 'br'; readonly style: Style; /** 블록의 경계 — 줄이 이미 비었으면 내지 않는다. */ readonly soft: boolean }
  | { readonly kind: 'equation'; readonly expression: string; readonly style: Style }
  | { readonly kind: 'page'; readonly target: PageTarget; readonly style: Style }

/** 블록이 모이는 곳 — 글 조각(`segments`)은 블록이 끼거나 상자가 끝날 때 문단이 된다. */
type Flow = {
  segments: Segment[]
  readonly out: EditorBlock[]
  /** 글 칸 하나(제목 · 표의 칸) — 블록을 만들지 않고 줄로 잇는다. */
  readonly inline: boolean
  /** 첫 문단이 부모의 제목이 되는 상자(목록 항목 · 인용 · 콜아웃) — 그 첫 줄의 링크는 참조가 아니라 멘션이다. */
  readonly titled: boolean
  readonly nest: number
  /** 부모 번호 항목이 보이는 모양(LN-1). */
  readonly listFormat: ListFormat | null
}

const newFlow = (over: Partial<Flow> = {}): Flow => ({ segments: [], out: [], inline: false, titled: false, nest: 0, listFormat: null, ...over })

type Convert = {
  readonly losses: ImportLosses
  readonly links: ImportLinks | null
  readonly placed: string[]
  /** 이미 다른 것으로 옮긴 요소(제목 · 콜아웃 아이콘 · 코드 캡션). */
  readonly consumed: Set<Element>
  /** 제목 블록의 HTML 단계(1~6) — 제목을 뺀 문서는 한 단 올린다. */
  readonly levels: Map<EditorBlock, number>
}

/** 글 조각 → rich text. 공백은 HTML 의 규칙대로 접고, 앞뒤를 자르고, 끝의 `<br>` 하나는 버린다. 글이 없으면 빈 배열. */
function runsOf(segments: readonly Segment[], cx: Convert): RichTextRun[] {
  type Piece = Exclude<Segment, { kind: 'br' }> | { readonly kind: 'br'; readonly style: Style }
  const pieces: Piece[] = []
  let atStart = true
  /** 마지막 글 조각의 끝 공백을 뗀다 — 줄의 끝이다. */
  const trimEnd = () => {
    const last = pieces[pieces.length - 1]
    if (last?.kind !== 'text' || !last.text.endsWith(' ')) return
    if (last.text === ' ') pieces.pop()
    else pieces[pieces.length - 1] = { ...last, text: last.text.slice(0, -1) }
  }
  for (const segment of segments) {
    if (segment.kind === 'text') {
      let text = segment.text.replace(/[ \t\n\r\f]+/g, ' ')
      if (atStart && text.startsWith(' ')) text = text.slice(1)
      if (text === '') continue
      atStart = text.endsWith(' ')
      pieces.push({ ...segment, text })
    } else if (segment.kind === 'br') {
      trimEnd()
      if (segment.soft && (pieces.length === 0 || pieces[pieces.length - 1]!.kind === 'br')) continue
      pieces.push({ kind: 'br', style: segment.style })
      atStart = true
    } else {
      pieces.push(segment)
      atStart = false
    }
  }
  trimEnd()
  if (pieces[pieces.length - 1]?.kind === 'br') {
    pieces.pop()
    trimEnd()
  }
  if (pieces.every((p) => p.kind === 'br')) return []
  const runs: RichTextRun[] = []
  for (const piece of pieces) {
    const { marks, link } = piece.style
    if (piece.kind === 'equation') runs.push(equationRun(clampExpression(piece.expression), marks))
    else if (piece.kind === 'page') runs.push(pageMentionRun(piece.target.id, marks))
    else for (const run of textRuns(piece.kind === 'br' ? '\n' : piece.text, marks, link)) runs.push(run)
  }
  return compact(runs, cx.losses)
}

function colorOf(el: Element): Color | null {
  for (const name of classesOf(el)) {
    const match = /^(?:highlight|block-color)-([a-z]+)(_background)?$/.exec(name)
    if (match === null) continue
    // 노션은 초록을 teal 로 적는 판이 있다
    const color = `${match[1] === 'teal' ? 'green' : match[1]}${match[2] ?? ''}`
    if (color !== 'default' && isColor(color)) return color
  }
  return null
}

const formatOf = (el: Element, extra: BlockFormat = {}): { format?: BlockFormat } => {
  const color = colorOf(el)
  const format = { ...extra, ...(color === null ? {} : { block_color: color }) }
  return Object.keys(format).length === 0 ? {} : { format }
}

// ── 블록 ──────────────────────────────────────────────────────────────

/** 모인 글 조각을 문단으로. 한 줄짜리 하위 페이지 링크는 참조 블록이 된다. */
function flush(flow: Flow, cx: Convert, el: Element | null = null): void {
  if (flow.inline || flow.segments.length === 0) return
  const segments = flow.segments
  flow.segments = []
  const meaningful = segments.filter((s) => s.kind !== 'br' && !(s.kind === 'text' && /^[ \t\n\r\f]*$/.test(s.text)))
  const only = meaningful.length === 1 ? meaningful[0]! : null
  if (only?.kind === 'page' && !(flow.titled && flow.out.length === 0)) {
    const ref = pageRefBlock(only.target, cx.placed)
    if (ref !== null) {
      flow.out.push(ref)
      return
    }
  }
  const runs = runsOf(segments, cx)
  if (runs.length > 0) flow.out.push(newBlock('paragraph', runs, el === null ? {} : formatOf(el)))
}

function emit(flow: Flow, cx: Convert, block: EditorBlock): void {
  flush(flow, cx)
  flow.out.push(block)
}

/** 자식을 달아 낸다 — 중첩이 상한이면 같은 층에 편다. */
function emitNested(flow: Flow, cx: Convert, block: EditorBlock, children: readonly EditorBlock[]): void {
  const nest = flow.nest < MAX_BLOCK_NESTING
  emit(flow, cx, nest && children.length > 0 ? { ...block, children: [...children] } : block)
  if (!nest) for (const child of children) flow.out.push(child)
}

const inner = (flow: Flow, titled: boolean, listFormat: ListFormat | null = null): Flow =>
  newFlow({ titled, nest: Math.min(flow.nest + 1, MAX_BLOCK_NESTING), listFormat })

/** 상자 안을 옮긴 것 — 첫 블록이 문단이면 부모의 제목, 나머지가 자식. */
function splitTitle(blocks: readonly EditorBlock[]): { title: RichTextRun[]; color: BlockFormat; rest: EditorBlock[] } {
  const first = blocks[0]
  if (first?.type !== 'paragraph') return { title: [], color: {}, rest: [...blocks] }
  return { title: [...(first.title ?? [])], color: first.format ?? {}, rest: blocks.slice(1) }
}

const withColor = (el: Element, color: BlockFormat, extra: BlockFormat = {}): { format?: BlockFormat } => formatOf(el, { ...color, ...extra })

/** 요소의 안을 글 칸 하나로. */
function inlineRuns(el: Element, cx: Convert, depth: number, skip: Element | null = null): RichTextRun[] {
  const flow = newFlow({ inline: true })
  for (const child of childrenOf(el)) if (child !== skip) walk(child, flow, PLAIN, cx, depth + 1)
  return runsOf(flow.segments, cx)
}

function walkChildren(el: Element, flow: Flow, style: Style, cx: Convert, depth: number): void {
  for (const child of childrenOf(el)) walk(child, flow, style, cx, depth + 1)
}

function walk(node: Node, flow: Flow, style: Style, cx: Convert, depth: number): void {
  if (node.nodeName === '#text') {
    flow.segments.push({ kind: 'text', text: (node as DefaultTreeAdapterTypes.TextNode).value, style })
    return
  }
  if (!isElement(node) || isDropped(node) || cx.consumed.has(node)) return
  const el = node
  const tag = el.tagName
  if (depth > MAX_DOM_DEPTH) {
    flow.segments.push({ kind: 'text', text: textOf(el, true), style })
    return
  }
  if (isMath(el) && math(el, flow, style, cx)) return
  if (EMBEDDED.has(tag)) {
    cx.losses.embeds = (cx.losses.embeds ?? 0) + 1
    // 끼워 넣기의 안은 날 글이다(대체 HTML) — 글로 남기지 않는다
    if (tag === 'iframe' || tag === 'embed') return
  }
  if (tag === 'br') flow.segments.push({ kind: 'br', style, soft: false })
  else if (tag === 'img') image(el, flow, style, cx)
  else if (!BLOCK_TAGS.has(tag) && !EMBEDDED.has(tag)) inlineElement(el, flow, style, cx, depth)
  else if (flow.inline) {
    flow.segments.push({ kind: 'br', style, soft: true })
    walkChildren(el, flow, style, cx, depth)
    flow.segments.push({ kind: 'br', style, soft: true })
  } else blockElement(el, flow, style, cx, depth)
}

/** `a` 의 안이 이미지 하나뿐인가 — 노션은 이미지를 원본 링크로 감싼다. */
function onlyImage(el: Element): boolean {
  const kids = el.childNodes.filter((c) => !(c.nodeName === '#text' && collapse((c as DefaultTreeAdapterTypes.TextNode).value) === ''))
  return kids.length === 1 && isElement(kids[0]!) && kids[0].tagName === 'img'
}

const MARK_OF: Readonly<Record<string, Marks>> = {
  b: { bold: true }, strong: { bold: true }, i: { italic: true }, em: { italic: true }, u: { underline: true }, ins: { underline: true },
  s: { strikethrough: true }, del: { strikethrough: true }, strike: { strikethrough: true }, code: { code: true }, kbd: { code: true },
  samp: { code: true }, tt: { code: true },
}

function inlineElement(el: Element, flow: Flow, style: Style, cx: Convert, depth: number): void {
  const tag = el.tagName
  const color = colorOf(el)
  const marks: Marks = { ...style.marks, ...MARK_OF[tag], ...(color === null ? {} : { color }) }
  let next: Style = { ...style, marks }
  if (tag === 'code') {
    // 우리 내보내기의 인라인 수식 — 코드 안의 `$식$`
    const equation = /^\$([^$]+)\$$/.exec(textOf(el))?.[1]
    if (equation !== undefined && equation.trim() !== '') {
      flow.segments.push({ kind: 'equation', expression: equation, style })
      return
    }
  }
  const href = tag === 'a' ? attr(el, 'href')?.trim() : undefined
  if (href !== undefined && !onlyImage(el)) {
    if (SAFE_LINK.test(href) && href.length <= MAX_LINK_URL) next = { marks, link: href }
    else {
      const target = cx.links?.page(href) ?? null
      if (target !== null) {
        flow.segments.push({ kind: 'page', target, style: next })
        return
      }
      // 문서 안의 자리(`#…` — 차례 · 각주 · 우리 내보내기의 댓글 번호)는 글만 남는다. 잃은 주소가 아니라 세지 않는다(EX-6)
      if (!href.startsWith('#')) cx.losses.links += 1
    }
  }
  walkChildren(el, flow, next, cx, depth)
}

function image(el: Element, flow: Flow, style: Style, cx: Convert): void {
  // 노션의 아이콘 이미지(맞춤 이모지) · 쪽의 표지는 내용이 아니다
  if (isDecoration(el)) return
  const src = attr(el, 'src')?.trim() ?? ''
  const alt = collapse(attr(el, 'alt') ?? '')
  if (flow.inline) {
    cx.losses.images += 1
    if (alt !== '') flow.segments.push({ kind: 'text', text: alt, style })
    return
  }
  const made = imageBlock(src, alt === '' ? [] : textRuns(alt, {}, null), cx.links)
  if (made === null) cx.losses.images += 1
  else emit(flow, cx, made)
}

const isMath = (el: Element): boolean => el.tagName === 'math' || hasClass(el, 'katex') || hasClass(el, 'katex-display')

/** KaTeX · MathML — `annotation` 의 TeX 원문으로. 원문이 없으면 false(안의 글을 그대로 걷는다). */
function math(el: Element, flow: Flow, style: Style, cx: Convert): boolean {
  const annotation = find(el, (e) => e.tagName === 'annotation' && attr(e, 'encoding') === 'application/x-tex')
  const expression = annotation === null ? '' : textOf(annotation).trim()
  if (expression === '') return false
  const display = hasClass(el, 'katex-display') || attr(el, 'display') === 'block'
  if (display && !flow.inline) emit(flow, cx, equationBlock(expression))
  else flow.segments.push({ kind: 'equation', expression, style })
  return true
}

const equationBlock = (expression: string): EditorBlock => newBlock('equation', [], { properties: { expression: clampExpression(expression) } })

function blockElement(el: Element, flow: Flow, style: Style, cx: Convert, depth: number): void {
  flush(flow, cx)
  const tag = el.tagName
  if (/^h[1-6]$/.test(tag)) return heading(el, flow, cx, depth)
  switch (tag) {
    case 'p':
      if (codeCaption(el, flow, cx, depth)) return
      walkChildren(el, flow, style, cx, depth)
      flush(flow, cx, el)
      return
    case 'ul':
    case 'ol':
    case 'menu':
    case 'dir':
      return list(el, flow, style, cx, depth)
    case 'li':
      return item(el, 'bulleted_list_item', flow, cx, depth, {})
    case 'pre':
      return pre(el, flow, cx)
    case 'blockquote':
      return quote(el, flow, cx, depth)
    case 'hr':
      return emit(flow, cx, newBlock('divider', []))
    case 'details':
      return details(el, flow, cx, depth)
    case 'aside':
      return callout(el, flow, cx, depth)
    case 'table':
      return table(el, flow, cx, depth)
    case 'figure':
      if (hasClass(el, 'callout')) return callout(el, flow, cx, depth)
      if (hasClass(el, 'equation')) {
        const annotation = find(el, (e) => e.tagName === 'annotation' && attr(e, 'encoding') === 'application/x-tex')
        const expression = annotation === null ? '' : textOf(annotation).trim()
        if (expression !== '') return emit(flow, cx, equationBlock(expression))
      }
      figure(el, flow, cx)
      break
    case 'div':
      // 노션의 쪽 머리 아이콘 — 페이지 아이콘은 옮기지 않는다
      if (hasClass(el, 'page-header-icon')) return
      break
  }
  // 투명한 상자
  walkChildren(el, flow, style, cx, depth)
  flush(flow, cx)
}

/** `figure` 의 이미지 하나 + `figcaption` — 캡션을 그 이미지의 것으로 옮기고 둘 다 먹는다. */
function figure(el: Element, flow: Flow, cx: Convert): void {
  const caption = elementsOf(el).find((c) => c.tagName === 'figcaption')
  const img = find(el, (e) => e.tagName === 'img' && !hasClass(e, 'icon'))
  if (caption === undefined || img === null) return
  const runs = inlineRuns(caption, cx, 0)
  const made = imageBlock(attr(img, 'src')?.trim() ?? '', runs, cx.links)
  if (made === null) return
  emit(flow, cx, made)
  cx.consumed.add(caption)
  cx.consumed.add(img)
}

function heading(el: Element, flow: Flow, cx: Convert, depth: number): void {
  const level = Number(el.tagName.slice(1))
  const title = inlineRuns(el, cx, depth)
  if (title.length === 0) return
  const block = newBlock(headingType(level), title, formatOf(el))
  cx.levels.set(block, level)
  emit(flow, cx, block)
}

const headingType = (level: number): EditorBlock['type'] => (level <= 1 ? 'heading_1' : level === 2 ? 'heading_2' : 'heading_3')

function list(el: Element, flow: Flow, style: Style, cx: Convert, depth: number): void {
  // 우리 내보내기의 목차 — 항목은 본문의 제목에서 다시 나온다
  if (hasClass(el, 'toc')) return emit(flow, cx, newBlock(TOC_TYPE, []))
  // 노션의 토글 목록 — 항목이 아니라 `details` 가 블록이다
  if (hasClass(el, 'toggle')) {
    for (const child of childrenOf(el)) {
      if (isElement(child) && child.tagName === 'li') walkChildren(child, flow, style, cx, depth + 1)
      else walk(child, flow, style, cx, depth + 1)
    }
    flush(flow, cx)
    return
  }
  const ordered = el.tagName === 'ol'
  const type = ordered ? 'numbered_list_item' : 'bulleted_list_item'
  let first: Record<string, unknown> = {}
  if (ordered) {
    const format: ListFormat = /^a$/i.test(attr(el, 'type') ?? '') ? 'letters' : /^i$/i.test(attr(el, 'type') ?? '') ? 'roman' : 'numbers'
    const start = listStartOf({ [LIST_START_KEY]: Number(attr(el, 'start') ?? 1) })
    // HTML 의 `ol` 은 `type` 이 없으면 숫자다 — 우리의 자동 모양(깊이마다 돈다)과 다를 때만 적는다
    if (format !== autoListFormat(flow.listFormat)) first[LIST_FORMAT_KEY] = format
    if (start !== null && start !== 1) first[LIST_START_KEY] = start
  }
  const shown = ordered ? ((first[LIST_FORMAT_KEY] as ListFormat | undefined) ?? autoListFormat(flow.listFormat)) : null
  for (const child of childrenOf(el)) {
    if (!isElement(child)) {
      walk(child, flow, style, cx, depth + 1)
      continue
    }
    if (child.tagName === 'li' && !isDropped(child)) {
      flush(flow, cx)
      item(child, type, flow, cx, depth + 1, first, shown)
      first = {}
      continue
    }
    // 목록 바로 안의 목록(잘못 짠 HTML · Google Docs) — 앞 항목의 자식이다
    const nested = child.tagName === 'ul' || child.tagName === 'ol'
    // 사이의 공백 · 글을 먼저 낸다 — 글이 있었으면 앞 항목에 달지 않는다
    if (nested) flush(flow, cx)
    const last = flow.out[flow.out.length - 1]
    if (nested && last !== undefined && (last.type.endsWith('_list_item') || last.type === 'to_do')) {
      const sub = inner(flow, false, shown)
      walk(child, sub, style, cx, depth + 1)
      // 항목의 자식 배열은 여기서 만든 것이라 이어 붙인다 — 안쪽 목록이 많아도 베끼지 않는다
      let into = flow.out
      if (flow.nest < MAX_BLOCK_NESTING) {
        into = (last.children ?? []) as EditorBlock[]
        if (last.children === undefined) flow.out[flow.out.length - 1] = { ...last, children: into }
      }
      for (const block of sub.out) into.push(block)
      continue
    }
    walk(child, flow, style, cx, depth + 1)
  }
  flush(flow, cx)
}

/** 항목의 체크 상자 — HTML 의 `input type=checkbox` 이거나 노션의 `div.checkbox`. 안쪽 목록의 것은 아니다. */
function checkboxOf(li: Element): { checked: boolean; el: Element } | null {
  const notBelow = (e: Element) => e.tagName !== 'ul' && e.tagName !== 'ol'
  const box = find(li, (e) => (e.tagName === 'input' && attr(e, 'type')?.toLowerCase() === 'checkbox') || hasClass(e, 'checkbox-on') || hasClass(e, 'checkbox-off'), notBelow)
  if (box === null) return null
  return { checked: box.tagName === 'input' ? attr(box, 'checked') !== null : hasClass(box, 'checkbox-on'), el: box }
}

function item(
  li: Element,
  type: 'bulleted_list_item' | 'numbered_list_item',
  flow: Flow,
  cx: Convert,
  depth: number,
  properties: Record<string, unknown>,
  shown: ListFormat | null = null,
): void {
  const box = checkboxOf(li)
  if (box !== null) cx.consumed.add(box.el)
  const sub = inner(flow, true, box === null ? shown : null)
  walkChildren(li, sub, PLAIN, cx, depth)
  flush(sub, cx)
  const { title, color, rest } = splitTitle(sub.out)
  const own = box === null ? properties : { checked: box.checked }
  const block = newBlock(box === null ? type : 'to_do', title, {
    ...(Object.keys(own).length > 0 ? { properties: own } : {}),
    ...withColor(li, color),
  })
  emitNested(flow, cx, block, rest)
}

function pre(el: Element, flow: Flow, cx: Convert): void {
  const text = textOf(el).replace(/\n$/, '')
  if (hasClass(el, 'equation')) {
    const math = displayMathOf(text)
    if (math !== null) return emit(flow, cx, equationBlock(math))
  }
  const code = elementsOf(el).find((c) => c.tagName === 'code')
  const info = /(?:^|\s)language-(.+)$/.exec((code === undefined ? null : attr(code, 'class')) ?? attr(el, 'class') ?? '')?.[1]
  const language = codeLanguageFromFence(info)
  emit(flow, cx, newBlock('code', textRuns(text, {}, null), language === null ? {} : { properties: { language } }))
}

/** 우리 내보내기의 코드 캡션 — 코드 블록 바로 뒤의 `p.caption`. 옮겼으면 true. */
function codeCaption(el: Element, flow: Flow, cx: Convert, depth: number): boolean {
  const last = flow.out[flow.out.length - 1]
  if (!hasClass(el, 'caption') || last?.type !== 'code' || last.properties?.caption !== undefined) return false
  const caption = inlineRuns(el, cx, depth)
  if (caption.length > 0) flow.out[flow.out.length - 1] = { ...last, properties: { ...last.properties, caption } }
  return true
}

function quote(el: Element, flow: Flow, cx: Convert, depth: number): void {
  const sub = inner(flow, true)
  walkChildren(el, sub, PLAIN, cx, depth)
  flush(sub, cx)
  const { title, color, rest } = splitTitle(sub.out)
  emitNested(flow, cx, newBlock('quote', title, withColor(el, color, hasClass(el, 'large') ? { [QUOTE_SIZE_KEY]: 'large' } : {})), rest)
}

function details(el: Element, flow: Flow, cx: Convert, depth: number): void {
  const summary = elementsOf(el).find((c) => c.tagName === 'summary') ?? null
  const only = summary === null ? [] : summary.childNodes.filter((c) => !(c.nodeName === '#text' && collapse((c as DefaultTreeAdapterTypes.TextNode).value) === ''))
  const head = only.length === 1 && isElement(only[0]!) && /^h[1-6]$/.test(only[0].tagName) ? only[0] : null
  const title = summary === null ? [] : inlineRuns(head ?? summary, cx, depth)
  const sub = inner(flow, false)
  for (const child of childrenOf(el)) if (child !== summary) walk(child, sub, PLAIN, cx, depth + 1)
  flush(sub, cx)
  if (head === null) return emitNested(flow, cx, newBlock('toggle', title, formatOf(el)), sub.out)
  const level = Number(head.tagName.slice(1))
  const block = newBlock(headingType(level), title, { properties: { [TOGGLEABLE_KEY]: true }, ...formatOf(head) })
  const before = flow.out.length
  emitNested(flow, cx, block, sub.out)
  // 자식을 단 사본의 단계도 적는다(제목을 한 단 올릴 때 본다)
  for (let i = before; i < flow.out.length; i += 1) if (flow.out[i]!.id === block.id) cx.levels.set(flow.out[i]!, level)
}

function callout(el: Element, flow: Flow, cx: Convert, depth: number): void {
  // 노션 — 아이콘이 글 앞의 `.icon` 이다. 우리 내보내기 — 첫 줄 앞의 이모지다
  const icon = find(el, (e) => hasClass(e, 'icon'), (e) => e.tagName !== 'a')
  let emoji = icon === null ? '' : collapse(textOf(icon))
  if (icon !== null) cx.consumed.add(icon)
  const sub = inner(flow, true)
  walkChildren(el, sub, PLAIN, cx, depth)
  flush(sub, cx)
  let { title, color, rest } = splitTitle(sub.out) // eslint-disable-line prefer-const
  if (!isSingleEmoji(emoji)) {
    const lifted = liftCalloutIcon(title)
    emoji = lifted.emoji ?? ''
    title = lifted.title
  }
  const properties = emoji === '' ? {} : { properties: { [CALLOUT_ICON_KEY]: { type: 'emoji', emoji } } }
  emitNested(flow, cx, newBlock('callout', title, { ...properties, ...withColor(el, color) }), rest)
}

const spanOf = (el: Element, name: string): number => {
  const value = Number.parseInt(attr(el, name) ?? '1', 10)
  return Number.isFinite(value) && value > 1 ? Math.min(value, 1000) : 1
}

/**
 * 노션의 행 페이지 속성 표(`table.properties`) → 마크다운의 속성 줄과 같은 문단(`열 이름: 값`). CSV 의 행에 맞출 때 값이 같은 줄은 떼고
 * (`csv-row-files.ts`), 데이터베이스가 없으면 글로 남는다. 빈 값의 줄은 내지 않는다.
 */
function propertyLines(el: Element, flow: Flow, cx: Convert, depth: number): void {
  const runs: RichTextRun[] = []
  const trs = elementsOf(el).flatMap((part) => (part.tagName === 'tr' ? [part] : elementsOf(part).filter((c) => c.tagName === 'tr')))
  for (const tr of trs) {
    const [head, cell] = elementsOf(tr).filter((c) => c.tagName === 'th' || c.tagName === 'td')
    if (head === undefined || cell === undefined || isDropped(tr)) continue
    const name = collapse(textOf(head))
    const value = propertyValue(cell, cx, depth)
    if (name === '' || value.length === 0) continue
    if (runs.length > 0) for (const run of textRuns('\n', {}, null)) runs.push(run)
    for (const run of textRuns(`${name}: `, {}, null)) runs.push(run)
    for (const run of value) runs.push(run)
  }
  if (runs.length > 0) emit(flow, cx, newBlock('paragraph', compact(runs, cx.losses)))
}

/** 속성 칸의 값 — 노션의 CSV 가 적는 글로: 체크박스는 `Yes` · `No`, 여러 값은 쉼표로, 날짜는 앞의 `@` 없이. */
function propertyValue(cell: Element, cx: Convert, depth: number): RichTextRun[] {
  const box = find(cell, (e) => hasClass(e, 'checkbox-on') || hasClass(e, 'checkbox-off'))
  if (box !== null) return textRuns(hasClass(box, 'checkbox-on') ? 'Yes' : 'No', {}, null)
  const chosen = elementsOf(cell).filter((c) => hasClass(c, 'selected-value') || hasClass(c, 'user'))
  if (chosen.length > 0) return textRuns(chosen.map((c) => collapse(textOf(c))).join(', '), {}, null)
  if (find(cell, (e) => e.tagName === 'time') !== null) return textRuns(collapse(textOf(cell)).replace(/^@/, ''), {}, null)
  return inlineRuns(cell, cx, depth + 1)
}

function table(el: Element, flow: Flow, cx: Convert, depth: number): void {
  if (hasClass(el, 'properties')) return propertyLines(el, flow, cx, depth)
  const rows: { tr: Element; head: boolean }[] = []
  for (const part of elementsOf(el)) {
    if (isDropped(part)) continue
    if (part.tagName === 'tr') rows.push({ tr: part, head: false })
    else if (part.tagName === 'thead' || part.tagName === 'tbody' || part.tagName === 'tfoot') {
      for (const tr of elementsOf(part)) if (tr.tagName === 'tr' && !isDropped(tr)) rows.push({ tr, head: part.tagName === 'thead' })
    } else if (part.tagName === 'caption') {
      walkChildren(part, flow, PLAIN, cx, depth + 1)
      flush(flow, cx)
    }
  }
  const grid: (RichTextRun[] | undefined)[][] = rows.map(() => [])
  /** 행마다 — 적힌 칸이 모두 `th` 인가 · 첫 열의 칸이 `th` 인가. */
  const allHead: boolean[] = []
  const firstHead: boolean[] = []
  /** 첫 칸이 행의 머리라고 적혔는가(`scope=row` — 우리 내보내기). 열이 하나인 표의 머리를 가른다. */
  let scopedRow = false
  const isRowScope = (cell: Element) => cell.tagName === 'th' && attr(cell, 'scope') === 'row'
  let placed = 0
  let area = 0
  let width = 0
  rows.forEach(({ tr }, r) => {
    const cells = elementsOf(tr).filter((c) => (c.tagName === 'td' || c.tagName === 'th') && !isDropped(c))
    allHead.push(cells.length > 0 && cells.every((c) => c.tagName === 'th') && !cells.every(isRowScope))
    if (cells[0] !== undefined && isRowScope(cells[0])) scopedRow = true
    let col = 0
    cells.forEach((cell) => {
      while (grid[r]![col] !== undefined) col += 1
      let across = spanOf(cell, 'colspan')
      let down = Math.min(spanOf(cell, 'rowspan'), rows.length - r)
      // 상한을 넘게 부풀리는 병합은 펼치지 않는다 — 글은 남는다
      if (area + across * down > MAX_TABLE_GRID) across = down = 1
      area += across * down
      if (col === 0) for (let y = 0; y < down; y += 1) firstHead[r + y] = cell.tagName === 'th'
      placed += 1
      for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) grid[r + y]![col + x] ??= []
      grid[r]![col] = inlineRuns(cell, cx, depth + 1)
      col += across
      width = Math.max(width, col)
    })
  })
  if (placed === 0) return
  if (width * rows.length > MAX_TABLE_GRID) {
    cx.losses.formatting += 1
    for (const row of grid) {
      const cells = row.filter((cell) => cell !== undefined && cell.length > 0) as RichTextRun[][]
      const line = compact(cells.flatMap((cell, i) => (i === 0 ? cell : [...textRuns('\t', {}, null), ...cell])), cx.losses)
      if (line.length > 0) emit(flow, cx, newBlock('paragraph', line))
    }
    return
  }
  const made = grid.map((row) => newBlock('table_row', [], { properties: { [TABLE_CELLS_KEY]: Array.from({ length: width }, (_, i) => row[i] ?? []) } }))
  const columnHeader = allHead[0] === true || rows[0]!.head
  // 행 머리 — 머리 행을 뺀 모든 행의 첫 칸이 `th`
  const below = rows.map((_, r) => firstHead[r] === true).slice(columnHeader ? 1 : 0)
  const rowHeader = (width > 1 || scopedRow) && below.length > 0 && below.every(Boolean)
  const properties = { ...(columnHeader ? { [COLUMN_HEADER_KEY]: true } : {}), ...(rowHeader ? { [ROW_HEADER_KEY]: true } : {}) }
  emit(flow, cx, newBlock('table', [], { properties, children: made }))
}

// ── 문서 ──────────────────────────────────────────────────────────────

/** 제목 블록의 단계를 한 단 올린다(문서의 `h1` 하나가 페이지 제목이 됐다). */
function raise(blocks: readonly EditorBlock[], levels: ReadonlyMap<EditorBlock, number>): EditorBlock[] {
  return blocks.map((block) => {
    const level = levels.get(block)
    const children = block.children === undefined ? undefined : raise(block.children, levels)
    return {
      ...block,
      ...(level === undefined ? {} : { type: headingType(level - 1) }),
      ...(children === undefined ? {} : { children }),
    }
  })
}

/** 문서 전체에서 제목의 후보를 찾는다 — `<title>` · 노션의 `h1.page-title` · `h1` 의 수. 재귀 없이. */
function survey(root: ParentNode): { titleTag: string; pageTitle: Element | null; headings: number } {
  let titleTag = ''
  let pageTitle: Element | null = null
  let headings = 0
  const stack: { node: Node; hidden: boolean }[] = childrenOf(root).map((node) => ({ node, hidden: false })).reverse()
  while (stack.length > 0) {
    const { node, hidden } = stack.pop()!
    if (!isElement(node)) continue
    // `<title>` 은 head 안이라 버리는 가지 속에서 읽는다 — svg 의 것은 아니다
    if (node.tagName === 'title' && titleTag === '') titleTag = collapse(textOf(node))
    if (node.tagName === 'svg' || node.tagName === 'template') continue
    const dropped = hidden || (isDropped(node) && node.tagName !== 'head')
    if (node.tagName === 'h1' && !dropped) {
      headings += 1
      if (hasClass(node, 'page-title')) pageTitle ??= node
    }
    for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push({ node: node.childNodes[i]!, hidden: dropped })
  }
  return { titleTag, pageTitle, headings }
}

/**
 * 표 문서인가 — 보이는 것이 제목(`h1`) 하나와 표 하나뿐이다(우리 · 노션 HTML 내보내기의 데이터베이스 페이지 · [보강 HI-1] ③). 같은 이름의
 * CSV 가 곁에 있으면 같은 내용의 사본이다. 표 안은 보지 않는다. 재귀 없이.
 */
export function isTableDocument(source: string): boolean {
  const stack: Node[] = [...childrenOf(parseHtml(source, emptyImportLosses()))]
  let tables = 0
  let titles = 0
  while (stack.length > 0) {
    const node = stack.pop()!
    if (!isElement(node)) {
      if (node.nodeName === '#text' && collapse((node as DefaultTreeAdapterTypes.TextNode).value) !== '') return false
      continue
    }
    if (isDropped(node) || isDecoration(node)) continue
    const tag = node.tagName
    if (tag === 'table' && !hasClass(node, 'properties')) tables += 1
    else if (tag === 'h1') titles += 1
    else if (tag === 'table' || tag === 'img' || tag === 'hr' || tag === 'input' || tag === 'math' || EMBEDDED.has(tag)) return false
    else for (const child of node.childNodes) stack.push(child)
  }
  return tables === 1 && titles <= 1
}

/**
 * HTML → 본문. 제목의 차례: 노션의 `h1.page-title` → 본문의 첫 블록이 `h1` 이고 문서에 `h1` 이 하나뿐(남은 제목은 한 단 올린다) →
 * `<title>` → 없음(부르는 쪽이 파일 이름). 앞의 둘은 본문에서 뺀다. `links` 는 ZIP 안의 상대 주소를 푼다.
 */
export function htmlToDoc(source: string, links: ImportLinks | null = null): ImportedDoc {
  const cx: Convert = { losses: emptyImportLosses(), links, placed: [], consumed: new Set(), levels: new Map() }
  const root = parseHtml(source.replace(/^﻿/, ''), cx.losses)
  const { titleTag, pageTitle, headings } = survey(root)
  let title: string | null = null
  if (pageTitle !== null) {
    title = toPlainText(inlineRuns(pageTitle, cx, 0))
    cx.consumed.add(pageTitle)
  }
  const flow = newFlow()
  for (const child of childrenOf(root)) walk(child, flow, PLAIN, cx, 0)
  flush(flow, cx)
  let blocks: readonly EditorBlock[] = flow.out
  if (pageTitle === null) {
    const first = blocks[0]
    if (headings === 1 && first !== undefined && cx.levels.get(first) === 1 && first.properties?.[TOGGLEABLE_KEY] !== true) {
      title = toPlainText(first.title ?? [])
      blocks = raise(blocks.slice(1), cx.levels)
    } else title = titleTag
  }
  title = title?.trim() ?? ''
  return { title: title === '' ? null : title, doc: { blocks }, losses: cx.losses, pageRefs: cx.placed }
}
