/**
 * 블록 메뉴 — F-01-08 · F-12-01 · F-12-13
 *
 * 메뉴의 **모양**(어떤 항목이 켜져 있는가)과 **키보드 조작**을 DOM 없이 고정한다.
 * 화면이 제대로 그리는지는 `npm run e2e` 가 본다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { EditorState, TextSelection, type Command } from '@tiptap/pm/state'

import { textRun } from '../contracts/rich-text.ts'
import type { BlockType } from '../block/types.ts'
import { blockSchema } from './schema.ts'
import { docToPm, pmToDoc } from './pm-adapter.ts'
import { BlockSelection, isBlockSelection } from './block-selection.ts'
import {
  blockIdFromHash,
  blockLinkPath,
  blockMenuItems,
  colorLabel,
  databaseShapeMenuOf,
  firstEnabled,
  navigateMenu,
  openBlockMenuCommand,
  revealBlockCommand,
  setBlockColorCommand,
  withBookmarkRefreshItem,
  type MenuItem,
} from './block-menu.ts'
import { findContainerById } from './pm-blocks.ts'
import { swapBookmarkEmbedCommand, swapFilePdfCommand } from './file-block-commands.ts'
import type { CommandDeps } from './commands.ts'
import type { EditorBlock } from './document.ts'

let counter = 0
const nextId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`

function blk(id: string, type: BlockType = 'paragraph', text = '', children: EditorBlock[] = []): EditorBlock {
  return { id, type, title: text === '' ? [] : [textRun(text)], properties: {}, format: {}, children }
}

function stateOf(blocks: EditorBlock[]): EditorState {
  return EditorState.create({ schema: blockSchema, doc: docToPm({ blocks }) })
}

function select(state: EditorState, anchorId: string, headId = anchorId): EditorState {
  const a = findContainerById(state.doc, anchorId)
  const h = findContainerById(state.doc, headId)
  assert.ok(a && h)
  return state.apply(state.tr.setSelection(BlockSelection.create(state.doc, a.pos, h.pos)))
}

/** 결과는 `assert.ok(x === null)` 로 본다 — EditorState 를 inspect 하면 멈춘다(HANDOFF §5). */
function run(state: EditorState, command: Command): EditorState | null {
  let next: EditorState | null = null
  const handled = command(state, (tr) => {
    next = state.apply(tr)
  })
  return handled ? next : null
}

const deps = (extra: Partial<CommandDeps> = {}): CommandDeps => ({ isCollapsed: () => false, ...extra })
const item = (items: readonly MenuItem[], id: string): MenuItem => {
  const found = items.find((i) => i.id === id)
  assert.ok(found, `항목이 없다: ${id}`)
  return found
}

// ── 모양 ──────────────────────────────────────────────────────────────

