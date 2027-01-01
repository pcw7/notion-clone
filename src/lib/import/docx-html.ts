/**
 * Word 본문(WordprocessingML) → HTML 글 — WD-1 (F-09-12 · 순수 · **서버 전용**)
 * 여기서 지은 HTML 은 저장하지도 그리지도 않고 `htmlToDoc`(HI-1)만 읽는다 — 블록 · 링크의 주소 검사 · 표의 규칙은 그쪽 것이다.
 * 글은 **모두** 이스케이프한다. 이름은 접두어를 떼고 견준다(`xml-scan` — 보통 형식과 strict 형식이 같이 읽힌다).
 * 필드(`HYPERLINK`)는 링크로, 그 밖의 필드는 보이던 글로 남는다. Word 가 지은 목차(쪽 번호가 붙은 글)는 버린다 — 페이지에서는 뜻이 없다.
 * 옮기지 못한 것(주석 · 변경 내역 · 글상자 · 도형 · 수식 · 바깥 그림)은 센다. 머리글 · 바닥글은 `docx.ts` 가 센다.
 */

import { prefixedAttr } from '../ai/xml-scan.ts'

/** 표 안의 표는 이보다 깊으면 글만 · 목록의 수준은 Word 의 아홉(0 ~ 8). */
const MAX_TABLE_NEST = 8
const MAX_LIST_LEVEL = 8

/** `docx.ts` 가 짓는 XML 요소 — `name` 은 접두어를 뗀 이름, `text` 는 바로 안의 글. */
export type Element = {
  readonly name: string
  readonly qname: string
  readonly attrs: Readonly<Record<string, string>>
  readonly children: Element[]
  text: string
}

export const child = (el: Element | null, name: string): Element | null => el?.children.find((c) => c.name === name) ?? null
export const val = (el: Element | null, name = 'val'): string | null => el?.attrs[name] ?? null
/** 관계를 가리키는 속성(`r:id` · `r:embed`) — 접두어 없는 같은 이름과 섞지 않는다. */
const relId = (el: Element, name: string): string | null => prefixedAttr(el.attrs, name) ?? null
const textOf = (el: Element): string => el.text + el.children.map(textOf).join('')
/** `<w:name w:val="…"/>` 의 값. */
const prop = (parent: Element | null, name: string): string | null => val(child(parent, name))
/** 켜고 끄는 속성 — 없으면 null, `val` 이 없으면 켜짐. */
function toggle(properties: Element | null, name: string): boolean | null {
  const el = child(properties, name)
  return el === null ? null : !['0', 'false', 'off', 'none'].includes(val(el) ?? 'true')
}
const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;'))

export type DocxRel = { readonly target: string; readonly external: boolean }
export type DocxPart = 'document' | 'footnotes' | 'endnotes'
export type DocxSource = {
  readonly body: Element
  readonly styles: Element | null
  readonly numbering: Element | null
  readonly footnotes: ReadonlyMap<string, Element>
  readonly endnotes: ReadonlyMap<string, Element>
  readonly rel: (part: DocxPart, id: string) => DocxRel | null
  /** ZIP 안의 그림 → `img` 의 `src`. 없으면 null. */
  readonly image: (target: string) => string | null
}
export type DocxLosses = { images: number; links: number; comments: number; revisions: number; textboxes: number; shapes: number; equations: number }

type Style = { readonly name: string; readonly basedOn: string | null; readonly pPr: Element | null; readonly rPr: Element | null }

/** 스타일 → 자신과 `basedOn` 의 차례. 고리는 끊는다. */
function readStyles(root: Element | null): (id: string | null) => Style[] {
  const styles = new Map<string, Style>()
  for (const el of root?.children ?? []) {
    const id = val(el, 'styleId')
    if (el.name !== 'style' || id === null) continue
    styles.set(id, { name: (prop(el, 'name') ?? id).toLowerCase(), basedOn: prop(el, 'basedOn'), pPr: child(el, 'pPr'), rPr: child(el, 'rPr') })
  }
  const chains = new Map<string, Style[]>()
  return (id) => {
    if (id === null) return []
    let chain = chains.get(id)
    if (chain !== undefined) return chain
    chain = []
    const seen = new Set<string>()
    for (let at: string | null = id; at !== null && !seen.has(at) && chain.length < 32; ) {
      seen.add(at)
      const style = styles.get(at)
      if (style === undefined) break
      chain.push(style)
      at = style.basedOn
    }
    chains.set(id, chain)
    return chain
  }
}

