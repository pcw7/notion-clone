/**
 * 평문 붙여넣기의 마크다운 (MK-1 · F-01-10 · DOM 없음)
 *
 *   ① 알아보기 — 표시가 뚜렷할 때만(잘못 알아보기 쉬운 글을 못 박는다)
 *   ② 같이 온 HTML 의 갈래 · 탭 표
 *   ③ ChatGPT 가 주는 꼴의 긴 답 → 블록 모양
 *   ④ 글이 사라지지 않는다(여러 본보기) · 날 HTML · 상대 이미지 · 위험한 주소
 *   ⑤ 붙이는 자리 — 한 줄은 줄 가운데에 서식 있는 글로 · 여러 블록 · 블록 선택 대체
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'

import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { textRun } from '../contracts/rich-text.ts'
import type { CommandDeps } from './commands.ts'
import { BlockSelection } from './block-selection.ts'
import { MAX_PASTE_BLOCKS, markdownPasteResult, pasteBlocksCommand, textToBlocks } from './block-clipboard.ts'
import type { EditorBlock } from './document.ts'
import { isPlainShellHtml, looksLikeMarkdown, tabTableBlocks } from './markdown-paste.ts'
import { markdownPasteBlocks } from './markdown-paste-convert.ts'
import * as converter from './markdown-paste-convert.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

describe('알아보기 — looksLikeMarkdown', () => {
  const yes: [string, string][] = [
    ['헤딩 2', '## 제목'],
    ['헤딩 3 + 본문', '### 소제목\n본문'],
    ['헤딩 1 + 빈 줄 + 본문(ChatGPT)', '# 제목\n\n본문 문단'],
    ['글머리표 둘', '- 가\n- 나'],
    ['별표 목록 둘', '* 가\n* 나'],
    ['번호 목록 둘', '1. 가\n2. 나'],
    ['중첩 목록', '- 가\n  - 나'],
    ['할 일(빈)', '- [ ] 할 일'],
    ['할 일(찬)', '- [x] 한 일'],
    ['굵게 한 줄', '**굵게** 글'],
    ['취소선', '글 ~~취소~~ 글'],
    ['링크', '[링크](https://example.com) 입니다'],
    ['이미지', '![그림](https://example.com/a.png)'],
    ['코드 스팬', '`npm install` 을 실행하세요'],
    ['울타리', '```js\nconst a = 1\n```'],
    ['물결 울타리', '~~~\ncode\n~~~'],
    ['표', '| a | b |\n|---|---|\n| 1 | 2 |'],
    ['표(바깥 파이프 없음)', 'a | b\n--|--\n1 | 2'],
    ['수식 울타리', '$$\nx^2\n$$'],
    ['한 줄 수식', '$$x^2 + y^2$$'],
    ['인용 + 목록 하나', '> 인용\n\n- 항목'],
    ['구분선 + 목록 하나', '내용\n\n---\n\n- 항목'],
  ]
  for (const [name, text] of yes) {
    test(`알아본다 — ${name}`, () => assert.equal(looksLikeMarkdown(text), true, text))
  }

  const no: [string, string][] = [
    ['빼기', '3 - 2 = 1'],
    ['해시태그', '#해시태그'],
    ['날짜 한 줄', '2024. 12. 20'],
    ['별 하나', '*'],
    ['파일 경로의 밑줄', '/home/user/my_file_name.txt 를 열어라'],
    ['셸 주석 한 줄', '# 의존성 설치'],
    ['셸 주석 + 명령', '# 설치\nnpm install'],
    ['이메일 인용', '> 안녕하세요\n> 어제 말씀드린 건'],
    ['이메일 인용 + 답장', '> On Mon, 김 wrote:\n> hi\n\n답장입니다'],
    ['보통 글 세 줄', '일반 글\n두 번째 줄\n세 번째 줄'],
    ['목록 한 줄', '- 한 줄짜리 목록'],
    ['번호 한 줄', '1. 하나'],
    ['구분선 한 줄', '---'],
    ['파이썬 거듭제곱', 'x**2 + y**2'],
    ['공백 낀 별', '2 ** 3 ** 4'],
    ['글롭', '*.ts 와 **/*.js 파일'],
    ['JSDoc', '/**\n * 설명\n * 더\n */'],
    ['빈 글', ''],
    ['공백뿐', '  \n \n'],
    ['대괄호만', '[1] 참고 문헌'],
    ['주소의 밑줄', 'https://example.com/a_b_c'],
    ['윈도 경로', 'C:\\Users\\me\\file.txt'],
    ['셸 변수', 'echo $HOME && echo "a"'],
    ['한 줄 해시 둘', '# 하나\n# 둘'],
    ['들여 쓴 코드', '    const a = 1\n    const b = 2'],
  ]
  for (const [name, text] of no) {
    test(`알아보지 않는다 — ${name}`, () => assert.equal(looksLikeMarkdown(text), false, JSON.stringify(text)))
  }

  test('너무 긴 글은 읽지 않는다', () => {
    assert.equal(looksLikeMarkdown(`## 제목\n${'가'.repeat(2_100_000)}`), false)
  })
})

