/**
 * 채팅 첨부 파일 글 뽑기 (순수) — DOCX · PPTX · XLSX 는 테스트 안에서 ZIP 으로 만든다(바이너리 픽스처 없음)
 *
 *   ① DOCX — 문단 · 표 · 탭 · 줄바꿈 · 지운 글 제외 · 엔티티
 *   ② PPTX — `sldIdLst` 순서 · 번호 순 대체 · 빈 슬라이드도 번호를 먹는다
 *   ③ XLSX — 공유 문자열(후리가나 제외) · 인라인 · 숫자 · 불리언 · 열 건너뜀 · 시트 둘
 *   ④ 글 형식 — 그대로 · CP949 · BOM · UTF-16 · JSON
 *   ⑤ 거부 — 내용이 확장자와 다름 · 암호 · 깨짐 · 빈 파일 · 지원 안 하는 형식
 *   ⑥ 길면 잘라 꼬리표
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { crc32 } from 'node:zlib'

import { createZipWriter } from '../export/zip.ts'
import {
  CHAT_FILE_FORMATS,
  CHAT_FILE_TEXT_MAX,
  TRUNCATION_MARKER_PATTERN,
  chatFileFormatOf,
  extractChatFile,
  type ChatFileExtract,
} from './file-extract.ts'

const enc = new TextEncoder()

function zipOf(files: readonly [string, string][]): Uint8Array {
  const zip = createZipWriter()
  const parts: Uint8Array[] = []
  for (const [path, text] of files) parts.push(...zip.add(path, text))
  parts.push(zip.finish())
  return Buffer.concat(parts)
}

/** 손으로 만든 ZIP — 플래그를 마음대로(암호 표시). */
function rawZip(name: string, data: Uint8Array, flags: number): Uint8Array {
  const nameBytes = Buffer.from(name)
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt16LE(20, 4)
  local.writeUInt16LE(flags, 6)
  local.writeUInt32LE(crc32(data) >>> 0, 14)
  local.writeUInt32LE(data.byteLength, 18)
  local.writeUInt32LE(data.byteLength, 22)
  local.writeUInt16LE(nameBytes.byteLength, 26)
  const central = Buffer.alloc(46)
  central.writeUInt32LE(0x02014b50, 0)
  central.writeUInt16LE(20, 4)
  central.writeUInt16LE(20, 6)
  central.writeUInt16LE(flags, 8)
  central.writeUInt32LE(crc32(data) >>> 0, 16)
  central.writeUInt32LE(data.byteLength, 20)
  central.writeUInt32LE(data.byteLength, 24)
  central.writeUInt16LE(nameBytes.byteLength, 28)
  const centralBytes = Buffer.concat([central, nameBytes])
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(1, 8)
  end.writeUInt16LE(1, 10)
  end.writeUInt32LE(centralBytes.byteLength, 12)
  end.writeUInt32LE(30 + nameBytes.byteLength + data.byteLength, 16)
  return Buffer.concat([local, nameBytes, Buffer.from(data), centralBytes, end])
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const docx = (body: string) => zipOf([['word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`]])
const wp = (...runs: string[]) => `<w:p>${runs.join('')}</w:p>`
const wt = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`

const okText = (result: ChatFileExtract): string => {
  assert.ok(result.ok, result.ok ? '' : `실패: ${result.reason}`)
  return result.text
}
const reasonOf = (result: ChatFileExtract): string => (result.ok ? 'ok' : result.reason)

test('★ ① DOCX — 문단 · 탭 · 줄바꿈 · 지운 글과 필드 코드 제외 · 엔티티', () => {
  const body = [
    wp(wt('안녕 &amp; 반가워 &lt;b&gt;')),
    wp('<w:pPr><w:tabs><w:tab w:val="left" w:pos="720"/></w:tabs></w:pPr>', wt('A'), '<w:r><w:tab/></w:r>', wt('B')),
    wp(wt('윗줄'), '<w:r><w:br/></w:r>', wt('아랫줄')),
    wp(wt('남은 글'), '<w:del><w:r><w:delText>지운 글</w:delText></w:r></w:del>', '<w:r><w:instrText> PAGE </w:instrText></w:r>'),
    wp(), // 빈 문단은 사라진다
    wp(),
    wp(wt('끝')),
  ].join('')
  const result = extractChatFile('보고서.DOCX', docx(body))
  assert.equal(okText(result), '안녕 & 반가워 <b>\nA\tB\n윗줄\n아랫줄\n남은 글\n\n끝')
  assert.ok(result.ok && result.format === 'docx' && !result.truncated)
})

test('★ ① DOCX — 표는 행마다 한 줄(셀은 탭 · 셀 안 문단은 공백) · 중첩 표는 셀로 편다', () => {
  const cell = (...paras: string[]) => `<w:tc>${paras.join('')}</w:tc>`
  const row = (...cells: string[]) => `<w:tr>${cells.join('')}</w:tr>`
  const nested = `<w:tbl>${row(cell(wp(wt('속1')), wp(wt('속2'))))}</w:tbl>`
  const body = [
    wp(wt('표 앞')),
    `<w:tbl>${row(cell(wp(wt('이름'))), cell(wp(wt('값'))))}${row(cell(wp(wt('가')), wp(wt('나'))), cell(nested, wp(wt('다'))))}</w:tbl>`,
    wp(wt('표 뒤')),
  ].join('')
  assert.equal(okText(extractChatFile('t.docx', docx(body))), '표 앞\n이름\t값\n가 나\t속1 속2 다\n표 뒤')
})

test('★ ② PPTX — 슬라이드 순서는 sldIdLst 를 따른다 · 빈 슬라이드도 번호를 먹는다 · 표', () => {
  const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
  const slide = (inner: string) => `<p:sld ${A}><p:cSld><p:spTree>${inner}</p:spTree></p:cSld></p:sld>`
  const para = (t: string) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`
  const shape = (...ps: string[]) => `<p:sp><p:txBody>${ps.join('')}</p:txBody></p:sp>`
  const table = `<a:tbl><a:tr><a:tc><a:txBody>${para('열1')}</a:txBody></a:tc><a:tc><a:txBody>${para('열')}${para('2')}</a:txBody></a:tc></a:tr></a:tbl>`
  const presentation = `<p:presentation ${A}><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId4"/><p:sldId id="258" r:id="rId1"/></p:sldIdLst></p:presentation>`
  const rels = `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
    <Relationship Id="rId1" Type="x" Target="slides/slide1.xml"/>
    <Relationship Id="rId2" Type="x" Target="/ppt/slides/slide2.xml"/>
    <Relationship Id="rId4" Type="x" Target="slides/slide4.xml"/></Relationships>`
  const bytes = zipOf([
    ['ppt/presentation.xml', presentation],
    ['ppt/_rels/presentation.xml.rels', rels],
    ['ppt/slides/slide1.xml', slide(shape(para('첫 슬라이드')))],
    ['ppt/slides/slide2.xml', slide(shape(para('제목'), `<a:p><a:r><a:t>줄1</a:t></a:r><a:br/><a:r><a:t>줄2</a:t></a:r></a:p>`) + table)],
    ['ppt/slides/slide4.xml', slide(shape())],
    ['ppt/notesSlides/notesSlide1.xml', slide(shape(para('노트는 안 읽는다')))],
  ])
  assert.equal(okText(extractChatFile('발표.pptx', bytes)), '[슬라이드 1]\n제목\n줄1\n줄2\n열1\t열 2\n\n[슬라이드 3]\n첫 슬라이드')
})

test('★ ② PPTX — rels 가 없으면 slideN 번호 순(숫자로 — 10 은 2 뒤)', () => {
  const slide = (t: string) => `<p:sld><p:cSld><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:cSld></p:sld>`
  const bytes = zipOf([
    ['ppt/presentation.xml', '<p:presentation><p:sldIdLst><p:sldId id="1" r:id="rId9"/></p:sldIdLst></p:presentation>'],
    ['ppt/slides/slide10.xml', slide('열번째')],
    ['ppt/slides/slide2.xml', slide('두번째')],
  ])
  assert.equal(okText(extractChatFile('x.pptx', bytes)), '[슬라이드 1]\n두번째\n\n[슬라이드 2]\n열번째')
})

test('★ ③ XLSX — 공유 문자열(후리가나 제외) · 인라인 · 숫자 · 불리언 · 열 건너뜀 · 시트 순서 · 탭 치환', () => {
  const workbook = `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>
    <sheet name="둘째" sheetId="2" r:id="rId2"/><sheet name="첫째" sheetId="1" r:id="rId1"/><sheet name="빈 시트" sheetId="3" r:id="rId3"/></sheets></workbook>`
  const rels = `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/><Relationship Id="rId3" Target="worksheets/sheet3.xml"/></Relationships>`
  const strings = `<sst><si><t>이름</t></si><si><r><t>가</t></r><r><t>나</t></r><rPh sb="0" eb="1"><t>ガ</t></rPh></si><si><t>a&amp;b</t></si></sst>`
  const sheet1 = `<worksheet><sheetData>
    <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>
    <row r="2"><c r="A2"><v>3.5</v></c><c r="C2" t="b"><v>1</v></c><c r="D2" t="inlineStr"><is><t>인라인</t><rPh><t>ふ</t></rPh></is></c></row>
    <row r="3"><c r="A3"/><c r="B3" t="s"><v>99</v></c></row>
    <row r="4"><c r="C4" t="b"><v>0</v></c><c r="E4" t="e"><v>#N/A</v></c><c r="F4" t="str"><v>탭&#9;줄&#10;바꿈</v></c></row>
    <row r="5"><c t="s"><v>2</v></c><c><v>7</v></c></row></sheetData></worksheet>`
  const sheet2 = `<worksheet><sheetData><row r="1"><c r="B1"><v>42</v></c></row></sheetData></worksheet>`
  const bytes = zipOf([
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', rels],
    ['xl/sharedStrings.xml', strings],
    ['xl/worksheets/sheet1.xml', sheet1],
    ['xl/worksheets/sheet2.xml', sheet2],
    ['xl/worksheets/sheet3.xml', '<worksheet><sheetData/></worksheet>'],
  ])
  const expected = ['[시트: 둘째]', '\t42', '', '[시트: 첫째]', '이름\t가나', '3.5\t\tTRUE\t인라인', '\t\tFALSE\t\t#N/A\t탭 줄 바꿈', 'a&b\t7'].join('\n')
  assert.equal(okText(extractChatFile('표.xlsx', bytes)), expected)
})

test('★ ③ XLSX — 관계가 없으면 sheetN 번호 순 · 이름은 Sheet{N}', () => {
  const sheet = (v: string) => `<worksheet><sheetData><row><c><v>${v}</v></c></row></sheetData></worksheet>`
  const bytes = zipOf([
    ['xl/workbook.xml', '<workbook/>'],
    ['xl/worksheets/sheet10.xml', sheet('10')],
    ['xl/worksheets/sheet2.xml', sheet('2')],
  ])
  assert.equal(okText(extractChatFile('x.xlsx', bytes)), '[시트: Sheet2]\n2\n\n[시트: Sheet10]\n10')
})

test('★ ④ 글 형식 — CSV 그대로 · CP949 CSV · UTF-8 BOM · UTF-16LE BOM · UTF-16BE BOM', () => {
  const csv = extractChatFile('a.csv', enc.encode('이름,값\r\n가,1\r\n\r\n\r\n\r\n나,2  \r\n'))
  assert.equal(okText(csv), '이름,값\n가,1\n\n나,2')
  assert.ok(csv.ok && csv.format === 'csv')

  const cp949 = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb, 0x2c, 0x31, 0x0a, 0x78]) // "한글,1\nx"
  assert.equal(okText(extractChatFile('엑셀.CSV', cp949)), '한글,1\nx')

  assert.equal(okText(extractChatFile('b.txt', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('가나다')]))), '가나다')
  assert.equal(okText(extractChatFile('c.tsv', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('가\t나\n다', 'utf16le')]))), '가\t나\n다')
  const be = Buffer.from('가나', 'utf16le').swap16()
  assert.equal(okText(extractChatFile('d.log', Buffer.concat([Buffer.from([0xfe, 0xff]), be]))), '가나')
})

