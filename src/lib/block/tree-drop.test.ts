/**
 * 사이드바 트리 끌어 놓기의 규칙 — SD-2 (F-02-08, DOM 없음)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 줄의 위 25% 는 앞 · 아래 25% 는 뒤 · 가운데는 안 — 데이터베이스 줄은 위 · 아래 절반(안이 없다)
 *   ② 자기 자신 · 자기 자손 위에는 놓을 수 없다 · 섹션에 없는 줄("공유됨")은 끌 수도 놓을 수도 없다
 *   ③ 앞 · 뒤는 대상 줄의 부모(섹션 최상위면 섹션의 목적지) 아래의 `position` — 안은 `targetParentId`
 *   ④ 결과가 지금 자리와 같으면 null(바로 앞 형제의 뒤 · 바로 뒤 형제의 앞 · 이미 맨 끝 자식 안)
 *   ⑤ 데이터베이스 줄도 같은 규칙으로 끈다(TI-2) — 페이지 안 · 하위 줄 위아래 · 최상위로 꺼내기
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { buildDropSections, dropKindOf, dropZone, edgeScrollDelta, isReorder, isSortedRoot, moveBodyForDrop, type DropNode } from './tree-drop.ts'

describe('가장자리 자동 스크롤 속도 (SD-3)', () => {
  const opt = { zone: 40, max: 20 }
  test('가운데는 0 · 영역 안쪽 끝도 0', () => {
    assert.equal(edgeScrollDelta(300, 100, 500, opt), 0)
    assert.equal(edgeScrollDelta(140, 100, 500, opt), 0)
    assert.equal(edgeScrollDelta(460, 100, 500, opt), 0)
  })
  test('위 가장자리는 음수 · 아래는 양수 · 가까울수록 빠르다', () => {
    assert.equal(edgeScrollDelta(120, 100, 500, opt), -10)
    assert.equal(edgeScrollDelta(480, 100, 500, opt), 10)
    assert.ok(edgeScrollDelta(110, 100, 500, opt) < edgeScrollDelta(130, 100, 500, opt))
    assert.ok(edgeScrollDelta(490, 100, 500, opt) > edgeScrollDelta(470, 100, 500, opt))
  })
  test('가장자리 · 상자 밖은 최대값으로 묶는다', () => {
    assert.equal(edgeScrollDelta(100, 100, 500, opt), -20)
    assert.equal(edgeScrollDelta(500, 100, 500, opt), 20)
    assert.equal(edgeScrollDelta(-900, 100, 500, opt), -20)
    assert.equal(edgeScrollDelta(9000, 100, 500, opt), 20)
  })
  test('낮은 상자는 영역이 겹치지 않는다 · 높이 0 은 0', () => {
    assert.equal(edgeScrollDelta(50, 0, 100, { zone: 80, max: 20 }), 0)
    assert.ok(edgeScrollDelta(10, 0, 100, { zone: 80, max: 20 }) < 0)
    assert.ok(edgeScrollDelta(90, 0, 100, { zone: 80, max: 20 }) > 0)
    assert.equal(edgeScrollDelta(10, 100, 100, opt), 0)
  })
})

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

describe('마지막 수정순인 구역 (SS-2)', () => {
  const sorted = buildDropSections({
    tree: [page('A', [page('A1'), page('A2')]), page('B'), database('D')],
    privatePages: [page('P'), page('Q')],
    teamspaces: [{ id: 'T', pages: [page('X'), page('Y')] }],
    sorted: { workspace: true, private: false, teamspaces: true },
  })

  test('★ 그 구역의 맨 위 줄 앞 · 뒤에는 못 놓는다 — 어디서 끌어와도', () => {
    for (const zone of ['before', 'after'] as const) {
      assert.equal(moveBodyForDrop(sorted, 'B', 'A', zone), null)
      assert.equal(moveBodyForDrop(sorted, 'A1', 'B', zone), null)
      assert.equal(moveBodyForDrop(sorted, 'P', 'D', zone), null)
      assert.equal(moveBodyForDrop(sorted, 'Y', 'X', zone), null)
    }
  })
  test('★ "안" · 하위 줄 사이 · 끄지 않은 구역은 전과 같다 · 밖으로 끌어내는 것도 된다', () => {
    assert.deepEqual(moveBodyForDrop(sorted, 'B', 'A', 'inside'), { targetParentId: 'A' })
    assert.deepEqual(moveBodyForDrop(sorted, 'A2', 'A1', 'before'), { targetParentId: 'A', position: { before: 'A1' } })
    assert.deepEqual(moveBodyForDrop(sorted, 'Q', 'P', 'before'), { targetPrivate: true, position: { before: 'P' } })
    assert.deepEqual(moveBodyForDrop(sorted, 'X', 'P', 'before'), { targetPrivate: true, position: { before: 'P' } })
  })
  test('★ 맨 위 줄인지 — 하위 줄 · 끈 구역이 아닌 것은 아니다', () => {
    assert.deepEqual(['A', 'D', 'X', 'A1', 'P'].map((id) => isSortedRoot(sorted, id)), [true, true, true, false, false])
    assert.equal(isSortedRoot(sections, 'A'), false)
  })
})

describe('데이터베이스 줄을 끈다 (TI-2)', () => {
  // 위의 트리에 페이지 밑의 데이터베이스 E 를 더한 것 — A(A1 E A2) B D
  const withInner = buildDropSections({
    tree: [page('A', [page('A1'), database('E'), page('A2')]), page('B'), database('D')],
    privatePages: [page('P')],
    teamspaces: [{ id: 'T', pages: [page('X')] }],
  })
  const drop = (id: string, target: string, zone: 'before' | 'after' | 'inside') => moveBodyForDrop(withInner, id, target, zone)

  test('★ 페이지 줄의 가운데 — 그 페이지가 새 부모(개인 · teamspace 의 페이지도) · 이미 그 안의 끝이면 null', () => {
    assert.deepEqual(drop('D', 'B', 'inside'), { targetParentId: 'B' })
    assert.deepEqual(drop('D', 'A2', 'inside'), { targetParentId: 'A2' })
    assert.deepEqual(drop('D', 'P', 'inside'), { targetParentId: 'P' })
    assert.deepEqual(drop('E', 'X', 'inside'), { targetParentId: 'X' })
    assert.deepEqual(drop('E', 'A', 'inside'), { targetParentId: 'A' }, '맨 끝이 아니면 끝으로')
  })
  test('★ 하위 줄의 위 · 아래 — 그 부모 안의 그 자리 · 페이지 줄도 데이터베이스 줄 위아래로', () => {
    assert.deepEqual(drop('D', 'A1', 'before'), { targetParentId: 'A', position: { before: 'A1' } })
    assert.deepEqual(drop('D', 'E', 'after'), { targetParentId: 'A', position: { after: 'E' } })
    assert.deepEqual(drop('B', 'E', 'before'), { targetParentId: 'A', position: { before: 'E' } })
  })
  test('★ 최상위 줄의 위 · 아래 — 섹션의 최상위로 꺼낸다(워크스페이스 · 개인 · teamspace)', () => {
    assert.deepEqual(drop('E', 'B', 'after'), { targetParentId: null, position: { after: 'B' } })
    assert.deepEqual(drop('E', 'P', 'before'), { targetPrivate: true, position: { before: 'P' } })
    assert.deepEqual(drop('E', 'X', 'after'), { targetTeamspaceId: 'T', position: { after: 'X' } })
  })
  test('★ 데이터베이스 줄의 안에는 아무것도 놓을 수 없다 — 페이지도 데이터베이스도 · 자기 위에도', () => {
    for (const id of ['B', 'D', 'P']) assert.equal(drop(id, 'E', 'inside'), null, id)
    assert.equal(drop('E', 'D', 'inside'), null)
    for (const zone of ['before', 'after', 'inside'] as const) assert.equal(drop('E', 'E', zone), null)
  })
  test('부모가 바뀌면 확인을 거친다 · 같은 부모 안의 순서는 거치지 않는다', () => {
    assert.equal(isReorder(withInner, 'D', drop('D', 'B', 'inside')!), false)
    assert.equal(isReorder(withInner, 'D', drop('D', 'E', 'after')!), false)
    assert.equal(isReorder(withInner, 'E', drop('E', 'B', 'after')!), false)
    assert.equal(isReorder(withInner, 'E', drop('E', 'A1', 'before')!), true)
  })
  test('무엇을 옮기는지 — 줄의 종류 · 모르는 줄은 페이지로 부른다', () => {
    assert.deepEqual(['D', 'E', 'A', 'P', '없는 줄'].map((id) => dropKindOf(withInner, id)), ['database', 'database', 'page', 'page', 'page'])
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
