/**
 * HTML → 본문 — HI-1 (F-09-12 · 순수)
 *
 * 옮기는 것마다 · 공백 · 잘못 짠 HTML · 제목의 차례 · 노션 · Google Docs 의 꼴 · 위험한 주소 · 병적인 입력 · 우리 HTML 내보내기와의 왕복.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULT_ANNOTATIONS, equationRun, mentionTarget, toPlainText, MAX_RICH_TEXT_RUNS, type RichTextRun } from '../contracts/rich-text.ts'
import { validateDoc, type EditorBlock } from '../editor/document.ts'
import { pageToHtml } from '../export/html.ts'
import type { MarkdownLinks } from '../export/markdown.ts'
import type { ImportLinks } from './doc-build.ts'
import { htmlToDoc, isTableDocument } from './html.ts'

/** 블록의 모양 — 타입 · 글자 · (있으면) 속성 · 모습 · 자식. */
const shape = (blocks: readonly EditorBlock[]): unknown[] =>
  blocks.map((b) => {
    const out: unknown[] = [b.type, toPlainText(b.title ?? [])]
    const properties = { ...(b.properties ?? {}) } as Record<string, unknown>
    if (Array.isArray(properties.cells)) properties.cells = (properties.cells as RichTextRun[][]).map(toPlainText)
    if (Object.keys(properties).length > 0) out.push(properties)
    if (b.format !== undefined && Object.keys(b.format).length > 0) out.push({ format: b.format })
    if (b.children?.length) out.push(shape(b.children))
    return out
  })

const convert = (html: string, links: ImportLinks | null = null) => {
  const result = htmlToDoc(html, links)
  assert.deepEqual(validateDoc(result.doc), [], '만든 문서는 검증을 지난다')
  return result
}
const shapes = (html: string) => shape(convert(html).doc.blocks)
const noLoss = { html: 0, images: 0, links: 0, formatting: 0 }

/** 글자 조각의 꾸밈 — 기본과 다른 것만. */
const marked = (runs: readonly RichTextRun[] | undefined) =>
  (runs ?? []).map((r) => [
    r.plain_text,
    ...Object.entries(r.annotations).filter(([k, v]) => DEFAULT_ANNOTATIONS[k as keyof typeof DEFAULT_ANNOTATIONS] !== v).map(([k, v]) => (v === true ? k : `${k}:${v}`)),
    ...(r.text?.link ? [r.text.link.url] : []),
  ])

test('제목 1~6 · 문단 · 구분선 · 상자는 투명하다', () => {
  assert.deepEqual(
    shapes('<h1>가</h1><h1>나</h1><h2>다</h2><h3>라</h3><h4>마</h4><h6>바</h6><hr><div><section><center>맨 글자<p>문단</p>뒤</center></section></div>'),
    [
      ['heading_1', '가'], ['heading_1', '나'], ['heading_2', '다'], ['heading_3', '라'], ['heading_3', '마'], ['heading_3', '바'], ['divider', ''],
      ['paragraph', '맨 글자'], ['paragraph', '문단'], ['paragraph', '뒤'],
    ],
  )
})

test('목록 — 중첩 · 시작 번호 · 모양 · 잘못 놓인 안쪽 목록', () => {
  assert.deepEqual(
    shapes('<ul>\n <li>가\n <ul><li>나</li></ul>\n </li>\n <li><p>다</p><p>라</p></li>\n</ul><ol start="3" type="a"><li>마<ol type="i"><li>바</li></ol></li><li>사</li></ol>'),
    [
      ['bulleted_list_item', '가', [['bulleted_list_item', '나']]],
      ['bulleted_list_item', '다', [['paragraph', '라']]],
      ['numbered_list_item', '마', { list_start_index: 3, list_format: 'letters' }, [['numbered_list_item', '바']]],
      ['numbered_list_item', '사'],
    ],
  )
  // `type` 이 없는 안쪽 `ol` 은 숫자다 — 우리의 자동 모양(글자)과 달라 적는다
  assert.deepEqual(shapes('<ol><li>가<ol><li>나</li></ol></li></ol>'), [
    ['numbered_list_item', '가', [['numbered_list_item', '나', { list_format: 'numbers' }]]],
  ])
  assert.deepEqual(shapes('<ul><li>가</li>\n<ul><li>나</li></ul>\n<li>다</li></ul>'), [
    ['bulleted_list_item', '가', [['bulleted_list_item', '나']]],
    ['bulleted_list_item', '다'],
  ])
})

