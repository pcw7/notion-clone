/**
 * 시험용 Word 문서(.docx)를 코드로 짓는다 — WD-1 (바이너리 픽스처를 두지 않는다). XML 몇 개를 우리 ZIP 쓰기로 묶는다.
 * 단위 · DB 시험과 e2e 절이 함께 쓴다.
 */

import { createZipWriter } from '../export/zip.ts'

export const DOCX_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const NS = [
  `xmlns:w="${DOCX_W}"`,
  `xmlns:r="${R}"`,
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
].join(' ')

const xml = (root: string, inside: string): string => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:${root} ${NS}>${inside}</w:${root}>`

const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** 글 한 조각 — `rPr` 은 `<w:b/>` 따위. */
export const wr = (text: string, rPr = ''): string => `<w:r>${rPr === '' ? '' : `<w:rPr>${rPr}</w:rPr>`}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`
/** 문단 — `inside` 는 조각들, `pPr` 은 속성. */
export const wp = (inside: string, pPr = ''): string => `<w:p>${pPr === '' ? '' : `<w:pPr>${pPr}</w:pPr>`}${inside}</w:p>`
export const styled = (style: string, text: string): string => wp(wr(text), `<w:pStyle w:val="${style}"/>`)
export const listed = (numId: number, level: number, text: string): string => wp(wr(text), `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${numId}"/></w:numPr>`)
export const cell = (inside: string, tcPr = ''): string => `<w:tc>${tcPr === '' ? '' : `<w:tcPr>${tcPr}</w:tcPr>`}${inside}</w:tc>`
export const row = (cells: string, trPr = ''): string => `<w:tr>${trPr === '' ? '' : `<w:trPr>${trPr}</w:trPr>`}${cells}</w:tr>`
/** 문서 안의 그림(`r:embed`) · 바깥을 가리키는 그림(`r:link`). */
export const picture = (id: string, attribute: 'embed' | 'link' = 'embed'): string =>
  `<w:r><w:drawing><wp:inline><a:graphic><a:graphicData><a:blip r:${attribute}="${id}"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`

export type DocxRelFixture = { readonly id: string; readonly target: string; readonly external?: boolean }

const relsXml = (rels: readonly DocxRelFixture[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels
    .map((r) => `<Relationship Id="${r.id}" Type="${R}/x" Target="${esc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`)
    .join('')}</Relationships>`

const STYLES = [
  ['Title', 'Title', ''],
  ['1', 'heading 1', '<w:outlineLvl w:val="0"/>'],
  ['2', 'heading 2', '<w:outlineLvl w:val="1"/>'],
  ['3', 'heading 3', '<w:outlineLvl w:val="2"/>'],
  ['5', 'heading 5', ''],
  ['toc', 'toc 1', ''],
]
  .map(([id, name, pPr]) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:pPr>${pPr}</w:pPr><w:rPr><w:b/></w:rPr></w:style>`)
  .join('')

/** 번호 1 = 글머리 · 2 = 번호(수준 1 은 로마) · 3 = 번호(5부터). */
const NUMBERING = [
  ['10', ['bullet', 'bullet', 'bullet'], 1],
  ['20', ['decimal', 'lowerRoman', 'lowerLetter'], 1],
  ['30', ['decimal'], 5],
]
  .map(
    ([id, formats, start]) =>
      `<w:abstractNum w:abstractNumId="${id}">${(formats as string[])
        .map((f, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="${start}"/><w:numFmt w:val="${f}"/></w:lvl>`)
        .join('')}</w:abstractNum>`,
  )
  .concat(['10', '20', '30'].map((id, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${id}"/></w:num>`))
  .join('')

export type DocxFixture = {
  /** `w:body` 안. */
  readonly body: string
  readonly rels?: readonly DocxRelFixture[]
  /** 각주 `[id, 문단들]`. */
  readonly footnotes?: readonly (readonly [number, string])[]
  readonly endnotes?: readonly (readonly [number, string])[]
  /** 덮어쓰거나 더할 항목 `[경로, 내용]` — 내용이 null 이면 뺀다. */
  readonly parts?: readonly (readonly [string, string | Uint8Array | null])[]
}

export function docxBytes(fixture: DocxFixture): Uint8Array {
  const notes = (name: 'footnote' | 'endnote', list: readonly (readonly [number, string])[]) =>
    xml(`${name}s`, `<w:${name} w:type="separator" w:id="-1">${wp('')}</w:${name}>${list.map(([id, body]) => `<w:${name} w:id="${id}">${body}</w:${name}>`).join('')}`)
  const parts = new Map<string, string | Uint8Array | null>([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'],
    ['word/document.xml', xml('document', `<w:body>${fixture.body}<w:sectPr/></w:body>`)],
    ['word/styles.xml', xml('styles', STYLES)],
    ['word/numbering.xml', xml('numbering', NUMBERING)],
    ['word/_rels/document.xml.rels', relsXml(fixture.rels ?? [])],
    ...(fixture.footnotes ? [['word/footnotes.xml', notes('footnote', fixture.footnotes)] as const] : []),
    ...(fixture.endnotes ? [['word/endnotes.xml', notes('endnote', fixture.endnotes)] as const] : []),
    ...(fixture.parts ?? []),
  ])
  const zip = createZipWriter()
  const chunks: Uint8Array[] = []
  for (const [path, data] of parts) if (data !== null) chunks.push(...zip.add(path, data))
  chunks.push(zip.finish())
  return Buffer.concat(chunks)
}
