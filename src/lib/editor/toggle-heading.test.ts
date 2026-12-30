/**
 * 토글 제목 — TH-1 (F-01-13) · 정본 §3.4 [보강 TH-1]
 *
 *   ★ 저장 — 제목 + `is_toggleable: true` 만 자식을 받는다(`acceptsChildren`) · 문서 검사도 같은 판정
 *   ★ 바꾸기 표 — 제목 → 토글 제목은 뒤 형제를 담는다(같은 · 높은 수준의 제목 · 하위 페이지 · 그룹 끝에서 멈춘다 · 중첩 · 컬럼 안에서는
 *     그 칸만) · 빈 제목 · 문단 · 여러 블록 고르기는 담지 않는다 · 토글 제목 → 자식을 못 받는 타입은 자식을 뒤 형제로(글 차례가 같다 ·
 *     접혀 있었으면 펼친다) · 받는 타입은 그대로 · 토글 ↔ 토글 제목 · 수준 바꾸기는 자식 · 블록 id 그대로 · 되돌리기 한 번에 원래대로
 *   ★ 입력 규칙(`> ` · `#`) · `/` 목록의 차례 · 블록 메뉴(표시 · 켜짐) · 모두 열기 · 목차 · 마크다운 / HTML 왕복
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { history, undo } from '@tiptap/pm/history'

import { textRun, toPlainText } from '../contracts/rich-text.ts'
import { acceptsChildren, type BlockType } from '../block/types.ts'
import { TOC_TYPE } from '../block/toc.ts'
import { pageToMarkdown } from '../export/markdown.ts'
import { pageToHtml } from '../export/html.ts'
import { markdownToDoc } from '../import/markdown.ts'
import { blockSchema } from './schema.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { applyTurnInto, expandNoted, type CommandDeps, type TurnIntoOptions } from './commands.ts'
import { BlockSelection, turnSelectionIntoCommand } from './block-selection.ts'
import { blockMenuItems, type MenuItem } from './block-menu.ts'
import { filterSlashCommands, SLASH_COMMANDS } from './slash-menu.ts'
import { collapsibleToggleIds } from './toggle-all.ts'
import { inputRulesPlugin } from './input-rules.ts'
import { tocPlugin, tocState } from './toc-plugin.ts'
import { validateDoc, type EditorBlock } from './document.ts'
import type { TurnIntoTarget } from './toggle-heading.ts'

// ── 도구 ──────────────────────────────────────────────────────────────

let counter = 0
const IDS = new Map<string, string>()
const NAMES = new Map<string, string>()
const TH = { is_toggleable: true } as const

/** 이름 붙은 블록 — 글은 이름이 기본이다(빈 글은 `text: ''`). */
function b(name: string, type: BlockType, children: EditorBlock[] = [], properties: Record<string, unknown> = {}, text = name): EditorBlock {
  const id = `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
  IDS.set(name, id)
  NAMES.set(id, name)
  return { id, type, title: text === '' ? [] : [textRun(text)], properties, format: {}, children }
}
const idOf = (name: string): string => {
  const id = IDS.get(name)
  assert.ok(id, `이름이 없다: ${name}`)
  return id
}

function stateOf(blocks: EditorBlock[], plugins = [history()]): EditorState {
  return EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins })
}

/** `이름(자식…)` — 토글 제목은 `^`. */
function shape(state: EditorState): string {
  const walk = (list: readonly EditorBlock[]): string =>
    list
      .map((x) => `${NAMES.get(x.id) ?? '?'}${x.properties?.is_toggleable === true ? '^' : ''}${x.children?.length ? `(${walk(x.children)})` : ''}`)
      .join(' ')
  return walk(pmToDoc(state.doc).blocks)
}

/** 문서 차례의 글 — 담기 · 올리기가 글을 잃거나 섞지 않았는가. */
function texts(state: EditorState): string[] {
  const out: string[] = []
  const walk = (list: readonly EditorBlock[]): void => list.forEach((x) => (out.push(toPlainText(x.title)), walk(x.children ?? [])))
  walk(pmToDoc(state.doc).blocks)
  return out
}

const typeOf = (state: EditorState, name: string): string => findContainerById(state.doc, idOf(name))!.contentNode.type.name

const DEPS: CommandDeps = { isCollapsed: () => false }

function turn(state: EditorState, name: string, target: TurnIntoTarget, deps: CommandDeps = DEPS, options: TurnIntoOptions = {}): EditorState | null {
  const info = findContainerById(state.doc, idOf(name))
  assert.ok(info)
  const tr = state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1))
  if (!applyTurnInto(tr, info.id, target, deps, 0, options)) return null
  expandNoted(tr, deps) // 보내는 쪽의 일(`turnIntoCommand` 와 같다)
  return state.apply(tr)
}

function select(state: EditorState, from: string, to = from): EditorState {
  const a = findContainerById(state.doc, idOf(from))
  const h = findContainerById(state.doc, idOf(to))
  assert.ok(a && h)
  return state.apply(state.tr.setSelection(BlockSelection.create(state.doc, a.pos, h.pos)))
}

// ── 저장 ──────────────────────────────────────────────────────────────

describe('저장 — 토글 제목만 자식을 받는다', () => {
  test('acceptsChildren · 문서 검사', () => {
    assert.equal(acceptsChildren('heading_1', TH), true)
    assert.equal(acceptsChildren('heading_1', {}), false)
    assert.equal(acceptsChildren('heading_2', { is_toggleable: 'true' }), false, '참(true)만')
    assert.equal(acceptsChildren('heading_3', { is_toggleable: false }), false)
    assert.equal(acceptsChildren('paragraph'), true)
    assert.equal(acceptsChildren('divider', TH), false, '제목이 아니면 키가 있어도')

    assert.deepEqual(validateDoc({ blocks: [b('A', 'heading_2', [b('a', 'paragraph')], TH)] }), [])
    assert.notDeepEqual(validateDoc({ blocks: [b('B', 'heading_2', [b('b', 'paragraph')])] }), [], '보통 제목 밑 자식은 문서 오류')
  })
})

// ── 바꾸기 표 ─────────────────────────────────────────────────────────

describe('★ 제목 → 토글 제목 — 뒤 형제를 담는다', () => {
  const cases: { name: string; blocks: () => EditorBlock[]; turn: string; target: TurnIntoTarget; expect: string }[] = [
    {
      name: '같은 수준의 제목에서 멈춘다(낮은 수준의 제목은 담는다)',
      blocks: () => [b('A', 'heading_2'), b('p1', 'paragraph'), b('s', 'heading_3'), b('p2', 'paragraph'), b('B', 'heading_2'), b('p3', 'paragraph')],
      turn: 'A', target: 'toggle_heading_2', expect: 'A^(p1 s p2) B p3',
    },
    {
      name: '제목 1 은 다음 제목 1 까지',
      blocks: () => [b('A', 'heading_1'), b('x', 'heading_2'), b('y', 'heading_3'), b('z', 'paragraph'), b('B', 'heading_1')],
      turn: 'A', target: 'toggle_heading_1', expect: 'A^(x y z) B',
    },
    {
      name: '제목 3 은 더 높은 제목에서도 멈춘다',
      blocks: () => [b('A', 'heading_3'), b('a', 'paragraph'), b('B', 'heading_1'), b('c', 'paragraph')],
      turn: 'A', target: 'toggle_heading_3', expect: 'A^(a) B c',
    },
    {
      name: '그룹 끝까지',
      blocks: () => [b('before', 'paragraph'), b('A', 'heading_2'), b('a', 'paragraph'), b('t', 'toggle', [b('in', 'paragraph')])],
      turn: 'A', target: 'toggle_heading_2', expect: 'before A^(a t(in))',
    },
    {
      name: '중첩 — 그 그룹 안의 형제만',
      blocks: () => [b('T', 'toggle', [b('A', 'heading_2'), b('a', 'paragraph')]), b('out', 'paragraph')],
      turn: 'A', target: 'toggle_heading_2', expect: 'T(A^(a)) out',
    },
    {
      name: '컬럼 안 — 그 칸 밖으로 넘지 않는다',
      blocks: () => [b('CL', 'column_list', [b('C1', 'column', [b('A', 'heading_2'), b('a', 'paragraph')], {}, ''), b('C2', 'column', [b('c', 'paragraph')], {}, '')], {}, ''), b('after', 'paragraph')],
      turn: 'A', target: 'toggle_heading_2', expect: 'CL(C1(A^(a)) C2(c)) after',
    },
    {
      name: '하위 페이지에서 멈춘다(자리 규칙)',
      blocks: () => [b('A', 'heading_2'), b('a', 'paragraph'), b('P', 'page', [], {}, ''), b('c', 'paragraph')],
      turn: 'A', target: 'toggle_heading_2', expect: 'A^(a) P c',
    },
    {
      name: '빈 제목은 담지 않는다',
      blocks: () => [b('A', 'heading_2', [], {}, ''), b('a', 'paragraph')],
      turn: 'A', target: 'toggle_heading_2', expect: 'A^ a',
    },
    {
      name: '문단(빈 줄의 `/`)은 담지 않는다',
      blocks: () => [b('A', 'paragraph'), b('a', 'paragraph')],
      turn: 'A', target: 'toggle_heading_1', expect: 'A^ a',
    },
    {
      name: '수준을 바꿔 켜도 새 수준으로 멈춘다',
      blocks: () => [b('A', 'heading_3'), b('a', 'paragraph'), b('B', 'heading_2'), b('c', 'paragraph'), b('C', 'heading_1')],
      turn: 'A', target: 'toggle_heading_2', expect: 'A^(a) B c C',
    },
  ]
  for (const c of cases) {
    test(c.name, () => {
      const before = stateOf(c.blocks())
      const after = turn(before, c.turn, c.target)
      assert.ok(after)
      assert.equal(shape(after), c.expect)
      assert.deepEqual(texts(after), texts(before), '글의 차례가 같다')
      assert.equal(findContainerById(after.doc, idOf(c.turn))?.id, idOf(c.turn), '블록 id 그대로')
    })
  }

  test('여러 블록을 고른 바꾸기는 담지 않는다 — 고른 블록마다', () => {
    const state = select(stateOf([b('A', 'heading_2'), b('a', 'paragraph'), b('B', 'heading_2')]), 'A', 'a')
    let next: EditorState | null = null
    assert.ok(turnSelectionIntoCommand('toggle_heading_2', DEPS)(state, (tr) => (next = state.apply(tr))))
    assert.ok(next)
    assert.equal(shape(next), 'A^ a^ B')
  })

  test('하나만 고른 바꾸기는 담는다', () => {
    const state = select(stateOf([b('A', 'heading_2'), b('a', 'paragraph'), b('B', 'heading_2')]), 'A')
    let next: EditorState | null = null
    assert.ok(turnSelectionIntoCommand('toggle_heading_2', DEPS)(state, (tr) => (next = state.apply(tr))))
    assert.ok(next)
    assert.equal(shape(next), 'A^(a) B')
  })

  test('되돌리기 한 번이면 원래대로', () => {
    const before = stateOf([b('A', 'heading_2'), b('a', 'paragraph'), b('c', 'paragraph')])
    const after = turn(before, 'A', 'toggle_heading_2')
    assert.ok(after)
    let undone: EditorState | null = null
    assert.ok(undo(after, (tr) => (undone = after.apply(tr))))
    assert.ok(undone)
    assert.ok((undone as EditorState).doc.eq(before.doc))
  })
})

describe('★ 토글 제목 → 다른 것', () => {
  const start = () => [b('A', 'heading_2', [b('a', 'paragraph'), b('n', 'heading_3', [b('deep', 'paragraph')], TH)], TH), b('c', 'paragraph')]

  test('자식을 못 받는 타입(보통 제목 · 코드)은 자식을 바로 뒤 형제로 — 글의 차례가 같다', () => {
    for (const target of ['heading_2', 'heading_1', 'code'] as const) {
      const before = stateOf(start())
      const after = turn(before, 'A', target)
      assert.ok(after, target)
      assert.equal(shape(after), 'A a n^(deep) c', target)
      assert.deepEqual(texts(after), texts(before), target)
    }
  })

  test('접혀 있었으면 펼친다(숨은 글이 사라지지 않게)', () => {
    const expanded: string[] = []
    const after = turn(stateOf(start()), 'A', 'heading_2', { isCollapsed: (id) => id === idOf('A'), expand: (id) => expanded.push(id) })
    assert.ok(after)
    assert.equal(shape(after), 'A a n^(deep) c')
    assert.deepEqual(expanded, [idOf('A')])
  })

  test('자식을 받는 타입(문단 · 할 일 · 토글)은 자식 그대로', () => {
    for (const [target, node] of [['paragraph', 'paragraph'], ['to_do', 'to_do'], ['toggle', 'toggle']] as const) {
      const after = turn(stateOf(start()), 'A', target)
      assert.ok(after, target)
      assert.equal(shape(after), 'A(a n^(deep)) c', target)
      assert.equal(typeOf(after, 'A'), node)
    }
  })

  test('토글 ↔ 토글 제목 · 수준 바꾸기 — 자식 · id · 접힘 그대로', () => {
    const fromToggle = turn(stateOf([b('T', 'toggle', [b('t1', 'paragraph')])]), 'T', 'toggle_heading_1')
    assert.ok(fromToggle)
    assert.equal(shape(fromToggle), 'T^(t1)')
    assert.equal(typeOf(fromToggle, 'T'), 'heading_1')

    const expanded: string[] = []
    const level = turn(stateOf(start()), 'A', 'toggle_heading_3', { isCollapsed: () => true, expand: (id) => expanded.push(id) })
    assert.ok(level)
    assert.equal(shape(level), 'A^(a n^(deep)) c')
    assert.equal(typeOf(level, 'A'), 'heading_3')
    assert.deepEqual(expanded, [], '접힘을 건드리지 않는다')
  })

  test('글이 있으면 글 없는 타입으로 바꾸지 않는다 · 같은 것으로는 바꾸지 않는다', () => {
    assert.equal(turn(stateOf(start()), 'A', 'divider'), null)
    assert.equal(turn(stateOf(start()), 'A', 'toggle_heading_2'), null)
    assert.equal(turn(stateOf([b('H', 'heading_2')]), 'H', 'heading_2'), null)
  })
})

// ── 입력 규칙 ─────────────────────────────────────────────────────────

/** 한 글자씩 친다(입력 규칙은 마지막 글자가 방아쇠다 — `input-rules.test.ts` 와 같은 도구). */
function typeText(state: EditorState, text: string): EditorState {
  let current = state
  const plugin = current.plugins.find((p) => p.props.handleTextInput)
  assert.ok(plugin)
  for (const char of text) {
    const { from, to } = current.selection
    const view = { state: current, dispatch: (tr: ReturnType<EditorState['tr']['insertText']>) => (current = current.apply(tr)), composing: false }
    if (!plugin.props.handleTextInput?.call(plugin, view as never, from, to, char, () => current.tr)) current = current.apply(current.tr.insertText(char, from, to))
  }
  return current
}

function caretAtStart(state: EditorState, name: string): EditorState {
  const info = findContainerById(state.doc, idOf(name))
  assert.ok(info)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1)))
}

describe('입력 규칙', () => {
  test('제목 맨 앞의 `> ` — 그 수준의 토글 제목(뒤 형제를 담는다)', () => {
    const state = typeText(caretAtStart(stateOf([b('A', 'heading_2'), b('a', 'paragraph')], [inputRulesPlugin()]), 'A'), '> ')
    assert.equal(shape(state), 'A^(a)')
    assert.equal(typeOf(state, 'A'), 'heading_2')
    assert.deepEqual(texts(state), ['A', 'a'], '`> ` 는 지운다')
  })

  test('토글 · 토글 제목 맨 앞의 `#` · `##` — 그 수준의 토글 제목(자식 그대로)', () => {
    const fromToggle = typeText(caretAtStart(stateOf([b('T', 'toggle', [b('t', 'paragraph')])], [inputRulesPlugin()]), 'T'), '## ')
    assert.equal(shape(fromToggle), 'T^(t)')
    assert.equal(typeOf(fromToggle, 'T'), 'heading_2')
    const level = typeText(caretAtStart(stateOf([b('H', 'heading_3', [b('h', 'paragraph')], TH)], [inputRulesPlugin()]), 'H'), '# ')
    assert.equal(shape(level), 'H^(h)')
    assert.equal(typeOf(level, 'H'), 'heading_1')
  })

  test('토글 제목의 `> ` 는 글로 남는다', () => {
    const state = typeText(caretAtStart(stateOf([b('H', 'heading_1', [], TH)], [inputRulesPlugin()]), 'H'), '> ')
    assert.equal(shape(state), 'H^')
    assert.deepEqual(texts(state), ['> H'])
  })
})