test('할 일 — 체크 상자 · 노션의 to-do-list', () => {
  assert.deepEqual(shapes('<ul><li><input type="checkbox" checked disabled> 했다</li><li><label><input type="checkbox"> 안 했다</label></li></ul>'), [
    ['to_do', '했다', { checked: true }],
    ['to_do', '안 했다', { checked: false }],
  ])
  assert.deepEqual(
    shapes(
      '<ul class="to-do-list"><li><div class="checkbox checkbox-on"></div> <span class="to-do-children-checked">가</span><div class="indented"><p>나</p></div></li>' +
        '<li><div class="checkbox checkbox-off"></div> <span>다</span></li></ul><ul><li><div class="checkbox"><label>부트스트랩</label></div></li></ul>',
    ),
    [
      ['to_do', '가', { checked: true }, [['paragraph', '나']]],
      ['to_do', '다', { checked: false }],
      ['bulleted_list_item', '부트스트랩'],
    ],
  )
})

test('코드 — 공백 그대로 · 언어 · 캡션', () => {
  assert.deepEqual(shapes('<pre><code class="language-js">const a = 1\n  b()\n</code></pre><pre class="code"><code class="language-Plain Text">x  y</code></pre><pre><code class="language-ascii art">z</code></pre>'), [
    ['code', 'const a = 1\n  b()', { language: 'javascript' }],
    ['code', 'x  y'],
    ['code', 'z', { language: 'ascii art' }],
  ])
  const [code, ...rest] = convert('<pre><code>a&lt;b</code></pre>\n<p class="caption">설명</p>').doc.blocks
  assert.equal(rest.length, 0)
  assert.equal(toPlainText(code!.title!), 'a<b')
  assert.equal(toPlainText((code!.properties as { caption: RichTextRun[] }).caption), '설명')
})

test('인용 · 토글 · 토글 제목 · 콜아웃', () => {
  assert.deepEqual(
    shapes(
      '<blockquote><p>인용</p><p>둘째</p></blockquote><blockquote class="large">큰</blockquote>' +
        '<details><summary>토글</summary><p>안</p></details><details><summary><h2>제목</h2></summary><p>속</p></details><aside>💡 주의<ul><li>하나</li></ul></aside>',
    ),
    [
      ['quote', '인용', [['paragraph', '둘째']]],
      ['quote', '큰', { format: { quote_size: 'large' } }],
      ['toggle', '토글', [['paragraph', '안']]],
      ['heading_2', '제목', { is_toggleable: true }, [['paragraph', '속']]],
      ['callout', '주의', { icon: { type: 'emoji', emoji: '💡' } }, [['bulleted_list_item', '하나']]],
    ],
  )
})

