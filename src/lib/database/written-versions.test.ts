import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { createWrittenVersions } from './written-versions.ts'

const row = (id: string, version: string) => ({ id, version })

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