// ── 메뉴 ──────────────────────────────────────────────────────────────

describe('메뉴', () => {
  test('`/토글` 은 토글 바로 뒤에 토글 제목 1 · 2 · 3', () => {
    const ids = filterSlashCommands('토글').map((c) => c.id)
    assert.deepEqual(ids.slice(0, 4), ['toggle', 'toggle_heading_1', 'toggle_heading_2', 'toggle_heading_3'])
    // 메뉴는 공백에서 닫힌다 — 붙여 친 꼴로 찾는다(라벨의 공백을 뺀 꼴 · 별칭)
    assert.deepEqual(filterSlashCommands('toggleh2').map((c) => c.id), ['toggle_heading_2'])
    assert.deepEqual(filterSlashCommands('토글제목3').map((c) => c.id), ['toggle_heading_3'])
    assert.deepEqual(filterSlashCommands('토글헤딩1').map((c) => c.id), ['toggle_heading_1'])
    const typeable = SLASH_COMMANDS.filter((c) => c.kind === 'toggle_heading').flatMap((c) => c.aliases)
    assert.ok(typeable.length > 0 && typeable.every((a) => !/\s/.test(a)), '공백이 든 별칭은 칠 수 없다')
    assert.deepEqual(filterSlashCommands('제목1').map((c) => c.id), ['heading_1'], '보통 제목 찾기는 그대로')
  })

  test('블록 메뉴의 바꾸기 — 토글 뒤에 서고 지금 값에 표시 · 자식 있는 문단도 토글 제목으로는 바꿀 수 있다', () => {
    const turnInto = (state: EditorState): readonly MenuItem[] => blockMenuItems(state, DEPS).find((i) => i.id === 'turn_into')!.children!
    const onHeading = turnInto(select(stateOf([b('A', 'heading_2', [b('a', 'paragraph')], TH)]), 'A'))
    const ids = onHeading.map((i) => i.id)
    assert.deepEqual(ids.slice(ids.indexOf('turn_into:toggle'), ids.indexOf('turn_into:toggle') + 4), [
      'turn_into:toggle', 'turn_into:toggle_heading_1', 'turn_into:toggle_heading_2', 'turn_into:toggle_heading_3',
    ])
    assert.deepEqual(onHeading.filter((i) => i.checked).map((i) => i.id), ['turn_into:toggle_heading_2'])
    assert.equal(onHeading.find((i) => i.id === 'turn_into:heading_2')?.enabled, true, '끄기는 자식을 올린다')
    assert.equal(onHeading.find((i) => i.id === 'turn_into:toggle_heading_1')?.label, '토글 제목 1')

    const onParent = turnInto(select(stateOf([b('P', 'paragraph', [b('p', 'paragraph')])]), 'P'))
    assert.equal(onParent.find((i) => i.id === 'turn_into:heading_1')?.enabled, false)
    assert.equal(onParent.find((i) => i.id === 'turn_into:toggle_heading_1')?.enabled, true)
  })

  test('메뉴를 여는 것(켜짐 판정)은 접힌 토글 제목을 펴지 않는다 — 고른 뒤에만 편다', () => {
    const expanded: string[] = []
    const deps: CommandDeps = { isCollapsed: () => true, expand: (id) => expanded.push(id) }
    const state = select(stateOf([b('A', 'heading_2', [b('a', 'paragraph')], TH)]), 'A')
    const items = blockMenuItems(state, deps).find((i) => i.id === 'turn_into')!.children!
    assert.equal(items.find((i) => i.id === 'turn_into:heading_2')?.enabled, true)
    assert.deepEqual(expanded, [], '판정만으로는 펴지 않는다')
    assert.equal(turnSelectionIntoCommand('heading_2', deps)(state), true, 'dispatch 없는 물음')
    assert.deepEqual(expanded, [])
    let next: EditorState | null = null
    turnSelectionIntoCommand('heading_2', deps)(state, (tr) => (next = state.apply(tr)))
    assert.ok(next)
    assert.deepEqual(expanded, [idOf('A')], '고르면 편다')
  })

  test('모두 열기 · 닫기는 토글 제목도 센다(자식 있는 것만)', () => {
    const doc = docToPm({ blocks: [b('A', 'heading_1', [b('a', 'paragraph')], TH), b('E', 'heading_2', [], TH), b('T', 'toggle', [b('t', 'paragraph')]), b('H', 'heading_3')] })
    assert.deepEqual(collapsibleToggleIds(doc), [idOf('A'), idOf('T')])
  })

  test('목차 — 토글 제목과 그 안의 제목이 선다', () => {
    const state = stateOf([b('toc', TOC_TYPE as BlockType, [], {}, ''), b('A', 'heading_1', [b('inner', 'heading_2'), b('x', 'paragraph')], TH), b('B', 'heading_2')], [tocPlugin()])
    assert.deepEqual(tocState(state).entries.map((e) => e.id), [idOf('A'), idOf('inner'), idOf('B')])
  })
})