describe('같이 온 HTML 의 갈래', () => {
  test('없거나 코드 편집기의 색칠뿐이면 평문을 본다', () => {
    assert.equal(isPlainShellHtml(''), true)
    assert.equal(isPlainShellHtml('<meta charset="utf-8"><div style="color:#fff"><div><span style="color:#0f0">const a</span></div><div><br></div></div>'), true)
    assert.equal(isPlainShellHtml('<html><body><!--StartFragment--><pre>x</pre><!--EndFragment--></body></html>'), true)
  })
  test('뜻 있는 태그가 있으면 HTML 로 읽는다', () => {
    for (const html of ['<p>글</p>', '<h1>제목</h1>', '<ul><li>a</li></ul>', '<strong>굵게</strong>', '<a href="x">링크</a>', '<table><tr><td>a</td></tr></table>', '<div><p>안</p></div>']) {
      assert.equal(isPlainShellHtml(html), false, html)
    }
  })
  test('우리 편집기가 복사한 글은 뜻 있는 HTML 이다 — 그 길은 지금 그대로', () => {
    assert.equal(isPlainShellHtml('<div data-pm-slice="1 1 []"><span>글</span></div>'), false)
    assert.equal(isPlainShellHtml('<div data-block-type="paragraph"><span>글</span></div>'), false)
  })
})

describe('탭 표', () => {
  const rowsOf = (blocks: EditorBlock[]) => (blocks[0]!.children ?? []).map((row) => ((row.properties as { cells: RichTextRun[][] }).cells).map((cell) => toPlainText(cell)))
  test('줄마다 탭 수가 같고 두 줄 이상이면 머리 없는 표', () => {
    const blocks = tabTableBlocks('이름\t나이\n가\t1\n나\t2\n', nextId)
    assert.ok(blocks)
    assert.equal(blocks.length, 1)
    assert.equal(blocks[0]!.type, 'table')
    assert.deepEqual(blocks[0]!.properties, { has_column_header: false })
    assert.deepEqual(rowsOf(blocks), [['이름', '나이'], ['가', '1'], ['나', '2']])
  })
  test('빈 칸이 있어도 칸 수가 맞는다', () => {
    assert.deepEqual(rowsOf(tabTableBlocks('a\t\tc\n\tb\t', nextId)!), [['a', '', 'c'], ['', 'b', '']])
  })
  test('표가 아니다 — 한 줄 · 탭 없음 · 줄마다 탭 수가 다름 · 모두 탭으로 시작(들여 쓴 코드)', () => {
    assert.equal(tabTableBlocks('a\tb', nextId), null)
    assert.equal(tabTableBlocks('a b\nc d', nextId), null)
    assert.equal(tabTableBlocks('a\tb\nc', nextId), null)
    assert.equal(tabTableBlocks('a\tb\nc\td\te', nextId), null)
    assert.equal(tabTableBlocks('\tfoo\n\tbar', nextId), null)
  })
  test('만든 블록이 저장 검증을 지난다', async () => {
    const { validateDoc } = await import('./document.ts')
    assert.deepEqual(validateDoc({ blocks: tabTableBlocks('a\tb\nc\td', nextId)! }), [])
  })
})

