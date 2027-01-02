/**
 * 떨어진 블록 여러 개 고르기 — NS-1 · F-01-09 (`Alt+Shift+클릭`)
 *
 * 지키는 것: 목록은 언제나 정규화돼 있다 · 명령은 **고른 것에만** 닿고 사이의 블록은 글자 하나 바뀌지 않는다 · 문서가 바뀌면 사라진 것만 빠진다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { history, undo } from '@tiptap/pm/history'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'

import { textRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import { createBodyYDoc, BODY_FRAGMENT } from '../collab/ydoc.ts'
import { createCollabEditorState } from '../collab/collab-editor.ts'
import { edit, exchange, findBlock, headless, peer } from '../testing/collab-peers.ts'
import { blockSchema } from './schema.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import {
  BlockSelection,
  deleteBlockSelectionCommand,
  duplicateBlockSelectionCommand,
  extendBlockSelectionCommand,
  isBlockSelection,
  moveBlockSelectionCommand,
  normalizePicked,
  pickBlockCommand,
  selectBlocksById,
  turnSelectionIntoCommand,
} from './block-selection.ts'
import { isPickClick } from './block-selection-plugin.ts'
import { MOVE_NOT_SIBLINGS_REFUSAL, moveBlocksCommand } from './block-move.ts'
import { dropBlocksCommand, handleTargets, selectHandleTargetsCommand } from './block-handle.ts'
import { serializeBlocks } from './block-clipboard.ts'
import { setBlockColorCommand } from './block-menu.ts'
import { findContainerById } from './pm-blocks.ts'
import { localPresenceOf } from './presence-plugin.ts'
import type { CommandDeps } from './commands.ts'
import type { EditorBlock } from './document.ts'
import type { EditorDeps } from './create-editor.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

function blk(text: string, children: EditorBlock[] = [], type: BlockType = 'paragraph'): EditorBlock {
  return { id: nextId(), type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children }
}

function stateOf(blocks: EditorBlock[]): EditorState {
  return EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }), plugins: [history()] })
}

const posOf = (state: EditorState, block: EditorBlock): number => findContainerById(state.doc, block.id)!.pos

const DEPS: CommandDeps = { isCollapsed: () => false }

function run(state: EditorState, command: Command): EditorState {
  let next = state
  assert.equal(command(state, (tr) => (next = state.apply(tr))), true)
  next.doc.check()
  return next
}

/** 차례대로 `Alt+Shift+클릭` 한 것과 같다. */
const pick = (state: EditorState, ...blocks: EditorBlock[]): EditorState => blocks.reduce((s, b) => run(s, pickBlockCommand(posOf(s, b))), state)

const texts = (state: EditorState): unknown[] => {
  const walk = (list: readonly EditorBlock[]): unknown[] =>
    list.map((b) => {
      const text = (b.title ?? []).map((r) => r.text?.content ?? '').join('')
      return b.children && b.children.length > 0 ? [text, walk(b.children)] : text
    })
  return walk(pmToDoc(state.doc).blocks)
}

const picked = (state: EditorState): string[] => {
  assert.ok(isBlockSelection(state.selection), '블록 선택이 아니다')
  const doc = state.doc
  return state.selection.rootPositions.map((pos) => doc.nodeAt(pos)!.firstChild!.textContent)
}

const primary = (state: EditorState): string => {
  assert.ok(isBlockSelection(state.selection))
  return state.selection.$anchorBlock.nodeAfter!.firstChild!.textContent
}

const six = () => ['가', '나', '다', '라', '마', '바'].map((t) => blk(t))

