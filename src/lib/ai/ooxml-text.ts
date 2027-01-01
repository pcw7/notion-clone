/**
 * OOXML 글 뽑기 — DOCX · PPTX · XLSX 에서 글만 (채팅 첨부 파일 · 순수 · 의존성 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] · [FI-1] · 10-ai-features.md F-10-16
 *
 *   · ZIP 은 `readZip` 으로, XML 은 `xml-scan` 으로 읽는다 — 필요한 부품(XML)만 골라 풀고 나머지(그림 · 임베드)는 풀지 않는다
 *   · DOCX — 문단 → 한 줄 · 표 → 행마다 한 줄(셀은 탭으로) · 지운 글(`delText`) · 필드 코드(`instrText`)는 뺀다
 *   · PPTX — 슬라이드 순서는 `sldIdLst` 를 관계(rels)로 풀어 따른다(없으면 파일 번호 순) · 슬라이드마다 `[슬라이드 N]` · 노트는 읽지 않는다
 *   · XLSX — 시트 순서는 `workbook.xml` · 공유 문자열(후리가나 `rPh` 제외) · 셀 → 열 위치대로 탭으로 · 시트마다 `[시트: 이름]`
 *   · 결과가 `budget` 글자를 넘으면 거기서 멈춘다(100 MB 문자열을 만들지 않는다) — 자르는 일은 부르는 쪽(`file-extract`)이 한다
 *   · 실패는 던지지 않고 이유로 돌려준다: 암호 → `encrypted` · ZIP 이 깨짐 · XML 이 깨짐 → `corrupt` · 풀린 크기 → `too_large_unzipped` ·
 *     주 부품이 없음 → `content_mismatch`
 */

import { readZip } from '../import/zip-read.ts'
import type { ChatFileFailure } from './file-extract.ts'
import { prefixedAttr, scanXml, XmlMalformedError } from './xml-scan.ts'

export type OoxmlFormat = 'docx' | 'pptx' | 'xlsx'
export type OoxmlResult = { readonly ok: true; readonly text: string } | { readonly ok: false; readonly reason: ChatFileFailure }
export type OoxmlOptions = {
  /** 이 글자 수를 넘기면 만들기를 멈춘다. */
  readonly budget: number
  /** 읽는 부품의 선언된 풀린 크기 합 상한. */
  readonly maxTotalBytes: number
  /** ZIP 항목 수 상한(기본 5,000). */
  readonly maxEntries?: number
}

const MAIN_PART: Readonly<Record<OoxmlFormat, string>> = {
  docx: 'word/document.xml',
  pptx: 'ppt/presentation.xml',
  xlsx: 'xl/workbook.xml',
}

const SLIDE_PATH = /^ppt\/slides\/slide(\d+)\.xml$/
const SHEET_PATH = /^xl\/worksheets\/sheet(\d+)\.xml$/

function selectorFor(format: OoxmlFormat): (path: string) => boolean {
  if (format === 'docx') return (p) => p === 'word/document.xml'
  if (format === 'pptx') {
    return (p) => p === 'ppt/presentation.xml' || p === 'ppt/_rels/presentation.xml.rels' || SLIDE_PATH.test(p)
  }
  return (p) =>
    p === 'xl/workbook.xml' || p === 'xl/_rels/workbook.xml.rels' || p === 'xl/sharedStrings.xml' || /^xl\/worksheets\/[^/]+\.xml$/.test(p)
}

const utf8 = new TextDecoder('utf-8')

/** 관계의 `Target` 을 ZIP 안 경로로 — 절대(`/ppt/…`)는 맨 앞 `/` 만 떼고, 상대는 `base`(끝 `/` 포함) 기준으로 `.` `..` 를 정리한다. */
export function resolveTarget(base: string, target: string): string {
  const joined = target.startsWith('/') ? target.slice(1) : base + target
  const out: string[] = []
  for (const part of joined.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') out.pop()
    else out.push(part)
  }
  return out.join('/')
}