test('표 — 머리 행 · 머리 열 · colspan · rowspan · 닫지 않은 표', () => {
  assert.deepEqual(shapes('<table><caption>표</caption><thead><tr><th>가</th><th>나</th></tr></thead><tbody><tr><td>1</td><td><p>2</p><p>3</p></td></tr></tbody></table>'), [
    ['paragraph', '표'],
    ['table', '', { has_column_header: true }, [['table_row', '', { cells: ['가', '나'] }], ['table_row', '', { cells: ['1', '2\n3'] }]]],
  ])
  assert.deepEqual(shapes('<table><tr><th>A<td colspan="2">B<tr><th rowspan="2">C<td>D<tr><td>E<td>F<td>G</table>뒤'), [
    [
      'table', '', { has_row_header: true },
      [
        ['table_row', '', { cells: ['A', 'B', '', ''] }],
        ['table_row', '', { cells: ['C', 'D', '', ''] }],
        ['table_row', '', { cells: ['', 'E', 'F', 'G'] }],
      ],
    ],
    ['paragraph', '뒤'],
  ])
  // 부풀리는 병합은 펼치지 않는다 · 너무 넓고 긴 표는 행마다 문단
  const bomb = convert(`<table>${'<tr><td colspan="1000" rowspan="1000">x</td></tr>'.repeat(1000)}</table>`)
  assert.ok(bomb.doc.blocks.length >= 1)
  assert.equal(bomb.losses.formatting, 1)
})

test('노션의 행 속성 표 — 속성 줄 문단으로 · 표지와 아이콘은 버린다', () => {
  const result = convert(
    '<article><header><img class="page-cover-image" src="https://x.test/c.png"><div class="page-header-icon"><img class="icon" src="https://x.test/i.png"></div>' +
      '<h1 class="page-title">행</h1><p class="page-description"></p><table class="properties"><tbody>' +
      '<tr class="property-row"><th><span class="icon property-icon"><svg><title>아이콘</title></svg></span>태그</th><td><span class="selected-value">a</span><span class="selected-value">b</span></td></tr>' +
      '<tr><th>끝</th><td><div class="checkbox checkbox-on"></div></td></tr><tr><th>날</th><td><time>@January 1, 2027</time></td></tr>' +
      '<tr><th>사람</th><td><span class="user"><img class="icon user-icon" src="x">가나</span></td></tr><tr><th>빈 값</th><td></td></tr><tr><th>수</th><td>3</td></tr>' +
      '</tbody></table></header><div class="page-body"><p>본문</p></div></article>',
  )
  assert.equal(result.title, '행')
  assert.deepEqual(shape(result.doc.blocks), [['paragraph', '태그: a, b\n끝: Yes\n날: January 1, 2027\n사람: 가나\n수: 3'], ['paragraph', '본문']])
  assert.deepEqual(result.losses, noLoss)
})

test('표 문서 — 제목과 표 하나뿐이다', () => {
  const table = '<table class="collection-content"><thead><tr><th>이름</th></tr></thead><tbody><tr><td><a href="x/a.html">a</a><img src="b.png"></td></tr></tbody></table>'
  assert.equal(isTableDocument(`<!doctype html><html><head><title>t</title><style>p{}</style></head><body><article><h1>표</h1>\n${table}\n</article></body></html>`), true)
  assert.equal(isTableDocument(`<header><img class="page-cover-image" src="c"><div class="page-header-icon">📅</div><h1 class="page-title">표</h1><p class="page-description"></p></header><div>${table}</div>`), true)
  assert.equal(isTableDocument(table), true)
  for (const other of [
    `<h1>표</h1><p>설명</p>${table}`,
    `<h1>표</h1>${table}<img src="a.png">`,
    `<h1>표</h1>${table}<hr>`,
    `<h1>표</h1>${table}<iframe></iframe>`,
    `<h1>표</h1>${table}${table}`,
    `<h1>가</h1><h1>나</h1>${table}`,
    `<h1>표</h1><table class="properties"><tr><th>a</th><td>b</td></tr></table>${table}`,
    '<h1>표</h1>',
  ]) assert.equal(isTableDocument(other), false, other.slice(0, 80))
})

