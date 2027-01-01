import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SidebarNode } from '@/app/w/[workspaceId]/sidebar'
import { editedSortIds, sortByEdited, sortSidebarByEdited, type SortableSidebar } from './sidebar-sort.ts'

const node = (id: string, children: SidebarNode[] = []): SidebarNode => ({ id, title: id, icon: null, kind: 'page', hasChildren: children.length > 0, canAddChild: true, children })
const ids = (rows: readonly { readonly id: string }[]) => rows.map((row) => row.id).join()

describe('마지막 수정순 (SS-2)', () => {
  test('★ 늦게 고친 것부터 · 같은 시각은 원래 차례 · 시각이 없는 줄은 뒤(서로는 원래 차례)', () => {
    const rows = ['x', 'a', 'b', 'y', 'c', 'd'].map((id) => ({ id }))
    const at = new Map([['a', 1], ['b', 3], ['c', 1], ['d', 2]])
    assert.equal(ids(sortByEdited(rows, at)), 'b,d,a,c,x,y')
    assert.equal(ids(rows), 'x,a,b,y,c,d', '받은 목록은 그대로')
  })

  const data: SortableSidebar = {
    tree: [node('w1', [node('w1a'), node('w1b')]), node('w2')],
    privatePages: [node('p1'), node('p2')],
    shared: [node('s1'), node('s2')],
    teamspaces: [
      { id: 'T', name: 'T', icon: null, canCreatePages: true, pages: [node('t1'), node('t2')] },
      { id: 'U', name: 'U', icon: null, canCreatePages: true, pages: [node('u1'), node('u2')] },
    ],
    favorites: [{ id: 'f1' }, { id: 'w2' }],
  }
  const at = new Map(['w1', 'w1a', 'w1b', 'w2', 'p1', 'p2', 's1', 's2', 't1', 't2', 'u1', 'u2', 'f1'].map((id, i) => [id, i]))

  test('★ 시각을 읽는 것은 켠 구역의 맨 위 줄뿐 — 켠 것이 없으면 아무것도', () => {
    assert.deepEqual(editedSortIds(data, []), [])
    assert.deepEqual(editedSortIds(data, ['workspace']), ['w1', 'w2'])
    assert.deepEqual(editedSortIds(data, ['favorites', 'workspace']), ['f1', 'w2', 'w1'])
    assert.deepEqual(editedSortIds(data, ['teamspaces']), ['t1', 't2', 'u1', 'u2'])
  })

  test('★ 켠 구역의 맨 위 줄만 — 하위 · teamspace 끼리 · 다른 구역은 그대로', () => {
    const out = sortSidebarByEdited(data, ['workspace', 'teamspaces'], at)
    assert.equal(ids(out.tree), 'w2,w1')
    assert.equal(ids(out.tree[1]!.children), 'w1a,w1b')
    assert.equal(out.teamspaces.map((t) => `${t.id}:${ids(t.pages)}`).join(' '), 'T:t2,t1 U:u2,u1')
    assert.equal(out.privatePages, data.privatePages)
    assert.equal(out.shared, data.shared)
    assert.equal(out.favorites, data.favorites)
    const rest = sortSidebarByEdited(data, ['favorites', 'private', 'shared'], at)
    assert.equal([ids(rest.favorites), ids(rest.privatePages), ids(rest.shared)].join(' '), 'f1,w2 p2,p1 s2,s1')
    assert.equal(rest.tree, data.tree)
  })
})