/** 관계 부품 → `Id` 마다 적힌 그대로의 `Target` 과 바깥인가(Word 가져오기 · WD-1 과 함께 쓴다). */
export function relationships(xml: string | undefined): Map<string, { readonly target: string; readonly external: boolean }> {
  const map = new Map<string, { target: string; external: boolean }>()
  if (xml === undefined) return map
  for (const ev of scanXml(xml)) {
    if (ev.kind !== 'open' || ev.name !== 'Relationship') continue
    const id = ev.attrs['Id']
    const target = ev.attrs['Target']
    if (id !== undefined && target !== undefined) map.set(id, { target, external: ev.attrs['TargetMode'] === 'External' })
  }
  return map
}

/** 안의 부품을 가리키는 관계만 — ZIP 안 경로로. */
function parseRels(xml: string | undefined, base: string): Map<string, string> {
  return new Map([...relationships(xml)].filter(([, rel]) => !rel.external).map(([id, rel]) => [id, resolveTarget(base, rel.target)]))
}

type Cursor = { total: number; capped: boolean }
const pushLine = (lines: string[], line: string, budget: number, cursor: Cursor): void => {
  lines.push(line)
  cursor.total += line.length + 1
  if (cursor.total > budget) cursor.capped = true
}

/** DOCX · PPTX 공통 — 문단 한 줄 · 표는 행마다 한 줄. DOCX 는 `w:tab` 을 탭으로 쓴다(`w:tabs` 안의 탭 정지는 글이 아니다). */
function paragraphLines(xml: string, budget: number, allowTab: boolean): string[] {
  const lines: string[] = []
  const cursor: Cursor = { total: 0, capped: false }
  const paragraphs: { s: string }[] = []
  let tableDepth = 0
  let tabsDepth = 0
  let inText = 0
  let cells: string[] = []
  let cellParagraphs: string[] = []
  for (const ev of scanXml(xml)) {
    if (cursor.capped) break
    const top = paragraphs[paragraphs.length - 1]
    if (ev.kind === 'text') {
      if (inText > 0 && top) top.s += ev.text
    } else if (ev.kind === 'open') {
      switch (ev.name) {
        case 'tbl':
          tableDepth += 1
          break
        case 'tr':
          if (tableDepth === 1) cells = []
          break
        case 'tc':
          if (tableDepth === 1) cellParagraphs = []
          break
        case 'p':
          paragraphs.push({ s: '' })
          break
        case 't':
          inText += 1
          break
        case 'tabs':
          tabsDepth += 1
          break
        case 'tab':
          if (allowTab && tabsDepth === 0 && top) top.s += '\t'
          break
        case 'br':
        case 'cr':
          if (top) top.s += '\n'
          break
      }
    } else {
      switch (ev.name) {
        case 'tbl':
          tableDepth = Math.max(0, tableDepth - 1)
          break
        case 'tr':
          if (tableDepth === 1) pushLine(lines, cells.join('\t'), budget, cursor)
          break
        case 'tc':
          if (tableDepth === 1) cells.push(cellParagraphs.join(' '))
          break
        case 'p': {
          const done = paragraphs.pop()
          if (done === undefined) break
          if (tableDepth > 0) {
            const flat = done.s.replace(/\s+/g, ' ').trim()
            if (flat !== '') cellParagraphs.push(flat)
          } else pushLine(lines, done.s, budget, cursor)
          break
        }
        case 't':
          inText = Math.max(0, inText - 1)
          break
        case 'tabs':
          tabsDepth = Math.max(0, tabsDepth - 1)
          break
      }
    }
  }
  return lines
}

const hasText = (lines: readonly string[]): boolean => lines.some((l) => l.trim() !== '')

function docxText(xml: string, budget: number): string {
  return paragraphLines(xml, budget, true).join('\n')
}

function slideNumbers(entries: ReadonlyMap<string, string>, pattern: RegExp): { n: number; path: string }[] {
  const found: { n: number; path: string }[] = []
  for (const path of entries.keys()) {
    const m = pattern.exec(path)
    if (m?.[1] !== undefined) found.push({ n: Number(m[1]), path })
  }
  return found.sort((a, b) => a.n - b.n)
}

