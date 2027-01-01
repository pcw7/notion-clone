/**
 * Word 문서 → 본문 — WD-1 (F-09-12 · [보강 WD-1] · DB 없음)
 *
 *   ① 옮기는 것 — 제목 · 문단 · 꾸밈 · 목록 · 표 · 링크 · 그림 · 각주
 *   ② 옮기지 않는 것은 센다
 *   ③ 안전 — 폭탄 · DOCTYPE · UTF-16 · 바깥 그림 · `../` · 깊은 중첩
 *   ④ 거부
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { createZipWriter } from '../export/zip.ts'
import type { EditorBlock } from '../editor/document.ts'
import { cell, docxBytes, listed, picture, row, styled, wp, wr, type DocxFixture } from '../testing/docx-fixtures.ts'
import { docxBudget, docxToDoc, MAX_DOCX_XML_BYTES, partPath } from './docx.ts'
import type { ImportedDoc } from './doc-build.ts'

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d])
const budget = () => docxBudget(100 * 1024 * 1024)

const asked: string[] = []
function convert(bytes: Uint8Array): ImportedDoc {
  asked.length = 0
  const made = docxToDoc(bytes, budget(), (_, path) => (asked.push(path), 'file-1'))
  assert.ok(made.ok, JSON.stringify(made))
  return made.doc
}
const docOf = (fixture: DocxFixture) => convert(docxBytes(fixture))
const refused = (bytes: Uint8Array, b = budget()) => {
  const made = docxToDoc(bytes, b, () => null)
  return made.ok ? 'ok' : made.reason
}
const text = (b: EditorBlock) => (b.title ?? []).map((r) => r.plain_text).join('')
const shape = (blocks: readonly EditorBlock[]): unknown[] =>
  blocks.map((b) => (b.children?.length ? [b.type, text(b), shape(b.children)] : [b.type, text(b)]))
const marks = (b: EditorBlock) =>
  (b.title ?? []).map((r) => [r.plain_text, Object.entries(r.annotations).filter(([, on]) => on === true).map(([k]) => k).join('+'), r.href])

test('① "제목" 스타일은 페이지 제목 · 제목 1 ~ 3(더 깊으면 3) · 문단 스타일의 굵게는 옮기지 않는다', () => {
  const doc = docOf({ body: styled('Title', '회의록') + styled('1', '하나') + styled('2', '둘') + styled('3', '셋') + styled('5', '다섯') + wp(wr('본문')) })
  assert.equal(doc.title, '회의록')
  assert.deepEqual(shape(doc.doc.blocks), [['heading_1', '하나'], ['heading_2', '둘'], ['heading_3', '셋'], ['heading_3', '다섯'], ['paragraph', '본문']])
  assert.deepEqual(marks(doc.doc.blocks[0]!), [['하나', '', null]])
})

test('① "제목" 이 없으면 HI-1 의 규칙 — 첫 블록인 하나뿐인 제목 1, 그것도 없으면 null(파일 이름)', () => {
  const one = docOf({ body: styled('1', '유일') + styled('2', '아래') })
  assert.equal(one.title, '유일')
  assert.deepEqual(shape(one.doc.blocks), [['heading_1', '아래']])
  assert.equal(docOf({ body: styled('1', '하나') + styled('1', '둘') }).title, null)
  assert.equal(docOf({ body: wp(wr('글')) }).title, null)
})

test('① 꾸밈 · 글자 스타일 · 끔(val=0) · 글의 꺾쇠는 글이다', () => {
  const doc = docOf({
    body: wp(
      wr('굵', '<w:b/>') + wr('기', '<w:i/>') + wr('밑', '<w:u w:val="single"/>') + wr('취', '<w:strike/>') + wr('끔', '<w:b w:val="0"/>') +
        wr('<script>alert(1)</script> & "q"') + wr('숨김', '<w:vanish/>') + '<w:r><w:t>a</w:t><w:br/><w:t>b</w:t></w:r>',
    ),
  })
  const [p] = doc.doc.blocks
  assert.deepEqual(marks(p!), [['굵', 'bold', null], ['기', 'italic', null], ['밑', 'underline', null], ['취', 'strikethrough', null], ['끔<script>alert(1)</script> & "q"a\nb', '', null]])
})

test('① 목록 — 글머리 · 번호 · 수준 · 끊겨도 이어 센다 · 시작 값', () => {
  const doc = docOf({
    body: listed(1, 0, '가') + listed(1, 1, '나') + listed(1, 2, '다') + listed(1, 0, '라') + listed(2, 0, '일') + listed(2, 1, '로') + wp('') +
      listed(2, 0, '이') + wp(wr('사이')) + listed(2, 0, '삼') + wp(wr('또')) + listed(3, 0, '다섯'),
  })
  assert.deepEqual(shape(doc.doc.blocks), [
    ['bulleted_list_item', '가', [['bulleted_list_item', '나', [['bulleted_list_item', '다']]]]],
    ['bulleted_list_item', '라'],
    ['numbered_list_item', '일', [['numbered_list_item', '로']]],
    ['numbered_list_item', '이'],
    ['paragraph', '사이'],
    ['numbered_list_item', '삼'],
    ['paragraph', '또'],
    ['numbered_list_item', '다섯'],
  ])
  assert.equal(doc.doc.blocks[5]!.properties?.list_start_index, 3)
  assert.equal(doc.doc.blocks[7]!.properties?.list_start_index, 5)
})

test('① 표 — 머리 행 · 가로 · 세로로 합친 칸은 펼친다 · 칸 안의 목록은 줄', () => {
  const doc = docOf({
    body: `<w:tbl>${row(cell(wp(wr('머리')), '<w:gridSpan w:val="2"/>') + cell(wp(wr('셋'))), '<w:tblHeader/>')}${row(
      cell(wp(wr('세로')), '<w:vMerge w:val="restart"/>') + cell(listed(1, 0, '점')) + cell(wp(wr('c'))),
    )}${row(cell(wp(''), '<w:vMerge/>') + cell(wp(wr('e'))) + cell(wp(wr('f'))))}</w:tbl>`,
  })
  const [table] = doc.doc.blocks
  assert.equal(table!.type, 'table')
  assert.equal(table!.properties?.has_column_header, true)
  const cells = table!.children!.map((r) => (r.properties!.cells as { plain_text: string }[][]).map((c) => c.map((x) => x.plain_text).join('')))
  assert.deepEqual(cells, [['머리', '', '셋'], ['세로', '점', 'c'], ['', 'e', 'f']])
})

test('① 링크 — 바깥 주소 · 주소 검사 · 문서 안의 자리 · fldSimple · 필드 코드', () => {
  const doc = docOf({
    body: wp(
      `<w:hyperlink r:id="a">${wr('안전')}</w:hyperlink><w:hyperlink r:id="b">${wr('위험')}</w:hyperlink><w:hyperlink w:anchor="x">${wr('안쪽')}</w:hyperlink>` +
        `<w:fldSimple w:instr=' HYPERLINK "https://example.org/" '>${wr('필드')}</w:fldSimple>` +
        `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> HYPERLINK "https://x.test/" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${wr('코드')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`,
    ),
    rels: [{ id: 'a', target: 'https://example.com/', external: true }, { id: 'b', target: 'javascript:alert(1)', external: true }],
  })
  assert.deepEqual(marks(doc.doc.blocks[0]!), [['안전', '', 'https://example.com/'], ['위험안쪽', '', null], ['필드', '', 'https://example.org/'], ['코드', '', 'https://x.test/']])
  assert.equal(doc.losses.links, 1)
})

test('① 필드 — 링크가 아닌 필드는 보이던 글만 · 여러 문단에 걸친 링크는 첫 문단까지 · 겹친 필드', () => {
  const mark = (kind: string) => `<w:r><w:fldChar w:fldCharType="${kind}"/></w:r>`
  const code = (text: string) => `<w:r><w:instrText>${text}</w:instrText></w:r>`
  const doc = docOf({
    body:
      wp(`${wr('쪽 ')}${mark('begin')}${code(' PAGE ')}${mark('separate')}${wr('7')}${mark('end')}`) +
      // 코드가 두 조각으로 나뉘고, 결과 안에 다른 필드가 든다
      wp(`${mark('begin')}${code(' HYPER')}${code('LINK "https://x.test/" ')}${mark('separate')}${wr('앞')}${mark('begin')}${code(' PAGEREF a ')}${mark('separate')}${wr('3')}${mark('end')}`) +
      wp(`${wr('뒤')}${mark('end')}${wr(' 끝')}`),
  })
  assert.deepEqual(doc.doc.blocks.map(marks), [[['쪽 7', '', null]], [['앞3', '', 'https://x.test/']], [['뒤 끝', '', null]]])
  assert.equal(doc.losses.links, 0)
})

test('① 후리가나는 본문 글자만 · Word 가 지은 목차는 버린다', () => {
  const doc = docOf({
    body:
      styled('toc', '1장 머리말 3') +
      wp(`<w:r><w:ruby><w:rt>${wr('とうきょう')}</w:rt><w:rubyBase>${wr('東京')}</w:rubyBase></w:ruby></w:r>`),
  })
  assert.deepEqual(doc.doc.blocks.map(marks), [[['東京', '', null]]])
})

test('① 그림 — 문서 안의 것은 올릴 파일 · 같은 그림은 한 번만', () => {
  const doc = docOf({
    body: wp(picture('i')) + wp(picture('i')) + wp('<w:r><w:pict><v:shape><v:imagedata r:id="i"/></v:shape></w:pict></w:r>'),
    rels: [{ id: 'i', target: 'media/image1.png' }],
    parts: [['word/media/image1.png', PNG]],
  })
  assert.deepEqual(doc.doc.blocks.map((b) => [b.type, (b.properties?.source as { file_id: string }).file_id]), [['image', 'file-1'], ['image', 'file-1'], ['image', 'file-1']])
  assert.deepEqual(asked, ['word/media/image1.png'])
  assert.equal(doc.losses.images, 0)
})

test('① 각주 · 미주 — 본문의 번호와 끝의 번호 목록', () => {
  const doc = docOf({
    body: wp(wr('가') + '<w:r><w:footnoteReference w:id="1"/></w:r>' + wr('나') + '<w:r><w:endnoteReference w:id="1"/></w:r>'),
    footnotes: [[1, wp(wr('첫 각주'))]],
    endnotes: [[1, wp(wr('미주'))]],
  })
  assert.deepEqual(shape(doc.doc.blocks), [['paragraph', '가[1]나[2]'], ['divider', ''], ['numbered_list_item', '첫 각주'], ['numbered_list_item', '미주']])
})

test('① strict 이름 공간 · 접두어가 달라도 URI 로 읽는다', () => {
  const document = '<?xml version="1.0"?><x:document xmlns:x="http://purl.oclc.org/ooxml/wordprocessingml/main"><x:body><x:p><x:r><x:t>엄격</x:t></x:r></x:p></x:body></x:document>'
  assert.deepEqual(shape(docOf({ body: '', parts: [['word/document.xml', document]] }).doc.blocks), [['paragraph', '엄격']])
})

test('② 옮기지 않는 것 — 주석 · 변경 내역(지운 글은 빠지고 넣은 글은 남는다) · 머리글 · 바닥글 · 글상자 · 도형 · 수식', () => {
  const header = (inside: string) => `<?xml version="1.0"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${inside}</w:hdr>`
  const doc = docOf({
    body: wp(
      wr('남') + '<w:del><w:r><w:delText>지운</w:delText></w:r></w:del>' + `<w:ins>${wr('넣은')}</w:ins>` + '<w:r><w:commentReference w:id="0"/></w:r>' +
        '<m:oMath><m:r><m:t>x</m:t></m:r></m:oMath>' +
        `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wps:txbx><w:txbxContent>${wp(wr('상자'))}</w:txbxContent></wps:txbx></w:drawing></mc:Choice>` +
        '<mc:Fallback><w:pict><v:textbox/></w:pict></mc:Fallback></mc:AlternateContent></w:r><w:r><w:drawing><wp:inline/></w:drawing></w:r>',
    ),
    parts: [['word/header1.xml', header(wp(wr('머리')))], ['word/footer1.xml', header(wp(''))]],
  })
  assert.deepEqual(shape(doc.doc.blocks), [['paragraph', '남넣은']])
  assert.deepEqual(doc.losses, { html: 0, images: 0, links: 0, formatting: 0, comments: 1, revisions: 2, equations: 1, textboxes: 1, shapes: 1, headers: 1 })
})

test('③ 바깥을 가리키는 그림 — 로컬 경로 · file: · http · r:link 는 읽지도 받지도 않는다', () => {
  const doc = docOf({
    body: wp(picture('a')) + wp(picture('b')) + wp(picture('c', 'link')) + wp(wr('글')),
    rels: [
      { id: 'a', target: 'C:\\Windows\\win.ini', external: true },
      { id: 'b', target: 'file:///etc/passwd', external: true },
      { id: 'c', target: 'http://127.0.0.1/x.png', external: true },
    ],
  })
  assert.deepEqual(shape(doc.doc.blocks), [['paragraph', '글']])
  assert.equal(doc.losses.images, 3)
  assert.deepEqual(asked, [])
})

test('③ 관계의 `../` 는 ZIP 안에서만 찾는다', () => {
  assert.equal(partPath('../../../etc/passwd'), 'etc/passwd')
  assert.equal(partPath('/word/media/a.png'), 'word/media/a.png')
  assert.equal(partPath('%2e%2e/%2e%2e/x'), 'x')
  const doc = docOf({ body: wp(picture('a')) + wp(picture('b')), rels: [{ id: 'a', target: '../../secret.png' }, { id: 'b', target: 'media/없음.png' }] })
  assert.equal(doc.losses.images, 2)
  assert.deepEqual(asked, [])
})

test('③ DOCTYPE · ENTITY 는 해석 전에 거부 — 어느 부품이든 · UTF-16 으로 비켜 가지 못한다', () => {
  const bomb = '<?xml version="1.0"?><!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]>'
  const document = `${bomb}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body/></w:document>`
  assert.equal(refused(docxBytes({ body: '', parts: [['word/document.xml', document]] })), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '', parts: [['word/styles.xml', '<!doctype x SYSTEM "http://example.com/x.dtd"><x/>']] })), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '', parts: [['word/numbering.xml', '<!ENTITY a "b"><x/>']] })), 'invalid_docx')
  const utf16 = Buffer.from(document, 'utf16le')
  for (const bytes of [utf16, Buffer.concat([Buffer.from([0xff, 0xfe]), utf16]), Buffer.from(utf16).swap16()]) {
    assert.equal(refused(docxBytes({ body: '', parts: [['word/document.xml', bytes]] })), 'invalid_docx')
  }
})

test('③ 깨진 XML(짝이 맞지 않음 · 끊김) · 너무 깊은 XML', () => {
  assert.equal(refused(docxBytes({ body: '<w:p>' })), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '</w:p>' })), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '', parts: [['word/document.xml', '<w:document><w:body a="']] })), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '', parts: [['word/document.xml', '<a/><b/>']] })), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '<w:p>'.repeat(1000) + '</w:p>'.repeat(1000) })), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '', parts: [['word/_rels/document.xml.rels', '<Relationships']] })), 'invalid_docx')
})

test('③ 깊은 중첩 — 표 안의 표 · 목록 수준은 상한에서 편다', () => {
  let nested = wp(wr('바닥'))
  for (let i = 0; i < 40; i += 1) nested = `<w:tbl>${row(cell(nested))}</w:tbl>`
  const doc = docOf({ body: nested + listed(1, 99, '깊은 항목') })
  assert.ok(JSON.stringify(doc.doc.blocks).includes('바닥'))
  assert.ok(JSON.stringify(doc.doc.blocks).includes('깊은 항목'))
  const loop = '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="a"><w:basedOn w:val="b"/></w:style><w:style w:type="paragraph" w:styleId="b"><w:basedOn w:val="a"/></w:style></w:styles>'
  assert.deepEqual(shape(docOf({ body: styled('a', '고리'), parts: [['word/styles.xml', loop]] }).doc.blocks), [['paragraph', '고리']])
})

test('③ 폭탄 — 풀린 크기 · XML 의 상한 · 항목 수', () => {
  const big = docxBytes({ body: wp(wr('x'.repeat(2000))) })
  assert.equal(refused(big, docxBudget(1000)), 'docx_too_large')
  assert.equal(refused(big, { bytes: 1e9, xml: 500 }), 'docx_too_large')
  assert.equal(refused(docxBytes({ body: wp(wr('x'.repeat(MAX_DOCX_XML_BYTES))) })), 'docx_too_large')
  const many = Array.from({ length: 2100 }, (_, i) => [`word/media/${i}.png`, 'x'] as const)
  assert.equal(refused(docxBytes({ body: '', parts: many })), 'docx_too_large')
  // 몫은 파일을 넘어 함께 쓴다
  const shared = docxBudget(100 * 1024 * 1024)
  const before = shared.xml
  assert.equal(refused(big, shared), 'ok')
  assert.ok(shared.xml < before && shared.bytes < 100 * 1024 * 1024)
})

test('④ 거부 — ZIP 이 아니다 · document.xml 이 없는 ZIP · OLE(암호 · 옛 .doc)', () => {
  assert.equal(refused(new TextEncoder().encode('그냥 글')), 'invalid_docx')
  const zip = createZipWriter()
  assert.equal(refused(Buffer.concat([...zip.add('a.txt', 'a'), zip.finish()])), 'invalid_docx')
  assert.equal(refused(docxBytes({ body: '', parts: [['word/document.xml', null]] })), 'invalid_docx')
  assert.equal(refused(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0])), 'docx_protected')
})