test('수식 — 노션의 figure · KaTeX 의 원문 · 우리 내보내기의 꼴', () => {
  const katex = (tex: string) =>
    `<span class="katex"><span class="katex-mathml"><math><semantics><mrow><mi>z</mi></mrow><annotation encoding="application/x-tex">${tex}</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">z</span></span>`
  assert.deepEqual(
    shapes(`<figure class="equation"><style>@import url(x)</style><div class="equation-container"><span class="katex-display">${katex('E=mc^2')}</span></div></figure><pre class="equation">$$\na+b\n$$</pre><span class="katex-display">${katex('q')}</span>`),
    [
      ['equation', '', { expression: 'E=mc^2' }],
      ['equation', '', { expression: 'a+b' }],
      ['equation', '', { expression: 'q' }],
    ],
  )
  const runs = convert(`<p>값 <span class="notion-text-equation-token">${katex('x^2')}</span> 와 <code>$y$</code></p>`).doc.blocks[0]!.title!
  assert.deepEqual(runs.map((r) => [r.type, r.plain_text]), [['text', '값 '], ['equation', 'x^2'], ['text', ' 와 '], ['equation', 'y']])
})

test('글자 꾸밈 · 색 · 링크 · 줄바꿈', () => {
  const result = convert(
    '<p><b>굵게</b> <strong>굵게2</strong> <i>기울</i> <em>임</em> <u>밑</u> <ins>줄</ins> <s>취</s> <del>소</del> <strike>선</strike> <code>코</code> <kbd>드</kbd> <samp>샘</samp></p>' +
      '<p><mark class="highlight-red">빨강</mark><span class="highlight-teal_background">초록 배경</span><a href="https://example.com/a?b=1&amp;c=2">링크</a><br>다음</p>' +
      '<p class="block-color-blue_background">파란 문단</p>',
  )
  assert.deepEqual(marked(result.doc.blocks[0]!.title).filter((r) => r[0] !== ' '), [
    ['굵게', 'bold'], ['굵게2', 'bold'], ['기울', 'italic'], ['임', 'italic'], ['밑', 'underline'], ['줄', 'underline'],
    ['취', 'strikethrough'], ['소', 'strikethrough'], ['선', 'strikethrough'], ['코', 'code'], ['드', 'code'], ['샘', 'code'],
  ])
  assert.deepEqual(marked(result.doc.blocks[1]!.title), [
    ['빨강', 'color:red'], ['초록 배경', 'color:green_background'], ['링크', 'https://example.com/a?b=1&c=2'], ['\n다음'],
  ])
  assert.deepEqual(result.doc.blocks[2]!.format, { block_color: 'blue_background' })
  assert.deepEqual(result.losses, noLoss)
})

test('공백 — 접고 · 블록 앞뒤를 자르고 · nbsp 는 남기고 · 끝의 br 하나는 버린다 · 빈 문단은 없다', () => {
  const texts = (html: string) => convert(html).doc.blocks.map((b) => toPlainText(b.title ?? []))
  assert.deepEqual(texts('<p>\n   가\n\t  나   </p>\n\n<p> </p><p><span> </span></p><p><br></p><div>  <b> 다 </b>  라  </div>'), ['가 나', '다 라'])
  assert.deepEqual(texts('<p>가<br> <br>나<br></p><p>가<br><br></p><p>&nbsp;x&nbsp;&nbsp;</p>'), ['가\n\n나', '가\n', '\u00a0x\u00a0\u00a0'])
})

test('잘못 짠 HTML — 닫지 않은 태그 · 문단 안의 목록 · 블록을 감싼 링크', () => {
  assert.deepEqual(shapes('<p>가<ul><li>나<li>다</ul>라</p><span>앞<div>안</div>뒤</span>'), [
    ['paragraph', '가'], ['bulleted_list_item', '나'], ['bulleted_list_item', '다'], ['paragraph', '라'], ['paragraph', '앞'], ['paragraph', '안'], ['paragraph', '뒤'],
  ])
  const linked = convert('<a href="https://x.test"><div>카드</div></a>').doc.blocks[0]!
  assert.equal(linked.title![0]!.text!.link!.url, 'https://x.test')
})

