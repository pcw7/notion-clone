/**
 * 시험용 PDF 를 손으로 만든다 — 글 층 · 글 없는 쪽(그림만 — 스캔한 쪽) · 암호 표시 · 손상 (FI-2 · 바이너리 픽스처를 두지 않는다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-2]
 *
 *   · 글 — Type0 글꼴(Identity-H: 2바이트 코드가 곧 UTF-16 코드 단위) + ToUnicode(쓴 글자마다 bfchar). 글꼴 파일은 넣지 않는다 — pdf.js 는
 *     ToUnicode 로 글을 돌려준다. 한 쪽의 줄마다 `T*` 로 내려 쓴다(줄 끝이 `hasEOL` 이 된다).
 *   · 그림만 있는 쪽 — 2×2 회색 그림 하나를 그린다(스캔한 쪽처럼 글 층이 없다).
 *   · 암호 — `/Encrypt`(Standard · R2)를 달고 `/U` 를 아무 값으로 둔다: 빈 암호로 열리지 않는다(pdf.js 의 PasswordException).
 *   · 모두 ASCII(그림 · 글은 16진) — 글자 수가 곧 바이트 자리라 xref 를 바로 센다.
 */

/** 쪽 하나 — 글의 줄들(빈 배열이면 아무것도 없는 쪽) 또는 그림만 있는 쪽. */
export type PdfFixturePage = readonly string[] | { readonly image: true }

export const SCANNED_PAGE: PdfFixturePage = { image: true }

const hex4 = (code: number): string => code.toString(16).toUpperCase().padStart(4, '0')
const utf16Hex = (text: string): string => Array.from({ length: text.length }, (_, i) => hex4(text.charCodeAt(i))).join('')
const stream = (dict: string, data: string): string => `<< ${dict}/Length ${data.length} >>\nstream\n${data}\nendstream`

function toUnicodeCMap(codes: readonly number[]): string {
  const blocks: string[] = []
  for (let i = 0; i < codes.length; i += 100) {
    const chunk = codes.slice(i, i + 100)
    blocks.push(`${chunk.length} beginbfchar\n${chunk.map((c) => `<${hex4(c)}> <${hex4(c)}>`).join('\n')}\nendbfchar`)
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <FFFF>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n')
}

/**
 * 쪽의 내용 — 줄이 많거나 길면 글자를 줄여 **모든 글이 쪽 안에** 든다(pdf.js 는 쪽 밖의 글을 돌려주지 않는다). 글자 너비는 1em(`/DW 1000`).
 */
function pageContent(page: PdfFixturePage): string {
  if (!Array.isArray(page)) return 'q 200 0 0 200 72 500 cm /Im1 Do Q'
  const lines = page as readonly string[]
  if (lines.length === 0) return ''
  const leading = Math.min(16, 720 / lines.length)
  const size = Math.min(12, leading * 0.75, 520 / Math.max(1, ...lines.map((l) => l.length)))
  return [
    'BT',
    `/F1 ${size.toFixed(3)} Tf`,
    `${leading.toFixed(3)} TL`,
    '40 760 Td',
    ...lines.flatMap((line, i) => [...(i === 0 ? [] : ['T*']), `<${utf16Hex(line)}> Tj`]),
    'ET',
  ].join('\n')
}

/** PDF 를 만든다 — 쪽 차례 그대로. `encrypted` 면 빈 암호로 열리지 않는 암호 표시를 단다. */
export function buildPdf(pages: readonly PdfFixturePage[], options: { readonly encrypted?: boolean } = {}): Uint8Array {
  const codes = new Set<number>()
  for (const page of pages) {
    if (!Array.isArray(page)) continue
    for (const line of page as readonly string[]) for (let i = 0; i < line.length; i += 1) codes.add(line.charCodeAt(i))
  }
  // 1 문서 · 2 쪽 묶음 · 3 글꼴 · 4 CID 글꼴 · 5 글꼴 설명 · 6 ToUnicode · 7 그림 · 8~ 쪽과 그 내용(둘씩) · 마지막 암호
  const objects: string[] = []
  const pageRefs = pages.map((_, i) => `${8 + i * 2} 0 R`)
  objects.push('<< /Type /Catalog /Pages 2 0 R >>')
  objects.push(`<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pages.length} >>`)
  objects.push('<< /Type /Font /Subtype /Type0 /BaseFont /FixtureSans /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 6 0 R >>')
  objects.push(
    '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /FixtureSans /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 5 0 R /DW 1000 /CIDToGIDMap /Identity >>',
  )
  objects.push('<< /Type /FontDescriptor /FontName /FixtureSans /Flags 32 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >>')
  objects.push(stream('', toUnicodeCMap([...codes].sort((a, b) => a - b))))
  objects.push(stream('/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode ', '80404080>'))
  pages.forEach((page, i) => {
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> /XObject << /Im1 7 0 R >> >> /Contents ${9 + i * 2} 0 R >>`,
    )
    objects.push(stream('', pageContent(page)))
  })
  let encryptRef = ''
  if (options.encrypted === true) {
    objects.push(`<< /Filter /Standard /V 1 /R 2 /Length 40 /O <${'AB'.repeat(32)}> /U <${'CD'.repeat(32)}> /P -44 >>`)
    encryptRef = ` /Encrypt ${objects.length} 0 R /ID [<${'01'.repeat(16)}> <${'01'.repeat(16)}>]`
  }

  let out = '%PDF-1.7\n%âãÏÓ\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const at of offsets) out += `${String(at).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${encryptRef} >>\nstartxref\n${xref}\n%%EOF\n`
  return new Uint8Array(Buffer.from(out, 'latin1'))
}

/** `%PDF-` 로 시작하지만 PDF 의 몸이 없는 바이트(머리말 뒤가 쓰레기) — 손상. */
export function corruptPdf(): Uint8Array {
  return new Uint8Array(Buffer.from('%PDF-1.7\n%âãÏÓ\nthis is not a pdf body at all \u0001\u0002\u0003 ((( <<< >>\n', 'latin1'))
}