describe('blockMenuItems — 무엇이 켜져 있는가', () => {
  test('항목은 늘 같은 자리에 있다 — 꺼질 뿐 사라지지 않는다', () => {
    const [a, p] = [nextId(), nextId()]
    const plain = blockMenuItems(select(stateOf([blk(a, 'paragraph', 'A')]), a), deps()).map((i) => i.id)
    const page = blockMenuItems(select(stateOf([blk(p, 'page', '하위')]), p), deps()).map((i) => i.id)
    // '코드'(8a-2) · '표'(Phase 2 1d-2)도 늘 있다 — 그 블록이 아니면 꺼질 뿐이다(`code-chrome.test.ts` ② · `table.test.ts` ⑩).
    // '동기화 해제'(SB-1)도 늘 있다 — 동기화 블록의 원본 하나가 아니면 꺼질 뿐이다(`synced-block.test.ts`).
    assert.deepEqual(plain, ['turn_into', 'color', 'code', 'table', 'embed_swap', 'synced_unsync', 'duplicate', 'copy_link', 'delete'])
    assert.deepEqual(page, plain, '손이 기억한 위치가 선택에 따라 틀어지면 안 된다')
  })

  test('변환 — 지금 타입은 체크, 바꿀 수 없는 타입은 꺼진다', () => {
    const [a, a1] = [nextId(), nextId()]
    // 자식이 있는 문단은 heading 으로 못 바꾼다(자식을 가질 수 없는 타입).
    const items = blockMenuItems(select(stateOf([blk(a, 'paragraph', 'A', [blk(a1)])]), a), deps())
    const children = item(items, 'turn_into').children ?? []
    assert.equal(item(children, 'turn_into:paragraph').checked, true)
    assert.equal(item(children, 'turn_into:paragraph').enabled, false, '이미 그 타입이다')
    assert.equal(item(children, 'turn_into:heading_1').enabled, false, '자식이 있어 거부된다')
    assert.equal(item(children, 'turn_into:toggle').enabled, true)
  })

  test('변환 목록에 구분선·이미지는 없다 — 텍스트가 사라지는 변환이다', () => {
    const a = nextId()
    const items = blockMenuItems(select(stateOf([blk(a, 'paragraph', 'A')]), a), deps())
    const ids = (item(items, 'turn_into').children ?? []).map((i) => i.id)
    assert.ok(!ids.includes('turn_into:divider') && !ids.includes('turn_into:image'))
  })

  test('색 — 19값, 지금 색이 체크된다', () => {
    const a = nextId()
    let state = select(stateOf([blk(a, 'paragraph', 'A')]), a)
    state = run(state, setBlockColorCommand('blue_background')) ?? state
    const colors = item(blockMenuItems(state, deps()), 'color').children ?? []
    assert.equal(colors.length, 19)
    assert.equal(item(colors, 'color:blue_background').checked, true)
    assert.equal(item(colors, 'color:default').checked, false)
  })

  test('색을 못 가지는 블록만 고르면 색이 꺼진다 — 구분선·하위 페이지', () => {
    const [d, p] = [nextId(), nextId()]
    const items = blockMenuItems(select(stateOf([blk(d, 'divider'), blk(p, 'page', '하위')]), d, p), deps())
    assert.equal(item(items, 'color').enabled, false)
  })

  test('하위 페이지가 섞이면 복제·삭제가 꺼진다 — 커맨드도 거부하지만 먼저 보여준다', () => {
    const [a, p] = [nextId(), nextId()]
    const items = blockMenuItems(select(stateOf([blk(a, 'paragraph', 'A'), blk(p, 'page', '하위')]), a, p), deps())
    assert.equal(item(items, 'duplicate').enabled, false)
    assert.equal(item(items, 'delete').enabled, false)
    assert.equal(item(items, 'copy_link').enabled, true)
  })

  test('다른 페이지로 옮기기(MV-1) — 꺼지면 까닭을 말하고, 재료가 없으면 서지 않는다', () => {
    const [a, p] = [nextId(), nextId()]
    const state = stateOf([blk(a, 'paragraph', 'A'), blk(p, 'page', '하위')])
    const move = (picked: EditorState, online: boolean, suggesting: boolean): MenuItem =>
      item(blockMenuItems(picked, deps(), [], null, null, () => false, null, { online, suggesting }), 'move_to_page')
    const one = select(state, a)
    const on = move(one, true, false)
    assert.equal(on.enabled, true)
    assert.equal(on.description, undefined)
    assert.deepEqual(on.action, { kind: 'move_to_page', blockIds: [a] })
    const cases: readonly (readonly [MenuItem, RegExp])[] = [
      [move(one, true, true), /제안 모드/],
      [move(one, false, false), /오프라인/],
      [move(select(state, a, p), true, false), /그 페이지 메뉴에서/],
    ]
    for (const [off, why] of cases) {
      assert.equal(off.enabled, false)
      assert.match(off.description ?? '', why)
    }
    assert.equal(blockMenuItems(one, deps()).some((i) => i.id === 'move_to_page'), false)
  })

  test('변환 → 페이지(MV-2) — 목록의 맨 끝 · 켜지면 되돌릴 수 없다고 알리고 · 꺼지면 까닭을 말한다 · 재료가 없으면 서지 않는다', () => {
    const [a, d, p, s, inside] = [nextId(), nextId(), nextId(), nextId(), nextId()]
    const state = stateOf([blk(a, 'toggle', 'A'), blk(d, 'divider'), blk(p, 'page', '하위'), blk(s, 'synced_block', '', [blk(inside, 'paragraph', '안')])])
    const items = (picked: EditorState, online = true, suggesting = false) =>
      item(blockMenuItems(picked, deps(), [], null, null, () => false, null, { online, suggesting }), 'turn_into').children ?? []
    const page = (picked: EditorState, online = true, suggesting = false): MenuItem => item(items(picked, online, suggesting), 'turn_into:page')
    const one = select(state, a)
    assert.equal(items(one).at(-1)?.id, 'turn_into:page')
    assert.equal(page(one).separatorBefore, true)
    assert.equal(page(one).enabled, true)
    assert.match(page(one).description ?? '', /실행 취소로 돌아가지 않습니다/)
    assert.deepEqual(page(one).action, { kind: 'turn_into_page', blockIds: [a] })
    const cases: readonly (readonly [MenuItem, RegExp])[] = [
      [page(one, true, true), /제안 모드/],
      [page(one, false), /오프라인/],
      [page(select(state, a, d)), /글이 없는 블록/],
      [page(select(state, p)), /하위 페이지/],
      [page(select(state, inside)), /동기화 블록 안/],
    ]
    for (const [off, why] of cases) {
      assert.equal(off.enabled, false)
      assert.match(off.description ?? '', why)
    }
    const plain = item(blockMenuItems(one, deps()), 'turn_into').children ?? []
    assert.equal(plain.some((i) => i.id === 'turn_into:page'), false)
  })

  test('블록 선택이 아니면 동작 항목이 꺼진다', () => {
    const a = nextId()
    let state = stateOf([blk(a, 'paragraph', 'A')])
    const info = findContainerById(state.doc, a)
    assert.ok(info)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1)))
    assert.ok(blockMenuItems(state, deps()).every((i) => !i.enabled))
  })
})

