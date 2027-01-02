/**
 * 표 · 목록의 행 끌기 규칙 — §7 정리 10n-60 (F-04-01)
 *
 *   ① ★ 놓을 자리 — 가운데가 포인터보다 아래인 첫 행의 앞 · 없으면 맨 뒤(null) · 제자리는 undefined
 *   ② ★ 더 볼 행이 남았으면 맨 뒤에 놓지 않는다 — 놓을 자리도 줄도 없다
 *   ③ 가로 줄의 y — 놓일 행의 위 경계 · 맨 뒤면 마지막 행의 아래 경계
 *   ④ 키로 한 칸 — 끝에서는 그대로 · ↓ 의 다음이 없으면 맨 뒤(더 볼 행이 남았으면 없음)
 *   ⑤ 화면의 목록을 먼저 그 차례로 — 모르는 `before` · 자기 앞은 그대로
 *   ⑥ ★ 갤러리(10n-61) — 읽는 차례로 포인터 뒤의 첫 카드 앞(같은 줄은 가운데 · 아래 줄은 위) · 제자리는 undefined
 *   ⑦ 갤러리 — 더 볼 카드가 남았으면 맨 뒤에 놓지 않는다 · 세로 막대의 자리
 *   ⑧ ★ 그룹 덩이 사이(G-2c) — 끄는 행이 목록에 없다: 첫 행의 앞 · 맨 뒤 · 더 볼 행이 남았으면 맨 뒤 없음 · 빈 덩이의 줄
 *   ⑨ 다른 덩이에서 온 행을 넣는다 — `before` 앞 · 모르면 맨 뒤 · 이미 있으면 옮긴다
 *   ⑩ ★ 갤러리 덩이 사이(G-3b) — 끄는 카드가 격자에 없다: 읽는 차례로 포인터 뒤의 첫 카드 앞 · 맨 뒤 · 더 볼 카드 · 막대 · 빈 덩이
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  cardDropBefore,
  cardDropMark,
  draggedDescendants,
  foreignCardDropBefore,
  foreignCardDropMark,
  foreignDropBefore,
  foreignDropLineY,
  insertRow,
  reorderMany,
  reorderRows,
  rowDropBefore,
  rowDropLineY,
  stepTarget,
  type RowBox,
} from './row-drag.ts'

// 가 · 나 · 다 — 높이 30 씩(가 0~30 · 나 30~60 · 다 60~90)
const ROWS: RowBox[] = [
  { id: 'ga', top: 0, height: 30 },
  { id: 'na', top: 30, height: 30 },
  { id: 'da', top: 60, height: 30 },
]

describe('표 · 목록의 행 끌기 규칙 (10n-60)', () => {
  test('★ ① 놓을 자리 — 첫 행의 앞 · 맨 뒤 · 제자리', () => {
    assert.equal(rowDropBefore(ROWS, 'da', 5, false), 'ga', '가의 가운데(15) 위 → 가의 앞')
    assert.equal(rowDropBefore(ROWS, 'ga', 80, false), null, '다의 가운데(75) 아래 → 맨 뒤')
    assert.equal(rowDropBefore(ROWS, 'na', 40, false), undefined, '나 자신의 칸 → 제자리')
    assert.equal(rowDropBefore(ROWS, 'ga', 20, false), undefined, '가를 나의 가운데 위에 → 제자리')
    assert.equal(rowDropBefore(ROWS, 'ga', 50, false), 'da', '나의 가운데(45) 아래 · 다의 가운데 위 → 다의 앞')
  })

  test('★ ② 더 볼 행이 남았으면 맨 뒤에 놓지 않는다', () => {
    assert.equal(rowDropBefore(ROWS, 'ga', 80, true), undefined)
    assert.equal(rowDropLineY(ROWS, 'ga', 80, true), null)
    assert.equal(rowDropBefore(ROWS, 'da', 5, true), 'ga', '맨 뒤가 아니면 그대로')
  })

  test('③ 가로 줄의 y', () => {
    assert.equal(rowDropLineY(ROWS, 'da', 5, false), 0)
    assert.equal(rowDropLineY(ROWS, 'ga', 50, false), 60)
    assert.equal(rowDropLineY(ROWS, 'ga', 80, false), 90, '맨 뒤 — 마지막 행(다)의 아래')
    assert.equal(rowDropLineY(ROWS, 'na', 40, false), null, '제자리')
  })

  test('④ 키로 한 칸', () => {
    const ids = ['ga', 'na', 'da']
    assert.equal(stepTarget(ids, 0, 'up', false), undefined)
    assert.equal(stepTarget(ids, 1, 'up', false), 'ga')
    assert.equal(stepTarget(ids, 0, 'down', false), 'da', '가를 나 뒤로 = 다의 앞')
    assert.equal(stepTarget(ids, 1, 'down', false), null, '나를 다 뒤로 = 맨 뒤')
    assert.equal(stepTarget(ids, 1, 'down', true), undefined, '더 볼 행이 남았으면 맨 뒤가 아니다')
    assert.equal(stepTarget(ids, 2, 'down', false), undefined)
    assert.equal(stepTarget(ids, 5, 'up', false), undefined)
  })

  test('⑤ 화면의 목록을 먼저 그 차례로', () => {
    const rows = [{ id: 'ga' }, { id: 'na' }, { id: 'da' }]
    const ids = (list: readonly { id: string }[]) => list.map((r) => r.id).join(',')
    assert.equal(ids(reorderRows(rows, 'da', 'ga')), 'da,ga,na')
    assert.equal(ids(reorderRows(rows, 'ga', null)), 'na,da,ga')
    assert.equal(ids(reorderRows(rows, 'ga', 'nope')), 'ga,na,da', '모르는 before — 그대로')
    assert.equal(ids(reorderRows(rows, 'na', 'na')), 'ga,na,da', '자기 앞 — 그대로')
    assert.equal(ids(reorderRows(rows, 'nope', null)), 'ga,na,da')
  })
})

describe('그룹 덩이 사이의 행 끌기 규칙 (G-2c)', () => {
  test('★ ⑧ 끄는 행이 목록에 없다 — 첫 행의 앞 · 사이 · 맨 뒤 · 더 볼 행이 남았으면 맨 뒤 없음 · 빈 덩이의 줄', () => {
    assert.equal(foreignDropBefore(ROWS, 5, false), 'ga', '가의 가운데(15) 위 → 가의 앞')
    assert.equal(foreignDropBefore(ROWS, -40, false), 'ga', '덩이 머리 쪽 → 맨 앞')
    assert.equal(foreignDropBefore(ROWS, 50, false), 'da', '나의 가운데(45) 아래 · 다의 가운데 위 → 다의 앞')
    assert.equal(foreignDropBefore(ROWS, 80, false), null, '다의 가운데(75) 아래 → 맨 뒤')
    assert.equal(foreignDropBefore(ROWS, 80, true), undefined, '더 볼 행이 남았으면 맨 뒤에 놓지 않는다')
    assert.equal(foreignDropBefore([], 10, false), null, '빈 덩이 — 맨 뒤')
    assert.equal(foreignDropLineY(ROWS, 50, false, null), 60)
    assert.equal(foreignDropLineY(ROWS, 80, false, null), 90, '맨 뒤 — 마지막 행(다)의 아래')
    assert.equal(foreignDropLineY(ROWS, 80, true, null), null)
    assert.equal(foreignDropLineY([], 10, false, 120), 120, '빈 덩이 — 받은 자리')
  })

  test('⑨ 다른 덩이에서 온 행을 넣는다', () => {
    const rows = [{ id: 'ga' }, { id: 'na' }]
    const ids = (list: readonly { id: string }[]) => list.map((r) => r.id).join(',')
    assert.equal(ids(insertRow(rows, { id: 'da' }, 'na')), 'ga,da,na')
    assert.equal(ids(insertRow(rows, { id: 'da' }, null)), 'ga,na,da')
    assert.equal(ids(insertRow(rows, { id: 'da' }, 'nope')), 'ga,na,da', '모르는 before — 맨 뒤')
    assert.equal(ids(insertRow(rows, { id: 'na' }, 'ga')), 'na,ga', '이미 있으면 옮긴다(겹치지 않는다)')
  })
})

// 갤러리(10n-61) — 두 줄 격자: 가 나 다 / 라 (폭 100 · 높이 80 · 간격 20)
const CARDS = [
  { id: 'ga', left: 0, top: 0, width: 100, height: 80 },
  { id: 'na', left: 120, top: 0, width: 100, height: 80 },
  { id: 'da', left: 240, top: 0, width: 100, height: 80 },
  { id: 'ra', left: 0, top: 100, width: 100, height: 80 },
]

describe('갤러리의 카드 끌기 규칙 (10n-61)', () => {
  test('★ ⑥ 읽는 차례로 포인터 뒤의 첫 카드 앞 — 같은 줄은 가운데 · 아래 줄은 위', () => {
    assert.equal(cardDropBefore(CARDS, 'da', 10, 40, false), 'ga', '가의 왼쪽 반 → 가의 앞')
    assert.equal(cardDropBefore(CARDS, 'da', 90, 40, false), 'na', '가의 오른쪽 반 → 나의 앞')
    assert.equal(cardDropBefore(CARDS, 'ga', 300, 40, false), 'ra', '다의 오른쪽 반 → 아래 줄의 첫 카드(라)의 앞')
    assert.equal(cardDropBefore(CARDS, 'ga', 10, 90, false), 'ra', '줄 사이의 틈 → 아래 줄의 첫 카드 앞')
    assert.equal(cardDropBefore(CARDS, 'ga', 90, 140, false), null, '라의 오른쪽 반 → 맨 뒤')
    assert.equal(cardDropBefore(CARDS, 'na', 130, 40, false), undefined, '나 자신의 왼쪽 반 → 제자리')
    assert.equal(cardDropBefore(CARDS, 'ra', 90, 140, false), undefined, '마지막 카드를 맨 뒤로 → 제자리')
  })

  test('⑦ 더 볼 카드가 남았으면 맨 뒤에 놓지 않는다 · 막대의 자리', () => {
    assert.equal(cardDropBefore(CARDS, 'ga', 90, 140, true), undefined)
    assert.equal(cardDropMark(CARDS, 'ga', 90, 140, true, 20), null)
    assert.deepEqual(cardDropMark(CARDS, 'da', 10, 40, false, 20), { x: -10, top: 0, height: 80 }, '가의 왼쪽 경계 바깥')
    assert.deepEqual(cardDropMark(CARDS, 'ga', 90, 140, false, 20), { x: 110, top: 100, height: 80 }, '맨 뒤 — 라의 오른쪽 경계 바깥')
    assert.equal(cardDropMark(CARDS, 'na', 130, 40, false, 20), null, '제자리')
  })
})

describe('고른 것을 함께 끌기 (MR-3)', () => {
  // 높이 40 · 간격 50 — 가운데는 20 · 70 · 120 · 170 · 220
  const five = ['a', 'b', 'c', 'd', 'e'].map((id, i) => ({ id, top: i * 50, height: 40 }))
  const ids = (list: readonly { id: string }[]) => list.map((r) => r.id)

  test('★ 놓을 자리는 고른 것을 모두 뺀 행에서 센다 — 고른 것끼리의 사이는 자리가 아니다', () => {
    // b · c 를 잡았다. 포인터가 b 와 c 사이(y=80)여도 다음 남는 행은 d 다
    assert.equal(rowDropBefore(five, ['a', 'c'], 30, false), 'b', '맨 앞의 남는 행 앞')
    assert.equal(rowDropBefore(five, ['b', 'c'], 80, false), undefined, '떨어지지 않은 둘 — d 앞은 제자리')
    assert.equal(rowDropBefore(five, ['b', 'd'], 110, false), 'c', '고른 b 를 건너뛰고 c 앞 — b · d 가 모인다')
    assert.equal(rowDropBefore(five, ['b', 'd'], 130, false), 'e', 'c 를 지나면 e 앞(고른 d 는 자리가 아니다)')
  })

  test('맨 앞 · 맨 뒤 · 더 볼 행', () => {
    assert.equal(rowDropBefore(five, ['c', 'e'], 0, false), 'a')
    assert.equal(rowDropBefore(five, ['a', 'c'], 999, false), null)
    assert.equal(rowDropBefore(five, ['a', 'c'], 999, true), undefined, '더 남았으면 맨 뒤에 놓지 않는다')
    assert.equal(rowDropBefore(five, ['d', 'e'], 999, false), undefined, '이미 맨 뒤 — 제자리')
    assert.equal(rowDropLineY(five, ['a', 'c'], 999, false), 240, '맨 뒤의 줄은 마지막 남는 행의 아래')
  })

  test('★ 다른 덩이의 행이 섞이면 제자리가 아니다', () => {
    assert.equal(rowDropBefore(five, ['a', '다른 덩이'], 0, false), 'b')
    assert.equal(rowDropBefore(five, ['다른 덩이'], 0, false), undefined, '이 목록에 끄는 것이 하나도 없다')
  })

  test('★ 여러 행 재배치 — 떨어진 것이 모인다 · 차례 그대로면 같은 배열', () => {
    const moving = [five[0]!, five[2]!, five[4]!]
    assert.deepEqual(ids(reorderMany(five, moving, 'd')), ['b', 'a', 'c', 'e', 'd'])
    assert.deepEqual(ids(reorderMany(five, moving, null)), ['b', 'd', 'a', 'c', 'e'])
    assert.deepEqual(ids(reorderMany(five, moving, 'ghost')), ['b', 'd', 'a', 'c', 'e'])
    assert.equal(reorderMany(five, [five[1]!, five[2]!], 'd'), five)
  })

  test('갤러리도 같다 — 고른 것 사이는 자리가 아니고 막대는 남는 카드에 선다', () => {
    assert.equal(cardDropBefore(CARDS, ['ga', 'na'], 10, 40, false), undefined, '다 앞은 제자리')
    assert.equal(cardDropBefore(CARDS, ['ga', 'da'], 10, 40, false), 'na')
    assert.deepEqual(cardDropMark(CARDS, ['na', 'ra'], 999, 999, false, 20), { x: 350, top: 0, height: 80 }, '맨 뒤 — 남는 마지막(다)의 오른쪽')
  })
})

describe('갤러리 덩이 사이의 카드 끌기 규칙 (G-3b)', () => {
  test('★ ⑩ 끄는 카드가 격자에 없다 — 포인터 뒤의 첫 카드 앞 · 맨 뒤 · 더 볼 카드 · 막대 · 빈 덩이', () => {
    assert.equal(foreignCardDropBefore(CARDS, 10, 40, false), 'ga', '가의 왼쪽 반 → 가의 앞')
    assert.equal(foreignCardDropBefore(CARDS, 200, 40, false), 'da', '나의 오른쪽 반 → 다의 앞')
    assert.equal(foreignCardDropBefore(CARDS, 300, 40, false), 'ra', '윗줄 끝(다의 오른쪽 반) → 아랫줄 라의 앞')
    assert.equal(foreignCardDropBefore(CARDS, 200, 140, false), null, '아랫줄 라 뒤 → 맨 뒤')
    assert.equal(foreignCardDropBefore(CARDS, 200, 140, true), undefined, '더 볼 카드가 남았으면 맨 뒤에 놓지 않는다')
    assert.equal(foreignCardDropBefore([], 0, 0, false), null, '빈 덩이 — 맨 뒤')
    assert.deepEqual(foreignCardDropMark(CARDS, 10, 40, false, 20, null), { x: -10, top: 0, height: 80 })
    assert.deepEqual(foreignCardDropMark(CARDS, 200, 140, false, 20, null), { x: 110, top: 100, height: 80 }, '맨 뒤 — 라의 오른쪽')
    assert.equal(foreignCardDropMark(CARDS, 200, 140, true, 20, null), null)
    assert.deepEqual(foreignCardDropMark([], 0, 0, false, 20, { x: 5, top: 6, height: 96 }), { x: 5, top: 6, height: 96 }, '빈 덩이 — 격자의 머리')
  })
})

describe('끄는 트리 행의 자손 (DT-1)', () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id }))
  const depthOf = new Map([['b', 1], ['c', 2], ['d', 1]])

  test('바로 뒤의 더 깊은 행들만 — 같은 깊이에서 멈춘다', () => {
    assert.deepEqual([...draggedDescendants(rows, depthOf, 'a')], ['b', 'c', 'd'])
    assert.deepEqual([...draggedDescendants(rows, depthOf, 'b')], ['c'])
    assert.deepEqual([...draggedDescendants(rows, depthOf, 'e')], [])
  })

  test('끄는 것이 없거나 목록에 없으면 비었다', () => {
    assert.deepEqual([...draggedDescendants(rows, depthOf, null)], [])
    assert.deepEqual([...draggedDescendants(rows, depthOf, 'z')], [])
  })
})