test('★ ④ 제어 문자는 지우되 탭과 줄바꿈은 둔다', () => {
  assert.equal(okText(extractChatFile('x.txt', enc.encode('a\u0007b\tc\u000Bd\ne'))), 'ab\tcd\ne')
})

test('★ ④ JSON — 그대로 통과 · JSON 처럼 안 생기면 content_mismatch', () => {
  const json = '{"a":  1,\n "b": [1, 2]}'
  const result = extractChatFile('d.json', enc.encode(json))
  assert.equal(okText(result), json)
  assert.ok(result.ok && result.format === 'json')
  assert.equal(okText(extractChatFile('d.json', enc.encode('\n  [1]'))), '[1]')
  assert.equal(reasonOf(extractChatFile('d.json', enc.encode('<html>아님</html>'))), 'content_mismatch')
})

test('★ ⑤ 내용이 확장자와 다르면 content_mismatch', () => {
  assert.equal(reasonOf(extractChatFile('가짜.docx', enc.encode('그냥 글'))), 'content_mismatch')
  assert.equal(reasonOf(extractChatFile('가짜.docx', zipOf([['xl/workbook.xml', '<workbook/>']]))), 'content_mismatch')
  assert.equal(reasonOf(extractChatFile('아무거나.xlsx', zipOf([['a.txt', 'x']]))), 'content_mismatch')
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  assert.equal(reasonOf(extractChatFile('그림.csv', png)), 'content_mismatch')
  assert.equal(reasonOf(extractChatFile('x.txt', enc.encode('%PDF-1.7 ...'))), 'content_mismatch')
  assert.equal(reasonOf(extractChatFile('x.md', zipOf([['a', 'b']]))), 'content_mismatch')
  assert.equal(reasonOf(extractChatFile('x.txt', Buffer.from([0x61, 0x00, 0x62, 0x00, 0x00]))), 'content_mismatch')
})