// ── 키보드 ────────────────────────────────────────────────────────────

describe('navigateMenu — WAI-ARIA 메뉴 패턴 (F-12-13)', () => {
  const leaf = (id: string, enabled = true): MenuItem => ({ id, label: id, enabled, action: { kind: 'delete' } })
  const items: MenuItem[] = [
    { id: 'turn', label: 'turn', enabled: true, children: [leaf('t1'), leaf('t2', false), leaf('t3')] },
    leaf('off', false),
    leaf('dup'),
    leaf('del'),
  ]

  test('↓↑ 는 꺼진 항목을 건너뛰고 끝에서 돈다', () => {
    assert.deepEqual(navigateMenu(items, { index: 0, sub: null }, 'ArrowDown'), { kind: 'move', cursor: { index: 2, sub: null } })
    assert.deepEqual(navigateMenu(items, { index: 3, sub: null }, 'ArrowDown'), { kind: 'move', cursor: { index: 0, sub: null } })
    assert.deepEqual(navigateMenu(items, { index: 0, sub: null }, 'ArrowUp'), { kind: 'move', cursor: { index: 3, sub: null } })
  })

  test('→ · Enter 는 하위 메뉴를 열고 첫 켜진 항목에 선다', () => {
    assert.deepEqual(navigateMenu(items, { index: 0, sub: null }, 'ArrowRight'), { kind: 'move', cursor: { index: 0, sub: 0 } })
    assert.deepEqual(navigateMenu(items, { index: 0, sub: null }, 'Enter'), { kind: 'move', cursor: { index: 0, sub: 0 } })
  })

  test('하위 메뉴 안에서도 꺼진 항목을 건너뛴다', () => {
    assert.deepEqual(navigateMenu(items, { index: 0, sub: 0 }, 'ArrowDown'), { kind: 'move', cursor: { index: 0, sub: 2 } })
  })

  test('← 와 Esc 는 하위 메뉴에서 한 단계만 나온다', () => {
    assert.deepEqual(navigateMenu(items, { index: 0, sub: 2 }, 'ArrowLeft'), { kind: 'move', cursor: { index: 0, sub: null } })
    assert.deepEqual(navigateMenu(items, { index: 0, sub: 2 }, 'Escape'), { kind: 'move', cursor: { index: 0, sub: null } })
  })

  test('최상위의 Esc 와 Tab 은 메뉴를 닫는다', () => {
    assert.equal(navigateMenu(items, { index: 2, sub: null }, 'Escape').kind, 'close')
    assert.equal(navigateMenu(items, { index: 2, sub: null }, 'Tab').kind, 'close')
    assert.equal(navigateMenu(items, { index: 0, sub: 1 }, 'Tab').kind, 'close')
  })

  test('Enter 는 동작 항목을 실행한다 — 꺼진 항목은 아무 일도 없다', () => {
    const r = navigateMenu(items, { index: 2, sub: null }, 'Enter')
    assert.equal(r.kind, 'activate')
    assert.equal(r.kind === 'activate' && r.item.id, 'dup')
    assert.equal(navigateMenu(items, { index: 0, sub: 1 }, 'Enter').kind, 'none')
  })

  test('처음 커서는 첫 켜진 항목', () => {
    assert.equal(firstEnabled([leaf('a', false), leaf('b')]), 1)
  })
})

