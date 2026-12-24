/** 제목의 줄바꿈 지우기 — HT-1 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { oneLine } from './one-line.ts'

describe('oneLine', () => {
  test('★ 줄바꿈은 앞뒤 빈칸까지 빈칸 하나', () => {
    assert.equal(oneLine('가 \r\n\n  나\n다', 0).value, '가 나 다')
  })

  test('★ 가운데에 붙여도 캐럿은 붙인 글 바로 뒤', () => {
    // "앞|뒤" 에 "하나\n둘" 을 붙인 모양
    const raw = '앞하나\n둘뒤'
    const one = oneLine(raw, raw.indexOf('뒤'))
    assert.equal(one.value, '앞하나 둘뒤')
    assert.equal(one.value.slice(0, one.caret), '앞하나 둘')
  })

  test('붙인 글이 줄바꿈으로 끝나면 캐럿은 그 빈칸 뒤 · 줄바꿈 사이의 빈칸에 있어도 넘치지 않는다', () => {
    assert.deepEqual(oneLine('ab x\ncd', 'ab x\n'.length), { value: 'ab x cd', caret: 5 })
    assert.deepEqual(oneLine('a \n b', 3), { value: 'a b', caret: 2 })
  })

  test('줄바꿈이 없으면 그대로', () => {
    assert.deepEqual(oneLine('  두 칸  ', 3), { value: '  두 칸  ', caret: 3 })
  })
})
