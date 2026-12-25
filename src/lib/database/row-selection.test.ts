// 표의 여러 행 고르기 — 하나 · 사이 · 모두 · 사라진 행 · 접힌 행 · 막대 글 (MR-1 · F-04-02 · 정본 [보강 MR-1])
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import {
  createRowSelectionStore,
  EMPTY_SELECTION,
  headerState,
  isBulkSetType,
  overDuplicateLimitText,
  overLimitText,
  pruneSelection,
  selectedText,
  selectRange,
  toggleAll,
  toggleRow,
  trashedRowsText,
  type SelectionParticipant,
} from './row-selection.ts'

const ORDER = ['a', 'b', 'c', 'd', 'e']
const ids = (s: { ids: ReadonlySet<string> }) => [...s.ids].sort()

describe('고르기', () => {
  test('하나를 고르고 다시 누르면 푼다', () => {
    const one = toggleRow(EMPTY_SELECTION, 'b')
    assert.deepEqual(ids(one), ['b'])
    assert.equal(one.anchor, 'b')
    assert.deepEqual(ids(toggleRow(one, 'b')), [])
  })

  test('Shift — 앞서 고른 행부터 이 행까지(위로도) · 끝점은 그대로', () => {
    const from = toggleRow(EMPTY_SELECTION, 'd')
    const up = selectRange(from, 'b', ORDER)
    assert.deepEqual(ids(up), ['b', 'c', 'd'])
    assert.equal(up.anchor, 'd')
    assert.deepEqual(ids(selectRange(up, 'e', ORDER)), ['b', 'c', 'd', 'e'])
  })

  test('Shift — 끝점이 없으면 그 행 하나', () => {
    assert.deepEqual(ids(selectRange(EMPTY_SELECTION, 'c', ORDER)), ['c'])
  })

  test('Shift — 화면에 없는 행(접힌 하위 항목 · 접힌 그룹)은 사이에 들지 않는다', () => {
    const shown = ['a', 'b', 'e'] // c · d 는 접혀 있다
    assert.deepEqual(ids(selectRange(toggleRow(EMPTY_SELECTION, 'a'), 'e', shown)), ['a', 'b', 'e'])
  })

  test('머리의 체크 상자 — 없음 · 일부 · 모두 · 누르면 모두 고르거나 푼다', () => {
    assert.equal(headerState(EMPTY_SELECTION, ORDER), 'none')
    const some = toggleRow(EMPTY_SELECTION, 'a')
    assert.equal(headerState(some, ORDER), 'some')
    const all = toggleAll(some, ORDER)
    assert.equal(headerState(all, ORDER), 'all')
    assert.deepEqual(ids(toggleAll(all, ORDER)), [])
    assert.equal(headerState(EMPTY_SELECTION, []), 'none')
  })

  test('사라진 행은 빠지고, 바뀐 것이 없으면 같은 객체다', () => {
    const state = selectRange(toggleRow(EMPTY_SELECTION, 'a'), 'c', ORDER)
    assert.equal(pruneSelection(state, ORDER), state)
    const pruned = pruneSelection(state, ['b', 'd'])
    assert.deepEqual(ids(pruned), ['b'])
    assert.equal(pruned.anchor, null)
  })
})

describe('저장소 — 표 여럿', () => {
  const table = (rank: number, rows: { current: string[] }, more = false): SelectionParticipant => ({
    rank: () => rank,
    ids: () => rows.current,
    hasMore: () => more,
    apply: () => {},
  })

  test('사이 고르기는 덩이를 건너고, 접힌 덩이(빈 목록)의 행은 넣지 않는다 · 접으면 그 덩이의 고름이 빠진다', () => {
    const store = createRowSelectionStore()
    const first = { current: ['a', 'b'] }
    const middle = { current: [] as string[] }
    const last = { current: ['e', 'f'] }
    // 올린 차례가 아니라 rank 의 차례
    store.register(table(2, last))
    store.register(table(0, first))
    store.register(table(1, middle))
    store.toggle('b')
    store.range('e')
    assert.deepEqual(store.selected(), ['b', 'e'])
    last.current = []
    store.sync()
    assert.deepEqual(store.selected(), ['b'])
    assert.equal(store.getSnapshot().loaded, 2)
  })

  test('바뀐 것이 없으면 알리지 않는다 · 사라진 행은 알리고 뺀다', () => {
    const store = createRowSelectionStore()
    const rows = { current: ['a', 'b'] }
    store.register(table(0, rows, true))
    let told = 0
    store.subscribe(() => {
      told += 1
    })
    store.sync()
    assert.equal(told, 1) // 처음 — 불러온 수가 생겼다
    store.sync()
    assert.equal(told, 1)
    store.toggle('a')
    rows.current = ['b']
    store.sync()
    assert.deepEqual(store.selected(), [])
    assert.equal(told, 3)
    assert.equal(store.getSnapshot().hasMore, true)
  })
})