test('버리는 것 — 세지 않는다 · 끼워 넣기와 폼은 센다 · data 이미지', () => {
  const dropped = convert('<head><style>p{}</style></head><script>alert(1)</script><style>x</style><template><p>틀</p></template><noscript>없음</noscript><svg><title>그림</title><text>글</text></svg><!-- 주석 --><p hidden>숨김</p><p>남김</p>')
  assert.deepEqual(shape(dropped.doc.blocks), [['paragraph', '남김']])
  assert.deepEqual(dropped.losses, noLoss)
  assert.equal(dropped.title, null)
  const counted = convert('<iframe src="https://x.test"><b>대체</b></iframe><embed src="a"><video><p>비디오 글</p></video><form><p>폼 글</p><input value="x"></form><img src="data:image/png;base64,AAAA"><img src="로컬.png">')
  assert.deepEqual(shape(counted.doc.blocks), [['paragraph', '비디오 글'], ['paragraph', '폼 글']])
  assert.deepEqual(counted.losses, { html: 0, embeds: 4, images: 2, links: 0, formatting: 0 })
})

test('위험한 주소 — javascript · data · 상대 · 앵커는 글자만', () => {
  const result = convert('<p><a href="javascript:alert(1)">가</a> <a href=" JaVaScRiPt:x">나</a> <a href="data:text/html,x">다</a> <a href="#a">라</a> <a href="x.html">마</a></p><img src="javascript:alert(1)">')
  assert.deepEqual(marked(result.doc.blocks[0]!.title), [['가 나 다 라 마']])
  // 문서 안의 자리(`#a`)는 잃은 주소가 아니라 세지 않는다 — 댓글을 넣은 내보내기는 번호마다 둘씩 있다(EX-6)
  assert.deepEqual(result.losses, { html: 0, images: 1, links: 4, formatting: 0 })
})

test('제목의 차례 넷', () => {
  // ① 노션의 h1.page-title — 나머지 제목은 그대로
  const notion = convert('<html><head><title>틀린 것</title></head><body><article><header><div class="page-header-icon"><span class="icon">📄</span></div><h1 class="page-title">노션 제목</h1></header><div class="page-body"><h1>큰</h1><h2>중</h2></div></article></body></html>')
  assert.equal(notion.title, '노션 제목')
  assert.deepEqual(shape(notion.doc.blocks), [['heading_1', '큰'], ['heading_2', '중']])
  // ② 첫 블록이 하나뿐인 h1 — 한 단 올린다
  const ours = convert('<title>t</title><div><h1>제목</h1><h2>가</h2><ul><li><h3>나</h3></li></ul><h4>다</h4></div>')
  assert.equal(ours.title, '제목')
  assert.deepEqual(shape(ours.doc.blocks), [['heading_1', '가'], ['bulleted_list_item', '', [['heading_2', '나']]], ['heading_3', '다']])
  // ③ h1 이 둘이거나 첫 블록이 아니면 <title>
  for (const html of ['<title> 문서  이름 </title><h1>가</h1><h1>나</h1>', '<title>문서 이름</title><p>앞</p><h1>가</h1>']) {
    const result = convert(html)
    assert.equal(result.title, '문서 이름')
    assert.ok(result.doc.blocks.some((b) => b.type === 'heading_1'))
  }
  // ④ 아무것도 없으면 null(부르는 쪽이 파일 이름)
  assert.equal(convert('<h2>가</h2>').title, null)
})

