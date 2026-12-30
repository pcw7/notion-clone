/**
 * 인박스의 페이지 묶음 — 자리 · 더 보기 · 페이지 없는 줄 · 접힘 목록의 상한 (IG-1 · F-11-07)
 */

import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { groupInbox, MAX_FOLDED_PAGES, withFolded, type InboxGroup } from './inbox-groups.ts'

type Row = { id: string; pageId?: string | null }

const shape = (groups: InboxGroup<Row>[]) =>
  groups.map((g) => (g.kind === 'single' ? g.row.id : `${g.pageId}(${g.rows.map((r) => r.id).join(',')})`))

describe('groupInbox', () => {
  test('묶음의 자리는 가장 새 줄의 자리 · 묶음 안은 받은 차례 · 멀리 떨어진 같은 페이지도 한 묶음', () => {
    const rows: Row[] = [
      { id: '1', pageId: 'a' },
      { id: '2', pageId: 'b' },
      { id: '3', pageId: 'c' },
      { id: '4', pageId: 'a' },
      { id: '5', pageId: 'b' },
    ]
    assert.deepEqual(shape(groupInbox(rows)), ['a(1,4)', 'b(2,5)', 'c(3)'])
  })

  test('"더 보기" 로 온 옛 줄은 이미 있는 묶음의 끝에 붙고 새 묶음은 뒤에 선다', () => {
    const first: Row[] = [
      { id: '1', pageId: 'a' },
      { id: '2', pageId: 'b' },
    ]
    const more: Row[] = [
      { id: '3', pageId: 'c' },
      { id: '4', pageId: 'a' },
    ]
    assert.deepEqual(shape(groupInbox([...first, ...more])), ['a(1,4)', 'b(2)', 'c(3)'])
  })

  test('페이지가 없는 줄은 묶지 않고 제자리에 홀로 선다', () => {
    const rows: Row[] = [{ id: '1', pageId: null }, { id: '2', pageId: 'a' }, { id: '3' }, { id: '4', pageId: '' }, { id: '5', pageId: 'a' }]
    assert.deepEqual(shape(groupInbox(rows)), ['1', 'a(2,5)', '3', '4'])
  })

  test('빈 목록', () => {
    assert.deepEqual(groupInbox([]), [])
  })
})

describe('withFolded', () => {
  test('접으면 뒤에 붙고 펴면 빠진다 · 다시 접으면 맨 뒤로', () => {
    assert.deepEqual(withFolded(['a', 'b'], 'c', true), ['a', 'b', 'c'])
    assert.deepEqual(withFolded(['a', 'b'], 'a', true), ['b', 'a'])
    assert.deepEqual(withFolded(['a', 'b'], 'a', false), ['b'])
  })

  test('상한을 넘으면 오래전에 접은 것부터 버린다', () => {
    const full = Array.from({ length: MAX_FOLDED_PAGES }, (_, i) => `p${i}`)
    const next = withFolded(full, 'new', true)
    assert.equal(next.length, MAX_FOLDED_PAGES)
    assert.equal(next[0], 'p1')
    assert.equal(next.at(-1), 'new')
  })
})
