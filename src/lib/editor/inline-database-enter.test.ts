/**
 * 본문 안의 표로 들어가기 — 골라진 데이터베이스 블록의 Enter (IB-1b · F-04-14 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 IB-1] ⑦
 *
 *   ① ★ 골라진 데이터베이스 — 노드 선택 · 블록 하나의 선택만(둘 이상 · 하위 페이지 · 글은 아니다)
 *   ② ★ Enter — 들어갔으면 처리했다 · 표가 없어 못 들어갔으면 물러서서 다음 명령이 일한다 · 물어보기만 하는 호출(dispatch 없음)은 들어가지 않는다
 *   ③ ★ 표 안을 누르거나 포커스가 들면(IB-5b · IB-6) 고르기가 **글 자리로** 풀린다 — 노드 선택으로 남으면 눌러도 포커스가 편집기에 머문다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, NodeSelection, TextSelection } from '@tiptap/pm/state'
import { randomUUID } from 'node:crypto'

import { textRun } from '../contracts/rich-text.ts'
import { BlockSelection, releaseToTextCommand } from './block-selection.ts'
import type { EditorBlock } from './document.ts'
import { enterInlineDatabaseCommand, selectedDatabaseRefId } from './inline-database-enter.ts'
import { docToPm } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'

const front: EditorBlock = { id: randomUUID(), type: 'paragraph', title: [textRun('앞')] }
const table: EditorBlock = { id: randomUUID(), type: 'database', title: [] }
const page: EditorBlock = { id: randomUUID(), type: 'page', title: [] }
const base = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks: [front, table, page] }) })
const at = (id: string) => findContainerById(base.doc, id)!
const nodePicked = (id: string) => base.apply(base.tr.setSelection(NodeSelection.create(base.doc, at(id).contentPos)))
const blocksPicked = (from: string, to: string) => base.apply(base.tr.setSelection(BlockSelection.create(base.doc, at(from).pos, at(to).pos)))
const inText = base.apply(base.tr.setSelection(TextSelection.create(base.doc, at(front.id).contentPos + 1)))

test('① ★ 골라진 데이터베이스 — 노드 선택 · 블록 하나의 선택만', () => {
  assert.equal(selectedDatabaseRefId(nodePicked(table.id)), table.id)
  assert.equal(selectedDatabaseRefId(blocksPicked(table.id, table.id)), table.id)
  assert.equal(selectedDatabaseRefId(blocksPicked(front.id, table.id)), null, '둘을 고르면 들어가지 않는다')
  // 데이터베이스가 첫째인 두 블록 — 첫 블록만 보고 들어가면 안 된다
  assert.equal(selectedDatabaseRefId(blocksPicked(table.id, page.id)), null)
  assert.equal(selectedDatabaseRefId(nodePicked(page.id)), null, '하위 페이지 참조')
  assert.equal(selectedDatabaseRefId(blocksPicked(page.id, page.id)), null)
  assert.equal(selectedDatabaseRefId(inText), null)
})

test('③ ★ 표 안으로 들면 고르기가 글 자리로 풀린다 — 글의 캐럿이면 아무것도 보내지 않는다', () => {
  const released = (state: EditorState): EditorState | null => {
    let next: EditorState | null = null
    releaseToTextCommand()(state, (tr) => {
      next = state.apply(tr)
    })
    return next
  }
  const textOf = (state: EditorState | null) => (state?.selection instanceof TextSelection ? state.selection.$from.parent.textContent : null)
  // 뒤에 글이 없다(하위 페이지 참조뿐) — 앞의 글로. 데이터베이스 · 하위 페이지의 노드 선택이 되지 않는다
  assert.equal(textOf(released(blocksPicked(table.id, table.id))), '앞')
  assert.equal(textOf(released(nodePicked(table.id))), '앞', '노드 선택도 푼다')
  assert.equal(textOf(released(blocksPicked(front.id, table.id))), '앞', '여럿을 골랐어도 풀린다')
  assert.equal(released(inText), null, '치던 글의 캐럿')
  // 뒤에 글이 있으면 뒤로
  const back: EditorBlock = { id: randomUUID(), type: 'paragraph', title: [textRun('뒤')] }
  const both = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks: [front, table, back] }) })
  const picked = both.apply(both.tr.setSelection(NodeSelection.create(both.doc, findContainerById(both.doc, table.id)!.contentPos)))
  assert.equal(textOf(released(picked)), '뒤')
  // 글 자리가 하나도 없으면 물러선다
  const bare = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks: [table] }) })
  assert.equal(released(bare.apply(bare.tr.setSelection(NodeSelection.create(bare.doc, findContainerById(bare.doc, table.id)!.contentPos)))), null)
})

test('② ★ Enter — 표가 있으면 들어가고, 없으면 물러선다', () => {
  const asked: string[] = []
  const enter = (ok: boolean) => enterInlineDatabaseCommand((id) => {
    asked.push(id)
    return ok
  })
  assert.equal(enter(true)(nodePicked(table.id), () => undefined), true)
  assert.equal(enter(true)(blocksPicked(table.id, table.id), () => undefined), true)
  assert.deepEqual(asked, [table.id, table.id])
  assert.equal(enter(false)(nodePicked(table.id), () => undefined), false, '표가 서 있지 않다 — 다음 명령으로')
  asked.length = 0
  assert.equal(enter(true)(nodePicked(table.id)), false, '물어보기만 — 들어가지 않는다')
  assert.equal(enter(true)(inText, () => undefined), false)
  assert.equal(enter(true)(nodePicked(page.id), () => undefined), false)
  assert.deepEqual(asked, [])
})
