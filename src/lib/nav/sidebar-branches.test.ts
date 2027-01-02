import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  MAX_OPEN_IDS,
  SIDEBAR_FULL_LIMIT,
  countSidebarNodes,
  graftSidebar,
  parseOpenIds,
  pickBranches,
  pruneSidebar,
  sidebarHasNode,
  wantedBranches,
  type SidebarSections,
} from './sidebar-branches.ts'
import type { SidebarNode } from '@/app/w/[workspaceId]/sidebar'

const node = (id: string, children: SidebarNode[] = []): SidebarNode => ({
  id,
  title: id,
  icon: null,
  kind: 'page',
  hasChildren: children.length > 0,
  canAddChild: true,
  children,
})

const sections = (parts: Partial<{ tree: SidebarNode[]; privatePages: SidebarNode[]; shared: SidebarNode[]; team: SidebarNode[] }>): SidebarSections => ({
  tree: parts.tree ?? [],
  privatePages: parts.privatePages ?? [],
  shared: parts.shared ?? [],
  teamspaces: [{ id: 't', name: '팀', icon: null, canCreatePages: true, pages: parts.team ?? [] }],
})

/** 네 섹션에 고루 — 노드가 모두 `total` 개(뿌리 넷에 나머지가 자식으로). */
const spread = (total: number): SidebarSections => {
  const rest = total - 4
  const kids = (name: string, n: number): SidebarNode[] => Array.from({ length: n }, (_, i) => node(`${name}-${i}`))
  const quarter = Math.floor(rest / 4)
  return sections({
    tree: [node('r1', kids('r1', quarter))],
    privatePages: [node('r2', kids('r2', quarter))],
    shared: [node('r3', kids('r3', quarter))],
    team: [node('r4', kids('r4', rest - quarter * 3))],
  })
}

describe('pruneSidebar', () => {
  test('문턱까지는 받은 그대로 — 키를 더하지 않는다', () => {
    const data = spread(SIDEBAR_FULL_LIMIT)
    assert.equal(countSidebarNodes(data), SIDEBAR_FULL_LIMIT)
    const out = pruneSidebar(data)
    assert.equal(out, data)
    assert.equal('lazy' in out, false)
    assert.equal(JSON.stringify(out).includes('"more"'), false)
  })

  test('하나만 넘어도 네 섹션 모두 뿌리만', () => {
    const data = spread(SIDEBAR_FULL_LIMIT + 1)
    const before = JSON.stringify(data)
    const out = pruneSidebar(data)
    assert.equal(out.lazy, true)
    for (const root of [out.tree[0], out.privatePages[0], out.shared[0], out.teamspaces[0].pages[0]]) {
      assert.equal(root.more, true)
      assert.equal(root.hasChildren, true)
      assert.deepEqual(root.children, [])
    }
    assert.equal(JSON.stringify(data), before, '원본을 고치지 않는다')
  })

  test('자식이 없는 뿌리에는 more 가 없다', () => {
    const out = pruneSidebar(sections({ tree: [node('잎'), node('가지', [node('자식')])] }), 1)
    assert.equal('more' in out.tree[0], false)
    assert.equal(out.tree[1].more, true)
  })
})

describe('pickBranches', () => {
  const data = sections({ tree: [node('a', [node('b', [node('c')]), node('d')])], shared: [node('s', [node('s1')])] })

  test('부모마다 한 층 — 자식에 자식이 있으면 more', () => {
    const out = pickBranches(data, ['a', 'b', 's', 'd'])
    assert.deepEqual(Object.keys(out).sort(), ['a', 'b', 'd', 's'])
    assert.deepEqual(out.a.map((n) => [n.id, n.more === true, n.children.length]), [['b', true, 0], ['d', false, 0]])
    assert.deepEqual(out.d, [], '자식이 없으면 빈 배열')
  })

  test('트리에 없는 id 는 답에서 빠진다', () => {
    assert.deepEqual(Object.keys(pickBranches(data, ['없음', 's1'])), ['s1'])
    assert.deepEqual(pickBranches(data, ['없음']), {})
  })
})