describe('카드의 고르기 (MR-2)', () => {
  const list = (rank: number, rows: readonly string[]): SelectionParticipant => ({ rank: () => rank, ids: () => rows, hasMore: () => false, apply: () => {} })

  test('★ 보드 — 사이는 그 열 안에서만 · 앞서 고른 행이 다른 열이면 그 카드만 더한다', () => {
    const store = createRowSelectionStore()
    store.register(list(0, ['a', 'b', 'c', 'd', 'e', 'f']))
    const left = ['a', 'b', 'c']
    const right = ['d', 'e', 'f']
    store.toggle('a')
    store.range('c', left)
    assert.deepEqual(store.selected(), ['a', 'b', 'c'])
    store.range('f', right)
    assert.deepEqual(store.selected(), ['a', 'b', 'c', 'f'])
    store.range('d', right)
    assert.deepEqual(store.selected(), ['a', 'b', 'c', 'd', 'e', 'f'])
  })

  test('갤러리 — 사이는 카드의 차례(덩이를 건넌다)', () => {
    const store = createRowSelectionStore()
    store.register(list(1, ['c', 'd']))
    store.register(list(0, ['a', 'b']))
    store.toggle('b')
    store.range('c')
    assert.deepEqual(store.selected(), ['b', 'c'])
  })

  test('★ 같은 행이 여러 열에 서면 한 번만 센다(서버는 겹친 id 를 거부한다)', () => {
    const store = createRowSelectionStore()
    store.register(list(0, ['a', 'b']))
    store.register(list(1, ['b', 'c']))
    store.toggle('b')
    assert.deepEqual(store.selected(), ['b'])
    assert.equal(store.getSnapshot().loaded, 3)
  })

  test('열의 카드 모두 · 불러온 것 모두 — 앞서 고른 것을 두고 더한다', () => {
    const store = createRowSelectionStore()
    store.register(list(0, ['a', 'b', 'c', 'd']))
    store.toggle('d')
    store.add(['a', 'b'])
    assert.deepEqual(store.selected(), ['a', 'b', 'd'])
    store.addAll()
    assert.deepEqual(store.selected(), ['a', 'b', 'c', 'd'])
  })
})

describe('막대의 글 · 받는 유형', () => {
  test('더 불러올 행이 있으면 불러온 수를 말한다', () => {
    assert.equal(selectedText(3, 50, true), '불러온 50개 중 3개 고름')
    assert.equal(selectedText(3, 5, false), '3개 고름')
  })

  test('상한 · 휴지통', () => {
    assert.equal(overLimitText(203, 200), '한 번에 200개까지입니다 — 3개를 풀어 주세요.')
    assert.equal(overDuplicateLimitText(101, 100), '복제는 한 번에 100개까지입니다 — 1개를 풀어 주세요.')
    assert.equal(trashedRowsText(2, 0),'2개를 휴지통으로 보냈습니다.')
    assert.equal(trashedRowsText(2, 1), '2개를 휴지통으로 보냈습니다. 1개는 이미 없어 건너뛰었습니다.')
  })

  test('제목 · 관계 · 파일 · 계산 속성은 받지 않는다', () => {
    for (const type of ['title', 'relation', 'files', 'formula', 'rollup', 'unique_id', 'created_time', 'place', 'button']) assert.equal(isBulkSetType(type), false, type)
    assert.equal(isBulkSetType('select'), true)
  })
})