describe('누르기 — 더하기 · 빼기', () => {
  test('캐럿이 있던 블록을 몰래 더하지 않는다', () => {
    const blocks = six()
    let state = stateOf(blocks)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, posOf(state, blocks[0]!) + 2)))
    state = pick(state, blocks[2]!)
    assert.deepEqual(picked(state), ['다'])
    assert.equal((state.selection as BlockSelection).picked, false)
  })

  test('셋을 떨어뜨려 고른다 — 차례는 문서 차례 · 기준은 마지막에 누른 것 · DOM 에 거는 끝은 그 블록뿐', () => {
    const blocks = six()
    const state = pick(stateOf(blocks), blocks[4]!, blocks[0]!, blocks[2]!)
    assert.deepEqual(picked(state), ['가', '다', '마'])
    assert.equal(primary(state), '다')
    const sel = state.selection as BlockSelection
    const at = posOf(state, blocks[2]!)
    assert.deepEqual([sel.anchor, sel.head], [at, at + state.doc.nodeAt(at)!.nodeSize])
    assert.deepEqual(sel.blockIds, [blocks[0]!.id, blocks[2]!.id, blocks[4]!.id])
    // 남에게 보이는 자리(접속 표시)도 고른 것만
    assert.deepEqual(localPresenceOf(state, true).block_selection, sel.blockIds)
  })

  test('고른 것을 다시 누르면 뺀다 · 마지막 하나를 빼면 그 블록에 캐럿', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[0]!, blocks[2]!, blocks[4]!, blocks[2]!)
    assert.deepEqual(picked(state), ['가', '마'])
    assert.equal(primary(state), '마')
    state = pick(state, blocks[0]!, blocks[4]!)
    assert.ok(state.selection instanceof TextSelection)
    assert.equal(state.selection.$from.parent.textContent, '마')
  })

  test('자손을 눌러도 루트를 뺀다 · 조상을 누르면 조상이 들어오고 자손은 빠진다', () => {
    const child = blk('자식')
    const parent = blk('부모', [child])
    const other = blk('남')
    let state = pick(stateOf([parent, other]), child, other)
    assert.deepEqual(picked(state), ['자식', '남'])
    state = pick(state, parent)
    assert.deepEqual(picked(state), ['부모', '남'])
    state = pick(state, child)
    assert.deepEqual(picked(state), ['남'])
  })

  test('이어진 범위에서 가운데를 빼면 떨어진 목록이 된다', () => {
    const blocks = six()
    let state = stateOf(blocks)
    state = state.apply(state.tr.setSelection(BlockSelection.create(state.doc, posOf(state, blocks[0]!), posOf(state, blocks[2]!))))
    state = pick(state, blocks[1]!)
    assert.deepEqual(picked(state), ['가', '다'])
  })

  test('배치의 틀은 못 들어온다 — 틀이 오면 안의 블록으로 편다', () => {
    const a = blk('왼')
    const b = blk('오')
    const column = (c: EditorBlock) => ({ ...blk('', [c]), type: 'column' as BlockType })
    const list = { ...blk('', [column(a), column(b)]), type: 'column_list' as BlockType }
    const state = stateOf([list, blk('밖')])
    const listPos = posOf(state, list)
    assert.equal(pickBlockCommand(listPos)(state), false)
    assert.deepEqual(normalizePicked(state.doc, [listPos]), [posOf(state, a), posOf(state, b)])
  })

  test('겹침 · 자손 · 컨테이너가 아닌 자리는 걸러진다', () => {
    const child = blk('자식')
    const parent = blk('부모', [child])
    const state = stateOf([parent, blk('남')])
    const at = posOf(state, parent)
    assert.deepEqual(normalizePicked(state.doc, [posOf(state, child), at, at, at + 1]), [at])
  })

  test('★ 조합 — Windows 는 Alt+Shift · Mac 은 Cmd+Shift', () => {
    const base = { button: 0, shiftKey: true, altKey: false, metaKey: false, ctrlKey: false }
    assert.equal(isPickClick({ ...base, altKey: true }, false), true)
    assert.equal(isPickClick({ ...base, metaKey: true }, false), false)
    assert.equal(isPickClick({ ...base, metaKey: true }, true), true)
    assert.equal(isPickClick({ ...base, altKey: true }, true), false)
    assert.equal(isPickClick(base, false), false)
    assert.equal(isPickClick({ ...base, altKey: true, ctrlKey: true }, false), false)
    assert.equal(isPickClick({ ...base, altKey: true, shiftKey: false }, false), false)
    assert.equal(isPickClick({ ...base, altKey: true, button: 2 }, false), false)
  })
})

