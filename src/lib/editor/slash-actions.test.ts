/**
 * `/` 의 동작(SA-1 · F-01-04) — 할 수 없는 것이 빠지는가 · `/쿼리` 지우기와 동작이 한 트랜잭션인가 · 읽기만 하는 동작이 캐럿을 두는가.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state'

import { textRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import type { BlockMenuRunContext, BlockMenuTarget } from './block-menu-run.ts'
import type { EditorBlock } from './document.ts'
import { mentionMenuPlugin } from './mention-menu.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { runSlashAction, unavailableSlashActions, type SlashActionSituation } from './slash-actions.ts'
import { slashMenuPlugin, slashMenuState, type SlashActionKind } from './slash-menu.ts'
import { setSuggestionMode, suggestionModePlugin } from './suggestion-mode.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`
const deps = { isCollapsed: () => false }
const CAN: SlashActionSituation = { suggesting: false, online: true, canComment: true }

function blk(id: string, text = '', type: BlockType = 'paragraph', children: EditorBlock[] = []): EditorBlock {
  return { id, type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children }
}

/** `id` 블록의 끝에 ` /쿼리` 를 한 글자씩 친 상태. */
function typed(blocks: EditorBlock[], id: string, query: string): EditorState {
  let state = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [slashMenuPlugin(), mentionMenuPlugin(), suggestionModePlugin(), history()] })
  const info = findContainerById(state.doc, id)!
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1 + info.contentNode.content.size)))
  for (const char of `${info.contentNode.content.size === 0 ? '' : ' '}/${query}`) state = state.apply(state.tr.insertText(char).setMeta('addToHistory', false))
  assert.equal(slashMenuState(state).active, true)
  return state
}

function run(state: EditorState, kind: SlashActionKind, context: Partial<BlockMenuRunContext> = {}) {
  const sent: Transaction[] = []
  const view = {
    state,
    dom: null as unknown as HTMLElement,
    isDestroyed: false,
    focus: () => {},
    dispatch(tr: Transaction) {
      sent.push(tr)
      view.state = view.state.apply(tr)
    },
  } satisfies BlockMenuTarget
  runSlashAction(view, kind, { deps, workspaceId: 'w', pageId: 'p', onNotice: () => {}, ...context })
  return { state: view.state, sent }
}

const texts = (state: EditorState): string[] => pmToDoc(state.doc).blocks.map((b) => b.title.map((r) => r.plain_text).join(''))

describe('/ 의 동작 (SA-1)', () => {
  test('★ 복제 — 한 트랜잭션 · 어느 쪽에도 `/복제` 가 없다 · 한 번의 되돌리기', () => {
    const [a, b] = [nextId(), nextId()]
    const state = typed([blk(a, '가나다'), blk(b, '끝')], a, '복제')
    const out = run(state, 'duplicate')
    assert.equal(out.sent.length, 1)
    assert.deepEqual(texts(out.state), ['가나다 ', '가나다 ', '끝'])
    assert.equal(slashMenuState(out.state).active, false)
    let undone: EditorState | null = null
    undo(out.state, (tr) => (undone = out.state.apply(tr)))
    assert.ok(undone !== null)
    assert.deepEqual(texts(undone), ['가나다 /복제', '끝'])
  })

  test('★ 삭제 — 캐럿의 블록(토글 안이면 그 자식)만 · 한 트랜잭션 · 한 번의 되돌리기', () => {
    const [a, child, b] = [nextId(), nextId(), nextId()]
    const out = run(typed([blk(a, '토글', 'toggle', [blk(child, '자식')]), blk(b, '끝')], child, '삭제'), 'delete')
    assert.equal(out.sent.length, 1)
    assert.equal(findContainerById(out.state.doc, child), null)
    assert.deepEqual(texts(out.state), ['토글', '끝'])
    let undone: EditorState | null = null
    undo(out.state, (tr) => (undone = out.state.apply(tr)))
    assert.ok(undone !== null && findContainerById((undone as EditorState).doc, child) !== null)
  })

  test('옮기기 · 코멘트 — `/쿼리` 만 지우고 그 블록을 건넨다 · 캐럿은 그 자리', () => {
    const a = nextId()
    let moved: readonly string[] = []
    const move = run(typed([blk(a, '글')], a, '이동'), 'move_to_page', { moveBlocks: { open: (ids) => (moved = ids), turnIntoPage: () => {} } })
    assert.deepEqual([moved, texts(move.state), move.state.selection instanceof TextSelection], [[a], ['글 '], true])
    let commented = ''
    const comment = run(typed([blk(a, '글')], a, '댓글'), 'comment', { onComment: (id) => (commented = id) })
    assert.deepEqual([commented, texts(comment.state), comment.state.selection instanceof TextSelection], [a, ['글 '], true])
  })

  test('★ 날짜 · 리마인더 — `@` 와 같은 칩 · 캐럿은 그 뒤 · 한 트랜잭션', () => {
    for (const kind of ['date', 'remind'] as const) {
      const a = nextId()
      const out = run(typed([blk(a, '글')], a, kind), kind)
      assert.equal(out.sent.length, 1)
      const chips: { plainText: string; reminder: unknown }[] = []
      out.state.doc.descendants((node) => {
        if (node.type.name === 'mention') chips.push({ plainText: node.attrs.plainText as string, reminder: node.attrs.reminder })
      })
      assert.equal(chips.length, 1, kind)
      assert.match(chips[0]!.plainText, /^\d{4}-\d{2}-\d{2}$/)
      assert.equal(chips[0]!.reminder !== null && chips[0]!.reminder !== undefined, kind === 'remind', kind)
      assert.ok(!out.state.doc.textContent.includes('/'))
      assert.equal(out.state.selection.$from.parentOffset, out.state.selection.$from.parent.content.size)
    }
  })

  test('메뉴가 닫혀 있으면 아무것도 하지 않는다', () => {
    const a = nextId()
    const state = EditorState.create({ schema: blockSchema, doc: docToPm({ blocks: [blk(a, '글')] }), plugins: [slashMenuPlugin()] })
    assert.equal(run(state, 'delete').sent.length, 0)
  })

  test('할 수 없는 것 — 보통은 없다 · 코멘트 권한 · 오프라인 · 하위 페이지', () => {
    const a = nextId()
    const state = typed([blk(a, '글')], a, '')
    assert.deepEqual([...unavailableSlashActions(state, deps, CAN)], [])
    assert.deepEqual([...unavailableSlashActions(state, deps, { ...CAN, canComment: false })], ['action:comment'])
    assert.deepEqual([...unavailableSlashActions(state, deps, { ...CAN, online: false })], ['action:move_to_page'])
    // 자식에 하위 페이지가 든 블록은 복제 · 삭제 · 옮기기를 거부한다
    const withPage = typed([blk(a, '글', 'toggle', [blk(nextId(), '', 'page' as BlockType)])], a, '')
    assert.deepEqual([...unavailableSlashActions(withPage, deps, CAN)].sort(), ['action:delete', 'action:duplicate', 'action:move_to_page'])
  })

  test('★ 제안 모드 — 삭제 · 복제 · 옮기기가 빠진다 · 링크 · 코멘트 · 날짜는 남는다', () => {
    const a = nextId()
    let state = typed([blk(a, '글')], a, '')
    state = state.apply(setSuggestionMode(state.tr, nextId()))
    const out = unavailableSlashActions(state, deps, { ...CAN, suggesting: true })
    assert.deepEqual([...out].sort(), ['action:delete', 'action:duplicate', 'action:move_to_page'])
  })
})
