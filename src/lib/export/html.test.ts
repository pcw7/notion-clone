/**
 * 페이지 본문 → HTML 문서 — F-09-14 · EX-2 (DB 없음)
 *
 * 지키는 것.
 *   ① 완결된 문서이고 외부 자원 · 스크립트 · 이벤트 속성이 없다
 *   ② 사용자가 쓴 글자는 글자로(이스케이프) — `<script>` 제목 · 속성 따옴표
 *   ③ 링크는 `isSafeLinkUrl` 을 지난 것만 `href` — `javascript:` 는 글만 남고 센다
 *   ④ 블록 종류마다 알맞은 요소 · 손실은 Markdown 과 같은 판단
 *   ⑤ 하위 페이지를 뺀 자리(`href: null`)는 제목 글만 · 내부 링크는 ZIP 안의 `.html`
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { textRun, type Annotations, type RichTextRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import type { EditorBlock } from '../editor/document.ts'
import { pageToHtml, tableToHtml, type HtmlComment, type HtmlThread } from './html.ts'
import { pageToMarkdown, type MarkdownLinks, type MarkdownLosses } from './markdown.ts'
import { planExport, type ExportSnapshot } from './plan.ts'

const NO_LINKS: MarkdownLinks = { page: () => null, image: () => null }
const UNTITLED = '제목 없음'

function block(type: string, title: string | readonly RichTextRun[] = '', extra: Partial<Omit<EditorBlock, 'id' | 'type' | 'title'>> = {}): EditorBlock {
  return { id: randomUUID(), type: type as BlockType, title: typeof title === 'string' ? (title === '' ? [] : [textRun(title)]) : title, ...extra }
}

const run = (content: string, annotations: Partial<Annotations> = {}): RichTextRun => textRun(content, annotations)
const linkRun = (content: string, url: string): RichTextRun => ({ ...textRun(content), href: url, text: { content, link: { url } } })

function html(blocks: readonly EditorBlock[], links: MarkdownLinks = NO_LINKS, title: string | readonly RichTextRun[] = 'T'): { html: string; losses: MarkdownLosses } {
  const runs = typeof title === 'string' ? [textRun(title)] : title
  return pageToHtml({ title: runs, doc: { blocks } }, links, { untitled: UNTITLED })
}

/** 본문 부분(`<article>` 안). */
const bodyOf = (out: string): string => /<article>\n([\s\S]*)\n<\/article>/.exec(out)?.[1] ?? out