describe('문서가 바뀌면 — 사라진 것만 빠진다', () => {
  const remove = (state: EditorState, block: EditorBlock) => {
    const at = posOf(state, block)
    return state.apply(state.tr.delete(at, at + state.doc.nodeAt(at)!.nodeSize))
  }

  test('고른 것 하나가 지워지면 그것만 · 사이의 블록이 지워져도 그대로 · 앞에 끼어들어도 그대로', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[0]!, blocks[2]!, blocks[4]!)
    state = remove(state, blocks[1]!)
    assert.deepEqual(picked(state), ['가', '다', '마'])
    state = state.apply(state.tr.insert(1, blockSchema.nodes.blockContainer!.create({ blockId: nextId() }, blockSchema.nodes.paragraph!.create({ props: {}, format: {} }))))
    assert.deepEqual(picked(state), ['가', '다', '마'])
    state = remove(state, blocks[4]!)
    assert.deepEqual(picked(state), ['가', '다'])
    assert.equal(primary(state), '다', '누른 것이 빠졌으면 남은 것의 마지막')
    // 이어진 범위가 되어도 목록인 채다
    state = remove(state, blocks[3]!)
    assert.equal((state.selection as BlockSelection).picked, true)
  })

  test('모두 지워지면 캐럿', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[1]!, blocks[3]!)
    const tr = state.tr
    for (const b of [blocks[3]!, blocks[1]!]) {
      const at = posOf(state, b)
      tr.delete(at, at + state.doc.nodeAt(at)!.nodeSize)
    }
    state = state.apply(tr)
    assert.ok(state.selection instanceof TextSelection)
  })

  test('eq · JSON 왕복', () => {
    const blocks = six()
    const state = pick(stateOf(blocks), blocks[0]!, blocks[2]!)
    const sel = state.selection as BlockSelection
    assert.ok(sel.eq(BlockSelection.fromJSON(state.doc, sel.toJSON() as { anchor: number; head: number; picked: number[] })))
    const other = pick(state, blocks[4]!, blocks[2]!).selection
    assert.equal(sel.eq(other), false)
    assert.equal(sel.eq(BlockSelection.create(state.doc, posOf(state, blocks[2]!))), false)
  })

  test('★ 북마크 — 지우고 실행 취소하면 문서가 한 번에 돌아온다 · 남은 목록은 되살아난다', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[0]!, blocks[2]!, blocks[4]!)
    const before = state.doc
    const bookmark = state.selection.getBookmark()
    assert.ok(bookmark.resolve(state.doc).eq(state.selection))
    const tr = state.tr
    const at = posOf(state, blocks[2]!)
    tr.delete(at, at + state.doc.nodeAt(at)!.nodeSize)
    const left = bookmark.map(tr.mapping).resolve(tr.doc)
    assert.deepEqual((left as BlockSelection).rootPositions.map((p) => tr.doc.nodeAt(p)!.textContent), ['가', '마'])
    state = run(state, deleteBlockSelectionCommand(DEPS))
    state = run(state, undo)
    assert.ok(state.doc.eq(before))
    assert.deepEqual(picked(state), ['가', '다', '마'])
  })
})