test('이미지 · 캡션 · ZIP 안의 링크 — 참조와 멘션', () => {
  const CHILD = '11111111-1111-4111-8111-111111111111'
  const OTHER = '22222222-2222-4222-8222-222222222222'
  const FILE = '33333333-3333-4333-8333-333333333333'
  const links: ImportLinks = {
    page: (href) => (href === 'a/child.html' ? { id: CHILD, child: true } : href === 'other.html' ? { id: OTHER, child: false } : null),
    image: (href) => (href === 'a/p.png' ? FILE : null),
  }
  const result = convert(
    '<figure class="image"><a href="a/p.png"><img src="a/p.png"/></a><figcaption>캡션</figcaption></figure><p><img src="https://x.test/i.png" alt="대체"></p>' +
      '<figure><a href="a/child.html" class="link-to-page"><span class="icon">📄</span>하위</a></figure><p><a href="a/child.html">둘째</a></p><p>보기 <a href="other.html">다른</a></p>' +
      '<ul><li><a href="a/child.html">항목</a></li></ul>',
    links,
  )
  const [file, external, ref, again, mention, item] = result.doc.blocks
  assert.deepEqual(file!.properties, { source: { type: 'file', file_id: FILE }, caption: file!.properties!.caption })
  assert.equal(toPlainText(file!.properties!.caption as RichTextRun[]), '캡션')
  assert.deepEqual((external!.properties as { source: unknown }).source, { type: 'external', url: 'https://x.test/i.png' })
  assert.deepEqual([ref!.type, ref!.id], ['page', CHILD])
  assert.deepEqual(mentionTarget(again!.title![0]!), { kind: 'page', id: CHILD })
  assert.deepEqual(mentionTarget(mention!.title![1]!), { kind: 'page', id: OTHER })
  assert.equal(item!.type, 'bulleted_list_item')
  assert.deepEqual(mentionTarget(item!.title![0]!), { kind: 'page', id: CHILD })
  assert.deepEqual(result.pageRefs, [CHILD])
  assert.deepEqual(result.losses, noLoss)
})

test('노션 HTML 내보내기의 꼴', () => {
  const result = convert(
    '<html><head><meta charset="utf-8"><title>회의</title><style>.x{}</style></head><body><article id="a" class="page sans"><header><h1 class="page-title">회의</h1><p class="page-description"></p></header><div class="page-body">' +
      '<ul class="bulleted-list"><li style="list-style-type:disc">점</li></ul><ol type="1" class="numbered-list" start="1"><li>번</li></ol>' +
      '<ul class="toggle"><li><details open=""><summary>접기</summary><p class="">속</p></details></li></ul>' +
      '<figure class="block-color-gray_background callout" style="display:flex"><div style="font-size:1.5em"><span class="icon">🔥</span></div><div style="width:100%">뜨겁다</div></figure>' +
      '<table class="simple-table"><thead class="simple-table-header"><tr><th class="simple-table-header">열</th></tr></thead><tbody><tr><td>값</td></tr></tbody></table>' +
      '<p class="">\n</p></div></article></body></html>',
  )
  assert.equal(result.title, '회의')
  assert.deepEqual(shape(result.doc.blocks), [
    ['bulleted_list_item', '점'],
    ['numbered_list_item', '번'],
    ['toggle', '접기', [['paragraph', '속']]],
    ['callout', '뜨겁다', { icon: { type: 'emoji', emoji: '🔥' } }, { format: { block_color: 'gray_background' } }],
    ['table', '', { has_column_header: true }, [['table_row', '', { cells: ['열'] }], ['table_row', '', { cells: ['값'] }]]],
  ])
  assert.deepEqual(result.losses, noLoss)
})

test('Google Docs 의 꼴 — span 과 클래스뿐이어도 글이 남는다', () => {
  const result = convert(
    '<html><head><style type="text/css">.c1{font-weight:700}</style></head><body class="c3"><h1 class="c2" id="h.1"><span class="c1">보고서</span></h1>' +
      '<p class="c0"><span class="c1">첫</span><span class="c4"> 문장</span></p><p class="c0"><span></span></p><ul class="c5 lst-kix_a-0 start"><li class="c0"><span class="c4">항목</span></li></ul></body></html>',
  )
  assert.equal(result.title, '보고서')
  assert.deepEqual(shape(result.doc.blocks), [['paragraph', '첫 문장'], ['bulleted_list_item', '항목']])
})

