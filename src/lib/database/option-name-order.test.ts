import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { nextNameDirection, sortOptionsByName } from './option-name-order.ts'
import type { SelectOption, StatusGroupKind } from './property-types.ts'

const opt = (name: string, group?: StatusGroupKind): SelectOption => ({ id: name, name, color: 'default', ...(group ? { group } : {}) })
const names = (list: readonly SelectOption[]) => list.map((o) => o.name)

describe('sortOptionsByName', () => {
  test('숫자는 수로, 한글이 영문보다 앞', () => {
    const list = ['b', '10', '나', '2', 'A', '가', '1'].map((n) => opt(n))
    assert.deepEqual(names(sortOptionsByName(list, 'asc')), ['1', '2', '10', '가', '나', 'A', 'b'])
    assert.deepEqual(names(sortOptionsByName(list, 'desc')), ['b', 'A', '나', '가', '10', '2', '1'])
  })
  test('이름 속의 숫자도 수로', () => {
    assert.deepEqual(names(sortOptionsByName(['단계 10', '단계 2'].map((n) => opt(n)), 'asc')), ['단계 2', '단계 10'])
  })
  test('이미 그 차례면 같은 배열', () => {
    const list = [opt('가'), opt('나')]
    assert.equal(sortOptionsByName(list, 'asc'), list)
  })
  test('status 는 그룹 안에서만 — 그룹 차례는 그대로', () => {
    const list = [opt('하', 'todo'), opt('다', 'todo'), opt('나', 'in_progress'), opt('가', 'complete')]
    assert.deepEqual(names(sortOptionsByName(list, 'asc')), ['다', '하', '나', '가'])
  })
})

describe('nextNameDirection', () => {
  test('아니면 asc · 이미 이름순이면 desc', () => {
    assert.equal(nextNameDirection([opt('나'), opt('가')]), 'asc')
    assert.equal(nextNameDirection([opt('가'), opt('나')]), 'desc')
  })
  test('늘어놓을 것이 없으면 null', () => {
    assert.equal(nextNameDirection([]), null)
    assert.equal(nextNameDirection([opt('가')]), null)
    assert.equal(nextNameDirection([opt('나', 'todo'), opt('가', 'complete')]), null)
  })
})
