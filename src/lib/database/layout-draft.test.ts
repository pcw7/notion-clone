import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { dropInDraft, idOfEntry, moveInDraft,type DraftItem, type DraftLists, type ListName } from './layout-draft.ts'
import { GROUP_MODULE } from './layout-modules.ts'
import { MAX_PINNED_PROPERTIES } from './limits.ts'

const item = (id: string, type: DraftItem['type'] = 'rich_text', display: DraftItem['display'] = 'always'): DraftItem => ({ id, name: id, type, display })
const schema = new Map(['a', 'b', 'c', 'd', 'e', 'f'].map((id, i) => [id, i]))
const base: DraftLists = {
  pinned: [item('a'), item('b')],
  main: ['group', item('c')],
  panel: [],
  group: [item('d', 'relation'), item('e', 'number', 'never'), item('f', 'number', 'empty')],
}

const ids = (lists: DraftLists, name: ListName) => lists[name].map(idOfEntry)
const moved = (lists: DraftLists, id: string, to: ListName, index?: number) => {
  const result = moveInDraft(lists, { id, to, index }, schema)
  assert.ok(result.ok, JSON.stringify(result))
  return result.lists
}

describe('레이아웃 초안의 옮기기', () => {
  test('목록 안에서 차례를 바꾼다 — 자리는 옮기기 전의 목록에서 센다', () => {
    assert.deepEqual(ids(moved(base, 'a', 'pinned', 2), 'pinned'), ['b', 'a'])
    assert.deepEqual(ids(moved(base, 'b', 'pinned', 0), 'pinned'), ['b', 'a'])
    assert.deepEqual(ids(moved(base, 'c', 'main', 0), 'main'), ['c', GROUP_MODULE])
    assert.deepEqual(ids(moved(base, GROUP_MODULE, 'main', 2), 'main'), ['c', GROUP_MODULE])
  })

  test('제자리에 놓으면 같은 객체를 돌려준다', () => {
    assert.equal(moved(base, 'a', 'pinned', 0), base)
    assert.equal(moved(base, 'a', 'pinned', 1), base)
    assert.equal(moved(base, 'b', 'pinned'), base)
  })

  test('속성 묶음 안 — 끌어 놓기는 아무 일도 하지 않고, 단추의 옮기기는 차례를 바꾼다', () => {
    for (const index of [0, 3, undefined]) {
      const dropped = dropInDraft(base, { id: 'd', to: 'group', index }, schema)
      assert.ok(dropped.ok && dropped.lists === base)
    }
    assert.deepEqual(ids(moved(base, 'f', 'group', 1), 'group'), ['d', 'f', 'e'])
    // 밖에서 끌어 온 것은 스키마 자리
    const back = dropInDraft(base, { id: 'a', to: 'group', index: 3 }, schema)
    assert.ok(back.ok)
    assert.deepEqual(ids(back.lists, 'group'), ['a', 'd', 'e', 'f'])
    // 옮겨도 숨김 상태는 남는다
    assert.equal((moved(base, 'e', 'group', 0).group[0] as DraftItem).display, 'never')
  })

  test('목록 사이 · 빈 목록', () => {
    const next = moved(base, 'c', 'panel', 0)
    assert.deepEqual(ids(next, 'panel'), ['c'])
    assert.deepEqual(ids(next, 'main'), [GROUP_MODULE])
    assert.deepEqual(ids(moved(base, 'a', 'main', 1), 'main'), [GROUP_MODULE, 'a', 'c'])
  })

  test('고정이 차면 밖에서 못 들어오고, 안의 차례 바꾸기는 된다', () => {
    const full: DraftLists = { ...base, pinned: Array.from({ length: MAX_PINNED_PROPERTIES }, (_, i) => item(`p${i}`)) }
    assert.deepEqual(moveInDraft(full, { id: 'c', to: 'pinned' }, schema), { ok: false, reason: 'pin_full' })
    assert.equal(moved(full, 'p0', 'pinned').pinned.length, MAX_PINNED_PROPERTIES)
  })

  test('관계형은 패널에 못 놓는다', () => {
    assert.deepEqual(moveInDraft(base, { id: 'd', to: 'panel' }, schema), { ok: false, reason: 'panel_forbidden' })
  })

  test('속성 묶음 표지는 본문 밖으로 못 나간다', () => {
    for (const to of ['pinned', 'panel', 'group'] as const) {
      assert.deepEqual(moveInDraft(base, { id: GROUP_MODULE, to }, schema), { ok: false, reason: 'group_marker' })
    }
  })

  test('묶음으로 돌아가면 어디에 놓든 스키마 자리', () => {
    for (const index of [0, 3, undefined]) {
      assert.deepEqual(ids(moved(base, 'b', 'group', index), 'group'), ['b', 'd', 'e', 'f'])
      assert.deepEqual(ids(moved(base, 'c', 'group', index), 'group'), ['c', 'd', 'e', 'f'])
    }
  })

  test('숨긴 것을 다른 목록으로 옮기면 항상 보이기가 된다', () => {
    for (const id of ['e', 'f']) {
      const next = moved(base, id, 'pinned')
      assert.equal((next.pinned.at(-1) as DraftItem).display, 'always')
    }
  })

  test('없는 id 는 거부한다', () => {
    assert.deepEqual(moveInDraft(base, { id: 'zz', to: 'main' }, schema), { ok: false, reason: 'missing' })
  })

  test('어떤 옮기기든 속성이 늘거나 사라지지 않는다', () => {
    const names: ListName[] = ['pinned', 'main', 'panel', 'group']
    const all = (lists: DraftLists) => names.flatMap((name) => ids(lists, name)).sort()
    const expected = all(base)
    let lists = base
    for (const id of expected) {
      for (const to of names) {
        for (const index of [0, 1, 2, 9, undefined]) {
          const result = moveInDraft(lists, { id, to, index }, schema)
          if (!result.ok) continue
          assert.deepEqual(all(result.lists), expected, `${id} → ${to} @ ${index}`)
          lists = result.lists
        }
      }
    }
  })
})