// ── 블록 색 ───────────────────────────────────────────────────────────

describe('setBlockColorCommand — 블록 색은 글자색과 다른 계층이다 (F-01-21)', () => {
  test('선택된 블록 전부의 format.block_color 가 바뀐다', () => {
    const [a, b] = [nextId(), nextId()]
    const next = run(select(stateOf([blk(a, 'paragraph', 'A'), blk(b, 'heading_1', 'B')]), a, b), setBlockColorCommand('red'))
    assert.ok(next)
    const doc = pmToDoc(next.doc)
    assert.equal(doc.blocks[0].format?.block_color, 'red')
    assert.equal(doc.blocks[1].format?.block_color, 'red')
    // 인라인 색(annotations.color)은 건드리지 않는다.
    assert.equal(doc.blocks[0].title[0]?.annotations.color, 'default')
  })

  test('default 는 색을 지운다 — "기본"은 색이 아니라 색이 없는 상태다', () => {
    const a = nextId()
    let state = select(stateOf([blk(a, 'paragraph', 'A')]), a)
    state = run(state, setBlockColorCommand('green')) ?? state
    const cleared = run(state, setBlockColorCommand('default'))
    assert.ok(cleared)
    assert.equal(pmToDoc(cleared.doc).blocks[0].format?.block_color, undefined)
  })

  test('색을 못 가지는 블록은 건너뛴다 — 구분선·하위 페이지', () => {
    const [a, d, p] = [nextId(), nextId(), nextId()]
    const next = run(
      select(stateOf([blk(a, 'paragraph', 'A'), blk(d, 'divider'), blk(p, 'page', '하위')]), a, p),
      setBlockColorCommand('blue'),
    )
    assert.ok(next)
    const doc = pmToDoc(next.doc)
    assert.equal(doc.blocks[0].format?.block_color, 'blue')
    assert.equal(doc.blocks[1].format?.block_color, undefined)
    assert.equal(doc.blocks[2].format?.block_color, undefined, '프로젝터가 자식 페이지의 format 을 쓰지 않는다')
  })

  test('블록 선택이 유지된다 — 이어서 다른 조작을 할 수 있게', () => {
    const [a, b] = [nextId(), nextId()]
    const next = run(select(stateOf([blk(a, 'paragraph', 'A'), blk(b, 'paragraph', 'B')]), a, b), setBlockColorCommand('red'))
    assert.ok(next)
    assert.ok(isBlockSelection(next.selection))
    assert.deepEqual(next.selection.blockIds, [a, b])
  })

  test('트랜잭션 하나 — undo 1회', () => {
    const [a, b] = [nextId(), nextId()]
    let count = 0
    setBlockColorCommand('red')(select(stateOf([blk(a), blk(b)]), a, b), () => {
      count += 1
    })
    assert.equal(count, 1)
  })

  test('색 이름 — 배경은 "… 배경", default 는 "기본"', () => {
    assert.equal(colorLabel('default'), '기본')
    assert.equal(colorLabel('red'), '빨강')
    assert.equal(colorLabel('red_background'), '빨강 배경')
  })
})

// ── 블록 링크 ─────────────────────────────────────────────────────────