describe('HTML 문서 틀', () => {
  test('완결된 문서다 — doctype · charset · title · 인라인 style 하나 · 외부 자원 없음', () => {
    const { html: out } = html([block('paragraph', '안녕')])
    assert.ok(out.startsWith('<!doctype html>\n'))
    assert.match(out, /<meta charset="utf-8">/)
    assert.match(out, /<title>T<\/title>/)
    assert.equal(out.match(/<style>/g)?.length, 1)
    assert.ok(out.endsWith('</html>\n'))
    assert.doesNotMatch(out, /<script|<link|@import|url\(|\son[a-z]+=|\sstyle=/i)
    assert.match(bodyOf(out), /<h1>T<\/h1>\n<p>안녕<\/p>/)
  })

  test('제목이 비면 "제목 없음" — title 도 h1 도', () => {
    const { html: out } = html([], NO_LINKS, '')
    assert.match(out, /<title>제목 없음<\/title>/)
    assert.match(out, /<h1>제목 없음<\/h1>/)
  })

  test('같은 입력이면 같은 글자', () => {
    const blocks = [block('paragraph', 'a'), block('heading_2', 'b')]
    assert.equal(html(blocks).html, html(blocks).html)
  })
})

describe('이스케이프 · 링크 소독', () => {
  test('<script> 제목 · 본문은 글자로 — 태그가 서지 않는다', () => {
    const { html: out } = html([block('paragraph', '<script>alert(1)</script> & "x"')], NO_LINKS, '<script>alert(2)</script>')
    assert.doesNotMatch(out, /<script/)
    assert.match(out, /<title>&lt;script&gt;alert\(2\)&lt;\/script&gt;<\/title>/)
    assert.match(out, /<p>&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;x&quot;<\/p>/)
  })

  test('속성 따옴표 — href · alt 의 `"` 는 속성을 깨지 못한다', () => {
    const links: MarkdownLinks = { page: () => null, image: () => 'a" onerror="alert(1)' }
    const img = { ...block('image', ''), properties: { source: { type: 'external', url: 'https://i.example/a.png' } }, format: { alt_text: 'q" onload="x' } } as EditorBlock
    const { html: out } = html([img, block('paragraph', [linkRun('링크', 'https://e.com/?q="><b>')])], links)
    assert.doesNotMatch(out, /"\s*onerror=|"\s*onload=/)
    assert.doesNotMatch(out, /<b>/)
  })

  test('javascript: 링크는 글만 남고 unsafeLink 로 센다', () => {
    const { html: out, losses } = html([block('paragraph', [linkRun('나쁜', 'javascript:alert(1)'), run(' '), linkRun('좋은', 'https://example.com/a b')])])
    assert.doesNotMatch(out, /javascript:/)
    assert.match(out, /나쁜 <a href="https:\/\/example\.com\/a%20b">좋은<\/a>/)
    assert.equal(losses.unsafeLink, 1)
  })

  test('안전하지 않은 북마크 · 파일 주소도 링크로 걸지 않는다', () => {
    const file = { ...block('file'), properties: { source: { type: 'external', url: 'https://f.example/x' } } } as EditorBlock
    const links: MarkdownLinks = { page: () => null, image: () => null, file: () => ({ href: 'data:text/html,x', name: '위험' }) }
    const { html: out, losses } = html([file], links)
    assert.doesNotMatch(out, /href=|javascript:|data:/)
    assert.match(out, /<p>위험<\/p>/)
    assert.equal(losses.unsafeLink, 1)
  })
})

describe('블록 종류', () => {
  test('문단 · 제목(h2~h4) · 구분선 · 빈 문단은 낸 것이 없다', () => {
    const { html: out } = html([block('heading_1', '큰'), block('heading_2', '중'), block('heading_3', '소'), block('paragraph'), block('divider'), block('paragraph', '끝')])
    const body = bodyOf(out)
    assert.match(body, /<h2>큰<\/h2>\n<h3>중<\/h3>\n<h4>소<\/h4>\n<hr>\n<p>끝<\/p>/)
  })

  test('글자 서식 — 굵게 · 기울임 · 코드 · 밑줄 · 취소선', () => {
    const { html: out } = html([block('paragraph', [run('굵', { bold: true }), run('기', { italic: true }), run('코', { code: true }), run('밑', { underline: true }), run('취', { strikethrough: true })])])
    assert.match(out, /<strong>굵<\/strong><em>기<\/em><code>코<\/code><u>밑<\/u><del>취<\/del>/)
  })

  test('목록 — 같은 종류가 이어지면 한 목록 · 번호 · 할 일 · 중첩', () => {
    const child = block('bulleted_list_item', '자식')
    const { html: out } = html([
      block('bulleted_list_item', '가', { children: [child] }),
      block('bulleted_list_item', '나'),
      block('numbered_list_item', '하나'),
      block('numbered_list_item', '둘'),
      block('to_do', '완료', { properties: { checked: true } }),
      block('to_do', '남음'),
    ])
    const body = bodyOf(out)
    assert.match(body, /<ul>\n<li>가\n<ul>\n<li>자식<\/li>\n<\/ul>\n<\/li>\n<li>나<\/li>\n<\/ul>/)
    assert.match(body, /<ol>\n<li>하나<\/li>\n<li>둘<\/li>\n<\/ol>/)
    assert.match(body, /<ul class="todo">\n<li><input type="checkbox" disabled checked> 완료<\/li>\n<li><input type="checkbox" disabled> 남음<\/li>\n<\/ul>/)
  })

  test('토글 · 인용 · 콜아웃', () => {
    const { html: out } = html([
      block('toggle', '접기', { children: [block('paragraph', '속')] }),
      block('quote', '인용', { children: [block('paragraph', '이어서')] }),
      block('callout', '알림', { properties: { icon: { type: 'emoji', emoji: '🔥' } } }),
    ])
    const body = bodyOf(out)
    assert.match(body, /<details>\n<summary>접기<\/summary>\n<p>속<\/p>\n<\/details>/)
    assert.match(body, /<blockquote>\n<p>인용<\/p>\n<p>이어서<\/p>\n<\/blockquote>/)
    assert.match(body, /<aside class="callout">\n<p>[^<]*알림<\/p>\n<\/aside>/)
  })

  test('코드 — 글자는 그대로 이스케이프 · 언어 class 는 거른 것만', () => {
    const { html: out } = html([
      block('code', 'a < b && c', { properties: { language: 'typescript' } }),
      block('code', 'x', { properties: { language: 'a" onclick="x' } }),
    ])
    assert.match(out, /<pre><code class="language-typescript">a &lt; b &amp;&amp; c<\/code><\/pre>/)
    assert.doesNotMatch(out, /onclick/)
  })

  test('표 · 수식 · 버튼', () => {
    const row = (...cells: string[]): EditorBlock => ({ ...block('table_row'), properties: { cells: cells.map((c) => [textRun(c)]) } }) as EditorBlock
    const { html: out } = html([
      block('table', '', { children: [row('가', '나'), row('<b>', '라')] }),
      { ...block('equation'), properties: { expression: 'a<b' } } as EditorBlock,
      { ...block('button'), properties: { label: '실행' } } as EditorBlock,
    ])
    assert.match(out, /<table>\n<tbody>\n<tr><td>가<\/td><td>나<\/td><\/tr>\n<tr><td>&lt;b&gt;<\/td><td>라<\/td><\/tr>\n<\/tbody>\n<\/table>/)
    assert.match(out, /<pre class="equation">\$\$\na&lt;b\n\$\$<\/pre>/)
    assert.match(out, /\[버튼: 실행\]/)
  })

  test('표의 머리 행 · 머리 열은 th 와 scope — 모양은 다른 칸과 같다(HI-1)', () => {
    const row = (...cells: string[]): EditorBlock => ({ ...block('table_row'), properties: { cells: cells.map((c) => [textRun(c)]) } }) as EditorBlock
    const { html: out } = html([block('table', '', { properties: { has_column_header: true, has_row_header: true }, children: [row('가', '나'), row('다', '라')] })])
    assert.match(out, /<tr><th scope="col">가<\/th><th scope="col">나<\/th><\/tr>\n<tr><th scope="row">다<\/th><td>라<\/td><\/tr>/)
    assert.match(out, /th\[scope\]\{font-weight:inherit\}/)
  })

  test('★ 표의 열 폭(TW-1) — 있으면 고정 배치 + colgroup(열 수에 맞춘다 · null 은 기본 폭) · 없으면 지금의 모양', () => {
    const row = (...cells: string[]): EditorBlock => ({ ...block('table_row'), properties: { cells: cells.map((c) => [textRun(c)]) } }) as EditorBlock
    const withWidths = (widths: unknown): string =>
      html([{ ...block('table', '', { children: [row('가', '나'), row('다', '라')] }), properties: { column_widths: widths } } as EditorBlock]).html
    const out = withWidths([200, null, 999])
    assert.match(out, /<table style="table-layout: fixed; width: 320px">\n<colgroup><col style="width: 200px"><col style="width: 120px"><\/colgroup>\n<tbody>/)
    assert.match(withWidths([null, null]), /<table>\n<tbody>/, '모두 null 이면 폭 없는 표')
    assert.match(withWidths('x'), /<table>\n<tbody>/)
  })

  test('이미지 · 파일 — 주소는 MarkdownLinks 가 준 것 그대로(새 주소를 만들지 않는다)', () => {
    const image = { ...block('image'), properties: { source: { type: 'external', url: 'https://img.example/a.png' } }, format: { alt_text: '그림' } } as EditorBlock
    const file = { ...block('file'), properties: { source: { type: 'external', url: 'https://f.example/doc.pdf' } } } as EditorBlock
    const links: MarkdownLinks = {
      page: () => null,
      image: (s) => (s.kind === 'external' ? s.url : null),
      file: (s) => (s.kind === 'external' ? { href: s.url, name: 'doc.pdf' } : null),
    }
    const { html: out } = html([image, file], links)
    assert.match(out, /<p><img src="https:\/\/img\.example\/a\.png" alt="그림"><\/p>/)
    assert.match(out, /<p><a href="https:\/\/f\.example\/doc\.pdf">doc\.pdf<\/a><\/p>/)
  })

  test('모르는 블록은 주석 한 줄 · unsupported 로 센다', () => {
    const { html: out, losses } = html([block('mystery_type', 'x')])
    assert.match(out, /<!-- unsupported block type="mystery_type" id="[0-9a-f-]{36}" -->/)
    assert.equal(losses.unsupported, 1)
  })
})

describe('하위 페이지 자리 · 내부 링크', () => {
  const child = block('page', '')

  test('링크가 있으면 상대 경로 .html 로 걸린다', () => {
    const links: MarkdownLinks = { page: () => ({ href: '부모/자식.html', title: '자식' }), image: () => null }
    assert.match(html([child], links).html, /<p><a href="%EB%B6%80%EB%AA%A8\/%EC%9E%90%EC%8B%9D\.html">자식<\/a><\/p>|<p><a href="부모\/자식\.html">자식<\/a><\/p>/)
  })

  test('href 가 null 이면 제목 글만 — 링크 없음 · 손실로 세지 않는다', () => {
    const links: MarkdownLinks = { page: () => ({ href: null, title: '자식 <제목>' }), image: () => null }
    const { html: out, losses } = html([child], links)
    assert.match(out, /<p>자식 &lt;제목&gt;<\/p>/)
    assert.equal(losses.omittedPages, 0)
    assert.doesNotMatch(bodyOf(out), /<a /)
  })

  test('뺀 참조(null)는 손실로 센다', () => {
    assert.equal(html([child]).losses.omittedPages, 1)
  })

  test('글자 링크의 앱 주소는 rewrite 가 바꾼 .html 상대 경로로', () => {
    const links: MarkdownLinks = { page: () => null, image: () => null, href: (u) => (u.startsWith('/w/') ? '../다른.html' : u) }
    const { html: out } = html([block('paragraph', [linkRun('거기', '/w/x/y')])], links)
    assert.match(out, /<a href="\.\.\/다른\.html">거기<\/a>/)
  })
})

describe('Markdown 과 같은 판단', () => {
  test('같은 문서의 손실 수는 두 형식이 같다', () => {
    const colored = block('paragraph', [run('색', { color: 'red' }), linkRun('나쁨', 'javascript:x')], { format: { block_color: 'blue' } })
    const nested = block('paragraph', '부모', { children: [block('paragraph', '자식')] })
    const blocks = [colored, nested, block('page'), block('mystery_type'), block('image', '', { properties: { source: { type: 'file', file_id: randomUUID() } } })]
    const page = { title: [textRun('T')], doc: { blocks } }
    const links: MarkdownLinks = { page: () => null, image: () => null }
    const a = pageToHtml(page, links, { untitled: UNTITLED }).losses
    const b = pageToMarkdown(page, links, { untitled: UNTITLED }).losses
    assert.deepEqual(a, b)
    assert.ok(a.color > 0 && a.flattened > 0 && a.unsafeLink > 0 && a.omittedPages > 0 && a.unsupported > 0 && a.omittedImages > 0)
  })
})

describe('데이터베이스 표', () => {
  test('열 머리 · 제목 칸은 행 문서로 링크 · 모든 글은 이스케이프', () => {
    const columns = [
      { propertyId: 't', name: '이름', type: 'title' },
      { propertyId: 'x', name: '메모 <x>', type: 'rich_text' },
    ] as const
    const out = tableToHtml(
      {
        name: '<표>',
        columns,
        rows: [{ cells: { t: { type: 'title', title: [textRun('행 <1>')] }, x: { type: 'rich_text', rich_text: [textRun('a\nb')] } }, href: '표/행 1.html' }, { cells: { t: { type: 'title', title: [textRun('링크 없음')] }, x: { type: 'rich_text', rich_text: [] } }, href: null }],
      },
      UNTITLED,
    )
    assert.ok(out.startsWith('<!doctype html>'))
    assert.match(out, /<title>&lt;표&gt;<\/title>/)
    assert.match(out, /<th>이름<\/th><th>메모 &lt;x&gt;<\/th>/)
    assert.match(out, /<td><a href="표\/행%201\.html">행 &lt;1&gt;<\/a><\/td><td>a<br>b<\/td>/)
    assert.doesNotMatch(out, /<script|\son[a-z]+=/)
  })
})

describe('댓글(EX-6)', () => {
  const comment = (text: string, extra: Partial<HtmlComment> = {}): HtmlComment => ({
    author: '멤버', at: new Date('2027-01-01T00:00:00Z'), atText: '2027. 1. 1. 오전 9:00', edited: false, deleted: false,
    richText: [textRun(text)], files: [], reactions: [], ...extra,
  })
  const thread = (blockId: string | null, comments: readonly HtmlComment[], extra: Partial<HtmlThread> = {}): HtmlThread => ({
    blockId, quote: null, orphaned: false, resolved: false, comments, ...extra,
  })
  const render = (blocks: readonly EditorBlock[], comments?: readonly HtmlThread[]): string =>
    pageToHtml({ title: [textRun('T')], doc: { blocks } }, NO_LINKS, { untitled: UNTITLED, ...(comments === undefined ? {} : { comments }) }).html

  test('★ 댓글이 없으면(빈 목록도) 글자까지 같다', () => {
    const blocks = [block('paragraph', 'a'), block('divider')]
    assert.equal(render(blocks, []), render(blocks))
    assert.doesNotMatch(render(blocks), /comments|댓글/)
  })

  test('★ 댓글의 태그 · 특수 문자는 글자로 · javascript 링크는 걸지 않는다 · 파일 이름 · 이름 · 인용도', () => {
    const out = render([], [
      thread(null, [comment('<script>alert("x")</script> & <b>', { author: '<i>이름', files: ['<img src=x>.png'], richText: [textRun('<script>alert("x")</script> & <b>'), linkRun('눌러', 'javascript:alert(1)')] })], { quote: '"인용" <p>' }),
    ])
    assert.doesNotMatch(out, /<script|<img src=x|<i>|javascript:/)
    assert.match(out, /&lt;script&gt;alert\(&quot;x&quot;\)&lt;\/script&gt; &amp; &lt;b&gt;/)
    assert.match(out, /&lt;i&gt;이름/)
    assert.match(out, /붙은 파일: &lt;img src=x&gt;\.png/)
    assert.match(out, /<blockquote>&quot;인용&quot; &lt;p&gt;<\/blockquote>/)
    assert.doesNotMatch(out, /\sstyle=|\son[a-z]+=/)
  })

  test('★ 번호 — 열린 것이 먼저 · 해결됨은 뒤 · 블록의 번호와 스레드가 서로 잇는다 · 개수는 지우지 않은 댓글', () => {
    const p = block('paragraph', '문단')
    const li = block('bulleted_list_item', '항목')
    const code = block('code', 'x = 1')
    const out = render([p, li, code], [
      thread(p.id, [comment('해결한 것')], { resolved: true }),
      thread(li.id, [comment('목록', { edited: true, reactions: [{ label: '👍', count: 2 }] }), comment('', { deleted: true, richText: [] })]),
      thread(code.id, [comment('코드')]),
      thread(null, [comment('페이지 전체')]),
    ])
    assert.match(out, /<h2>댓글 4개<\/h2>/)
    assert.match(out, /<li>항목<sup id="댓글-자리-1"><a href="#댓글-1">\[1\]<\/a><\/sup><\/li>/)
    assert.match(out, /<\/code><\/pre>\n<p class="comment-ref"><sup id="댓글-자리-2">/)
    assert.match(out, /<p>문단<sup id="댓글-자리-4"><a href="#댓글-4">\[4\]<\/a><\/sup><\/p>/)
    assert.match(out, /<div class="thread" id="댓글-1">\n<p class="comment-meta">1번 · <a href="#댓글-자리-1">본문에서 보기<\/a>/)
    assert.match(out, /<div class="thread" id="댓글-3">\n<p class="comment-meta">3번<\/p>/)
    assert.match(out, /<div class="thread" id="댓글-4">\n<p class="comment-meta">4번 · 해결됨 · /)
    assert.match(out, /\(수정됨\)/)
    assert.match(out, /삭제된 코멘트/)
    assert.match(out, /👍 2/)
    assert.match(out, /<time datetime="2027-01-01T00:00:00.000Z">2027\. 1\. 1\. 오전 9:00<\/time>/)
    assert.ok(out.indexOf('<section class="comments">') < out.indexOf('</article>'), '댓글은 article 안 끝')
  })

  test('원본이 사라진 스레드는 번호를 세우지 않는다 — 인용은 취소선 · 표의 행에 단 것은 표 뒤', () => {
    const p = block('paragraph', '문단')
    const row = block('table_row', '', { properties: { cells: [[textRun('칸')]] } })
    const table = block('table', '', { children: [row] })
    const out = render([p, table], [thread(p.id, [comment('a')], { orphaned: true, quote: '옛 글' }), thread(row.id, [comment('b')])])
    assert.match(out, /<p>문단<\/p>/)
    assert.match(out, /<s>옛 글<\/s> \(원본 없음\)/)
    assert.match(out, /<\/table>\n<p class="comment-ref"><sup id="댓글-자리-2">/)
    assert.doesNotMatch(out, /href="#댓글-자리-1"/)
  })
})

describe('planExport — html 형식 · 하위 페이지 빼기', () => {
  const ids = { root: randomUUID(), child: randomUUID(), grand: randomUUID(), db: randomUUID(), row: randomUUID() }
  const childBlock = (id: string): EditorBlock => ({ id, type: 'page' as BlockType, title: [] })

  function snapshot(): ExportSnapshot {
    return {
      scope: { kind: 'page', rootId: ids.root },
      exportedAt: new Date('2026-01-01T00:00:00Z'),
      rootIds: [ids.root],
      files: new Map(),
      nodes: new Map([
        [ids.root, { kind: 'page', id: ids.root, title: [textRun('루트')], doc: { blocks: [block('paragraph', '본문'), childBlock(ids.child), childBlock(ids.db)] }, childIds: [ids.child, ids.db] }],
        [ids.child, { kind: 'page', id: ids.child, title: [textRun('자식')], doc: { blocks: [childBlock(ids.grand)] }, childIds: [ids.grand] }],
        [ids.grand, { kind: 'page', id: ids.grand, title: [textRun('손자')], doc: { blocks: [] }, childIds: [] }],
        [
          ids.db,
          { kind: 'database', id: ids.db, name: '표', sources: [{ id: randomUUID(), name: '표', columns: [{ propertyId: 't', name: '이름', type: 'title' }], rowIds: [ids.row] }] },
        ],
        [ids.row, { kind: 'page', id: ids.row, title: [textRun('행')], doc: { blocks: [] }, childIds: [], cells: { t: { type: 'title', title: [textRun('행')] } } }],
      ]),
    }
  }
  const paths = (p: ReturnType<typeof planExport>): string[] => p.entries.map((e) => e.path)
  const textOfEntry = (p: ReturnType<typeof planExport>, path: string): string => {
    const e = p.entries.find((x) => x.path === path)
    assert.ok(e !== undefined && e.kind === 'text', path)
    return e.text
  }

  test('html — 페이지는 .html · 표는 .html 과 .csv · 행은 .html · .md 는 없다', () => {
    const plan = planExport(snapshot(), { untitled: UNTITLED, format: 'html' })
    assert.deepEqual(paths(plan).sort(), ['루트.html', '루트/자식.html', '루트/자식/손자.html', '루트/표.csv', '루트/표.html', '루트/표/행.html'].sort())
    // 내부 링크 — 폴더 안의 상대 경로(.html)
    const root = textOfEntry(plan, '루트.html')
    assert.match(root, /<a href="%EB%A3%A8%ED%8A%B8\/%EC%9E%90%EC%8B%9D\.html">자식<\/a>|<a href="루트\/자식\.html">자식<\/a>/)
    assert.match(root, /루트\/표\.html|%ED%91%9C\.html/)
    assert.match(textOfEntry(plan, '루트/표.html'), /<a href="표\/행\.html">행<\/a>/)
  })

  test('markdown 은 그대로 — .md · .csv', () => {
    const plan = planExport(snapshot(), { untitled: UNTITLED })
    assert.deepEqual(paths(plan).sort(), ['루트.md', '루트/자식.md', '루트/자식/손자.md', '루트/표.csv', '루트/표/행.md'].sort())
  })

  for (const format of ['markdown', 'html'] as const) {
    test(`subpages=false (${format}) — 루트만 · 본문의 자리는 제목 글만 · 링크 없음 · 손실 아님`, () => {
      const plan = planExport(snapshot(), { untitled: UNTITLED, format, subpages: false })
      assert.deepEqual(paths(plan), [format === 'html' ? '루트.html' : '루트.md'])
      const text = textOfEntry(plan, format === 'html' ? '루트.html' : '루트.md')
      assert.match(text, /자식/)
      assert.match(text, /표/)
      assert.doesNotMatch(text, /<a |\]\(/)
      assert.equal(plan.report.markdown_losses.omitted_pages, 0)
      assert.equal(plan.report.counts.pages, 1)
    })
  }

  test('subpages=false 라도 루트가 데이터베이스면 행이 빠지지 않는다', () => {
    const snap: ExportSnapshot = { ...snapshot(), scope: { kind: 'page', rootId: ids.db }, rootIds: [ids.db] }
    const plan = planExport(snap, { untitled: UNTITLED, format: 'html', subpages: false })
    assert.ok(paths(plan).includes('표/행.html'))
  })
})
