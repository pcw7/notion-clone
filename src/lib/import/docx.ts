/**
 * Word 문서(.docx) → 본문 — WD-1 (F-09-12 · 순수 · DB 없음 · **서버 전용** · `import.ts` 가 처음 부를 때 받는다)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 WD-1]. 여기는 **풀기 · 검사 · 관계**, 본문 → HTML 은 `docx-html.ts`, 블록 짓기는 `htmlToDoc`(HI-1)이다.
 *
 * 받는 문서는 믿을 수 없는 입력이다:
 *   · ZIP 은 우리 `readZip` 으로 — 항목 수 · 풀린 크기의 상한(폭탄). 쓰는 부품만 푼다. 파일 시스템에 풀지 않는다
 *   · XML 은 `ai/xml-scan.ts`(채팅 첨부의 OOXML 과 같은 토크나이저 — 선형 · 선언한 엔터티를 펼치지 않는다)로 읽는다. UTF-8 만 ·
 *     `<!DOCTYPE` · `<!ENTITY` 가 있으면 훑기 **전에** 거부 · 깊이 · 요소의 상한(우리 재귀가 넘치지 않게)
 *   · 바깥 주소(`TargetMode="External"`)의 그림은 읽지도 받지도 않는다. 관계의 `Target` 은 ZIP 안의 항목 이름으로만 쓴다
 */

import { relationships, resolveTarget } from '../ai/ooxml-text.ts'
import { scanXml, XmlMalformedError } from '../ai/xml-scan.ts'
import type { ImportedDoc, ImportLinks } from './doc-build.ts'
import { child, docxHtml, val, type DocxPart, type Element } from './docx-html.ts'
import { htmlToDoc } from './html.ts'
import { readZip } from './zip-read.ts'

/** docx 가 아니다(깨진 XML 포함) · 암호 또는 옛 형식(.doc) · 상한을 넘었다. */
export type DocxFailure = 'invalid_docx' | 'docx_protected' | 'docx_too_large'

/** XML 부품 하나의 상한 — 수백 쪽짜리 보고서가 5 ~ 10 MiB 다. */
export const MAX_DOCX_XML_BYTES = 16 * 1024 * 1024
/** 한 요청이 해석하는 XML 의 합 — 해석은 한 실행 흐름을 붙든다. */
const MAX_REQUEST_XML_BYTES = 64 * 1024 * 1024
const MAX_DOCX_ENTRIES = 2000
const MAX_XML_DEPTH = 256
const MAX_XML_ELEMENTS = 1_500_000

/** 한 요청(파일 여럿 · ZIP)이 함께 쓰는 몫 — 풀린 바이트와 해석하는 XML. */
export type DocxBudget = { bytes: number; xml: number }
export const docxBudget = (maxBytes: number): DocxBudget => ({ bytes: maxBytes, xml: MAX_REQUEST_XML_BYTES })

export type DocxResult = { readonly ok: true; readonly doc: ImportedDoc } | { readonly ok: false; readonly reason: DocxFailure }

class Refused extends Error {
  readonly reason: DocxFailure
  constructor(reason: DocxFailure = 'invalid_docx') {
    super(reason)
    this.reason = reason
  }
}

/** 부품의 글 — 상한 · UTF-8 · 선언 검사를 지난 것만 돌려준다. */
function xmlText(bytes: Uint8Array, budget: DocxBudget): string {
  if (bytes.byteLength > Math.min(MAX_DOCX_XML_BYTES, budget.xml)) throw new Refused('docx_too_large')
  budget.xml -= bytes.byteLength
  let xml: string
  try {
    xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new Refused()
  }
  // BOM 없는 UTF-16 은 NUL 이 섞인 채 UTF-8 로도 읽힌다 — 아래의 글자 검사를 비켜 가지 못하게 거부한다
  if (xml.includes('\u0000') || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Refused()
  return xml
}

/** 훑은 사건 → 나무. 짝이 맞지 않거나 너무 깊거나(우리 걷기는 재귀다) 요소가 너무 많으면 거부한다. */
function parseTree(xml: string): Element {
  const stack: Element[] = []
  let root: Element | null = null
  let elements = 0
  for (const event of scanXml(xml)) {
    const top = stack[stack.length - 1]
    if (event.kind === 'text') {
      if (top !== undefined) top.text += event.text
    } else if (event.kind === 'open') {
      if (++elements > MAX_XML_ELEMENTS) throw new Refused('docx_too_large')
      if (stack.length >= MAX_XML_DEPTH || (top === undefined && root !== null)) throw new Refused()
      const el: Element = { name: event.name, qname: event.qname, attrs: event.attrs, children: [], text: '' }
      if (top === undefined) root = el
      else top.children.push(el)
      stack.push(el)
    } else if (stack.pop()?.qname !== event.qname) throw new Refused()
  }
  if (root === null || stack.length > 0) throw new Refused()
  return root
}

/** 관계의 `Target` → ZIP 항목 이름. `../` 가 뿌리를 넘으면 뿌리에 멈춘다 — 어느 쪽이든 ZIP 안에서만 찾는다. */
export function partPath(target: string): string {
  let decoded = target
  try {
    decoded = decodeURIComponent(target)
  } catch {
    // 잘못 적힌 `%` — 적힌 그대로 찾는다
  }
  return resolveTarget('word/', decoded)
}

const USED = /^word\/((document|styles|numbering|footnotes|endnotes|header\d*|footer\d*)\.xml$|_rels\/(document|footnotes|endnotes)\.xml\.rels$|media\/)/
/** 머리글 · 바닥글에 보이는 것이 있는가 — 빈 머리글 부품은 흔하다. */
const VISIBLE = /<(?:[\w-]+:)?(?:t|drawing|pict|fldSimple|instrText)[\s>/]/

function open(bytes: Uint8Array, budget: DocxBudget): Map<string, Uint8Array> {
  // OLE 묶음 — 암호를 건 docx 와 옛 .doc 이 이 꼴이다
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0) throw new Refused('docx_protected')
  const read = readZip(bytes, { maxEntries: MAX_DOCX_ENTRIES, maxTotalBytes: budget.bytes }, { select: (path) => USED.test(path) })
  if (!read.ok) throw new Refused(read.reason === 'too_large' || read.reason === 'too_many_entries' ? 'docx_too_large' : 'invalid_docx')
  const parts = new Map(read.entries.map((entry) => [entry.path, entry.bytes]))
  for (const part of parts.values()) budget.bytes -= part.byteLength
  if (!parts.has('word/document.xml')) {
    const locked = read.skipped.some((s) => s.path === 'word/document.xml' && s.reason === 'encrypted')
    throw new Refused(locked ? 'docx_protected' : 'invalid_docx')
  }
  return parts
}

