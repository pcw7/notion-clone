/**
 * 페이지 안 바꾸기 (FR-1 · F-07-05)
 *
 *   ① 하나 — 바꾼 글 뒤의 다음 매칭으로 · 바꿀 말이 검색어를 품어도 같은 자리를 다시 바꾸지 않는다
 *   ② 모두 · 빈 말로 지우기 · 길이가 달라져도 자리가 밀리지 않는다 · 줄바꿈은 넣지 않는다
 *   ③ ★ 첫 글자의 서식을 물려받는다(굵게 · 반만 굵게 · 링크) · 코드 블록 · 표의 칸 · 멘션 사이
 *   ④ ★ 제안이 걸린 것은 건너뛴다(넣은 · 지운 · 서식) · 제안 모드에서는 아무것도 바꾸지 않는다
 *   ⑤ 대소문자 · 1,000개를 넘는 문서 · 10,000개 상한 · 크기 상한
 *   ⑥ 협업 — 동시에 친 글이 남고 두 문서가 같다 · 되돌리기 한 번에 내 바꾸기만 전부
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as Y from 'yjs'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'
import type { Node as PmNode } from '@tiptap/pm/model'
import { yUndoPluginKey } from 'y-prosemirror'

import { textRun, userMentionRun, type RichTextRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import { createCollabEditorState } from '../collab/collab-editor.ts'
import { BODY_FRAGMENT, createBodyYDoc, readBodyYDoc } from '../collab/ydoc.ts'
import { exchange, findBlock, headless, peer } from '../testing/collab-peers.ts'
import { docToPm } from './pm-adapter.ts'
import { blockSchema } from './schema.ts'
import type { EditorBlock } from './document.ts'
import type { EditorDeps } from './create-editor.ts'
import { createEditorKeymap } from './keymap.ts'
import { findMatches, findPlugin, findStateOf, setFindQuery } from './find-in-page.ts'
import { setSuggestionMode, suggestionModePlugin } from './suggestion-mode.ts'
import { MAX_REPLACE_ALL, MAX_REPLACE_BYTES, MAX_REPLACE_ROUNDS, applyReplaceAll, asOneUndoStep, planReplaceAll, replaceCurrent } from './replace-in-page.ts'
import { resolveTextRangeAnchor, textRangeAnchor } from '../comment/anchor.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const PERSON = '0190a3f1-1111-7000-8000-000000000001'

function blk(type: BlockType, title: RichTextRun[] | string, children: EditorBlock[] = [], properties: Record<string, unknown> = {}): EditorBlock {
  return { id: nextId(), type, title: typeof title === 'string' ? (title === '' ? [] : [textRun(title)]) : title, properties, format: {}, children }
}
const para = (title: RichTextRun[] | string) => blk('paragraph', title)
const docOf = (...blocks: EditorBlock[]) => docToPm({ blocks })

function searching(doc: PmNode, query: string, caseSensitive = false): EditorState {
  const state = EditorState.create({ doc, plugins: [suggestionModePlugin(), findPlugin()] })
  return state.apply(setFindQuery(state.tr, query, 0, caseSensitive))
}

/** 블록마다의 글. */
function lines(doc: PmNode): string[] {
  const out: string[] = []
  doc.descendants((node) => {
    if (!node.isTextblock) return true
    out.push(node.textContent)
    return false
  })
  return out
}

/** 글 조각마다 `글|마크…`. */
function runs(doc: PmNode): string[] {
  const out: string[] = []
  doc.descendants((node) => {
    if (node.isText) out.push([node.text, ...node.marks.map((m) => m.type.name)].join('|'))
    return true
  })
  return out
}

/** 거래를 곧바로 받는 편집기 흉내 — 받은 거래를 센다. */
function target(initial: EditorState) {
  const sent: Transaction[] = []
  let state = initial
  return {
    get state() {
      return state
    },
    dispatch(tr: Transaction) {
      sent.push(tr)
      state = state.apply(tr)
    },
    sent,
  }
}