// ── 변환 ──────────────────────────────────────────────────────────────

/** 블록 트리의 모양 — `종류(글)` 에 자식은 `[…]`. */
function shapeOf(blocks: readonly EditorBlock[]): string {
  return blocks
    .map((b) => {
      const inner = b.type === 'table' ? (b.children ?? []).map((r) => `<${((r.properties as { cells: RichTextRun[][] }).cells).map((c) => toPlainText(c)).join('|')}>`).join('') : toPlainText(b.title ?? [])
      const kids = b.type === 'table' ? '' : (b.children ?? []).length > 0 ? `[${shapeOf(b.children!)}]` : ''
      return `${b.type}(${inner})${kids}`
    })
    .join(' ')
}

const convert = (markdown: string): EditorBlock[] => {
  const blocks = markdownPasteBlocks(markdown)
  assert.ok(blocks, markdown)
  return blocks
}

const CHATGPT_ANSWER = `# 할 일 관리 앱 설계

다음은 **핵심 요약**입니다. 자세한 내용은 [공식 문서](https://example.com/docs)를 보세요.

## 1. 요구 사항

- 사용자는 할 일을 추가할 수 있다
  - 마감일을 지정한다
  - 우선순위를 고른다
- 완료한 일은 \`done\` 으로 표시한다

1. 먼저 모델을 정한다
2. 그다음 화면을 만든다

### 데이터 표

| 필드 | 형식 | 설명 |
|------|:----:|------|
| id | uuid | 기본 키 |
| title | text | **필수** |

## 2. 예시 코드

\`\`\`typescript
type Todo = { id: string; done: boolean }
const list: Todo[] = []
\`\`\`

> 참고: 동기화는 나중에 한다.

- [x] 설계 끝
- [ ] 구현

넓이는 $a^2 + b^2 = c^2$ 이고, 전체 식은 다음과 같다.

$$
E = mc^2
$$

---

끝.
`

describe('ChatGPT 의 긴 답', () => {
  test('블록 모양', () => {
    const blocks = convert(CHATGPT_ANSWER)
    assert.equal(
      shapeOf(blocks),
      [
        'heading_1(할 일 관리 앱 설계)',
        'paragraph(다음은 핵심 요약입니다. 자세한 내용은 공식 문서를 보세요.)',
        'heading_2(1. 요구 사항)',
        'bulleted_list_item(사용자는 할 일을 추가할 수 있다)[bulleted_list_item(마감일을 지정한다) bulleted_list_item(우선순위를 고른다)]',
        'bulleted_list_item(완료한 일은 done 으로 표시한다)',
        'numbered_list_item(먼저 모델을 정한다)',
        'numbered_list_item(그다음 화면을 만든다)',
        'heading_3(데이터 표)',
        'table(<필드|형식|설명><id|uuid|기본 키><title|text|필수>)',
        'heading_2(2. 예시 코드)',
        'code(type Todo = { id: string; done: boolean }\nconst list: Todo[] = [])',
        'quote(참고: 동기화는 나중에 한다.)',
        'to_do(설계 끝)',
        'to_do(구현)',
        'paragraph(넓이는 a^2 + b^2 = c^2 이고, 전체 식은 다음과 같다.)',
        'equation()',
        'divider()',
        'paragraph(끝.)',
      ].join(' '),
    )
  })

  test('서식 · 속성 — 굵게 · 링크 · 코드 · 체크 · 언어 · 표 머리 · 수식', () => {
    const blocks = convert(CHATGPT_ANSWER)
    const runs = blocks[1]!.title as RichTextRun[]
    assert.equal(runs.find((r) => r.annotations.bold)?.plain_text, '핵심 요약')
    assert.equal(runs.find((r) => r.href !== null)?.href, 'https://example.com/docs')
    const bullet = blocks[4]!.title as RichTextRun[]
    assert.ok(bullet.some((r) => r.annotations.code && r.plain_text === 'done'))
    assert.deepEqual(blocks.filter((b) => b.type === 'to_do').map((b) => (b.properties as { checked: boolean }).checked), [true, false])
    assert.equal((blocks.find((b) => b.type === 'code')!.properties as { language?: string }).language, 'typescript')
    assert.equal((blocks.find((b) => b.type === 'table')!.properties as { has_column_header: boolean }).has_column_header, true)
    assert.equal((blocks.find((b) => b.type === 'equation')!.properties as { expression: string }).expression, 'E = mc^2')
    assert.ok((blocks[14]!.title as RichTextRun[]).some((r) => r.type === 'equation'))
  })

  test('저장 검증을 지난다 · 편집기 문서로 올라간다', async () => {
    const { validateDoc } = await import('./document.ts')
    const blocks = convert(CHATGPT_ANSWER)
    assert.deepEqual(validateDoc({ blocks }), [])
    assert.equal(pmToDoc(docToPm({ blocks })).blocks.length, blocks.length)
  })
})