describe('블록 링크 — 복사하는 쪽과 받는 쪽', () => {
  test('정본의 형태: /{pageId}#{blockId}', () => {
    assert.equal(blockLinkPath('w1', 'p1', 'b1'), '/w/w1/p1#b1')
  })

  test('해시가 uuid 가 아니면 무시한다 — 사용자가 아무거나 넣을 수 있다', () => {
    const id = nextId()
    assert.equal(blockIdFromHash(`#${id}`), id)
    assert.equal(blockIdFromHash('#top'), null)
    assert.equal(blockIdFromHash(''), null)
  })

  test('링크로 들어오면 그 블록이 블록 선택된다', () => {
    const [a, b] = [nextId(), nextId()]
    const next = run(stateOf([blk(a), blk(b)]), revealBlockCommand(b, deps()))
    assert.ok(next)
    assert.ok(isBlockSelection(next.selection))
    assert.deepEqual(next.selection.blockIds, [b])
  })

  test('접힌 조상 안에 있으면 조상을 펼친다 — dispatch 뒤에', () => {
    const [outer, inner, target] = [nextId(), nextId(), nextId()]
    const collapsed = new Set([outer, inner])
    const events: string[] = []
    const state = stateOf([blk(outer, 'toggle', 'O', [blk(inner, 'toggle', 'I', [blk(target)])])])
    revealBlockCommand(target, deps({
      isCollapsed: (id) => collapsed.has(id),
      expand: (id) => events.push(`expand:${id === outer ? 'O' : 'I'}`),
    }))(state, () => events.push('dispatch'))
    assert.deepEqual(events, ['dispatch', 'expand:I', 'expand:O'])
  })

  test('없는 블록이면 아무 일도 없다 — 지워진 블록의 링크', () => {
    const state = stateOf([blk(nextId())])
    assert.ok(run(state, revealBlockCommand(nextId(), deps())) === null)
  })
})

// ── Mod+/ ─────────────────────────────────────────────────────────────

describe('openBlockMenuCommand — Mod+/', () => {
  test('편집 모드면 그 블록을 먼저 블록 선택으로 만들고 연다', () => {
    const a = nextId()
    let state = stateOf([blk(a, 'paragraph', 'A')])
    const info = findContainerById(state.doc, a)
    assert.ok(info)
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, info.contentPos + 1)))
    let opened = 0
    const next = run(state, openBlockMenuCommand(() => {
      opened += 1
    }))
    assert.ok(next)
    assert.ok(isBlockSelection(next.selection))
    assert.equal(opened, 1)
  })

  test('dispatch 없이 물으면(가능 여부 확인) 열지 않는다', () => {
    const a = nextId()
    let opened = 0
    const handled = openBlockMenuCommand(() => {
      opened += 1
    })(select(stateOf([blk(a)]), a))
    assert.equal(handled, true)
    assert.equal(opened, 0)
  })
})

// ── 북마크 ↔ 임베드 (EM-3) ───────────────────────────────────────────