function all(state: EditorState, replacement: string): { doc: PmNode; count: number; skipped: number; sent: number } {
  const plan = planReplaceAll(state, replacement)
  assert.equal(plan.kind, 'ready')
  if (plan.kind !== 'ready') throw new Error('unreachable')
  const view = target(state)
  const count = applyReplaceAll(view, plan)
  return { doc: view.state.doc, count, skipped: plan.skipped, sent: view.sent.length }
}

test('① 하나 — 바꾼 글 뒤의 다음 매칭 · 바꿀 말이 검색어를 품어도 같은 자리를 다시 바꾸지 않는다', () => {
  let state = searching(docOf(para('가 다 가'), para('가')), '가')
  for (const expected of [['가나 다 가', '가'], ['가나 다 가나', '가'], ['가나 다 가나', '가나']]) {
    const result = replaceCurrent(state, '가나')
    assert.equal(result.kind, 'replaced')
    if (result.kind !== 'replaced') return
    state = state.apply(result.tr)
    assert.deepEqual(lines(state.doc), expected)
  }
  assert.equal(findStateOf(state).current, 0, '끝에서 돌아 감는다')
  assert.equal(replaceCurrent(searching(docOf(para('x')), 'zz'), 'a').kind, 'none')
})

test('② 모두 · 빈 말로 지우기 · 길이가 달라도 밀리지 않는다 · 줄바꿈 없음', () => {
  const doc = docOf(para('ab ab ab'), para('xabx'))
  const longer = all(searching(doc, 'ab'), 'abcab')
  assert.deepEqual(lines(longer.doc), ['abcab abcab abcab', 'xabcabx'], '바꿀 말이 검색어를 품어도 한 번만')
  assert.equal(longer.count, 4)
  assert.deepEqual(lines(all(searching(doc, 'ab'), '').doc), ['  ', 'xx'])
  assert.deepEqual(lines(all(searching(doc, 'ab'), 'z').doc), ['z z z', 'xzx'])
  assert.deepEqual(lines(all(searching(doc, 'ab'), 'q\r\nq').doc), ['qq qq qq', 'xqqx'])
  assert.equal(planReplaceAll(searching(doc, '없다'), 'a').kind, 'none')
  assert.equal(planReplaceAll(searching(doc, ''), 'a').kind, 'none')
})

test('② ★ 한 블록의 매칭은 거래를 나눠 하나씩 — 블록이 여럿이어도 거래 수는 가장 많은 블록의 것 · 상한을 넘는 블록도 다 바뀐다', () => {
  const mixed = all(searching(docOf(para('가 가 가'), para('나'), para('가가'), para('x가')), '가'), '다라마')
  assert.deepEqual(lines(mixed.doc), ['다라마 다라마 다라마', '나', '다라마다라마', 'x다라마'])
  assert.deepEqual([mixed.count, mixed.sent], [6, 3])
  const long = all(searching(docOf(para('가 '.repeat(MAX_REPLACE_ROUNDS + 30)), para('가 끝')), '가'), '')
  assert.deepEqual([long.count, long.sent], [MAX_REPLACE_ROUNDS + 31, MAX_REPLACE_ROUNDS])
  assert.deepEqual(lines(long.doc), [' '.repeat(MAX_REPLACE_ROUNDS + 30), ' 끝'])
})

test('③ ★ 첫 글자의 서식을 물려받는다 — 굵게 · 반만 굵게 · 링크', () => {
  const doc = docOf(
    para([textRun('앞사과뒤', { bold: true })]),
    para([textRun('사', { italic: true }), textRun('과')]),
    para([textRun('사'), textRun('과', { bold: true })]),
    para([{ ...textRun('사과'), text: { content: '사과', link: { url: 'https://example.com' } } }]),
  )
  assert.deepEqual(runs(all(searching(doc, '사과'), '배').doc), ['앞배뒤|bold', '배|italic', '배', '배|link'])
  const one = replaceCurrent(searching(docOf(para([textRun('앞사과뒤', { bold: true })])), '사과'), '배')
  assert.equal(one.kind === 'replaced' && runs(one.tr.doc).join(), '앞배뒤|bold')
})

