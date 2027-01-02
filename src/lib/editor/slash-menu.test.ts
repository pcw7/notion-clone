/**
 * 슬래시 메뉴 — F-01-04
 *
 * 트리거 조건과 종료 조건이 이 파일의 요점이다. 둘 다 정본이 엣지 케이스로
 * 명시했고, 틀리면 `https://` 를 칠 때마다 메뉴가 뜬다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'

import { textRun } from '../contracts/rich-text.ts'
import { BODY_BLOCK_TYPES, MVP_BLOCK_TYPES } from '../block/types.ts'
import { blockSchema } from './schema.ts'
import { docToPm } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import {
  SLASH_COMMANDS,
  closeSlashMenu,
  createdTypeOf,
  filterSlashCommands,
  runAiBlockSlashCommand,
  runSlashCommand,
  slashMenuPlugin,
  slashMenuState,
} from './slash-menu.ts'
import type { EditorBlock } from './document.ts'
import { pmToDoc } from './pm-adapter.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

function blk(id: string, type = 'paragraph', text = ''): EditorBlock {
  return {
    id,
    type: type as EditorBlock['type'],
    title: text === '' ? [] : [textRun(text)],
    properties: {},
    format: {},
    children: [],
  }
}

function stateWith(blocks: EditorBlock[]): EditorState {
  return EditorState.create({
    schema: blockSchema,
    doc: docToPm({ blocks }),
    plugins: [slashMenuPlugin()],
  })
}

function caretAt(state: EditorState, blockId: string, offset: number): EditorState {
  const info = findContainerById(state.doc, blockId)
  assert.ok(info, `블록을 찾지 못했다: ${blockId}`)
  return state.apply(
    state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1 + offset)),
  )
}

/** 한 글자씩 타이핑. 플러그인 상태는 트랜잭션마다 갱신된다. */
function type(state: EditorState, text: string): EditorState {
  let current = state
  for (const char of text) {
    const { from, to } = current.selection
    current = current.apply(current.tr.insertText(char, from, to))
  }
  return current
}

const deps = { isCollapsed: () => false }

function firstContent(state: EditorState) {
  return state.doc.child(0).child(0).child(0)
}

// ── 카탈로그 ──────────────────────────────────────────────────────────