test('★ ⑤ 암호 — CFB 머리말 · 암호 표시가 있는 ZIP 항목', () => {
  const cfb = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(100)])
  assert.equal(reasonOf(extractChatFile('잠김.docx', cfb)), 'encrypted')
  assert.equal(reasonOf(extractChatFile('잠김.xlsx', cfb)), 'encrypted')
  const locked = rawZip('word/document.xml', enc.encode('<w:document/>'), 1)
  assert.equal(reasonOf(extractChatFile('잠김.docx', locked)), 'encrypted')
})

test('★ ⑤ 깨짐 — 잘린 ZIP · 깨진 주 부품 XML', () => {
  const good = docx(wp(wt('멀쩡')))
  assert.equal(okText(extractChatFile('a.docx', good)), '멀쩡')
  assert.equal(reasonOf(extractChatFile('a.docx', good.subarray(0, good.length - 30))), 'corrupt')
  assert.equal(reasonOf(extractChatFile('a.docx', Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]))), 'corrupt')
  const broken = zipOf([['word/document.xml', '<w:document><w:body><w:p><w:r><w:t>끊김</w:t></w:r></w:p><w:p']])
  assert.equal(reasonOf(extractChatFile('a.docx', broken)), 'corrupt')
  const brokenSlide = zipOf([['ppt/presentation.xml', '<p/>'], ['ppt/slides/slide1.xml', '<p:sld><a:p']])
  assert.equal(reasonOf(extractChatFile('a.pptx', brokenSlide)), 'corrupt')
})