test('③ 코드 블록 · 표의 칸 · 멘션 사이', () => {
  const code = blk('code', 'foo = foo\nfoo', [], { language: 'plain text' })
  const table = blk('table', [], [blk('table_row', [], [], { cells: [[textRun('foo')], [textRun('a foo', { bold: true })]] })])
  Object.assign(table, { format: { table_block_column_order: ['a', 'b'] } })
  Object.assign(table.children![0]!, { properties: { a: [textRun('foo')], b: [textRun('a foo', { bold: true })] } })
  const mention = para([textRun('foo'), userMentionRun(PERSON), textRun('foo')])
  const doc = docOf(code, table, mention)
  const before = findMatches(doc, 'foo').length
  const result = all(searching(doc, 'foo'), 'barbar')
  assert.equal(result.count, before)
  assert.ok(before >= 5, `코드 3 · 멘션 양옆 2 (표의 칸 포함) — ${before}`)
  assert.deepEqual(findMatches(result.doc, 'foo'), [])
  assert.equal(lines(result.doc)[0], 'barbar = barbar\nbarbar')
  let mentions = 0
  result.doc.descendants((node) => {
    if (node.isInline && !node.isText) mentions += 1
  })
  assert.equal(mentions, 1, '멘션은 남는다')
})

const MARKS = {
  insert: () => blockSchema.marks.suggestion_insert.create({ sid: 's1', author_id: 'u1' }),
  delete: () => blockSchema.marks.suggestion_delete.create({ sid: 's2', author_id: 'u1' }),
  format: () => blockSchema.marks.suggestion_format.create({ sid: 's3', author_id: 'u1', added: [{ type: 'bold', attrs: {} }], removed: [] }),
}

test('④ ★ 제안이 걸린 매칭은 건너뛴다 — 넣은 · 지운 · 서식 제안', () => {
  const base = EditorState.create({ doc: docOf(para('키 키 키 키')) })
  // 둘째 · 셋째 · 넷째의 매칭에 하나씩(글자 자리 3 · 5 · 7 — 블록 시작 + 2칸씩)
  const start = findMatches(base.doc, '키')[0]!.from
  const doc = base.tr
    .addMark(start + 2, start + 3, MARKS.insert())
    .addMark(start + 4, start + 5, MARKS.delete())
    .addMark(start + 6, start + 7, MARKS.format()).doc
  const result = all(searching(doc, '키'), '값')
  assert.equal(result.count, 1)
  assert.equal(result.skipped, 3)
  assert.deepEqual(lines(result.doc), ['값 키 키 키'])
  // 겹치기만 해도 건너뛴다
  const overlap = EditorState.create({ doc: docOf(para('abcd')) })
  const at = findMatches(overlap.doc, 'abcd')[0]!.from
  const partial = all(searching(overlap.tr.addMark(at + 3, at + 4, MARKS.delete()).doc, 'abcd'), 'z')
  assert.equal(partial.sent, 0)
  assert.equal(partial.skipped, 1)
  // 하나 바꾸기 — 지금 것이 제안이면 다음으로만
  let state = searching(doc, '키')
  state = state.apply(state.tr.setMeta('noop', true))
  state = state.apply(setFindQuery(state.tr, '키', start + 2))
  const one = replaceCurrent(state, '값')
  assert.equal(one.kind, 'suggestion')
  if (one.kind !== 'suggestion') return
  assert.equal(one.tr.docChanged, false)
  assert.equal(findStateOf(state.apply(one.tr)).current, 2)
})

test('④ 제안 모드에서는 아무것도 바꾸지 않는다', () => {
  let state = searching(docOf(para('aa')), 'a')
  state = state.apply(setSuggestionMode(state.tr, 'u1'))
  assert.equal(replaceCurrent(state, 'b').kind, 'none')
  assert.equal(planReplaceAll(state, 'b').kind, 'none')
})

test('⑤ 대소문자 켜고 끄기', () => {
  const doc = docOf(para('Apple apple APPLE'))
  assert.equal(findMatches(doc, 'apple').length, 3)
  assert.equal(findMatches(doc, 'apple', true).length, 1)
  assert.deepEqual(lines(all(searching(doc, 'apple'), '배').doc), ['배 배 배'])
  assert.deepEqual(lines(all(searching(doc, 'apple', true), '배').doc), ['Apple 배 APPLE'])
  const state = searching(doc, 'Apple', true)
  assert.equal(findStateOf(state.apply(state.tr.insertText('Apple ', 3))).caseSensitive, true, '문서가 바뀌어도 그대로')
})