describe('북마크 ↔ 임베드 바꾸기 (EM-3)', () => {
  const own = ['localhost:3000']
  const cap = [textRun('설명')]
  const withProps = (id: string, type: BlockType, properties: Record<string, unknown>): EditorBlock => ({ ...blk(id, type), properties })

  test('북마크 → 임베드 — id · 주소 · 캡션은 그대로, 타입만 바뀐다', () => {
    const a = nextId()
    const state = select(stateOf([withProps(a, 'bookmark', { url: 'https://www.google.com/maps/embed?pb=x', caption: cap })]), a)
    const menu = item(blockMenuItems(state, deps(), own), 'embed_swap')
    assert.equal(menu.label, '임베드로 바꾸기')
    assert.equal(menu.enabled, true)
    const next = run(state, swapBookmarkEmbedCommand(a, own))
    assert.ok(next !== null)
    const block = pmToDoc(next!.doc).blocks[0]!
    assert.equal(block.id, a)
    assert.equal(block.type, 'embed')
    assert.equal(block.properties!.url, 'https://www.google.com/maps/embed?pb=x')
    assert.deepEqual(block.properties!.caption, cap)
  })

  test('임베드 → 북마크 — 높이만 버린다', () => {
    const a = nextId()
    const state = select(stateOf([withProps(a, 'embed', { url: 'https://example.com/x', caption: cap, height: 700 })]), a)
    const menu = item(blockMenuItems(state, deps(), own), 'embed_swap')
    assert.equal(menu.label, '북마크로 바꾸기')
    assert.equal(menu.enabled, true)
    const next = run(state, swapBookmarkEmbedCommand(a, own))
    assert.ok(next !== null)
    const block = pmToDoc(next!.doc).blocks[0]!
    assert.equal(block.id, a)
    assert.equal(block.type, 'bookmark')
    assert.equal(block.properties!.url, 'https://example.com/x')
    assert.deepEqual(block.properties!.caption, cap)
    assert.equal('height' in block.properties!, false)
  })

  test('자기 출처 주소의 북마크는 임베드로 바꿀 수 없다', () => {
    for (const url of ['http://localhost:3000/w/a', 'https://localhost:3000/x']) {
      const a = nextId()
      const state = select(stateOf([withProps(a, 'bookmark', { url })]), a)
      assert.equal(item(blockMenuItems(state, deps(), own), 'embed_swap').enabled, false, url)
      assert.ok(run(state, swapBookmarkEmbedCommand(a, own)) === null, url)
    }
  })

  test('http 일반 주소의 북마크는 임베드로 바꿀 수 있다 — 임베드가 그리지 않는 이유를 보인다', () => {
    const a = nextId()
    const state = select(stateOf([withProps(a, 'bookmark', { url: 'http://example.com/x' })]), a)
    assert.equal(item(blockMenuItems(state, deps(), own), 'embed_swap').enabled, true)
    assert.ok(run(state, swapBookmarkEmbedCommand(a, own)) !== null)
  })

  test('★ 파일 ↔ PDF(PD-1) — 올린 PDF 를 가리키는 파일 블록에만 "PDF로 펼치기" · 블록 id · 출처 · 캡션은 그대로 · 되돌릴 때 높이만 버린다', () => {
    const a = nextId()
    const fileId = '22222222-2222-4222-8222-222222222222'
    const source = { type: 'file', file_id: fileId }
    const state = select(stateOf([withProps(a, 'file', { source, caption: cap })]), a)
    // 파일의 MIME 을 모르거나 PDF 가 아니면 항목이 서지 않는다
    assert.equal(blockMenuItems(state, deps(), own).some((m) => m.id === 'pdf_swap'), false)
    assert.equal(blockMenuItems(state, deps(), own, null, null, () => false).some((m) => m.id === 'pdf_swap'), false)
    const menu = item(blockMenuItems(state, deps(), own, null, null, (id) => id === fileId), 'pdf_swap')
    assert.equal(menu.label, 'PDF로 펼치기')
    assert.deepEqual(menu.action, { kind: 'pdf_swap', blockId: a })
    // 명령도 PDF 가 아니면 거절한다
    assert.ok(run(state, swapFilePdfCommand(a, () => false)) === null)
    const toPdf = run(state, swapFilePdfCommand(a, (id) => id === fileId))
    assert.ok(toPdf !== null)
    const pdf = pmToDoc(toPdf!.doc).blocks[0]!
    assert.deepEqual([pdf.id, pdf.type, pdf.properties!.source, pdf.properties!.caption], [a, 'pdf', source, cap])

    // PDF → 파일 카드 — 높이만 버린다
    const sized = select(stateOf([withProps(a, 'pdf', { source, caption: cap, height: 800 })]), a)
    const back = item(blockMenuItems(sized, deps(), own), 'pdf_swap')
    assert.equal(back.label, '파일 카드로 바꾸기')
    const toFile = run(sized, swapFilePdfCommand(a, () => false))
    assert.ok(toFile !== null)
    const file = pmToDoc(toFile!.doc).blocks[0]!
    assert.deepEqual([file.id, file.type, file.properties!.source, file.properties!.caption, 'height' in file.properties!], [a, 'file', source, cap, false])
  })

  test('바깥 주소의 파일 블록 · 다른 블록 · 여럿은 "PDF로 펼치기" 가 서지 않는다 · 바깥 주소의 PDF 블록은 파일 카드로 바꿀 수 있다', () => {
    const [a, b] = [nextId(), nextId()]
    const external = { type: 'external', url: 'https://example.com/a.pdf' }
    const ext = select(stateOf([withProps(a, 'file', { source: external })]), a)
    assert.equal(blockMenuItems(ext, deps(), own, null, null, () => true).some((m) => m.id === 'pdf_swap'), false)
    assert.ok(run(ext, swapFilePdfCommand(a, () => true)) === null)
    const para = select(stateOf([blk(a)]), a)
    assert.equal(blockMenuItems(para, deps(), own, null, null, () => true).some((m) => m.id === 'pdf_swap'), false)
    const two = select(stateOf([withProps(a, 'pdf', { source: external }), withProps(b, 'pdf', { source: external })]), a, b)
    assert.equal(blockMenuItems(two, deps(), own).some((m) => m.id === 'pdf_swap'), false)
    const extPdf = select(stateOf([withProps(a, 'pdf', { source: external })]), a)
    assert.equal(item(blockMenuItems(extPdf, deps(), own), 'pdf_swap').enabled, true)
    assert.ok(run(extPdf, swapFilePdfCommand(a, () => false)) !== null)
  })

  test('★ 미리보기 다시 가져오기(BK-1) — 주소가 든 북마크 하나에만 "임베드로 바꾸기" 다음에 선다', () => {
    const [a, b] = [nextId(), nextId()]
    const marked = withProps(a, 'bookmark', { url: 'https://a.test/x' })
    const one = select(stateOf([marked]), a)
    const items = withBookmarkRefreshItem(one, blockMenuItems(one, deps(), own))
    assert.equal(items[items.findIndex((i) => i.id === 'embed_swap') + 1]?.id, 'bookmark_refresh')
    assert.deepEqual(item(items, 'bookmark_refresh').action, { kind: 'bookmark_refresh', url: 'https://a.test/x' })
    const stands = (state: EditorState) => withBookmarkRefreshItem(state, blockMenuItems(state, deps(), own)).some((i) => i.id === 'bookmark_refresh')
    assert.equal(stands(select(stateOf([withProps(a, 'bookmark', {})]), a)), false, '빈 북마크')
    assert.equal(stands(select(stateOf([withProps(a, 'embed', { url: 'https://a.test' })]), a)), false, '임베드')
    assert.equal(stands(select(stateOf([marked, withProps(b, 'bookmark', { url: 'https://b.test' })]), a, b)), false, '여럿')
    // `/` 의 동작이 보는 목록에는 없다 — 블록 메뉴만 더한다
    assert.equal(blockMenuItems(one, deps(), own).some((i) => i.id === 'bookmark_refresh'), false)
  })

  test('북마크 · 임베드 하나가 아니면 꺼진다', () => {
    const [a, b] = [nextId(), nextId()]
    const para = select(stateOf([blk(a)]), a)
    assert.equal(item(blockMenuItems(para, deps(), own), 'embed_swap').enabled, false)
    const two = select(stateOf([withProps(a, 'bookmark', { url: 'https://a.test' }), withProps(b, 'bookmark', { url: 'https://b.test' })]), a, b)
    assert.equal(item(blockMenuItems(two, deps(), own), 'embed_swap').enabled, false)
  })
})

