/**
 * 사이드바 트리 끌어 놓기의 규칙 — SD-2 (F-02-08, DOM 없음)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 줄의 위 25% 는 앞 · 아래 25% 는 뒤 · 가운데는 안 — 데이터베이스 줄은 위 · 아래 절반(안이 없다)
 *   ② 자기 자신 · 자기 자손 위에는 놓을 수 없다 · 섹션에 없는 줄("공유됨")은 끌 수도 놓을 수도 없다
 *   ③ 앞 · 뒤는 대상 줄의 부모(섹션 최상위면 섹션의 목적지) 아래의 `position` — 안은 `targetParentId`
 *   ④ 결과가 지금 자리와 같으면 null(바로 앞 형제의 뒤 · 바로 뒤 형제의 앞 · 이미 맨 끝 자식 안)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { buildDropSections, dropZone, isReorder, moveBodyForDrop, type DropNode } from './tree-drop.ts'

const page = (id: string, children: DropNode[] = []): DropNode => ({ id, kind: 'page', children })
const database = (id: string): DropNode => ({ id, kind: 'database', children: [] })

// 워크스페이스: A(A1 A2) B D(데이터베이스) · 개인: P Q · teamspace T: X Y
const sections = buildDropSections({
  tree: [page('A', [page('A1'), page('A2')]), page('B'), database('D')],
  privatePages: [page('P'), page('Q')],
  teamspaces: [{ id: 'T', pages: [page('X'), page('Y')] }],
})

describe('dropZone — 줄 안의 자리', () => {
  test('페이지 줄 — 위 25% 앞 · 아래 25% 뒤 · 가운데 안', () => {
    assert.equal(dropZone(0, 30, 'page'), 'before')
    assert.equal(dropZone(7, 30, 'page'), 'before')
    assert.equal(dropZone(15, 30, 'page'), 'inside')
    assert.equal(dropZone(23, 30, 'page'), 'after')
    assert.equal(dropZone(30, 30, 'page'), 'after')
  })
  test('데이터베이스 줄에는 안이 없다 — 위 · 아래 절반', () => {
    assert.equal(dropZone(14, 30, 'database'), 'before')
    assert.equal(dropZone(15, 30, 'database'), 'after')
    assert.equal(dropZone(15, 30, 'page'), 'inside')
  })
})

describe('moveBodyForDrop — 놓을 수 없는 곳', () => {
  test('자기 자신 · 자기 자손 위는 null', () => {
    for (const zone of ['before', 'after', 'inside'] as const) {
      assert.equal(moveBodyForDrop(sections, 'A', 'A', zone), null)
      assert.equal(moveBodyForDrop(sections, 'A', 'A1', zone), null)
    }
  })
  test('섹션에 없는 줄("공유됨")은 끌 수도 놓을 수도 없다', () => {
    assert.equal(moveBodyForDrop(sections, 'S', 'B', 'before'), null)
    assert.equal(moveBodyForDrop(sections, 'B', 'S', 'before'), null)
    assert.equal(moveBodyForDrop(sections, 'B', 'S', 'inside'), null)
  })
  test('데이터베이스 안 · 데이터베이스의 자식 자리는 없다', () => {
    assert.equal(moveBodyForDrop(sections, 'B', 'D', 'inside'), null)
  })
})

describe('moveBodyForDrop — 앞 · 뒤', () => {
  test('워크스페이스 직속 — targetParentId null + position', () => {
    assert.deepEqual(moveBodyForDrop(sections, 'B', 'A', 'before'), { targetParentId: null, position: { before: 'A' } })
    assert.deepEqual(moveBodyForDrop(sections, 'A', 'D', 'after'), { targetParentId: null, position: { after: 'D' } })
  })
  test('하위 줄 — 부모의 id 가 목적지', () => {
    assert.deepEqual(moveBodyForDrop(sections, 'B', 'A2', 'after'), { targetParentId: 'A', position: { after: 'A2' } })
    assert.deepEqual(moveBodyForDrop(sections, 'A2', 'A1', 'before'), { targetParentId: 'A', position: { before: 'A1' } })
  })
  test('개인 · teamspace 최상위 — 섹션의 목적지', () => {
    assert.deepEqual(moveBodyForDrop(sections, 'Q', 'P', 'before'), { targetPrivate: true, position: { before: 'P' } })
    assert.deepEqual(moveBodyForDrop(sections, 'Y', 'X', 'before'), { targetTeamspaceId: 'T', position: { before: 'X' } })
  })
  test('섹션을 넘어서 — 대상 줄의 섹션이 목적지', () => {
    assert.deepEqual(moveBodyForDrop(sections, 'B', 'X', 'after'), { targetTeamspaceId: 'T', position: { after: 'X' } })
    assert.deepEqual(moveBodyForDrop(sections, 'X', 'B', 'before'), { targetParentId: null, position: { before: 'B' } })
  })
  test('제자리는 null — 바로 앞 형제의 뒤 · 바로 뒤 형제의 앞', () => {
    assert.equal(moveBodyForDrop(sections, 'B', 'A', 'after'), null)
    assert.equal(moveBodyForDrop(sections, 'A', 'B', 'before'), null)
    assert.equal(moveBodyForDrop(sections, 'A2', 'A1', 'after'), null)
  })
  test('제자리가 아니면 호출한다 — 바로 앞 형제의 앞 · 한 칸 건너 뒤', () => {
    assert.notEqual(moveBodyForDrop(sections, 'B', 'A', 'before'), null)
    assert.notEqual(moveBodyForDrop(sections, 'A', 'D', 'before'), null)
  })
})

describe('moveBodyForDrop — 안', () => {
  test('대상 줄이 새 부모', () => {
    assert.deepEqual(moveBodyForDrop(sections, 'B', 'A', 'inside'), { targetParentId: 'A' })
    assert.deepEqual(moveBodyForDrop(sections, 'P', 'X', 'inside'), { targetParentId: 'X' })
  })
  test('이미 맨 끝 자식이면 null · 맨 끝이 아니면 호출한다', () => {
    assert.equal(moveBodyForDrop(sections, 'A2', 'A', 'inside'), null)
    assert.deepEqual(moveBodyForDrop(sections, 'A1', 'A', 'inside'), { targetParentId: 'A' })
  })
})

describe('isReorder — 같은 부모 안의 순서 바꾸기인가', () => {
  const body = (id: string, target: string, zone: 'before' | 'after' | 'inside') => moveBodyForDrop(sections, id, target, zone)!
  test('같은 부모의 앞 · 뒤 — true(확인 없이 옮긴다)', () => {
    assert.equal(isReorder(sections, 'A2', body('A2', 'A1', 'before')), true)
    assert.equal(isReorder(sections, 'A', body('A', 'D', 'after')), true)
    assert.equal(isReorder(sections, 'Q', body('Q', 'P', 'before')), true)
    assert.equal(isReorder(sections, 'Y', body('Y', 'X', 'before')), true)
  })
  test('다른 부모 · 다른 섹션 · 안 — false(미리보기를 거친다)', () => {
    assert.equal(isReorder(sections, 'B', body('B', 'A2', 'after')), false)
    assert.equal(isReorder(sections, 'P', body('P', 'A', 'before')), false)
    assert.equal(isReorder(sections, 'B', body('B', 'X', 'after')), false)
    assert.equal(isReorder(sections, 'A2', body('A2', 'A', 'before')), false)
    assert.equal(isReorder(sections, 'B', body('B', 'A', 'inside')), false)
  })
})
