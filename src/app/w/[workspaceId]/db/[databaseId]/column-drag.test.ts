import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { clampColumnWidth, COLUMN_WIDTH_MAX, COLUMN_WIDTH_MIN } from '../../../../../lib/database/cell-format.ts'
import { columnDropAt, reorderIds, stepBeforeId, type HeaderSpan } from './column-drag.ts'

// A [0,100) · B [100,200) · C [200,300)
const spans: HeaderSpan[] = [
  { id: 'A', left: 0, right: 100 },
  { id: 'B', left: 100, right: 200 },
  { id: 'C', left: 200, right: 300 },
]

describe('columnDropAt — 놓을 자리', () => {
  test('칸의 왼쪽 절반은 그 칸 앞', () => {
    assert.deepEqual(columnDropAt(spans, 'A', 210), { beforeId: 'C', markId: 'C', side: 'before' })
  })
  test('칸의 오른쪽 절반은 그 칸 뒤 — 다음 칸 앞', () => {
    assert.deepEqual(columnDropAt(spans, 'C', 80), { beforeId: 'B', markId: 'B', side: 'before' })
    assert.deepEqual(columnDropAt(spans, 'A', 160), { beforeId: 'C', markId: 'C', side: 'before' }) // B 의 오른쪽 절반
  })
  test('맨 끝 — 마지막 칸의 오른쪽 절반 · 표 밖 오른쪽은 beforeId null', () => {
    assert.deepEqual(columnDropAt(spans, 'A', 290), { beforeId: null, markId: 'C', side: 'after' })
    assert.deepEqual(columnDropAt(spans, 'A', 900), { beforeId: null, markId: 'C', side: 'after' })
  })
  test('맨 앞 — 표 밖 왼쪽', () => {
    assert.deepEqual(columnDropAt(spans, 'C', -50), { beforeId: 'A', markId: 'A', side: 'before' })
  })
  test('자기 자리(자기 칸 위 · 자기 바로 앞 · 바로 뒤)는 null', () => {
    assert.equal(columnDropAt(spans, 'B', 150), null)
    assert.equal(columnDropAt(spans, 'B', 60), null) // A 의 오른쪽 절반 = B 앞
    assert.equal(columnDropAt(spans, 'B', 240), null) // C 의 왼쪽 절반 = B 뒤
    assert.equal(columnDropAt(spans, 'C', 290), null) // 이미 맨 끝
    assert.equal(columnDropAt(spans, 'A', 10), null) // 이미 맨 앞
  })
  test('한 칸짜리 표 · 모르는 id 는 null', () => {
    assert.equal(columnDropAt([{ id: 'A', left: 0, right: 100 }], 'A', 50), null)
    assert.equal(columnDropAt(spans, 'Z', 50), null)
  })
})

describe('reorderIds · stepBeforeId', () => {
  test('앞 · 뒤 · 맨 뒤로 옮긴다', () => {
    assert.deepEqual(reorderIds(['A', 'B', 'C'], 'A', 'C'), ['B', 'A', 'C'])
    assert.deepEqual(reorderIds(['A', 'B', 'C'], 'C', 'A'), ['C', 'A', 'B'])
    assert.deepEqual(reorderIds(['A', 'B', 'C'], 'A', null), ['B', 'C', 'A'])
    assert.deepEqual(reorderIds(['A', 'B', 'C'], 'B', 'B'), ['A', 'B', 'C'])
  })
  test('한 칸 옮기기 — 양 끝은 없음', () => {
    const ids = ['A', 'B', 'C']
    assert.equal(stepBeforeId(ids, 'A', 'left'), undefined)
    assert.equal(stepBeforeId(ids, 'C', 'right'), undefined)
    assert.equal(stepBeforeId(ids, 'B', 'left'), 'A')
    assert.equal(stepBeforeId(ids, 'A', 'right'), 'C')
    assert.equal(stepBeforeId(ids, 'B', 'right'), null)
    assert.equal(stepBeforeId(['A'], 'A', 'right'), undefined)
  })
})

describe('clampColumnWidth', () => {
  test('범위로 자르고 정수로 맞춘다', () => {
    assert.equal(clampColumnWidth(10), COLUMN_WIDTH_MIN)
    assert.equal(clampColumnWidth(99999), COLUMN_WIDTH_MAX)
    assert.equal(clampColumnWidth(120.6), 121)
    assert.equal(clampColumnWidth(40), 40)
    assert.equal(clampColumnWidth(2000), 2000)
    assert.equal(clampColumnWidth(Number.NaN), COLUMN_WIDTH_MIN)
  })
})