function pptxText(parts: ReadonlyMap<string, string>, budget: number): string {
  const slidePaths: string[] = []
  const presentation = parts.get('ppt/presentation.xml') ?? ''
  const rels = parseRels(parts.get('ppt/_rels/presentation.xml.rels'), 'ppt/')
  for (const ev of scanXml(presentation)) {
    if (ev.kind !== 'open' || ev.name !== 'sldId') continue
    const rid = prefixedAttr(ev.attrs, 'id')
    const path = rid === undefined ? undefined : rels.get(rid)
    if (path !== undefined && parts.has(path)) slidePaths.push(path)
  }
  if (slidePaths.length === 0) slidePaths.push(...slideNumbers(parts, SLIDE_PATH).map((s) => s.path))
  const blocks: string[] = []
  let total = 0
  slidePaths.forEach((path, index) => {
    if (total > budget) return
    const lines = paragraphLines(parts.get(path) ?? '', budget, false)
    if (!hasText(lines)) return
    const block = [`[슬라이드 ${index + 1}]`, ...lines].join('\n')
    blocks.push(block)
    total += block.length + 2
  })
  return blocks.join('\n\n')
}

const MAX_COLUMNS = 256

function columnIndex(ref: string): number {
  let n = 0
  let i = 0
  for (; i < ref.length; i += 1) {
    const c = ref.charCodeAt(i) & ~32
    if (c < 65 || c > 90) break
    n = n * 26 + (c - 64)
    if (n > 1_000_000) break
  }
  return i === 0 ? -1 : n - 1
}

function sharedStrings(xml: string | undefined): string[] {
  const out: string[] = []
  if (xml === undefined) return out
  let current: string | null = null
  let phonetic = 0
  let inText = 0
  for (const ev of scanXml(xml)) {
    if (ev.kind === 'text') {
      if (current !== null && inText > 0 && phonetic === 0) current += ev.text
    } else if (ev.kind === 'open') {
      if (ev.name === 'si') current = ''
      else if (ev.name === 'rPh') phonetic += 1
      else if (ev.name === 't') inText += 1
    } else if (ev.name === 'si') {
      out.push(current ?? '')
      current = null
    } else if (ev.name === 'rPh') phonetic = Math.max(0, phonetic - 1)
    else if (ev.name === 't') inText = Math.max(0, inText - 1)
  }
  return out
}

const cleanCell = (v: string): string => v.replace(/[\t\n\r]/g, ' ')

function sheetLines(xml: string, strings: readonly string[], budget: number): string[] {
  const lines: string[] = []
  const cursor: Cursor = { total: 0, capped: false }
  let row: string[] | null = null
  let cell: { col: number; type: string; v: string; inline: string } | null = null
  let nextCol = 0
  let inV = 0
  let inInline = 0
  let inText = 0
  let phonetic = 0
  for (const ev of scanXml(xml)) {
    if (cursor.capped) break
    if (ev.kind === 'text') {
      if (cell === null) continue
      if (inV > 0) cell.v += ev.text
      else if (inInline > 0 && inText > 0 && phonetic === 0) cell.inline += ev.text
    } else if (ev.kind === 'open') {
      switch (ev.name) {
        case 'row':
          row = []
          nextCol = 0
          break
        case 'c': {
          const ref = ev.attrs['r']
          const parsed = ref === undefined ? -1 : columnIndex(ref)
          cell = { col: parsed >= 0 ? parsed : nextCol, type: ev.attrs['t'] ?? '', v: '', inline: '' }
          break
        }
        case 'v':
          inV += 1
          break
        case 'is':
          inInline += 1
          break
        case 'rPh':
          phonetic += 1
          break
        case 't':
          inText += 1
          break
      }
    } else {
      switch (ev.name) {
        case 'v':
          inV = Math.max(0, inV - 1)
          break
        case 'is':
          inInline = Math.max(0, inInline - 1)
          break
        case 'rPh':
          phonetic = Math.max(0, phonetic - 1)
          break
        case 't':
          inText = Math.max(0, inText - 1)
          break
        case 'c': {
          if (cell === null) break
          nextCol = cell.col + 1
          let value: string
          switch (cell.type) {
            case 's':
              value = strings[Number.parseInt(cell.v, 10)] ?? ''
              break
            case 'inlineStr':
              value = cell.inline
              break
            case 'b':
              value = cell.v.trim() === '1' ? 'TRUE' : 'FALSE'
              break
            default:
              value = cell.v
          }
          if (row !== null && cell.col < MAX_COLUMNS) row[cell.col] = cleanCell(value)
          cell = null
          break
        }
        case 'row': {
          if (row === null) break
          let last = row.length - 1
          while (last >= 0 && (row[last] === undefined || row[last] === '')) last -= 1
          if (last >= 0) {
            const cols: string[] = []
            for (let i = 0; i <= last; i += 1) cols.push(row[i] ?? '')
            pushLine(lines, cols.join('\t'), budget, cursor)
          }
          row = null
          break
        }
      }
    }
  }
  return lines
}