type Level = { readonly format: string; readonly start: number }
type Num = { readonly abstract: string; readonly levels: ReadonlyMap<number, Level>; readonly restarts: ReadonlyMap<number, number> }

function readNumbering(root: Element | null): ReadonlyMap<string, Num> {
  const elements = root?.children ?? []
  const byId = (name: string, key: string) => new Map(elements.filter((el) => el.name === name).map((el) => [val(el, key) ?? '', el]))
  const abstracts = byId('abstractNum', 'abstractNumId')
  /** 번호 스타일의 이름(`styleLink`) → 수준이 적힌 곳. */
  const linked = new Map([...abstracts].map(([id, el]) => [prop(el, 'styleLink'), id] as const))
  const cache = new Map<string, Map<number, Level>>()
  const levelsOf = (id: string): Map<number, Level> => {
    let levels = cache.get(id)
    if (levels !== undefined) return levels
    const el = abstracts.get(id)
    levels = new Map()
    for (const lvl of el?.children.filter((c) => c.name === 'lvl') ?? []) {
      levels.set(Number(val(lvl, 'ilvl')), { format: prop(lvl, 'numFmt') ?? 'decimal', start: Number(prop(lvl, 'start') ?? 1) })
    }
    cache.set(id, levels)
    return levels
  }
  const out = new Map<string, Num>()
  for (const [numId, num] of byId('num', 'numId')) {
    let abstract = prop(num, 'abstractNumId') ?? ''
    const link = prop(abstracts.get(abstract) ?? null, 'numStyleLink')
    if (link !== null) abstract = linked.get(link) ?? abstract
    const restarts = new Map<number, number>()
    for (const override of num.children.filter((c) => c.name === 'lvlOverride')) {
      const start = prop(override, 'startOverride')
      if (start !== null) restarts.set(Number(val(override, 'ilvl')), Number(start))
    }
    out.set(numId, { abstract, levels: levelsOf(abstract), restarts })
  }
  return out
}

type Cx = {
  readonly source: DocxSource
  readonly chain: (id: string | null) => Style[]
  readonly numbering: ReadonlyMap<string, Num>
  readonly losses: DocxLosses
  /** 번호 매김의 지금 값 — 목록이 끊겨도 이어 센다. */
  readonly counters: Map<string, number>
  readonly restarted: Set<string>
  /** 본문에서 만난 각주 · 미주(차례가 번호다). */
  readonly notes: { part: 'footnotes' | 'endnotes'; el: Element }[]
  /** 열려 있는 필드 코드(겹칠 수 있다) — `open` 은 링크를 연 것. */
  readonly fields: { code: string; open: boolean }[]
  part: DocxPart
  titled: boolean
}

/** 감싸기만 하는 요소를 (겹겹이) 벗긴다. 지운 것 · 옮겨 간 것은 빠지고 넣은 것은 남는다. */
function unwrap(el: Element, cx: Cx, out: Element[] = []): Element[] {
  let inside: Element[] | null = null
  if (el.name === 'sdt') inside = (child(el, 'sdtContent') ?? el).children.filter((c) => c.name !== 'sdtPr')
  else if (el.name === 'AlternateContent') inside = (child(el, 'Choice') ?? child(el, 'Fallback'))?.children ?? []
  else if (['ins', 'moveTo', 'del', 'moveFrom'].includes(el.name)) {
    cx.losses.revisions += 1
    inside = el.name === 'ins' || el.name === 'moveTo' ? el.children : []
  } else if (['customXml', 'smartTag', 'sdtContent', 'dir', 'bdo'].includes(el.name)) inside = el.children
  if (inside === null) out.push(el)
  else for (const one of inside) unwrap(one, cx, out)
  return out
}
const unwrapped = (el: Element, cx: Cx): Element[] => el.children.flatMap((c) => unwrap(c, cx))

/** 그림 · 도형 · 글상자 — 안의 그림 파일만 옮긴다. */
function drawing(el: Element, cx: Cx): string {
  let out = ''
  let pictures = 0
  let textbox = false
  const stack: Element[] = [el]
  while (stack.length > 0) {
    const at = stack.pop()!
    if (at.name === 'txbxContent' || at.name === 'textbox') {
      textbox = true
      continue
    }
    const blip = at.name === 'blip'
    if (blip || at.name === 'imagedata') {
      pictures += 1
      const id = blip ? (relId(at, 'embed') ?? relId(at, 'link')) : (relId(at, 'id') ?? relId(at, 'href'))
      const rel = id === null ? null : cx.source.rel(cx.part, id)
      // 바깥을 가리키는 그림은 읽지도 받지도 않는다
      const src = rel === null || rel.external ? null : cx.source.image(rel.target)
      if (src === null) cx.losses.images += 1
      else out += `<img src="${escapeHtml(src)}">`
      continue
    }
    const inside = at.name === 'AlternateContent' ? unwrap(at, cx) : at.children
    for (let i = inside.length - 1; i >= 0; i -= 1) stack.push(inside[i]!)
  }
  if (textbox) cx.losses.textboxes += 1
  else if (pictures === 0) cx.losses.shapes += 1
  return out
}