test('★ ⑤ 읽을 글이 없으면 empty', () => {
  assert.equal(reasonOf(extractChatFile('a.docx', docx(wp()))), 'empty')
  assert.equal(reasonOf(extractChatFile('a.txt', enc.encode('  \r\n\t \n  '))), 'empty')
  assert.equal(reasonOf(extractChatFile('a.txt', new Uint8Array(0))), 'empty')
  assert.equal(reasonOf(extractChatFile('a.xlsx', zipOf([['xl/workbook.xml', '<workbook/>']]))), 'empty')
})

test('★ ⑤ 지원하지 않는 확장자 · 옛 오피스 형식', () => {
  for (const name of ['a.pdf', 'a.png', 'a.zip', 'a.xlsm', 'noext', 'a.', '.docx.exe']) {
    assert.equal(reasonOf(extractChatFile(name, enc.encode('x'))), 'unsupported_type', name)
  }
  for (const name of ['a.doc', 'a.XLS', 'a.ppt']) assert.equal(reasonOf(extractChatFile(name, enc.encode('x'))), 'legacy_office', name)
  assert.equal(chatFileFormatOf('a.TAB'), 'tsv')
  assert.equal(chatFileFormatOf('a.b.md'), 'markdown')
  assert.equal(chatFileFormatOf('constructor'), null)
  assert.equal(chatFileFormatOf('a.constructor'), null)
  assert.ok(CHAT_FILE_FORMATS.includes('xlsx'))
})