function xlsxText(parts: ReadonlyMap<string, string>, budget: number): string {
  const sheets: { name: string; path: string }[] = []
  const rels = parseRels(parts.get('xl/_rels/workbook.xml.rels'), 'xl/')
  for (const ev of scanXml(parts.get('xl/workbook.xml') ?? '')) {
    if (ev.kind !== 'open' || ev.name !== 'sheet') continue
    const rid = prefixedAttr(ev.attrs, 'id')
    const path = rid === undefined ? undefined : rels.get(rid)
    if (path !== undefined && parts.has(path)) sheets.push({ name: ev.attrs['name'] ?? '', path })
  }
  if (sheets.length === 0) {
    for (const s of slideNumbers(parts, SHEET_PATH)) sheets.push({ name: `Sheet${s.n}`, path: s.path })
  }
  const strings = sharedStrings(parts.get('xl/sharedStrings.xml'))
  const blocks: string[] = []
  let total = 0
  for (const sheet of sheets) {
    if (total > budget) break
    const lines = sheetLines(parts.get(sheet.path) ?? '', strings, budget)
    if (lines.length === 0) continue
    const block = [`[시트: ${sheet.name}]`, ...lines].join('\n')
    blocks.push(block)
    total += block.length + 2
  }
  return blocks.join('\n\n')
}

/** ZIP(바이트가 `PK` 로 시작하는 것을 확인한 뒤)에서 글만 뽑는다. */
export function extractOoxmlText(format: OoxmlFormat, bytes: Uint8Array, options: OoxmlOptions): OoxmlResult {
  const zip = readZip(bytes, { maxEntries: options.maxEntries ?? 5000, maxTotalBytes: options.maxTotalBytes }, { select: selectorFor(format) })
  if (!zip.ok) return { ok: false, reason: zip.reason === 'too_large' ? 'too_large_unzipped' : 'corrupt' }
  // select 로 고른 부품만 오므로 건너뛴 것은 모두 필요한 부품이다
  if (zip.skipped.some((s) => s.reason === 'encrypted')) return { ok: false, reason: 'encrypted' }
  if (zip.skipped.length > 0) return { ok: false, reason: 'corrupt' }
  const parts = new Map<string, string>()
  for (const entry of zip.entries) parts.set(entry.path, utf8.decode(entry.bytes))
  const main = parts.get(MAIN_PART[format])
  if (main === undefined) return { ok: false, reason: 'content_mismatch' }
  try {
    if (format === 'docx') return { ok: true, text: docxText(main, options.budget) }
    if (format === 'pptx') return { ok: true, text: pptxText(parts, options.budget) }
    return { ok: true, text: xlsxText(parts, options.budget) }
  } catch (error) {
    if (error instanceof XmlMalformedError) return { ok: false, reason: 'corrupt' }
    throw error
  }
}