/** 글자의 꾸밈 — 글자에 적힌 것이 먼저, 없으면 글자 스타일. */
const isOn = (rPr: Element | null, chain: readonly Style[], name: string): boolean =>
  toggle(rPr, name) ?? chain.map((style) => toggle(style.rPr, name)).find((on) => on !== null) ?? false

const MARKS = [['b', 'b'], ['i', 'i'], ['u', 'u'], ['strike', 's'], ['dstrike', 's']] as const

function run(r: Element, cx: Cx): string {
  const rPr = child(r, 'rPr')
  // 문단 스타일의 꾸밈(제목은 굵다 따위)은 옮기지 않는다
  const chain = cx.chain(prop(rPr, 'rStyle'))
  if (isOn(rPr, chain, 'vanish')) return ''
  if (child(rPr, 'rPrChange') !== null) cx.losses.revisions += 1
  let text = ''
  for (const c of unwrapped(r, cx)) {
    if (c.name === 't') text += escapeHtml(c.text)
    else if (c.name === 'tab') text += ' '
    else if (c.name === 'cr' || (c.name === 'br' && !['page', 'column'].includes(val(c, 'type') ?? ''))) text += '<br>'
    else if (c.name === 'noBreakHyphen') text += '‑'
    // 후리가나 — 위에 얹은 읽기는 버리고 본문 글자만
    else if (c.name === 'ruby') text += child(c, 'rubyBase') === null ? '' : inline(child(c, 'rubyBase')!, cx)
    else if (c.name === 'footnoteReference' || c.name === 'endnoteReference') {
      const part = c.name === 'footnoteReference' ? 'footnotes' : 'endnotes'
      const el = cx.source[part].get(val(c, 'id') ?? '')
      if (el !== undefined && cx.part === 'document') text += `[${cx.notes.push({ part, el })}]` // 각주 안의 각주는 따라가지 않는다
    } else if (c.name === 'commentReference') cx.losses.comments += 1
    else if (c.name === 'drawing' || c.name === 'pict') text += drawing(c, cx)
    else if (c.name === 'object') cx.losses.shapes += 1
  }
  if (text === '') return ''
  const tags = [...new Set(MARKS.filter(([name]) => isOn(rPr, chain, name)).map(([, tag]) => tag))]
  return tags.map((t) => `<${t}>`).join('') + text + tags.map((t) => `</${t}>`).reverse().join('')
}

/** 필드 코드의 링크 — `HYPERLINK "주소"` · `HYPERLINK \\l "자리"`. 다른 필드면 빈 글. */
function fieldHref(code: string): string {
  const rest = /^\s*HYPERLINK\b([^]*)$/.exec(code)?.[1]
  if (rest === undefined) return ''
  const anchor = /\\l\s+"([^"]*)"/.exec(rest)?.[1]
  return (/^\s*"([^"]*)"/.exec(rest)?.[1] ?? '') + (anchor === undefined ? '' : `#${anchor}`)
}

/** 조각에 적힌 필드의 시작 · 코드 · 끝 — 링크면 여는 · 닫는 태그. 링크 안의 링크는 열지 않는다. */
function field(r: Element, cx: Cx): string {
  let out = ''
  for (const c of r.children) {
    const top = cx.fields[cx.fields.length - 1]
    if (c.name === 'instrText' && top !== undefined) top.code += c.text
    if (c.name !== 'fldChar') continue
    const kind = val(c, 'fldCharType')
    if (kind === 'begin') cx.fields.push({ code: '', open: false })
    else if (kind === 'end') out += cx.fields.pop()?.open ? '</a>' : ''
    else if (kind === 'separate' && top !== undefined && !cx.fields.some((f) => f.open)) {
      const href = fieldHref(top.code)
      top.open = href !== ''
      if (top.open) out += `<a href="${escapeHtml(href)}">`
    }
  }
  return out
}