describe('커맨드 카탈로그', () => {
  test('레지스트리의 본문 블록 타입이 모두 있다 — MVP 12종 + 코드(8a-1)', () => {
    // 카탈로그가 Record<BodyBlockType, …> 이라 타입 검사도 강제하지만,
    // 목록이 실제로 생성되는지 런타임에서도 본다.
    const blockIds = SLASH_COMMANDS.filter((c) => c.kind === 'block').map((c) => c.id)
    assert.deepEqual(blockIds.slice().sort(), [...BODY_BLOCK_TYPES].sort())
    // 파일(F-1b) — 미디어 그룹에 이미지와 함께
    assert.ok(blockIds.includes('file'))
    for (const t of MVP_BLOCK_TYPES) assert.ok(blockIds.includes(t), t)
    assert.ok(blockIds.includes('code'))
  })

  test('하위 페이지 커맨드가 있고 블록 타입이 아니다 (F-02-13)', () => {
    const page = SLASH_COMMANDS.find((c) => c.kind === 'page')
    assert.ok(page, '/page 가 없다')
    assert.equal(page.id, 'page')
    // 블록 타입 레지스트리에는 page 가 `/` 메뉴 대상이 아니라고 적혀 있다.
    // 여기서 별도 종류로 두는 이유이고, 타입이 runSlashCommand 로 새는 것을 막는다.
    assert.equal((MVP_BLOCK_TYPES as readonly string[]).includes('page'), false)
  })

  test('★ 페이지 링크(LB-1) — `/페이지링크` 의 첫 후보 · 있던 앞글자(`/페이지` `/link` `/링크`)의 첫 후보는 그대로이고 바로 뒤에 선다', () => {
    const ids = (q: string) => filterSlashCommands(q).map((c) => (c.kind === 'block' ? c.id : c.kind))
    assert.equal(ids('페이지링크')[0], 'link_to_page')
    assert.equal(ids('linktopage')[0], 'link_to_page')
    assert.deepEqual(ids('페이지').slice(0, 2), ['page', 'link_to_page'])
    assert.deepEqual(ids('link').slice(0, 2), ['linked_database', 'link_to_page'])
    assert.deepEqual(ids('링크').slice(0, 2), ['bookmark', 'link_to_page'])
  })

  test('★ 인라인 데이터베이스 커맨드(I-2) — 페이지 바로 뒤 · 블록 타입이 아니다 · /표 는 심플 테이블 그대로', () => {
    const at = SLASH_COMMANDS.findIndex((c) => c.kind === 'database')
    assert.ok(at > 0, '/데이터베이스 가 없다')
    // 페이지 → 페이지 링크(LB-1) → 데이터베이스
    const before = SLASH_COMMANDS[at - 1]
    assert.ok(before?.kind === 'block' && before.id === 'link_to_page')
    assert.equal(SLASH_COMMANDS[at - 2]?.kind, 'page')
    assert.equal(filterSlashCommands('데이터')[0]?.kind, 'database')
    assert.equal(filterSlashCommands('db')[0]?.kind, 'database')
    assert.equal(filterSlashCommands('표')[0]?.kind, 'table', '/표 는 심플 테이블이 먼저')
  })

  test('오디오(AU-1) — 네 별칭 모두 첫 후보가 오디오 블록이다', () => {
    for (const query of ['오디오', 'audio', '음악', '소리']) {
      const [top] = filterSlashCommands(query)
      assert.ok(top?.kind === 'block' && top.id === 'audio', query)
    }
  })

  test('PDF(PD-1) — /PDF · /pdf · /피디에프 모두 첫 후보가 PDF 블록이다', () => {
    for (const query of ['PDF', 'pdf', '피디에프']) {
      const [top] = filterSlashCommands(query)
      assert.ok(top?.kind === 'block' && top.id === 'pdf', query)
    }
  })

  test('★ 데이터베이스 — 전체 페이지(TI-1) — /데이터베이스 바로 뒤 · 별칭으로 찾고 · /db · /page 의 첫 후보는 그대로', () => {
    const at = SLASH_COMMANDS.findIndex((c) => c.kind === 'database_page')
    assert.ok(at > 0, '/데이터베이스 — 전체 페이지 가 없다')
    assert.equal(SLASH_COMMANDS[at - 1]?.kind, 'database')
    assert.equal(SLASH_COMMANDS[at]?.label, '데이터베이스 — 전체 페이지')
    assert.equal(filterSlashCommands('전체페이지')[0]?.kind, 'database_page')
    assert.equal(filterSlashCommands('full page database')[0]?.kind, 'database_page')
    assert.equal(filterSlashCommands('dbpage')[0]?.kind, 'database_page')
    assert.equal(filterSlashCommands('데이터')[0]?.kind, 'database', '/데이터베이스 가 먼저')
    assert.equal(filterSlashCommands('db')[0]?.kind, 'database')
    assert.equal(filterSlashCommands('page')[0]?.kind, 'page', '/page 의 첫 후보는 하위 페이지')
    assert.equal(createdTypeOf(SLASH_COMMANDS[at]!), 'database')
  })

  test('★ 연결된 데이터베이스 커맨드(L-2) — 데이터베이스 바로 뒤 · "연결" · "linked" 로 찾는다', () => {
    const at = SLASH_COMMANDS.findIndex((c) => c.kind === 'linked_database')
    assert.ok(at > 0, '/연결된 데이터베이스 가 없다')
    // TI-1: /데이터베이스 — 전체 페이지 가 /데이터베이스 바로 뒤에 끼었다
    assert.equal(SLASH_COMMANDS[at - 1]?.kind, 'database_page')
    assert.equal(SLASH_COMMANDS[at - 2]?.kind, 'database')
    assert.equal(filterSlashCommands('연결')[0]?.kind, 'linked_database')
    assert.equal(filterSlashCommands('linked')[0]?.kind, 'linked_database')
    assert.equal(filterSlashCommands('데이터')[0]?.kind, 'database', '/데이터베이스 는 그대로 먼저')
  })

  test('★ 위키 커맨드(VF-5) — 연결된 데이터베이스 바로 뒤 · "위키" · "wiki" 로 찾는다', () => {
    const at = SLASH_COMMANDS.findIndex((c) => c.kind === 'wiki')
    assert.ok(at > 0, '/위키 가 없다')
    assert.equal(SLASH_COMMANDS[at - 1]?.kind, 'linked_database')
    assert.equal(filterSlashCommands('위키')[0]?.kind, 'wiki')
    assert.equal(filterSlashCommands('wiki')[0]?.kind, 'wiki')
  })

  test('그룹 순서는 기본 블록 → 페이지 → 미디어 → 고급 블록 → AI → 색 → 동작이다(만드는 것 뒤 · 동작은 맨 끝 — SA-1)', () => {
    const groups: string[] = []
    for (const c of SLASH_COMMANDS) {
      if (groups[groups.length - 1] !== c.group) groups.push(c.group)
    }
    assert.deepEqual(groups, ['기본 블록', '페이지', '미디어', '고급 블록', 'AI', '색', '동작'])
  })

  test('★ 동작(SA-1) — 별칭마다 그 동작을 찾는다 · /copy 는 복제를 찾지 않는다', () => {
    const cases: Record<string, readonly string[]> = {
      duplicate: ['복제', 'duplicate'],
      delete: ['삭제', '지우기', 'delete'],
      move_to_page: ['이동', '옮기기', 'move', 'moveto', '다른페이지로'],
      copy_link: ['링크', '링크복사', 'link', 'copylink', '블록링크'],
      comment: ['코멘트', '댓글', 'comment'],
      date: ['날짜', '오늘', 'date', 'today'],
      remind: ['리마인더', '알림', 'remind', 'reminder'],
    }
    for (const [action, queries] of Object.entries(cases)) {
      for (const q of queries) assert.ok(filterSlashCommands(q).some((c) => c.id === `action:${action}`), `${q} → ${action}`)
    }
    assert.ok(!filterSlashCommands('copy').some((c) => c.id === 'action:duplicate'))
    assert.deepEqual(filterSlashCommands('').filter((c) => c.kind === 'action').map((c) => c.label), ['복제', '삭제', '다른 페이지로 옮기기', '블록 링크 복사', '코멘트', '날짜', '리마인더'])
    assert.equal(filterSlashCommands('').at(-1)?.group, '동작')
  })

  test('★ 전부터 있던 앞글자의 첫 후보는 그대로다(SA-1)', () => {
    const before = SLASH_COMMANDS.filter((c) => c.kind !== 'action')
    const prefixes = new Set<string>()
    for (const c of before) {
      for (const t of [c.label, c.label.replace(/\s+/g, ''), ...c.aliases]) for (let n = 1; n <= t.length; n += 1) prefixes.add(t.slice(0, n).toLowerCase())
    }
    const actions = new Set(SLASH_COMMANDS.filter((c) => c.kind === 'action').map((c) => c.id))
    for (const q of prefixes) assert.equal(filterSlashCommands(q)[0]?.id, filterSlashCommands(q, new Set(), actions)[0]?.id, q)
    for (const [q, id] of [['코', 'code'], ['co', 'code'], ['링', 'bookmark'], ['d', 'divider']] as const) assert.equal(filterSlashCommands(q)[0]?.id, id, q)
  })

  test('★ /turn · /바꾸기 — 바꾸기 명령만 · 뒤의 글자로 거른다(SA-1)', () => {
    const all = filterSlashCommands('turn')
    assert.ok(all.length > 0)
    assert.ok(all.every((c) => c.kind === 'block' || c.kind === 'toggle_heading'))
    assert.deepEqual(filterSlashCommands('바꾸기'), all)
    for (const id of ['paragraph', 'heading_1', 'to_do', 'quote', 'callout', 'code', 'toggle_heading_2']) assert.ok(all.some((c) => c.id === id), id)
    for (const id of ['divider', 'image', 'page', 'table', 'action:delete']) assert.ok(!all.some((c) => c.id === id), id)
    assert.equal(filterSlashCommands('turnh1')[0]?.id, 'heading_1')
    assert.deepEqual(filterSlashCommands('바꾸기할일').map((c) => c.id), ['to_do'])
    assert.deepEqual(filterSlashCommands('turn표'), [])
    // 치는 중에 메뉴가 닫히지 않는다
    for (const q of ['tu', 'tur', '바', '바꾸']) assert.deepEqual(filterSlashCommands(q), all, q)
  })

  test('할 수 없는 동작은 빠진다(SA-1)', () => {
    assert.deepEqual(filterSlashCommands('삭제', new Set(), new Set(['action:delete'])), [])
    assert.ok(!filterSlashCommands('', new Set(), new Set(['action:comment'])).some((c) => c.id === 'action:comment'))
  })

  test('★ AI 에게 묻기(AI-2) — 늘 목록에 있다 · /ai · /ask · /묻기 로 찾는다 · 첫 항목이 아니다', () => {
    for (const q of ['ai', 'AI', 'ask', '묻기', 'AI에게']) assert.ok(filterSlashCommands(q).some((c) => c.kind === 'ai'), q)
    assert.equal(filterSlashCommands('ai')[0]?.kind, 'ai')
    assert.notEqual(SLASH_COMMANDS[0]?.kind, 'ai')
  })

  test('모든 커맨드에 한글 별칭이 있다', () => {
    for (const command of SLASH_COMMANDS) {
      assert.ok(
        command.aliases.some((a) => /[가-힣]/.test(a)),
        `${command.id} 에 한글 별칭이 없다`,
      )
    }
  })
})