test('조각이 상한을 넘으면 뒤는 평문 — 글은 사라지지 않는다', () => {
  const html = `<p>${'<b>가</b>나'.repeat(3000)}</p>`
  const result = convert(html)
  assert.equal(result.losses.formatting, 1)
  assert.ok(result.doc.blocks[0]!.title!.length <= MAX_RICH_TEXT_RUNS)
  assert.equal(toPlainText(result.doc.blocks[0]!.title!), '가나'.repeat(3000))
})

test('병적인 입력 — 10만 겹 · 많은 블록 · 이름표뿐 · 겹친 꾸밈 — 몇 초 안에 끝난다', (t) => {
  const MB = 1024 * 1024
  // 크기의 근거: 제곱의 일이 생기면 배열을 펼쳐 베끼기(요소당 12ns 로 잼)는 7.5만² / 2 × 12ns ≈ 34초, indexOf(0.77ns)는 30만² / 2 × 0.77ns ≈ 35초 — 30초를 넘는다
  const timed = (name: string, source: string, check: (r: ReturnType<typeof htmlToDoc>) => void) => {
    const start = performance.now()
    const result = htmlToDoc(source)
    const ms = performance.now() - start
    t.diagnostic(`${name}: ${(source.length / MB).toFixed(1)}MB ${Math.round(ms)}ms · 블록 ${result.doc.blocks.length}`)
    // 홀로 잴 때 1초 안팎 — 남는 폭은 다른 시험과 겹칠 때의 몫이다
    assert.ok(ms < 30_000, `${name} 이 ${Math.round(ms)}ms`)
    check(result)
  }
  timed('div 10만 겹', `${'<div>'.repeat(100_000)}바닥`, (r) => assert.equal(toPlainText(r.doc.blocks[0]!.title!), '바닥'))
  timed('ul 겹', `${'<ul><li>x'.repeat(50_000)}`, (r) => assert.equal(r.doc.blocks.length, 1))
  timed('문단 글', `<div>${'<p>가나다라마바사 <b>아자</b> 차카타파하</p>'.repeat(75_000)}</div>`, (r) => assert.equal(r.doc.blocks.length, 75_000))
  timed('이름표뿐', '<div></div><br><i></i>'.repeat(Math.ceil((3 * MB) / 22)), (r) => assert.equal(r.doc.blocks.length, 0))
  timed('코드 블록뿐', '<pre></pre>'.repeat(300_000), (r) => assert.equal(r.doc.blocks.length, 300_000))
  timed('항목 사이의 목록', `<ul><li>x</li>${'<ul><li>y</li></ul>'.repeat(75_000)}</ul>`, (r) => assert.equal(r.doc.blocks[0]!.children!.length, 75_000))
  // 꾸밈 태그의 상한이 없으면 문단마다 앞의 것이 모두 되살아난다 — 2만² / 2 = 2억 요소라 2만으로도 선을 넘는다
  timed('겹친 꾸밈', Array.from({ length: 20_000 }, (_, i) => `<p><b a=${i}>t</p>`).join(''), (r) => assert.equal(r.doc.blocks.length, 20_000))
})

/** 우리 내보내기의 주소 — 하위 페이지 · 이미지만 상대 경로. */
const exportLinks = (pages: Record<string, { href: string; title: string }>): MarkdownLinks => ({
  page: (id) => pages[id] ?? null,
  image: (source) => (source.kind === 'external' ? source.url : null),
})