function inline(el: Element, cx: Cx): string {
  let out = ''
  for (const c of unwrapped(el, cx)) {
    if (c.name === 'r') out += field(c, cx) + run(c, cx)
    else if (c.name === 'hyperlink' || c.name === 'fldSimple') {
      let href: string
      if (c.name === 'fldSimple') href = fieldHref(val(c, 'instr') ?? '')
      else {
        const id = relId(c, 'id')
        const anchor = val(c, 'anchor')
        href = (id === null ? '' : (cx.source.rel(cx.part, id)?.target ?? '')) + (anchor === null ? '' : `#${anchor}`)
      }
      const inside = inline(c, cx)
      out += href === '' ? inside : `<a href="${escapeHtml(href)}">${inside}</a>`
    } else if (c.name === 'oMath' || c.name === 'oMathPara') cx.losses.equations += 1
  }
  return out
}

type ListItem = { readonly level: number; readonly numId: string; readonly ordered: boolean; readonly type: string; readonly number: number }

function listOf(pPr: Element | null, chain: readonly Style[], cx: Cx): ListItem | null {
  const numPrs = [pPr, ...chain.map((s) => s.pPr)].map((p) => child(p, 'numPr'))
  const first = (name: string) => numPrs.map((p) => prop(p, name)).find((v) => v !== null) ?? null
  const numId = first('numId')
  const num = numId === null || numId === '0' ? undefined : cx.numbering.get(numId)
  if (num === undefined) return null
  const level = Math.max(0, Math.min(Math.trunc(Number(first('ilvl') ?? 0)) || 0, MAX_LIST_LEVEL))
  const { format, start } = num.levels.get(level) ?? { format: 'decimal', start: 1 }
  if (format === 'none') return null
  const type = /Letter$/.test(format) ? 'a' : /Roman$/.test(format) ? 'i' : ''
  const key = `${num.abstract}:${level}`
  const restart = num.restarts.get(level)
  if (restart !== undefined && !cx.restarted.has(`${numId}:${level}`)) {
    cx.restarted.add(`${numId}:${level}`)
    cx.counters.set(key, restart - 1)
  }
  const number = (cx.counters.get(key) ?? (Number.isFinite(start) ? start : 1) - 1) + 1
  cx.counters.set(key, number)
  for (let deeper = level + 1; deeper <= MAX_LIST_LEVEL; deeper += 1) cx.counters.delete(`${num.abstract}:${deeper}`)
  return { level, numId: numId!, ordered: format !== 'bullet', type, number }
}

type Paragraph = { readonly html: string; readonly title: boolean; readonly contents: boolean; readonly heading: number | null; readonly list: ListItem | null }

function paragraph(p: Element, cx: Cx): Paragraph {
  const pPr = child(p, 'pPr')
  const chain = cx.chain(prop(pPr, 'pStyle'))
  if (child(pPr, 'pPrChange') !== null) cx.losses.revisions += 1
  const title = chain[0]?.name === 'title'
  let heading: number | null = null
  for (const [properties, name] of [[pPr, ''] as const, ...chain.map((s) => [s.pPr, s.name] as const)]) {
    const outline = prop(properties, 'outlineLvl')
    const named = /^heading ([1-9])$/.exec(name)?.[1]
    if (outline === null && named === undefined) continue
    const level = outline === null ? Number(named) : Number(outline) + 1
    // outlineLvl 9 는 본문이다
    if (level >= 1 && level <= 9) heading = Math.min(level, 3)
    break
  }
  let html = inline(p, cx)
  // 여러 문단에 걸친 필드의 링크는 문단마다 닫는다(뒤의 문단은 글만)
  for (const open of cx.fields.filter((f) => f.open)) {
    open.open = false
    html += '</a>'
  }
  return { html, title, contents: /^toc (\d|heading)$/.test(chain[0]?.name ?? ''), heading, list: heading === null && !title ? listOf(pPr, chain, cx) : null }
}