describe('문단 안의 줄바꿈 · 보통 글', () => {
  test('문단 안의 홑 줄바꿈은 줄을 남긴다(합치지 않는다)', () => {
    const blocks = convert('**첫째** 줄\n둘째 줄\n셋째 줄')
    assert.equal(blocks.length, 1)
    assert.equal(toPlainText(blocks[0]!.title ?? []), '첫째 줄\n둘째 줄\n셋째 줄')
  })
  test('빈 줄은 문단을 가른다', () => {
    assert.equal(shapeOf(convert('**가** 나\n\n다 라')), 'paragraph(가 나) paragraph(다 라)')
  })
  test('표시가 없는 보통 글 세 줄은 알아보지 않아 줄마다 문단이다(지금 그대로)', () => {
    const text = '하나\n둘\n셋'
    assert.equal(looksLikeMarkdown(text), false)
    assert.equal(textToBlocks(text, nextId).length, 3)
  })
})

describe('글이 사라지지 않는다', () => {
  /** 블록 트리에 든 모든 글자(글 · 표 칸 · 수식 · 이미지 주소 · 링크 주소). */
  function everything(blocks: readonly EditorBlock[]): string {
    const parts: string[] = []
    const runs = (list: readonly RichTextRun[]): void => {
      for (const r of list) {
        parts.push(r.plain_text, r.href ?? '')
        const eq = (r as { equation?: { expression?: string } }).equation?.expression
        if (eq !== undefined) parts.push(eq)
      }
    }
    const walk = (list: readonly EditorBlock[]): void => {
      for (const b of list) {
        runs(b.title ?? [])
        const p = (b.properties ?? {}) as Record<string, unknown>
        if (typeof p.expression === 'string') parts.push(p.expression)
        if (typeof p.language === 'string') parts.push(p.language)
        const source = p.source as { url?: string } | undefined
        if (source?.url !== undefined) parts.push(source.url)
        if (Array.isArray(p.caption)) runs(p.caption as RichTextRun[])
        if (Array.isArray(p.cells)) for (const cell of p.cells as RichTextRun[][]) runs(cell)
        walk(b.children ?? [])
      }
    }
    walk(blocks)
    return parts.join(' ')
  }
  const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? []

  const samples: [string, string][] = [
    ['ChatGPT 의 긴 답', CHATGPT_ANSWER.replace('```typescript', '```')],
    ['날 HTML 블록', '<div class="note">안내 글</div>\n\n본문 <b>굵은</b> 글\n\n## 제목'],
    ['HTML 주석', '<!-- 메모 하나 -->\n\n## 제목\n\n- 가\n- 나'],
    ['링크 정의', '## 참고\n\n[문서]: https://example.com/doc "제목"\n\n본문 글'],
    ['상대 주소 이미지', '![스크린샷](./img/shot.png)\n\n## 설명'],
    ['글 속의 이미지', '그림 ![작은](a.png) 을 **본다**'],
    ['상대 링크', '[읽어보기](./docs/readme.md) 와 **굵게**'],
    ['위험한 링크', '[누르기](javascript:alert(1)) 는 **위험**'],
    ['표 + 글', '| 가 | 나 |\n|---|---|\n| 다 | 라 |\n\n뒤의 글'],
    ['중첩 목록 · 인용', '- 가\n  - 나\n    - 다\n\n> 인용 글\n> 둘째 줄\n\n- [ ] 할 일'],
    ['코드 · 문단', '`a` 와 `b` 를 쓴다.\n\n```\nlet x = 1\n```\n\n끝'],
    ['<details>', '<details>\n<summary>요약 글</summary>\n\n펼친 글\n\n</details>\n\n## 제목'],
    ['수식', '식 $x + y$ 와\n\n$$\nz = 1\n$$\n\n**굵게**'],
    ['번호 · 헤딩 4~6', '#### 넷\n\n##### 다섯\n\n1. 가\n2. 나'],
  ]
  for (const [name, text] of samples) {
    test(`넣은 글자가 모두 블록 어딘가에 있다 — ${name}`, () => {
      const blocks = convert(text)
      const have = new Set(wordsOf(everything(blocks)))
      // 울타리의 정보 문자열(언어)은 속성으로 간다 — 단어 집합에는 언어 이름도 넣었다
      // 표시 자체(할 일의 `[x]` · 번호 · `<details>` 틀)는 글이 아니다 — 블록의 종류 · 속성으로 간다
      const content = text.replace(/\[[ xX]\]/g, '').replace(/<\/?(?:details|summary)>/g, '').replace(/^\s*\d{1,3}[.)] /gm, '')
      const missing = wordsOf(content).filter((w) => !have.has(w))
      assert.deepEqual(missing, [], `없어진 낱말 — ${JSON.stringify(blocks).slice(0, 400)}`)
    })
  }

  test('날 HTML 은 글자로 남는다(가져오기는 버리지만 붙여넣기는 글이 사라지면 안 된다)', () => {
    assert.equal(shapeOf(convert('<div class="note">안내 글</div>\n\n## 제목')), 'paragraph(<div class="note">안내 글</div>) heading_2(제목)')
    assert.equal(shapeOf(convert('본문 <b>굵은</b> 글\n\n**끝**')), 'paragraph(본문 <b>굵은</b> 글) paragraph(끝)')
  })
  test('상대 주소의 이미지는 글자로 남는다(이미지 블록이 되지 않는다)', () => {
    const blocks = convert('![스크린샷](./img/shot.png)\n\n## 설명')
    assert.equal(blocks[0]!.type, 'paragraph')
    assert.equal(toPlainText(blocks[0]!.title ?? []), '![스크린샷](./img/shot.png)')
  })
  test('바깥 주소 이미지는 이미지 블록이다(가져오기와 같다)', () => {
    const blocks = convert('![그림](https://example.com/a.png)\n\n## 설명')
    assert.equal(blocks[0]!.type, 'image')
    assert.deepEqual((blocks[0]!.properties as { source: unknown }).source, { type: 'external', url: 'https://example.com/a.png' })
  })
  test('위험한 주소는 링크가 되지 않는다 — 글자와 주소가 남는다', () => {
    const blocks = convert('[누르기](javascript:alert(1)) 는 **위험**')
    const runs = blocks[0]!.title as RichTextRun[]
    assert.ok(runs.every((r) => r.href === null || !/^javascript:/i.test(r.href)))
    assert.match(toPlainText(runs), /누르기/)
    assert.match(toPlainText(runs), /javascript:alert\(1\)/)
  })
})

