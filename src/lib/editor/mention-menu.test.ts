/**
 * `@` 멘션 메뉴 — 트리거 · 종료 · 넣기 (F-07-08 · 코멘트 5b조각)
 *
 * 07 F-07-08 의 엣지 표를 그대로 옮겼다 — 이메일을 방해하지 않는가 · 후보 0건에 닫히지 않는가 · 붙여넣기에 열리지
 * 않는가 · Esc 가 글자를 남기는가 · 넣으면 `@쿼리` 가 통째로 바뀌는가.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'

import { textRun, validateRichText } from '../contracts/rich-text.ts'
import type { EditorBlock } from './document.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import {
  canCreateSubPageAt,
  closeMentionMenu,
  findTypedMention,
  insertMention,
  MAX_MENTION_QUERY,
  MAX_WIKI_QUERY,
  mentionMenuPlugin,
  mentionMenuState,
  samePageTitle,
  typedMentionAt,
} from './mention-menu.ts'

const A = '00000000-0000-4000-8000-00000000000a'
const USER = '00000000-0000-4000-8000-0000000000aa'

const blk = (id: string, text = ''): EditorBlock => ({ id, type: 'paragraph', title: text === '' ? [] : [textRun(text)] })

function stateWith(blocks: EditorBlock[]): EditorState {
  return EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [mentionMenuPlugin()] })
}

function caretAt(state: EditorState, blockId: string, offset: number): EditorState {
  const info = findContainerById(state.doc, blockId)
  assert.ok(info, `블록을 찾지 못했다: ${blockId}`)
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1 + offset)))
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

describe('트리거', () => {
  test('줄 시작 · 공백 뒤의 @ 에서 열리고, 쿼리를 따라간다', () => {
    let s = type(caretAt(stateWith([blk(A)]), A, 0), '@')
    assert.equal(mentionMenuState(s).active, true)
    s = type(s, '김')
    assert.deepEqual(mentionMenuState(s), { active: true, trigger: '@', from: 3, query: '김' })

    let t = type(caretAt(stateWith([blk(A, '안녕 ')]), A, 3), '@온')
    assert.equal(mentionMenuState(t).query, '온')
    t = type(t, '보')
    assert.equal(mentionMenuState(t).query, '온보')
  })

  test('★ 글자 뒤의 @ 는 열리지 않는다 — 이메일을 방해하지 않는다', () => {
    const s = type(caretAt(stateWith([blk(A)]), A, 0), 'me@example')
    assert.equal(mentionMenuState(s).active, false)
  })

  test('★ 붙여넣기(여러 글자가 한 번에)로 들어온 @ 는 열지 않는다', () => {
    // 붙인 글이 **`@` 로 끝나고 그 앞이 공백**이어야 검사가 된다 — 처음에는 '@홍길동' 을 붙였는데, 그건 마지막 글자가
    // '동' 이라 "한 글자만 받는다" 를 빼도 닫혀 있었다(반사실이 통과했다 · §3.3-144). 트리거 자리는 맞되 여러 글자가
    // 한 번에 들어온 경우만이 이 규칙을 가려낸다.
    const base = caretAt(stateWith([blk(A)]), A, 0)
    const pasted = base.apply(base.tr.insertText('안녕 @'))
    assert.equal(mentionMenuState(pasted).active, false)
    // 같은 자리에 한 글자씩 치면 열린다 — 위와의 차이는 "한 번에 들어온 글자 수" 뿐이다.
    assert.equal(mentionMenuState(type(base, '안녕 @')).active, true)
  })

  test('공백을 치면 닫히고, Esc 는 친 글자를 남긴 채 닫는다', () => {
    let s = type(caretAt(stateWith([blk(A)]), A, 0), '@온보')
    assert.equal(mentionMenuState(s).active, true)
    const spaced = type(s, ' ')
    assert.equal(mentionMenuState(spaced).active, false)

    s = s.apply(closeMentionMenu(s.tr))
    assert.equal(mentionMenuState(s).active, false)
    assert.equal(s.doc.textContent, '@온보', 'Esc 는 입력한 리터럴을 보존한다 (07 F-07-08)')
  })

  test('후보가 없어도 닫히지 않는다 — 닫는 것은 공백 · 길이뿐이다', () => {
    let s = type(caretAt(stateWith([blk(A)]), A, 0), '@아무도없는이름')
    assert.equal(mentionMenuState(s).active, true, '후보를 모르는 플러그인은 열어 둔다')
    s = type(s, '가'.repeat(MAX_MENTION_QUERY))
    assert.equal(mentionMenuState(s).active, false, '너무 길어지면 멘션이 아니라 글이다')
  })

  test('캐럿이 @ 앞으로 가거나 다른 블록으로 넘어가면 닫힌다', () => {
    const s = type(caretAt(stateWith([blk(A), blk('00000000-0000-4000-8000-00000000000b', '둘째')]), A, 0), '@김')
    const info = findContainerById(s.doc, A)
    assert.ok(info)
    const back = s.apply(s.tr.setSelection(TextSelection.create(s.doc, info.contentPos + 1)))
    assert.equal(mentionMenuState(back).active, false)
  })
})

describe('`[[` · `+` 의 여는 · 닫는 조건 (WL-1)', () => {
  const typed = (before: string, text: string): EditorState => type(caretAt(stateWith([blk(A, before)]), A, before.length), text)

  test('친 글 → 트리거 · 검색어', () => {
    const table: readonly (readonly [string, string, string | null, string?])[] = [
      // 앞의 글 · 친 글 · 열린 트리거(null 이면 닫힘) · 검색어
      ['', '[[', '[[', ''],
      ['a', '[[', '[[', ''],
      ['참고:', '[[회의', '[[', '회의'],
      ['', '[[두 낱말', '[[', '두 낱말'],
      ['', '[[제목]', '[[', '제목'],
      ['', '[', null],
      ['', '[ ', null],
      ['', '+', '+', ''],
      ['a ', '+회의', '+', '회의'],
      ['a', '+', null],
      ['C', '++', null],
      ['', '+1', null],
      ['', '++', null],
      ['', '+-', null],
      ['', '+82', null],
      ['', 'a + b', null],
      ['', '+두 낱말', null],
      ['', '1 + 2', null],
    ]
    for (const [before, text, trigger, query] of table) {
      const menu = mentionMenuState(typed(before, text))
      assert.equal(menu.active ? menu.trigger : null, trigger, `${before}|${text}`)
      if (trigger !== null) assert.equal(menu.query, query, `${before}|${text}`)
    }
  })

  test('`[[` 는 60자를 넘으면 · 트리거가 지워지면 · 닫으면 선다 않는다', () => {
    assert.equal(mentionMenuState(typed('', `[[${'가'.repeat(MAX_WIKI_QUERY)}`)).active, true)
    assert.equal(mentionMenuState(typed('', `[[${'가'.repeat(MAX_WIKI_QUERY + 1)}`)).active, false)
    const open = typed('', '[[')
    assert.equal(mentionMenuState(open.apply(open.tr.delete(open.selection.head - 1, open.selection.head))).active, false)
    assert.equal(mentionMenuState(open.apply(closeMentionMenu(open.tr))).active, false)
  })

  test('`]]` 를 치면 닫으면서 그 자리와 제목을 한 번 알린다', () => {
    const s = typed('앞 ', '[[두 낱말]]')
    const menu = mentionMenuState(s)
    assert.equal(menu.active, false)
    assert.equal(menu.closed?.title, '두 낱말')
    assert.equal(s.doc.textBetween(menu.closed!.from, menu.closed!.to), '[[두 낱말]]')
    // 덧붙는 · 메타 트랜잭션이 뒤따라도 남는다 — 화면은 마지막 상태만 읽는다
    assert.equal(mentionMenuState(s.apply(s.tr.setMeta('x', true))).closed?.title, '두 낱말')
    assert.equal(mentionMenuState(type(s, 'x')).closed, undefined)
  })

  test('제목이 꼭 맞는가 — 앞뒤 빈칸 · 대소문자는 보지 않는다', () => {
    assert.equal(samePageTitle(' Road Map ', 'road map'), true)
    assert.equal(samePageTitle('Road', 'Road Map'), false)
    assert.equal(samePageTitle('  ', ''), false)
  })

  test('코드 블록 · 인라인 코드 안에서는 셋 다 열지 않는다 · 붙여넣기도', () => {
    const code = stateWith([{ id: A, type: 'code', title: [textRun('x ')] }])
    const inline = stateWith([blk(A, 'x ')])
    for (const text of ['@', '[[', '+']) {
      assert.equal(mentionMenuState(type(caretAt(code, A, 2), text)).active, false, `코드 블록 ${text}`)
      const marked = caretAt(inline, A, 2)
      const s = type(marked.apply(marked.tr.addStoredMark(blockSchema.marks.code.create())), text)
      assert.equal(mentionMenuState(s).active, false, `인라인 코드 ${text}`)
      const pasted = caretAt(stateWith([blk(A)]), A, 0)
      assert.equal(mentionMenuState(pasted.apply(pasted.tr.insertText(`a ${text}`))).active, false, `붙여넣기 ${text}`)
    }
  })

  test('친 글의 자리는 블록 id 로 다시 찾는다 — 앞에 글이 끼어도', () => {
    const s = typed('앞 ', '[[제목')
    const at = typedMentionAt(s)
    assert.deepEqual(at, { blockId: A, offset: 2, text: '[[제목' })
    assert.equal(canCreateSubPageAt(s), true)
    const moved = s.apply(s.tr.insertText('더 ', s.selection.$from.start()))
    const found = findTypedMention(moved.doc, at!)
    assert.ok(found)
    assert.equal(moved.doc.textBetween(found.from, found.to), '[[제목')
    assert.equal(findTypedMention(s.apply(s.tr.delete(at!.offset + s.selection.$from.start(), s.selection.head)).doc, at!), null)
  })
})

describe('넣기', () => {
  test('★ @쿼리가 통째로 멘션 노드(+공백)로 바뀌고, 노드에는 id 만 있다', () => {
    const s = type(caretAt(stateWith([blk(A, '담당 ')]), A, 3), '@김')
    let after: EditorState | null = null
    const ok = insertMention(s, (tr: Transaction) => (after = s.apply(tr)), { kind: 'user', id: USER })
    assert.equal(ok, true)
    assert.ok(after !== null)
    const done = after as EditorState

    const runs = pmToDoc(done.doc).blocks[0].title
    assert.deepEqual(
      runs.map((r) => (r.type === 'mention' ? `mention:${JSON.stringify(r.mention)}` : r.plain_text)),
      ['담당 ', 'mention:{"type":"user","user":{"id":"' + USER + '"}}', ' '],
    )
    assert.equal(runs[1].plain_text, '', '표시 텍스트를 싣지 않는다')
    assert.equal(mentionMenuState(done).active, false, '넣은 뒤 닫힌다')
  })

  test('★ 그룹 멘션(GM-2) — `{type:group, group:{id}}` 런이 들어가고 표시 텍스트는 비어 있다', () => {
    const s = type(caretAt(stateWith([blk(A, '담당 ')]), A, 3), '@기획')
    let after: EditorState | null = null
    assert.equal(insertMention(s, (tr: Transaction) => (after = s.apply(tr)), { kind: 'group', id: USER }), true)
    const runs = pmToDoc((after as unknown as EditorState).doc).blocks[0].title
    assert.deepEqual(
      runs.map((r) => (r.type === 'mention' ? `mention:${JSON.stringify(r.mention)}` : r.plain_text)),
      ['담당 ', 'mention:{"type":"group","group":{"id":"' + USER + '"}}', ' '],
    )
    assert.equal(runs[1].plain_text, '')
  })

  test('★ 날짜 멘션(RM-1) — 한 트랜잭션 · 뒤 공백 · 값이 곧 내용이라 plain_text 가 start · 노션 API 모양', () => {
    const s = type(caretAt(stateWith([blk(A, '마감 ')]), A, 3), '@내')
    const dispatched: Transaction[] = []
    const ok = insertMention(s, (tr: Transaction) => dispatched.push(tr), { kind: 'date', start: '2026-12-10' })
    assert.equal(ok, true)
    assert.equal(dispatched.length, 1, '한 트랜잭션 — Cmd+Z 한 번에 돌아온다')
    const done = s.apply(dispatched[0])

    const runs = pmToDoc(done.doc).blocks[0].title
    assert.deepEqual(
      runs.map((r) => (r.type === 'mention' ? `mention:${JSON.stringify(r.mention)}` : r.plain_text)),
      ['마감 ', 'mention:{"type":"date","date":{"start":"2026-12-10","end":null,"time_zone":null}}', ' '],
    )
    assert.equal(runs[1].plain_text, '2026-12-10')
    assert.equal(mentionMenuState(done).active, false, '넣은 뒤 닫힌다')
    assert.equal(validateRichText(runs).length, 0, '계약 검증을 통과한다')
  })

  test('메뉴가 열려 있지 않으면 아무것도 하지 않는다', () => {
    const s = caretAt(stateWith([blk(A, '글')]), A, 1)
    let dispatched = false
    assert.equal(insertMention(s, () => (dispatched = true), { kind: 'page', id: A }), false)
    assert.equal(dispatched, false)
  })
})