test('우리 HTML 내보내기와의 왕복 — 다시 들이면 블록이 같다', () => {
  const CHILD = '11111111-1111-4111-8111-111111111111'
  const text = (content: string, marks: Partial<RichTextRun['annotations']> = {}, url: string | null = null): RichTextRun => ({
    type: 'text',
    annotations: { ...DEFAULT_ANNOTATIONS, ...marks },
    plain_text: content,
    href: url,
    text: { content, link: url === null ? null : { url } },
  })
  const b = (type: EditorBlock['type'], title: RichTextRun[], extra: Partial<EditorBlock> = {}): EditorBlock => ({ id: globalThis.crypto.randomUUID(), type, title, ...extra })
  const row = (...cells: string[]) => b('table_row', [], { properties: { cells: cells.map((c) => (c === '' ? [] : [text(c)])) } })
  const blocks: EditorBlock[] = [
    b('heading_1', [text('큰 제목')]),
    b('heading_2', [text('중간')]),
    b('heading_3', [text('작은')]),
    b('paragraph', [text('굵게', { bold: true }), text(' '), text('기울임', { italic: true }), text(' '), text('취소', { strikethrough: true }), text(' '), text('밑줄', { underline: true }), text(' '), text('a<b & "c"', { code: true }), text(' '), text('링크', {}, 'https://example.com/x'), text('\n둘째 줄 '), equationRun('a_1+b')]),
    b('bulleted_list_item', [text('점')], { children: [b('bulleted_list_item', [text('안쪽 점')])] }),
    b('numbered_list_item', [text('셋')], { properties: { list_start_index: 3 }, children: [b('numbered_list_item', [text('글자 번호')])] }),
    b('numbered_list_item', [text('넷')]),
    b('to_do', [text('했다')], { properties: { checked: true } }),
    b('to_do', [text('할 것')], { properties: { checked: false }, children: [b('paragraph', [text('할 일의 자식')])] }),
    b('toggle', [text('토글')], { children: [b('paragraph', [text('토글 안')])] }),
    b('heading_2', [text('토글 제목')], { properties: { is_toggleable: true }, children: [b('paragraph', [text('제목 안')])] }),
    b('quote', [text('인용')], { children: [b('paragraph', [text('인용의 자식')])] }),
    b('quote', [text('큰 인용')], { format: { quote_size: 'large' } }),
    b('callout', [text('콜아웃')], { properties: { icon: { type: 'emoji', emoji: '💡' } }, children: [b('bulleted_list_item', [text('콜아웃의 자식')])] }),
    b('divider', []),
    b('code', [text('if (a < 1) {\n  b()\n}')], { properties: { language: 'javascript', caption: [text('캡션')] } }),
    b('equation', [], { properties: { expression: 'E=mc^2' } }),
    b('table_of_contents', []),
    b('table', [], { children: [row('가', '나'), row('다', '')] }),
    b('table', [], { properties: { has_column_header: true }, children: [row('머리', '값'), row('a', 'b')] }),
    b('table', [], { properties: { has_row_header: true }, children: [row('머리', '값'), row('a', 'b')] }),
    b('table', [], { properties: { has_column_header: true, has_row_header: true }, children: [row('', '값'), row('a', 'b')] }),
    b('table', [], { properties: { has_row_header: true }, children: [row('한'), row('열')] }),
    b('table', [], { properties: { has_column_header: true }, children: [row('한'), row('열')] }),
    b('image', [], { properties: { source: { type: 'external', url: 'https://x.test/i.png' }, caption: [text('그림')] } }),
    b('page', [], { id: CHILD }),
  ]
  const exported = pageToHtml({ title: [text('왕복 제목')], doc: { blocks } }, exportLinks({ [CHILD]: { href: '왕복 제목/하위.html', title: '하위' } }), { untitled: '제목 없음' })
  const back = convert(exported.html, { page: (href) => (decodeURIComponent(href) === '왕복 제목/하위.html' ?{ id: CHILD, child: true } : null), image: () => null })
  assert.equal(back.title, '왕복 제목')
  assert.deepEqual(back.losses, noLoss)
  /** 비교 — 블록 id 를 떼고 조각의 글 · 꾸밈 · 링크와 속성. */
  const plain = (list: readonly EditorBlock[]): unknown[] =>
    list.map((x) => ({
      type: x.type,
      title: (x.title ?? []).map((r) => [r.type, ...marked([r])[0]!]),
      properties: JSON.parse(JSON.stringify(x.properties ?? {})) as unknown,
      format: x.format ?? {},
      children: plain(x.children ?? []),
    }))
  assert.deepEqual(plain(back.doc.blocks), plain(blocks))
})