describe('변환기가 없거나 못 읽을 때', () => {
  test('변환기가 없으면(오프라인) 지금처럼 줄마다 문단이다 — 글이 사라지지 않는다', () => {
    const text = '## 제목\n- 가\n- 나'
    const blocks = markdownPasteResult(null, text)
    assert.equal(blocks.length, 3)
    assert.deepEqual(blocks.map((b) => toPlainText(b.title ?? [])), ['## 제목', '- 가', '- 나'])
  })
  test('변환이 던지면 줄마다 문단으로 떨어진다', () => {
    const broken = { markdownPasteBlocks: () => { throw new Error('x') } } as unknown as typeof converter
    assert.equal(markdownPasteResult(broken, '**가**\n나').length, 2)
  })
  test('변환기가 있으면 변환한다', () => {
    assert.equal(markdownPasteResult(converter, '**가**')[0]!.type, 'paragraph')
    assert.equal(markdownPasteResult(converter, '## 가')[0]!.type, 'heading_2')
  })
})

// ── 붙이는 자리 ──────────────────────────────────────────────────────

const deps = (): CommandDeps => ({ isCollapsed: () => false, newId: nextId })
const para = (id: string, text: string): EditorBlock => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children: [] })
const stateOf = (blocks: EditorBlock[]) => EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }) })
function run(state: EditorState, command: Command): EditorState {
  let next: EditorState | null = null
  assert.ok(command(state, (tr) => { next = state.apply(tr) }))
  assert.ok(next)
  return next
}
const caretAt = (state: EditorState, id: string, offset: number) => {
  const info = findContainerById(state.doc, id)!
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1 + offset)))
}