test('⑤ 표시 상한(1000)을 넘는 문서는 전부 바꾸고 · 10,000개를 넘으면 바꾸지 않는다 · 크기 상한', () => {
  const many = docOf(...Array.from({ length: 30 }, () => para('a '.repeat(50))))
  const state = searching(many, 'a')
  assert.equal(findStateOf(state).matches.length, 1000)
  const result = all(state, 'b')
  assert.equal(result.count, 1500)
  assert.deepEqual(findMatches(result.doc, 'a'), [])
  assert.equal(planReplaceAll(searching(docOf(para('a'.repeat(MAX_REPLACE_ALL + 1))), 'a'), 'b').kind, 'too_many')
  const atLimit = searching(docOf(para('a'.repeat(MAX_REPLACE_ALL))), 'a')
  assert.equal(all(atLimit, 'b').count, MAX_REPLACE_ALL)
  assert.equal(planReplaceAll(atLimit, '가'.repeat(200)).kind, 'too_large')
})

/* ── 협업 ─────────────────────────────────────────────────────────── */

const DEPS = {
  isCollapsed: () => false,
  toggleCollapsed: () => undefined,
  openPage: () => undefined,
  pageRefTitle: () => undefined,
  pageIcon: () => null,
  mentionLabel: () => undefined,
  emojiLabel: () => undefined,
  workspaceId: 'ws',
  uploadImage: () => Promise.reject(new Error('검사에서 올리지 않는다')),
} as unknown as EditorDeps

function participant(base: Y.Doc, clientId: number) {
  const ydoc = peer(base, clientId)
  const { state, deps } = createCollabEditorState(ydoc.getXmlFragment(BODY_FRAGMENT), DEPS)
  return { ydoc, editor: headless(state), deps }
}
const text = (ydoc: Y.Doc) => readBodyYDoc(ydoc, nextId()).doc.blocks.map((b) => b.title.map((r) => r.plain_text).join(''))

test('⑥ ★ 협업 — 동시에 친 글이 남고 두 문서가 같다 · 되돌리기 한 번에 내 바꾸기만 전부', () => {
  const [a, b] = [para('사과 그리고 사과'), para([textRun('사과', { bold: true }), textRun(' 끝')])]
  const base = createBodyYDoc({ blocks: [a, b] })
  const [me, other] = [participant(base, 30), participant(base, 31)]
  const caret = (who: typeof me, blockId: string, offset: number) => {
    const at = findBlock(who.editor.state.doc, blockId).pos + 2 + offset
    who.editor.dispatch(who.editor.state.tr.setSelection(TextSelection.create(who.editor.state.doc, at)))
  }
  // 바꾸기 직전의 타이핑 — 한 걸음으로 붙지 않아야 한다
  caret(me, b.id, 4)
  me.editor.dispatch(me.editor.state.tr.insertText('!'))
  me.editor.dispatch(setFindQuery(me.editor.state.tr, '사과'))
  const plan = planReplaceAll(me.editor.state, '바나나')
  assert.equal(plan.kind, 'ready')
  if (plan.kind !== 'ready') return
  // 거래 사이가 되돌리기를 묶는 시간(0.5초)보다 길어도 한 걸음이다
  const manager = yUndoPluginKey.getState(me.editor.state)!.undoManager
  manager.captureTimeout = 0
  asOneUndoStep(me.editor.state, () => void applyReplaceAll(me.editor, plan))
  assert.equal(manager.captureTimeout, 0, '묶는 시간은 되돌려 놓는다')
  me.editor.dispatch(me.editor.state.tr.insertText('?', findBlock(me.editor.state.doc, a.id).pos + 2))

  // 남은 같은 때 두 매칭 사이 · 다른 블록 끝에 친다
  caret(other, a.id, 3)
  other.editor.dispatch(other.editor.state.tr.insertText('남 '))
  caret(other, b.id, 4)
  other.editor.dispatch(other.editor.state.tr.insertText(' 옆'))
  exchange(me.ydoc, other.ydoc)
  const [first, second] = text(me.ydoc) as [string, string]
  assert.equal(first, '?바나나 남 그리고 바나나', '매칭 사이에 친 남의 글이 제자리에 있다')
  assert.ok(second.startsWith('바나나 끝') && second.includes('!') && second.includes(' 옆'), second)
  assert.deepEqual(text(other.ydoc), text(me.ydoc))

  const undo = createEditorKeymap(me.deps)['Mod-z']!
  undo(me.editor.state, me.editor.dispatch) // 뒤에 친 '?'
  assert.ok(!text(me.ydoc)[0]!.includes('?'))
  assert.equal(text(me.ydoc)[0]!.split('바나나').length, 3, '바꾸기는 아직 그대로')
  undo(me.editor.state, me.editor.dispatch) // 모두 바꾸기 — 한 번
  exchange(me.ydoc, other.ydoc)
  const [undoneFirst, undoneSecond] = text(me.ydoc) as [string, string]
  assert.equal(undoneFirst, '사과 남 그리고 사과', '내 바꾸기는 전부 돌아오고 남의 글은 남는다')
  assert.ok(undoneSecond.startsWith('사과 끝') && undoneSecond.includes('!') && undoneSecond.includes(' 옆'), `앞의 타이핑('!')은 따로다: ${undoneSecond}`)
  assert.deepEqual(text(other.ydoc), text(me.ydoc))
  assert.ok(yUndoPluginKey.getState(me.editor.state))
})