describe('필터 — prefix (정본 미해결 16번의 판단)', () => {
  test('빈 쿼리는 전부 보여준다', () => {
    assert.equal(filterSlashCommands('').length, SLASH_COMMANDS.length)
  })

  test('영문 별칭 앞부분으로 찾는다', () => {
    assert.deepEqual(filterSlashCommands('h1').map((c) => c.id), ['heading_1'])
    assert.deepEqual(filterSlashCommands('todo').map((c) => c.id), ['to_do'])
  })

  test('한글 라벨·별칭 앞부분으로 찾는다', () => {
    assert.deepEqual(filterSlashCommands('인용').map((c) => c.id), ['quote'])
    assert.deepEqual(filterSlashCommands('할일').map((c) => c.id), ['to_do'])
  })

  test('라벨의 공백을 지운 형태도 찾는다', () => {
    // "제목 1" 을 찾으려고 `/제목1` 을 치는 것이 자연스럽다.
    assert.deepEqual(filterSlashCommands('제목1').map((c) => c.id), ['heading_1'])
  })

  test('대소문자를 가리지 않는다', () => {
    assert.deepEqual(filterSlashCommands('H2').map((c) => c.id), ['heading_2'])
  })

  test('중간 일치는 잡지 않는다 — prefix 다', () => {
    // fuzzy 였다면 'ding' 이 heading 들을 잡는다. 예측 가능성을 택했다.
    assert.deepEqual(filterSlashCommands('ding'), [])
  })

  test('매칭이 없으면 빈 배열이다', () => {
    assert.deepEqual(filterSlashCommands('zzzz'), [])
  })
})