/**
 * docx 바이트 → 문서. `image` 는 본문이 쓰는 그림 하나를 받아 올릴 파일의 id 를 준다(받지 않는 형식이면 null — 같은 그림은 한 번만 묻는다).
 * `page` 는 ZIP 안의 상대 링크를 푼다.
 */
export function docxToDoc(
  bytes: Uint8Array,
  budget: DocxBudget,
  image: (bytes: Uint8Array, path: string) => string | null,
  page: ImportLinks['page'] = () => null,
): DocxResult {
  try {
    const parts = open(bytes, budget)
    const xml = (name: string): Element | null => {
      const part = parts.get(name)
      return part === undefined ? null : parseTree(xmlText(part, budget))
    }
    const document = xml('word/document.xml')!
    const body = document.name === 'document' ? child(document, 'body') : null
    if (body === null) throw new Refused()
    const relsOf = (part: DocxPart) => {
      const bytes = parts.get(`word/_rels/${part}.xml.rels`)
      return relationships(bytes === undefined ? undefined : xmlText(bytes, budget))
    }
    const rels = { document: relsOf('document'), footnotes: relsOf('footnotes'), endnotes: relsOf('endnotes') }
    const notes = (name: 'footnote' | 'endnote'): Map<string, Element> => {
      const own = (xml(`word/${name}s.xml`)?.children ?? []).filter((el) => el.name === name && val(el, 'type') === null)
      return new Map(own.map((el) => [val(el, 'id') ?? '', el]))
    }
    /** 본문이 가리킨 그림 — `src` 는 이 목록의 번호다(문서의 글이 주소가 되지 않는다). */
    const media: string[] = []
    const made = docxHtml({
      body,
      styles: xml('word/styles.xml'),
      numbering: xml('word/numbering.xml'),
      footnotes: notes('footnote'),
      endnotes: notes('endnote'),
      rel: (part, id) => rels[part].get(id) ?? null,
      image: (target) => {
        const path = partPath(target)
        if (!parts.has(path)) return null
        const at = media.includes(path) ? media.indexOf(path) : media.push(path) - 1
        return `docx-media:${at}`
      },
    })
    const ids = new Map<string, string | null>()
    const doc = htmlToDoc(made.html, {
      page,
      image: (href) => {
        const name = media[Number(/^docx-media:(\d+)$/.exec(href)?.[1] ?? Number.NaN)]
        if (name === undefined) return null
        if (!ids.has(name)) ids.set(name, image(parts.get(name)!, name))
        return ids.get(name)!
      },
    })
    const visible = (kind: string) => [...parts].some(([name, part]) => name.startsWith(`word/${kind}`) && VISIBLE.test(new TextDecoder().decode(part)))
    const losses = { ...doc.losses }
    for (const [key, count] of Object.entries({ ...made.losses, headers: Number(visible('header')) + Number(visible('footer')) })) {
      const at = key as keyof typeof losses
      if (count > 0) losses[at] = (losses[at] ?? 0) + count
    }
    return { ok: true, doc: { ...doc, losses } }
  } catch (e) {
    if (e instanceof Refused) return { ok: false, reason: e.reason }
    if (e instanceof XmlMalformedError) return { ok: false, reason: 'invalid_docx' }
    throw e
  }
}