test('⑥ ★ 한 문단의 매칭 사이에 달린 코멘트가 떨어지지 않는다', () => {
  const block = para('사과와 배와 사과와 감과 사과')
  const me = participant(createBodyYDoc({ blocks: [block] }), 35)
  const anchor = textRangeAnchor(me.ydoc, block.id, 4, 5)!
  const second = textRangeAnchor(me.ydoc, block.id, 11, 12)!
  me.editor.dispatch(setFindQuery(me.editor.state.tr, '사과'))
  const plan = planReplaceAll(me.editor.state, '바나나')
  assert.equal(plan.kind, 'ready')
  if (plan.kind !== 'ready') return
  assert.equal(applyReplaceAll(me.editor, plan), 3)
  assert.deepEqual(text(me.ydoc), ['바나나와 배와 바나나와 감과 바나나'])
  assert.deepEqual(resolveTextRangeAnchor(me.ydoc, block.id, anchor), { start: 5, end: 6, text: '배' })
  assert.deepEqual(resolveTextRangeAnchor(me.ydoc, block.id, second), { start: 13, end: 14, text: '감' })
})

test('⑥ 한도 가까이의 모두 바꾸기는 update 하나의 상한(1MiB) 안이다', () => {
  const blocks = Array.from({ length: 100 }, () => para([textRun('a '.repeat(100), { bold: true })]))
  const base = createBodyYDoc({ blocks })
  const me = participant(base, 40)
  me.editor.dispatch(setFindQuery(me.editor.state.tr, 'a'))
  // 어림이 상한에 닿는 가장 긴 바꿀 말
  const replacement = 'b'.repeat(Math.floor(MAX_REPLACE_BYTES / 10_000) - 60)
  // 블록 100개에 100개씩 — 거래마다 update 하나로 간다. 서버가 보는 것은 그 하나하나다
  const sizes: number[] = []
  me.ydoc.on('update', (update: Uint8Array) => void sizes.push(update.byteLength))
  const plan = planReplaceAll(me.editor.state, replacement)
  assert.equal(plan.kind, 'ready')
  if (plan.kind !== 'ready') return
  const started = performance.now()
  assert.equal(applyReplaceAll(me.editor, plan), 10_000)
  const total = sizes.reduce((sum, n) => sum + n, 0)
  console.log(`10,000개 모두 바꾸기: update ${sizes.length}개 · 가장 큰 것 ${Math.max(...sizes)} · 합 ${total} 바이트 · ${Math.round(performance.now() - started)}ms`)
  assert.deepEqual(findMatches(me.editor.state.doc, 'a'), [])
  assert.ok(Math.max(...sizes) < 1024 * 1024, `update ${Math.max(...sizes)}`)
})