// ── 트리거 ────────────────────────────────────────────────────────────

describe('트리거 조건', () => {
  test('빈 블록에서 `/` 는 메뉴를 연다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/')
    const menu = slashMenuState(state)
    assert.equal(menu.active, true)
    assert.equal(menu.query, '')
  })

  test('공백 뒤의 `/` 도 연다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '앞말 /')
    assert.equal(slashMenuState(state).active, true)
  })

  test('`https://` 안의 슬래시로는 열리지 않는다 (정본 엣지 케이스)', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), 'https://')
    assert.equal(slashMenuState(state).active, false)
  })

  test('글자 바로 뒤의 `/` 로는 열리지 않는다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), 'a/')
    assert.equal(slashMenuState(state).active, false)
  })

  test('텍스트를 담지 않는 블록에서는 열리지 않는다', () => {
    const a = nextId()
    const state = stateWith([blk(a, 'divider')])
    assert.equal(slashMenuState(state).active, false)
  })
})

describe('쿼리 추적', () => {
  test('이어 친 글자가 쿼리가 된다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/제목')
    const menu = slashMenuState(state)
    assert.equal(menu.active, true)
    assert.equal(menu.query, '제목')
  })

  test('한 글자 지우면 쿼리가 줄어든다', () => {
    const a = nextId()
    let state = type(caretAt(stateWith([blk(a)]), a, 0), '/인용')
    const head = state.selection.head
    state = state.apply(state.tr.delete(head - 1, head))
    assert.equal(slashMenuState(state).query, '인')
    assert.equal(slashMenuState(state).active, true)
  })
})