describe('blockMenuItems — 코멘트(KM-1)', () => {
  const items = (state: EditorState, canComment: boolean) =>
    blockMenuItems(state, deps(), [], null, null, () => false, null, null, canComment)

  test('★ 블록 하나를 골랐고 쓸 수 있을 때만 · 삭제 바로 앞', () => {
    const [a, b] = [nextId(), nextId()]
    const one = items(select(stateOf([blk(a, 'paragraph', 'A'), blk(b)]), a), true)
    assert.deepEqual(one.map((i) => i.id).slice(-3), ['copy_link', 'comment', 'delete'])
    assert.deepEqual(item(one, 'comment').action, { kind: 'comment', blockId: a })
    assert.ok(!items(select(stateOf([blk(a), blk(b)]), a, b), true).some((i) => i.id === 'comment'), '여럿이면 없다')
    assert.ok(!items(select(stateOf([blk(a)]), a), false).some((i) => i.id === 'comment'), '권한이 없으면 없다')
  })

  test('하위 페이지 줄에도 선다', () => {
    const p = nextId()
    assert.equal(item(items(select(stateOf([blk(p, 'page', '하위')]), p), true), 'comment').enabled, true)
  })
})

describe('blockMenuItems — 본문 안의 데이터베이스의 "전체 폭"(FW-1)', () => {
  test('★ 바꿀 수 있을 때만 서고(없으면 항목이 없다) · 켜져 있으면 표시 · 누르면 반대 값으로', () => {
    const a = nextId()
    const state = select(stateOf([blk(a)]), a)
    const own: string[] = []
    // 바꿀 수 없는 사람(권한 없음 · 잠김 · 제안 모드 · 데이터베이스가 아님)에게는 항목이 없다 — 꺼진 항목으로 남기지 않는다
    assert.equal(blockMenuItems(state, deps(), own).some((i) => i.id === 'database_full_width'), false)
    assert.equal(blockMenuItems(state, deps(), own, null).some((i) => i.id === 'database_full_width'), false)

    const off = item(blockMenuItems(state, deps(), own, { blockId: a, on: false }), 'database_full_width')
    assert.equal(off.label, '전체 폭', '페이지 메뉴의 "전체 폭"과 같은 말')
    assert.equal(off.toggle, true)
    assert.equal(off.checked, false)
    assert.equal(off.enabled, true)
    assert.deepEqual(off.action, { kind: 'database_full_width', blockId: a, on: true })

    const on = item(blockMenuItems(state, deps(), own, { blockId: a, on: true }), 'database_full_width')
    assert.equal(on.checked, true, '켜져 있으면 표시가 있다')
    assert.deepEqual(on.action, { kind: 'database_full_width', blockId: a, on: false })
  })
})