// ── 내보내기 · 가져오기 ───────────────────────────────────────────────

describe('내보내기 · 가져오기', () => {
  const NO_LINKS = { page: () => null, image: () => null }
  const page = () => ({
    title: [textRun('T')],
    doc: {
      blocks: [
        b('A', 'heading_2', [b('a', 'paragraph'), b('n', 'heading_3', [b('deep', 'paragraph')], TH)], TH),
        b('E', 'heading_1', [], TH),
        b('H', 'heading_3'),
      ],
    },
  })
  /** 비교의 정규형 — id 는 가져오기가 새로 만든다. */
  const canon = (list: readonly EditorBlock[]): unknown[] =>
    list.map((x) => ({ type: x.type, text: toPlainText(x.title), toggle: x.properties?.is_toggleable === true, children: canon(x.children ?? []) }))

  test('마크다운 왕복 — 같은 블록(수준 · 자식)', () => {
    const { markdown } = pageToMarkdown(page(), NO_LINKS, { untitled: 'x' })
    assert.match(markdown, /<details>\n<summary><h2>A<\/h2><\/summary>\n\na\n\n<details>\n<summary><h3>n<\/h3><\/summary>/)
    const back = markdownToDoc(markdown)
    assert.deepEqual(canon(back.doc.blocks), canon(page().doc.blocks))
    assert.deepEqual(validateDoc(back.doc), [])
  })

  test('HTML — `<details><summary><hN>` · 인쇄는 펼친 채', () => {
    const { html } = pageToHtml(page(), NO_LINKS, { untitled: 'x' })
    assert.match(html, /<details>\n<summary><h3>A<\/h3><\/summary>\n<p>a<\/p>/)
    assert.match(html, /<h4>H<\/h4>/, '보통 제목은 그대로')
    const print = pageToHtml(page(), NO_LINKS, { untitled: 'x', print: true }).html
    assert.match(print, /<details open>\n<summary><h3>A<\/h3><\/summary>/)
    assert.doesNotMatch(print, /<details>/)
  })
})