describe('종료 조건 (정본 미해결 16번의 판단)', () => {
  test('공백이 들어오면 닫힌다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/제목 ')
    assert.equal(slashMenuState(state).active, false)
  })

  test('매칭 0건이 되면 닫히고 텍스트는 평문으로 남는다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/zzz')
    assert.equal(slashMenuState(state).active, false)
    assert.equal(firstContent(state).textContent, '/zzz')
  })

  test('`/` 를 지우면 닫힌다', () => {
    const a = nextId()
    let state = type(caretAt(stateWith([blk(a)]), a, 0), '/')
    assert.equal(slashMenuState(state).active, true)
    const head = state.selection.head
    state = state.apply(state.tr.delete(head - 1, head))
    assert.equal(slashMenuState(state).active, false)
  })

  test('캐럿이 트리거 앞으로 가면 닫힌다', () => {
    const a = nextId()
    let state = type(caretAt(stateWith([blk(a)]), a, 0), '앞말 /제')
    assert.equal(slashMenuState(state).active, true)
    state = caretAt(state, a, 0)
    assert.equal(slashMenuState(state).active, false)
  })

  test('명시적으로 닫을 수 있다 (Esc)', () => {
    const a = nextId()
    let state = type(caretAt(stateWith([blk(a)]), a, 0), '/제')
    assert.equal(slashMenuState(state).active, true)
    state = state.apply(closeSlashMenu(state.tr))
    assert.equal(slashMenuState(state).active, false)
  })
})

// ── 실행 ──────────────────────────────────────────────────────────────

describe('실행', () => {
  function execute(state: EditorState, id: string): EditorState | null {
    const command = SLASH_COMMANDS.find((c) => c.kind === 'block' && c.id === id)
    assert.ok(command, id)
    assert.equal(command.kind, 'block')
    let next: EditorState | null = null
    const handled = runSlashCommand(
      state,
      (tr: Transaction) => {
        next = state.apply(tr)
      },
      command,
      deps,
    )
    return handled ? next : null
  }

  test('`/쿼리` 가 지워지고 타입이 바뀐다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/제목')
    const next = execute(state, 'heading_1')
    assert.ok(next)
    assert.equal(firstContent(next).type.name, 'heading_1')
    assert.equal(firstContent(next).textContent, '', '`/쿼리` 가 남았다')
  })

  test('앞에 있던 텍스트는 보존된다 (F-01-06 변환형은 텍스트 보존)', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '앞말 /인용')
    const next = execute(state, 'quote')
    assert.ok(next)
    assert.equal(firstContent(next).type.name, 'quote')
    assert.equal(firstContent(next).textContent, '앞말 ')
  })

  test('한 트랜잭션이다 — undo 한 번으로 되돌아간다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/제목')
    let count = 0
    const heading = SLASH_COMMANDS.find((c) => c.kind === 'block' && c.id === 'heading_1')
    assert.ok(heading && heading.kind === 'block')
    runSlashCommand(state, () => { count += 1 }, heading, deps)
    assert.equal(count, 1, '트랜잭션이 두 개면 Cmd+Z 를 두 번 눌러야 한다')
  })

  test('메뉴가 닫혀 있으면 실행하지 않는다', () => {
    const a = nextId()
    const state = caretAt(stateWith([blk(a, 'paragraph', '평문')]), a, 2)
    assert.equal(execute(state, 'heading_1'), null)
  })

  test('빈 블록에서 divider 로 바꿀 수 있다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/구분선')
    const next = execute(state, 'divider')
    assert.ok(next)
    assert.equal(firstContent(next).type.name, 'divider')
  })

  test('텍스트가 남아 있으면 divider 로 바꾸지 않는다 — 텍스트를 버리지 않는다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '지울 수 없는 글 /구분선')
    assert.equal(execute(state, 'divider'), null)
  })

  test('★ 텍스트 없는 타입(구분선 · 목차)으로 바꾸면 뒤에 빈 문단이 생기고 캐럿이 그리로 — 이어 쓸 수 있다(8b-1 이 찾은 옛 틈)', () => {
    for (const [query, id] of [['/구분선', 'divider'], ['/목차', 'table_of_contents']] as const) {
      const a = nextId()
      const next = execute(type(caretAt(stateWith([blk(a)]), a, 0), query), id)
      assert.ok(next, query)
      const group = next.doc.child(0)
      assert.equal(group.childCount, 2, `${query} — 뒤에 빈 문단이 없다`)
      assert.equal(group.child(0).child(0).type.name, id)
      const after = group.child(1)
      assert.equal(after.child(0).type.name, 'paragraph')
      assert.equal(after.child(0).content.size, 0)
      assert.ok(next.selection.empty && next.selection.$from.parent === after.child(0), `${query} — 캐럿이 새 문단에 없다`)
      // 이어 친 글자가 새 문단에 들어간다(전에는 원자의 노드 선택이라 아무 데도 가지 않았다).
      const typed = next.apply(next.tr.insertText('다음'))
      assert.equal(typed.doc.child(0).child(1).child(0).textContent, '다음')
    }
  })

  test('★ /목차 · /toc 로 목차를 찾고, 빈 블록을 목차로 바꾼다 — 글이 남아 있으면 바꾸지 않는다(8b-1)', () => {
    for (const query of ['목차', 'toc', 'table', '차례']) {
      assert.equal(filterSlashCommands(query)[0]?.id, 'table_of_contents', query)
    }
    const a = nextId()
    const next = execute(type(caretAt(stateWith([blk(a)]), a, 0), '/목차'), 'table_of_contents')
    assert.ok(next)
    assert.equal(firstContent(next).type.name, 'table_of_contents')
    const b = nextId()
    assert.equal(execute(type(caretAt(stateWith([blk(b)]), b, 0), '남는 글 /목차'), 'table_of_contents'), null)
  })

  test('실행 후 메뉴가 닫힌다', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a)]), a, 0), '/토글')
    const next = execute(state, 'toggle')
    assert.ok(next)
    assert.equal(slashMenuState(next).active, false)
  })
})