test('★ ⑥ 길면 앞부분만 두고 꼬리표 — maxChars 이내 · 줄 끝에서 자른다', () => {
  const lines = Array.from({ length: 500 }, (_, i) => `line ${i + 1}`)
  const result = extractChatFile('a.txt', enc.encode(lines.join('\n')), { maxChars: 300 })
  assert.ok(result.ok && result.truncated)
  assert.ok(result.text.length <= 300, String(result.text.length))
  assert.match(result.text, TRUNCATION_MARKER_PATTERN)
  const head = result.text.replace(TRUNCATION_MARKER_PATTERN, '')
  for (const line of head.split('\n')) assert.match(line, /^line \d+$/)
  assert.match(result.text, new RegExp(`앞 ${head.length.toLocaleString('en-US')}자까지만`))
  // 안 길면 그대로
  const short = extractChatFile('a.txt', enc.encode('짧다'), { maxChars: 300 })
  assert.ok(short.ok && !short.truncated && short.text === '짧다')
})

test('★ ⑥ 서로게이트 쌍을 쪼개지 않는다 · 기본 상한', () => {
  const emoji = '\u{1F600}'.repeat(400) // 줄바꿈이 없다
  for (let max = 200; max < 212; max += 1) {
    const result = extractChatFile('a.txt', enc.encode(emoji), { maxChars: max })
    assert.ok(result.ok && result.truncated && result.text.length <= max)
    const head = result.text.replace(TRUNCATION_MARKER_PATTERN, '')
    assert.ok(!/[\ud800-\udbff]$/.test(head) && /^(\u{1F600})+$/u.test(head))
  }
  const big = extractChatFile('a.txt', enc.encode('가'.repeat(CHAT_FILE_TEXT_MAX + 5000)))
  assert.ok(big.ok && big.truncated && big.text.length <= CHAT_FILE_TEXT_MAX)
})

test('★ ⑥ OOXML 도 길면 잘린다 — 만들기를 일찍 멈춘다', () => {
  const body = Array.from({ length: 3000 }, (_, i) => wp(wt(`문단 ${i + 1} ${'가'.repeat(40)}`))).join('')
  const result = extractChatFile('a.docx', docx(body), { maxChars: 1000 })
  assert.ok(result.ok && result.truncated && result.text.length <= 1000)
  assert.match(result.text, TRUNCATION_MARKER_PATTERN)
})