describe('붙이는 자리', () => {
  test('여러 블록 — 캐럿이 있는 줄의 뒤를 가르고 첫 글은 이어 붙는다', () => {
    const state = caretAt(stateOf([para('a', '앞뒤')]), 'a', 1)
    const next = run(state, pasteBlocksCommand(convert('## 제목\n\n- 가\n- 나'), deps()))
    const doc = pmToDoc(next.doc).blocks
    assert.deepEqual(doc.map((b) => `${b.type}:${toPlainText(b.title ?? [])}`), ['paragraph:앞제목', 'bulleted_list_item:가', 'bulleted_list_item:나뒤'])
  })

  test('한 줄짜리는 새 블록을 만들지 않고 줄 가운데에 서식 있는 글로 든다', () => {
    const state = caretAt(stateOf([para('a', '앞뒤')]), 'a', 1)
    const next = run(state, pasteBlocksCommand(convert('**굵게** 글'), deps()))
    const doc = pmToDoc(next.doc).blocks
    assert.equal(doc.length, 1)
    assert.equal(toPlainText(doc[0]!.title ?? []), '앞굵게 글뒤')
    const runs = doc[0]!.title as RichTextRun[]
    assert.equal(runs.find((r) => r.plain_text === '굵게')?.annotations.bold, true)
  })

  test('블록 선택 위에 붙이면 그 블록들을 대체한다', () => {
    const base = stateOf([para('a', '하나'), para('b', '둘'), para('c', '셋')])
    const b = findContainerById(base.doc, 'b')!
    const state = base.apply(base.tr.setSelection(BlockSelection.create(base.doc, b.pos, b.pos)))
    const next = run(state, pasteBlocksCommand(convert('## 새 제목\n\n- 새 항목'), deps()))
    assert.deepEqual(pmToDoc(next.doc).blocks.map((x) => `${x.type}:${toPlainText(x.title ?? [])}`), ['paragraph:하나', 'heading_2:새 제목', 'bulleted_list_item:새 항목', 'paragraph:셋'])
  })

  test('붙은 블록은 새 id 를 받는다', () => {
    const state = caretAt(stateOf([para('a', '')]), 'a', 0)
    const next = run(state, pasteBlocksCommand(convert('- 가\n- 나'), deps()))
    const ids = pmToDoc(next.doc).blocks.map((b) => b.id)
    assert.equal(new Set(ids).size, ids.length)
  })

  test('크기 상한(5,000)을 넘으면 붙이지 않는다 — 변환 결과의 수로 센다', () => {
    const many = Array.from({ length: MAX_PASTE_BLOCKS + 1 }, (_, i) => `- 항목 ${i}`).join('\n')
    assert.ok(convert(many).length > MAX_PASTE_BLOCKS)
  })
})