// ── AI 블록 (AI-5) ────────────────────────────────────────────────────

describe('AI 블록 넣기(AI-5 · F-10-04)', () => {
  test('★ /AI요약 · /요약 · /ai할일 · /AI블록 으로 찾는다 — /ai 의 첫 항목은 그대로 묻기', () => {
    assert.deepEqual(filterSlashCommands('ai요약').map((c) => c.id), ['ai_block:summary'])
    assert.deepEqual(filterSlashCommands('요약').map((c) => c.id), ['ai_block:summary'])
    assert.deepEqual(filterSlashCommands('ai할일').map((c) => c.id), ['ai_block:action_items'])
    assert.deepEqual(filterSlashCommands('ai블록').map((c) => c.id), ['ai_block:custom'])
    assert.equal(filterSlashCommands('ai')[0]?.kind, 'ai')
    assert.ok(!SLASH_COMMANDS.some((c) => c.kind === 'block' && (c.id as string) === 'ai_block'), '블록 타입 목록(바꾸기)에 서지 않는다')
  })

  test('★ 빈 줄이면 그 자리(같은 id)가 빈 AI 블록 · 뒤에 빈 문단과 캐럿 · `/쿼리` 는 지워진다 · 한 트랜잭션', () => {
    const [a, b] = [nextId(), nextId()]
    const state = type(caretAt(stateWith([blk(a, 'paragraph', '앞 글'), blk(b)]), b, 0), '/ai요약')
    let next: EditorState | null = null
    let dispatched = 0
    const id = runAiBlockSlashCommand(state, (tr) => {
      dispatched += 1
      next = state.apply(tr)
    }, 'summary', nextId)
    assert.equal(id, b)
    assert.equal(dispatched, 1)
    const doc = pmToDoc((next as unknown as EditorState).doc)
    assert.deepEqual(doc.blocks.map((x) => [x.type, x.properties]), [['paragraph', {}], ['ai_block', { kind: 'summary' }], ['paragraph', {}]])
    assert.equal(doc.blocks[1]!.id, b)
    assert.equal(slashMenuState(next as unknown as EditorState).active, false)
    assert.equal((next as unknown as EditorState).selection.$from.parent.type.name, 'paragraph', '캐럿은 뒤의 빈 문단')
  })

  test('글이 있는 줄이면 지우지 않고 그 뒤에 넣는다(새 id)', () => {
    const a = nextId()
    const state = type(caretAt(stateWith([blk(a, 'paragraph', '글')]), a, 1), ' /ai블록')
    let next: EditorState | null = null
    const id = runAiBlockSlashCommand(state, (tr) => {
      next = state.apply(tr)
    }, 'custom', nextId)
    const doc = pmToDoc((next as unknown as EditorState).doc)
    assert.ok(id !== null && id !== a)
    assert.deepEqual(doc.blocks.map((x) => [x.type, x.title.map((r) => r.plain_text).join('')]), [['paragraph', '글 '], ['ai_block', ''], ['paragraph', '']])
    assert.deepEqual(doc.blocks[1]!.properties, { kind: 'custom' })
  })

  test('메뉴가 닫혀 있으면 아무것도 하지 않는다', () => {
    const a = nextId()
    assert.equal(runAiBlockSlashCommand(caretAt(stateWith([blk(a)]), a, 0), () => assert.fail('보내지 않는다'), 'summary', nextId), null)
  })
})
