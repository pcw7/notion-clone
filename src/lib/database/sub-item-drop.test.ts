/**
 * 하위 항목 트리의 행 끌기 규칙 — RD-1 (F-04-01 · F-03-18)
 *
 *   ① ★ 놓을 자리 — 앞(같은 부모 · 대상 앞) · 뒤(다음 형제 앞 · 없으면 묶음의 끝 null) · 안(마지막 자식) · 펼친 부모의 아래는 첫 자식 앞
 *   ② ★ 자기 자신 · 자기 자손 위에는 놓지 않는다(순환) — 깊은 자손도
 *   ③ 최상위로 꺼내기 · 최상위의 맨 뒤는 더 볼 행이 남았으면 놓지 않는다
 *   ④ 제자리는 undefined — 바로 앞 형제의 뒤 · 다음 형제의 앞 · 이미 마지막 자식인 부모의 안 · 첫 자식인 부모의 아래
 *   ⑤ 포인터 → 자리와 표시 — 위 25% 앞 · 가운데 안 · 아래 25% 뒤 · 첫 줄 위 · 마지막 줄 아래(최상위의 맨 뒤) · 자손 위는 표시 없음
 *   ⑥ 키로 한 칸 — 형제 사이로만(첫 · 끝 형제에서 멈춘다 · 부모를 넘지 않는다)
 *   ⑦ 화면을 먼저 — 묶음(자손 포함)을 함께 옮기고 깊이를 맞춘다 · 접힌 부모 안이면 빠진다 · 모르는 `before` 는 null
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { moveTreeRows, subItemDrop, subItemDropAt, subItemStep, treeDropZone, type TreeRow, type TreeRowBox } from './sub-item-drop.ts'

// A[a1 · a2] · B · C — A 만 펼쳤다
const tree: TreeRow[] = [
  { id: 'A', depth: 0 },
  { id: 'a1', depth: 1 },
  { id: 'a2', depth: 1 },
  { id: 'B', depth: 0 },
  { id: 'C', depth: 0 },
]
const boxes: TreeRowBox[] = tree.map((r, i) => ({ ...r, top: i * 40, height: 40 }))

describe('① 놓을 자리', () => {
  test('★ 앞 — 대상과 같은 부모 · 대상 앞', () => {
    assert.deepEqual(subItemDrop(tree, 'a2', 'a1', 'before', false), { parentId: 'A', before: 'a1' })
    assert.deepEqual(subItemDrop(tree, 'C', 'B', 'before', false), { parentId: null, before: 'B' })
  })
  test('★ 뒤 — 다음 형제 앞 · 없으면 묶음의 끝(null)', () => {
    assert.deepEqual(subItemDrop(tree, 'C', 'a1', 'after', false), { parentId: 'A', before: 'a2' })
    assert.deepEqual(subItemDrop(tree, 'C', 'a2', 'after', false), { parentId: 'A', before: null })
    assert.deepEqual(subItemDrop(tree, 'a1', 'B', 'after', false), { parentId: null, before: 'C' })
  })
  test('★ 안 — 마지막 자식(접힌 행에도)', () => {
    assert.deepEqual(subItemDrop(tree, 'C', 'A', 'inside', false), { parentId: 'A', before: null })
    assert.deepEqual(subItemDrop(tree, 'C', 'B', 'inside', false), { parentId: 'B', before: null })
    assert.deepEqual(subItemDrop(tree, 'a1', 'A', 'inside', false), { parentId: 'A', before: null })
  })
  test('펼쳐 자식이 보이는 행의 아래 — 그 밑 · 첫 자식 앞(가로 줄이 선 자리)', () => {
    assert.deepEqual(subItemDrop(tree, 'C', 'A', 'after', false), { parentId: 'A', before: 'a1' })
    assert.deepEqual(subItemDrop(tree, 'a2', 'A', 'after', false), { parentId: 'A', before: 'a1' })
  })
  test('안 · 끝의 null 은 더 볼 행이 남아도 된다 — 자식 묶음은 끝까지 읽었다', () => {
    assert.deepEqual(subItemDrop(tree, 'C', 'a2', 'after', true), { parentId: 'A', before: null })
    assert.deepEqual(subItemDrop(tree, 'C', 'B', 'inside', true), { parentId: 'B', before: null })
  })
  test('줄 안의 자리 — 위 25% 앞 · 아래 25% 뒤 · 가운데 안', () => {
    assert.equal(treeDropZone(5, 40), 'before')
    assert.equal(treeDropZone(20, 40), 'inside')
    assert.equal(treeDropZone(35, 40), 'after')
    assert.equal(treeDropZone(0, 0), 'inside')
  })
})

describe('② 순환', () => {
  test('★ 자기 자신 · 자기 자손 위에는 놓지 않는다', () => {
    for (const zone of ['before', 'after', 'inside'] as const) {
      assert.equal(subItemDrop(tree, 'A', 'A', zone, false), undefined)
      assert.equal(subItemDrop(tree, 'A', 'a1', zone, false), undefined)
      assert.equal(subItemDrop(tree, 'A', 'a2', zone, false), undefined)
    }
  })
  test('깊은 자손도 — A[a1[x]]', () => {
    const deep: TreeRow[] = [
      { id: 'A', depth: 0 },
      { id: 'a1', depth: 1 },
      { id: 'x', depth: 2 },
      { id: 'B', depth: 0 },
    ]
    assert.equal(subItemDrop(deep, 'A', 'x', 'inside', false), undefined)
    assert.equal(subItemDrop(deep, 'a1', 'x', 'before', false), undefined)
    // 자손이 끝난 다음 줄은 된다
    assert.deepEqual(subItemDrop(deep, 'a1', 'B', 'inside', false), { parentId: 'B', before: null })
  })
})

describe('③ 최상위로 꺼내기', () => {
  test('★ 자식을 최상위 행 앞으로 — 부모 null', () => {
    assert.deepEqual(subItemDrop(tree, 'a1', 'B', 'before', false), { parentId: null, before: 'B' })
  })
  test('최상위의 맨 뒤 — 더 볼 행이 남았으면 놓지 않는다', () => {
    assert.deepEqual(subItemDrop(tree, 'a1', 'C', 'after', false), { parentId: null, before: null })
    assert.equal(subItemDrop(tree, 'a1', 'C', 'after', true), undefined)
  })
})

describe('④ 제자리', () => {
  test('바로 다음 형제의 앞 · 바로 앞 형제의 뒤', () => {
    assert.equal(subItemDrop(tree, 'a1', 'a2', 'before', false), undefined)
    assert.equal(subItemDrop(tree, 'a2', 'a1', 'after', false), undefined)
    assert.equal(subItemDrop(tree, 'B', 'C', 'before', false), undefined)
  })
  test('이미 마지막 자식인 부모의 안 · 첫 자식인 부모의 아래', () => {
    assert.equal(subItemDrop(tree, 'a2', 'A', 'inside', false), undefined)
    assert.equal(subItemDrop(tree, 'a1', 'A', 'after', false), undefined)
  })
  test('모르는 행', () => {
    assert.equal(subItemDrop(tree, 'zz', 'A', 'before', false), undefined)
    assert.equal(subItemDrop(tree, 'A', 'zz', 'before', false), undefined)
  })
})

describe('⑤ 포인터 → 자리와 표시', () => {
  test('★ 위 25% — 앞 · 그 깊이의 가로 줄', () => {
    assert.deepEqual(subItemDropAt(boxes, 'a2', 45, false), { drop: { parentId: 'A', before: 'a1' }, mark: { kind: 'line', y: 40, depth: 1 } })
  })
  test('★ 가운데 — 안 · 그 줄을 두른다', () => {
    assert.deepEqual(subItemDropAt(boxes, 'C', 20, false), { drop: { parentId: 'A', before: null }, mark: { kind: 'inside', top: 0, height: 40 } })
  })
  test('아래 25% — 펼친 부모면 첫 자식 자리(한 단계 들인 줄)', () => {
    assert.deepEqual(subItemDropAt(boxes, 'C', 35, false), { drop: { parentId: 'A', before: 'a1' }, mark: { kind: 'line', y: 40, depth: 1 } })
    assert.deepEqual(subItemDropAt(boxes, 'a1', 155, false), { drop: { parentId: null, before: 'C' }, mark: { kind: 'line', y: 160, depth: 0 } })
  })
  test('첫 줄 위 — 첫 줄 앞', () => {
    assert.deepEqual(subItemDropAt(boxes, 'B', -10, false), { drop: { parentId: null, before: 'A' }, mark: { kind: 'line', y: 0, depth: 0 } })
  })
  test('마지막 줄 아래 — 최상위의 맨 뒤 · 더 볼 행이 남았거나 제자리면 없음', () => {
    assert.deepEqual(subItemDropAt(boxes, 'a1', 205, false), { drop: { parentId: null, before: null }, mark: { kind: 'line', y: 200, depth: 0 } })
    assert.equal(subItemDropAt(boxes, 'a1', 205, true), null)
    assert.equal(subItemDropAt(boxes, 'C', 205, false), null)
  })
  test('★ 자기 자손 위는 표시가 없다', () => {
    assert.equal(subItemDropAt(boxes, 'A', 100, false), null)
    assert.equal(subItemDropAt(boxes, 'A', 60, false), null)
  })
  test('줄이 없거나 끄는 줄이 없으면 null', () => {
    assert.equal(subItemDropAt([], 'A', 0, false), null)
    assert.equal(subItemDropAt(boxes, 'zz', 0, false), null)
  })
})

describe('⑥ 키로 한 칸', () => {
  test('★ 형제 사이로 — 앞 형제의 앞 · 다음 형제의 다음 앞(없으면 끝)', () => {
    assert.deepEqual(subItemStep(tree, 'a2', 'up', false), { parentId: 'A', before: 'a1' })
    assert.deepEqual(subItemStep(tree, 'a1', 'down', false), { parentId: 'A', before: null })
    assert.deepEqual(subItemStep(tree, 'A', 'down', false), { parentId: null, before: 'C' })
    assert.deepEqual(subItemStep(tree, 'B', 'up', false), { parentId: null, before: 'A' })
  })
  test('★ 첫 · 끝 형제에서 멈춘다 — 부모를 넘지 않는다', () => {
    assert.equal(subItemStep(tree, 'a1', 'up', false), undefined)
    assert.equal(subItemStep(tree, 'a2', 'down', false), undefined)
    assert.equal(subItemStep(tree, 'A', 'up', false), undefined)
    assert.equal(subItemStep(tree, 'C', 'down', false), undefined)
  })
  test('최상위의 끝으로 — 더 볼 행이 남았으면 없음', () => {
    assert.deepEqual(subItemStep(tree, 'B', 'down', false), { parentId: null, before: null })
    assert.equal(subItemStep(tree, 'B', 'down', true), undefined)
  })
})

describe('⑦ 화면을 먼저', () => {
  const rows = tree.map((r) => ({ id: r.id }))
  const depthOf = new Map(tree.map((r) => [r.id, r.depth]))
  const shape = (out: ReturnType<typeof moveTreeRows<{ id: string }>>) =>
    out === null ? null : out.rows.map((r) => `${r.id}:${out.depthOf.get(r.id)}`).join(' ')

  test('★ 자손을 함께 옮긴다 — A 를 C 앞으로', () => {
    assert.equal(shape(moveTreeRows(rows, depthOf, new Set(['A']), 'A', { parentId: null, before: 'C' })), 'B:0 A:0 a1:1 a2:1 C:0')
  })
  test('★ 다른 부모 밑으로 — 깊이를 맞춘다', () => {
    assert.equal(shape(moveTreeRows(rows, depthOf, new Set(['A']), 'C', { parentId: 'A', before: null })), 'A:0 a1:1 a2:1 C:1 B:0')
    assert.equal(shape(moveTreeRows(rows, depthOf, new Set(['A']), 'a1', { parentId: null, before: 'B' })), 'A:0 a2:1 a1:0 B:0 C:0')
    assert.equal(shape(moveTreeRows(rows, depthOf, new Set(['A', 'B']), 'A', { parentId: 'B', before: null })), 'B:0 A:1 a1:2 a2:2 C:0')
  })
  test('접힌 부모 안이면 묶음이 화면에서 빠진다', () => {
    const out = moveTreeRows(rows, depthOf, new Set(['A']), 'A', { parentId: 'B', before: null })
    assert.equal(shape(out), 'B:0 C:0')
    assert.deepEqual(out?.hidden, ['A', 'a1', 'a2'])
  })
  test('모르는 행 · 모르는 before 는 null', () => {
    assert.equal(moveTreeRows(rows, depthOf, new Set(), 'zz', { parentId: null, before: null }), null)
    assert.equal(moveTreeRows(rows, depthOf, new Set(), 'C', { parentId: null, before: 'zz' }), null)
  })
})