describe('명령 — 고른 것에만', () => {
  test('지우기 — 사이의 블록은 그대로 · 자식을 모두 잃는 그룹', () => {
    const c1 = blk('자1')
    const c2 = blk('자2')
    const parent = blk('부모', [c1, c2])
    const blocks = [blk('가'), parent, blk('나'), blk('다')]
    let state = pick(stateOf(blocks), c1, c2, blocks[3]!)
    state = run(state, deleteBlockSelectionCommand(DEPS))
    assert.deepEqual(texts(state), ['가', '부모', '나'])
  })

  test('복제 — 사본은 저마다 원본 바로 아래 · 사본들만 고른 채', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[0]!, blocks[4]!, blocks[2]!)
    state = run(state, duplicateBlockSelectionCommand(DEPS))
    assert.deepEqual(texts(state), ['가', '가', '나', '다', '다', '라', '마', '마', '바'])
    const sel = state.selection as BlockSelection
    assert.equal(sel.picked, true)
    assert.deepEqual(sel.rootPositions.map((p) => state.doc.resolve(p).index()), [1, 4, 7])
    assert.equal(state.doc.resolve(sel.$anchorBlock.pos).index(), 4, '누른 것의 사본이 기준이다')
  })

  test('글로 바꾸기 · 색 — 사이의 블록은 그대로 · 선택은 떨어진 채', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[0]!, blocks[2]!)
    state = run(state, turnSelectionIntoCommand('to_do', DEPS))
    assert.deepEqual(pmToDoc(state.doc).blocks.map((b) => b.type), ['to_do', 'paragraph', 'to_do', 'paragraph', 'paragraph', 'paragraph'])
    assert.deepEqual(picked(state), ['가', '다'])
    state = run(state, setBlockColorCommand('red'))
    assert.deepEqual(pmToDoc(state.doc).blocks.map((b) => b.format?.block_color ?? null), ['red', null, 'red', null, null, null])
    assert.deepEqual(picked(state), ['가', '다'])
  })

  test('복사 슬라이스 · content() · 클립보드 — 고른 것만', () => {
    const blocks = six()
    const state = pick(stateOf(blocks), blocks[5]!, blocks[1]!)
    const sel = state.selection as BlockSelection
    assert.equal(sel.content().content.childCount, 2)
    assert.equal(serializeBlocks(state.doc, sel.rootPositions)!.text, '나\n바')
  })

  test('옮기기 — 아래는 끝 블록의 다음 블록 뒤에 모인다', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[0]!, blocks[2]!)
    state = run(state, moveBlocksCommand(1, DEPS))
    assert.deepEqual(texts(state), ['나', '라', '가', '다', '마', '바'])
    assert.deepEqual(picked(state), ['가', '다'])
    assert.equal((state.selection as BlockSelection).picked, false, '모였으니 이어진 범위다')
  })

  test('옮기기 — 위는 첫 블록의 앞 블록 앞에 모인다', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[2]!, blocks[4]!)
    state = run(state, moveBlocksCommand(-1, DEPS))
    assert.deepEqual(texts(state), ['가', '다', '마', '나', '라', '바'])
  })

  test('옮기기 — 맨 위 · 맨 아래에 닿아도 흩어져 있으면 그 자리에 모은다', () => {
    const blocks = six()
    const top = run(pick(stateOf(blocks), blocks[0]!, blocks[2]!), moveBlocksCommand(-1, DEPS))
    assert.deepEqual(texts(top), ['가', '다', '나', '라', '마', '바'])
    const bottom = run(pick(stateOf(blocks), blocks[3]!, blocks[5]!), moveBlocksCommand(1, DEPS))
    assert.deepEqual(texts(bottom), ['가', '나', '다', '마', '라', '바'])
  })

  test('옮기기 — 형제가 아니면 거부한다', () => {
    const child = blk('자식')
    const parent = blk('부모', [child])
    const other = blk('남')
    const state = pick(stateOf([parent, other]), child, other)
    const refused: string[] = []
    moveBlocksCommand(1, { ...DEPS, onRefused: (r) => refused.push(r) })(state, () => assert.fail('거부했는데 dispatch'))
    assert.deepEqual(refused, [MOVE_NOT_SIBLINGS_REFUSAL])
  })

  test('핸들 — 고른 것 안을 잡으면 모두 · 눌러도 떨어진 채 · 끌면 놓은 자리에 차례대로 모인다', () => {
    const blocks = six()
    let state = pick(stateOf(blocks), blocks[4]!, blocks[0]!)
    const ids = handleTargets(state, posOf(state, blocks[4]!))
    assert.deepEqual(ids, [blocks[0]!.id, blocks[4]!.id])
    state = run(state, selectHandleTargetsCommand(ids))
    assert.deepEqual(picked(state), ['가', '마'])
    assert.equal(primary(state), '가')
    state = run(state, dropBlocksCommand(ids, { kind: 'after', blockId: blocks[2]!.id }, DEPS))
    assert.deepEqual(texts(state), ['나', '다', '가', '마', '라', '바'])
    assert.deepEqual(picked(state), ['가', '마'])
    assert.equal((state.selection as BlockSelection).picked, false)
  })

  test('selectBlocksById — 이어져 있으면 범위 · 떨어졌으면 목록 · 없으면 null', () => {
    const blocks = six()
    const doc = stateOf(blocks).doc
    assert.equal(selectBlocksById(doc, [blocks[0]!.id, blocks[1]!.id])!.picked, false)
    assert.equal(selectBlocksById(doc, [blocks[0]!.id, blocks[2]!.id])!.picked, true)
    assert.equal(selectBlocksById(doc, [nextId()]), null)
  })

  test('Shift+↓ 는 마지막에 누른 블록에서 이어진 범위로 새로 · ↓ 는 한 칸', () => {
    const blocks = six()
    const state = pick(stateOf(blocks), blocks[5]!, blocks[1]!)
    const extended = run(state, extendBlockSelectionCommand(1, DEPS))
    assert.deepEqual(picked(extended), ['나', '다'])
    assert.equal((extended.selection as BlockSelection).picked, false)
    assert.deepEqual(picked(run(state, moveBlockSelectionCommand(1, DEPS))), ['다'])
    assert.deepEqual(picked(run(state, moveBlockSelectionCommand(-1, DEPS))), ['가'])
  })
})

describe('남의 편집(협업 바인딩)', () => {
  const EDITOR_DEPS = {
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

  test('★ 고른 것 하나를 남이 지우면 그것만 빠진다 — 글 선택으로 바뀌지 않는다', async () => {
    const blocks = six()
    const base = createBodyYDoc({ blocks })
    const mine = peer(base, 1)
    const theirs = peer(base, 2)
    const editor = headless(createCollabEditorState(mine.getXmlFragment(BODY_FRAGMENT), EDITOR_DEPS).state)
    await new Promise((resolve) => setTimeout(resolve, 20))
    const at = (b: EditorBlock) => findBlock(editor.state.doc, b.id).pos
    for (const b of [blocks[0]!, blocks[2]!, blocks[4]!]) pickBlockCommand(at(b))(editor.state, editor.dispatch)
    const remove = (b: EditorBlock) => {
      edit(theirs, (tr) => {
        const found = findBlock(tr.doc, b.id)
        tr.delete(found.pos, found.pos + found.node.nodeSize)
      })
      exchange(mine, theirs)
    }
    remove(blocks[2]!)
    assert.deepEqual(picked(editor.state), ['가', '마'])
    remove(blocks[1]!)
    assert.deepEqual(picked(editor.state), ['가', '마'])
    editor.destroy()
  })
})
