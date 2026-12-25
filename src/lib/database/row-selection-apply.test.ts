// 일괄 명령의 답을 갤러리 · 보드의 상태에 반영하는 셈 (MR-2 · 정본 [보강 MR-2])
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import type { RowJson } from './http.ts'
import { applyBulkToGroups, applyBulkToRows } from './row-selection-apply.ts'

const row = (id: string, version = '1', title = id) => ({ id, version, title }) as unknown as RowJson
const ids = (rows: readonly RowJson[]) => rows.map((r) => r.id)

describe('카드 목록에 반영', () => {
  const rows = [row('a'), row('b', '5'), row('c')]

  test('버린 행은 빠지고, 관계없는 것만 오면 같은 배열', () => {
    assert.deepEqual(ids(applyBulkToRows(rows, { kind: 'trashed', ids: ['b'] })), ['a', 'c'])
    assert.equal(applyBulkToRows(rows, { kind: 'trashed', ids: ['z'] }), rows)
  })

  test('고친 행 — 버전이 낮은 답은 버린다', () => {
    const next = applyBulkToRows(rows, { kind: 'set', propertyId: 'p', rows: [row('a', '2', '새'), row('b', '4', '옛')], names: {} })
    assert.deepEqual(
      next.map((r) => r.title),
      ['새', 'b', 'c'],
    )
  })

  test('사본은 원본 바로 뒤 · 이미 있으면 다시 넣지 않는다', () => {
    const copies = [
      { sourceId: 'a', row: row('a2') },
      { sourceId: 'c', row: row('c2') },
      { sourceId: 'z', row: row('z2') },
    ]
    const next = applyBulkToRows(rows, { kind: 'duplicated', copies })
    assert.deepEqual(ids(next), ['a', 'a2', 'b', 'c', 'c2'])
    assert.equal(applyBulkToRows(next, { kind: 'duplicated', copies }), next)
  })

  test('열 — 카드 수가 따라가고, 같은 행이 선 열마다 반영된다(여러 값 그룹)', () => {
    const groups = [
      { key: 'x', count: 7, rows: [row('a'), row('b')] },
      { key: 'y', count: 1, rows: [row('a')] },
      { key: 'z', count: 1, rows: [row('c')] },
    ]
    const trashed = applyBulkToGroups(groups, { kind: 'trashed', ids: ['a'] })
    assert.deepEqual(
      trashed.map((g) => [g.count, ids(g.rows)]),
      [
        [6, ['b']],
        [0, []],
        [1, ['c']],
      ],
    )
    assert.equal(trashed[2], groups[2])
    const copied = applyBulkToGroups(groups, { kind: 'duplicated', copies: [{ sourceId: 'a', row: row('a2') }] })
    assert.deepEqual(
      copied.map((g) => g.count),
      [8, 2, 1],
    )
  })
})
