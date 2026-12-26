import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createWrittenVersions, keepOwnRows } from './written-versions.ts'

const row = (id: string, version: string) => ({ id, version })

describe('다시 읽은 창에서 내 쓰기 지키기 (FX-22)', () => {
  const at = (id: string, version: string, day: string) => ({ id, version, day })
  const current = [at('a', '5', '새 날'), at('b', '3', '그대로'), at('c', '9', '내가 옮긴 날')]

  it('보내는 중인 행은 버전이 같아도 지금 것 · 더 새 버전을 든 행도 지금 것', () => {
    const kept = keepOwnRows(current, [at('a', '5', '옛 날'), at('b', '4', '남이 고친 것'), at('c', '8', '옛 날')], new Map([['a', 1]]))
    assert.deepEqual(kept.map((r) => r.day), ['새 날', '남이 고친 것', '내가 옮긴 날'])
  })

  it('어느 행이 서는지와 차례는 답을 따른다 · 보내지 않는 행의 같은 버전은 답의 것', () => {
    const kept = keepOwnRows(current, [at('d', '1', '새 행'), at('a', '5', '답의 것')], new Map())
    assert.deepEqual(kept.map((r) => `${r.id} ${r.day}`), ['d 새 행', 'a 답의 것'])
  })
})

describe('이 탭이 쓴 행의 버전 (FX-21)', () => {
  it('쓴 것보다 옛 버전이 하나라도 있으면 옛 렌더다', () => {
    const written = createWrittenVersions()
    written.note(row('a', '12'))
    assert.equal(written.outdated([row('b', '1'), row('a', '11')]), true)
    assert.equal(written.outdated([row('b', '1'), row('a', '12')]), false, '같은 버전은 그 쓰기를 담은 렌더다')
    assert.equal(written.outdated([row('a', '13')]), false, '남이 그 뒤에 또 고쳤다')
  })

  it('쓰지 않은 행만 든 렌더 · 아무것도 쓰지 않은 탭은 늘 받아들인다', () => {
    const written = createWrittenVersions()
    assert.equal(written.outdated([row('a', '1')]), false)
    written.note(row('a', '2'))
    assert.equal(written.outdated([row('b', '1')]), false)
    assert.equal(written.outdated([]), false)
  })

  it('답이 뒤바뀌어 와도 더 새 버전을 남긴다 · 글자 차례가 아니라 수로 견준다', () => {
    const written = createWrittenVersions()
    written.note(row('a', '10'))
    written.note(row('a', '9'))
    assert.equal(written.outdated([row('a', '9')]), true)
    assert.equal(written.outdated([row('a', '10')]), false)
  })

  it('넘치면 가장 오래전에 쓴 것부터 잊는다', () => {
    const written = createWrittenVersions(2)
    written.note(row('a', '5'))
    written.note(row('b', '5'))
    written.note(row('a', '6'))
    written.note(row('c', '5'))
    assert.equal(written.outdated([row('b', '1')]), false, 'b 를 잊었다')
    assert.equal(written.outdated([row('a', '5')]), true, '다시 쓴 a 는 남는다')
    assert.equal(written.outdated([row('c', '4')]), true)
  })
})
