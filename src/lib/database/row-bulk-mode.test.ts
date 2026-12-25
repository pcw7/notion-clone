// 다중 선택 · 사람의 더하기 · 빼기의 셈과 그 뒤의 글 (MR-2 · 정본 [보강 MR-2] ⑤)
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

import { bulkSetText, isBulkSetMode, mergeList } from './row-bulk-mode.ts'

describe('더하기 · 빼기의 셈', () => {
  test('★ 더하기 — 있던 것 뒤에 없는 것만 · 겹쳐 골라도 한 번', () => {
    assert.deepEqual(mergeList(['a', 'b'], ['b', 'c', 'c'], 'add'), ['a', 'b', 'c'])
    assert.deepEqual(mergeList([], ['c', 'a'], 'add'), ['c', 'a'])
  })

  test('★ 빼기 — 고른 것만 · 남은 차례는 그대로 · 다 빼면 빈 목록', () => {
    assert.deepEqual(mergeList(['a', 'b', 'c'], ['b', 'z'], 'remove'), ['a', 'c'])
    assert.deepEqual(mergeList(['a'], ['a'], 'remove'), [])
  })

  test('바뀔 것이 없으면 null — 그 행은 쓰지 않는다', () => {
    assert.equal(mergeList(['a', 'b'], ['a'], 'add'), null)
    assert.equal(mergeList(['a'], ['z'], 'remove'), null)
    assert.equal(mergeList([], [], 'add'), null)
    assert.equal(mergeList([], ['a'], 'remove'), null)
  })

  test('방식은 셋뿐', () => {
    for (const mode of ['replace', 'add', 'remove']) assert.equal(isBulkSetMode(mode), true, mode)
    assert.equal(isBulkSetMode('merge'), false)
    assert.equal(isBulkSetMode(undefined), false)
  })

  test('속성 바꾸기 뒤의 글 — 더하기 · 빼기는 바뀐 행을 세고 그대로인 행을 말한다', () => {
    assert.equal(bulkSetText('태그', 'replace', 3, 3), '3개의 “태그”을(를) 바꿨습니다.')
    assert.equal(bulkSetText('태그', 'add', 3, 2), '2개의 “태그”에 더했습니다. 1개는 그대로입니다.')
    assert.equal(bulkSetText('태그', 'remove', 2, 2), '2개의 “태그”에서 뺐습니다.')
  })
})