describe('blockMenuItems — 본문 안의 데이터베이스의 모양 바꾸기(TI-1)', () => {
  test('★ 펼친 표는 "페이지로 바꾸기" · 링크 한 줄은 "펼친 표로 바꾸기" · 없으면 항목이 없다', () => {
    const a = nextId()
    const state = select(stateOf([blk(a)]), a)
    const own: string[] = []
    assert.equal(blockMenuItems(state, deps(), own).some((i) => i.id === 'database_inline'), false)
    assert.equal(blockMenuItems(state, deps(), own, null, null).some((i) => i.id === 'database_inline'), false)

    const toPage = item(blockMenuItems(state, deps(), own, null, { blockId: a, toInline: false }), 'database_inline')
    assert.equal(toPage.label, '페이지로 바꾸기')
    assert.equal(toPage.enabled, true)
    assert.deepEqual(toPage.action, { kind: 'database_inline', blockId: a, inline: false })

    const toTable = item(blockMenuItems(state, deps(), own, null, { blockId: a, toInline: true }), 'database_inline')
    assert.equal(toTable.label, '펼친 표로 바꾸기')
    assert.deepEqual(toTable.action, { kind: 'database_inline', blockId: a, inline: true })
  })

  test('★ databaseShapeMenuOf — 모르면(undefined) · 바꿀 수 없으면 · 데이터베이스가 아니면 null', () => {
    const d = nextId()
    const p = nextId()
    const state = select(stateOf([blk(d, 'database'), blk(p)]), d)
    const asked: Array<[string, boolean]> = []
    const source = (shape: boolean | undefined, can: boolean) => ({
      shapeOf: () => shape,
      canChange: (id: string, current: boolean) => {
        asked.push([id, current])
        return can
      },
    })
    assert.equal(databaseShapeMenuOf(state, undefined), null)
    assert.equal(databaseShapeMenuOf(state, source(undefined, true)), null, '모양을 모르면 항목이 서지 않는다')
    assert.deepEqual(asked, [], '모르면 권한도 묻지 않는다')
    assert.equal(databaseShapeMenuOf(state, source(true, false)), null, '바꿀 수 없으면 항목이 없다')
    assert.deepEqual(databaseShapeMenuOf(state, source(true, true)), { blockId: d, toInline: false })
    assert.deepEqual(databaseShapeMenuOf(state, source(false, true)), { blockId: d, toInline: true })
    assert.deepEqual(asked.at(-1), [d, false])
    assert.equal(databaseShapeMenuOf(select(state, p), source(true, true)), null, '데이터베이스 참조가 아닌 블록')
  })
})