describe('graftSidebar', () => {
  const full = sections({ tree: [node('a', [node('b', [node('c')])]), node('x', [node('y')])] })
  const roots = pruneSidebar(full, 1)
  const branch = (...ids: string[]) => new Map(Object.entries(pickBranches(full, ids)))

  test('여러 층을 한 번에 — 부모가 트리에 없는 가지는 쓰이지 않는다', () => {
    const before = JSON.stringify(roots)
    const out = graftSidebar(roots, new Map([...branch('a', 'b'), ['없음', [node('유령')]]]))
    assert.equal(out.tree[0].more, undefined)
    assert.equal(out.tree[0].children[0].id, 'b')
    assert.equal(out.tree[0].children[0].children[0].id, 'c')
    assert.equal(out.tree[1].more, true, '받지 않은 가지는 그대로')
    assert.equal(sidebarHasNode(out, '유령'), false)
    assert.equal(out.lazy, true)
    assert.equal(JSON.stringify(roots), before, '원본을 고치지 않는다')
  })

  test('윗 가지가 없으면 아랫 가지는 서지 않는다', () => {
    assert.equal(sidebarHasNode(graftSidebar(roots, branch('b')), 'c'), false)
  })

  test('자식이 0 이면 hasChildren 거짓', () => {
    const out = graftSidebar(roots, new Map([['a', []]]))
    assert.equal(out.tree[0].hasChildren, false)
    assert.equal(out.tree[0].more, undefined)
  })

  test('답에 없던 것은 빈 줄 · 실패한 것은 failed', () => {
    const out = graftSidebar(roots, new Map(), new Set(['x']), new Set(['a']))
    assert.equal(out.tree[0].hasChildren, false)
    assert.equal(out.tree[0].more, undefined)
    assert.equal(out.tree[1].failed, true)
    assert.equal(out.tree[1].more, true)
  })

  test('낡은 가지가 뿌리나 조상을 담고 있어도 두 번 서거나 돌지 않는다', () => {
    const cyclic = new Map([
      ['a', [{ ...node('b'), hasChildren: true, more: true }, node('x')]],
      ['b', [{ ...node('a'), hasChildren: true, more: true }]],
    ])
    const out = graftSidebar(roots, cyclic)
    assert.deepEqual(out.tree[0].children.map((n) => n.id), ['b'])
    assert.deepEqual(out.tree[0].children[0].children, [])
  })
})

describe('wantedBranches', () => {
  const roots = pruneSidebar(sections({ tree: [node('a', [node('b', [node('c')])]), node('x', [node('y')])] }), 1)

  test('보이면서 펼쳐진 것만 · 실패한 것은 뺀다', () => {
    assert.deepEqual(wantedBranches(roots, new Set(['a', 'b'])), ['a'])
    assert.deepEqual(wantedBranches(roots, new Set(['b'])), [])
    assert.deepEqual(wantedBranches(graftSidebar(roots, new Map(), new Set(['a'])), new Set(['a', 'x'])), ['x'])
  })
})

describe('페이지 링크 (LB-2)', () => {
  const links = [{ blockId: 'l', pageId: 'p', title: '링크', icon: null, kind: 'page' as const, at: 0 }]
  const withLinks = (n: SidebarNode): SidebarNode => ({ ...n, links })
  const full = sections({ tree: [withLinks(node('a', [withLinks(node('b', [node('c')]))])), withLinks(node('x'))] })

  test('링크 줄도 센다', () => {
    assert.equal(countSidebarNodes(full), 7)
  })

  test('뿌리만 남겨도 링크는 남는다 · 링크만 있는 줄에는 more 가 없다 · 가지에도 실려 간다', () => {
    const roots = pruneSidebar(full, 1)
    assert.deepEqual(roots.tree[0].links, links)
    assert.equal(roots.tree[0].more, true)
    assert.equal(roots.tree[1].more, undefined)
    assert.deepEqual(pickBranches(full, ['a']).a[0].links, links)
    const out = graftSidebar(roots, new Map(Object.entries(pickBranches(full, ['a']))))
    assert.deepEqual(out.tree[0].links, links)
    assert.deepEqual(graftSidebar(roots, new Map(), new Set(), new Set(['a'])).tree[0].links, links)
  })
})

describe('parseOpenIds', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

  test('uuid 만 · 200개까지', () => {
    assert.deepEqual(parseOpenIds(`${id(1)},${id(2)},${id(1)}`), [id(1), id(2)])
    assert.equal(parseOpenIds(Array.from({ length: MAX_OPEN_IDS }, (_, i) => id(i)).join(','))?.length, MAX_OPEN_IDS)
    assert.equal(parseOpenIds(Array.from({ length: MAX_OPEN_IDS + 1 }, (_, i) => id(i)).join(',')), null)
    for (const bad of [null, '', 'abc', `${id(1)},`, `${id(1)},x`]) assert.equal(parseOpenIds(bad), null, String(bad))
  })
})