type Open = { readonly level: number; readonly numId: string; readonly tag: 'ul' | 'ol' }
/** 블록의 나열(본문 · 표의 칸) — 이웃한 목록 문단은 수준대로 겹친 목록이 된다. */
function blocks(container: Element, cx: Cx, tables: number): string {
  let out = ''
  const open: Open[] = []
  const close = (keep: (top: Open) => boolean = () => false) => {
    while (open.length > 0 && !keep(open[open.length - 1]!)) out += `</li></${open.pop()!.tag}>`
  }
  for (const el of unwrapped(container, cx)) {
    if (el.name === 'tbl') {
      close()
      out += table(el, cx, tables + 1)
      continue
    }
    if (el.name === 'oMathPara' || el.name === 'oMath') cx.losses.equations += 1
    if (el.name !== 'p') continue
    const { html, title, heading, list, contents } = paragraph(el, cx)
    if (contents) continue
    if (list !== null) {
      const tag = list.ordered ? 'ol' : 'ul'
      close((top) => top.level < list.level || (top.level === list.level && top.tag === tag && top.numId === list.numId))
      if (open[open.length - 1]?.level === list.level) out += '</li>'
      else {
        out += `<${tag}${list.ordered ? ` type="${list.type || '1'}" start="${list.number}"` : ''}>`
        open.push({ level: list.level, numId: list.numId, tag })
      }
      out += `<li>${html}`
      continue
    }
    // 빈 문단은 Word 의 여백이다 — 목록을 끊지 않는다
    if (!html.includes('<img') && html.replace(/<[^>]*>/g, '').trim() === '') continue
    close()
    if (title) {
      // 첫 "제목" 스타일이 페이지 제목이다(`htmlToDoc` 의 `h1.page-title`)
      out += cx.titled ? `<h1>${html}</h1>` : `<h1 class="page-title">${html}</h1>`
      cx.titled = true
    } else if (heading !== null) out += `<h${heading}>${html}</h${heading}>`
    else out += `<p>${html}</p>`
  }
  close()
  return out
}

type Cell = { readonly tc: Element; readonly column: number; readonly across: number; readonly merge: 'start' | 'continue' | null }
const count = (value: string | null, least: number, most: number): number => Math.max(least, Math.min(Math.trunc(Number(value)) || least, most))

function table(tbl: Element, cx: Cx, depth: number): string {
  if (depth > MAX_TABLE_NEST) return `<p>${escapeHtml(textOf(tbl))}</p>`
  const rows: { head: boolean; cells: Map<number, Cell> }[] = []
  for (const tr of unwrapped(tbl, cx).filter((c) => c.name === 'tr')) {
    const trPr = child(tr, 'trPr')
    if (child(trPr, 'del') !== null) {
      cx.losses.revisions += 1
      continue
    }
    const cells = new Map<number, Cell>()
    let column = count(prop(trPr, 'gridBefore'), 0, 63)
    for (const tc of unwrapped(tr, cx).filter((c) => c.name === 'tc')) {
      const tcPr = child(tc, 'tcPr')
      const across = count(prop(tcPr, 'gridSpan'), 1, 1000)
      const vMerge = child(tcPr, 'vMerge')
      cells.set(column, { tc, column, across, merge: vMerge === null ? null : val(vMerge) === 'restart' ? 'start' : 'continue' })
      column += across
    }
    rows.push({ head: toggle(trPr, 'tblHeader') === true, cells })
  }
  let out = ''
  rows.forEach((row, r) => {
    const tag = row.head ? 'th' : 'td'
    let line = ''
    let column = 0
    for (const cell of row.cells.values()) {
      // 앞이 비었으면(gridBefore) 빈 칸으로 메운다
      for (; column < cell.column; column += 1) line += `<${tag}></${tag}>`
      column += cell.across
      // 위 칸에 합쳐진 칸 — 위의 `rowspan` 이 자리를 차지한다
      if (cell.merge === 'continue' && rows[r - 1]?.cells.get(cell.column)?.merge != null) continue
      let down = 1
      if (cell.merge === 'start') while (rows[r + down]?.cells.get(cell.column)?.merge === 'continue') down += 1
      const span = `${cell.across > 1 ? ` colspan="${cell.across}"` : ''}${down > 1 ? ` rowspan="${down}"` : ''}`
      line += `<${tag}${span}>${blocks(cell.tc, cx, depth)}</${tag}>`
    }
    out += `<tr>${line}</tr>`
  })
  return `<table>${out}</table>`
}

export function docxHtml(source: DocxSource): { readonly html: string; readonly losses: DocxLosses } {
  const cx: Cx = {
    source,
    chain: readStyles(source.styles),
    numbering: readNumbering(source.numbering),
    losses: { images: 0, links: 0, comments: 0, revisions: 0, textboxes: 0, shapes: 0, equations: 0 },
    counters: new Map(),
    restarted: new Set(),
    notes: [],
    fields: [],
    part: 'document',
    titled: false,
  }
  let html = blocks(source.body, cx, 0)
  if (cx.notes.length > 0) {
    const items = cx.notes.map(({ part, el }) => {
      cx.part = part
      const lines = unwrapped(el, cx).filter((c) => c.name === 'p').map((p) => paragraph(p, cx).html.trim())
      return `<li>${lines.filter((line) => line !== '').join('<br>')}</li>`
    })
    html += `<hr><ol>${items.join('')}</ol>`
  }
  return { html, losses: cx.losses }
}
