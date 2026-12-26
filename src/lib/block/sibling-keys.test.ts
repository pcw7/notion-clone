/** 본문 형제의 순서 키(FX-23) — 지키는 것 · 끼우기 · 옮기기 · 점유 · 재균형 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { ORDER_KEY_MAX_LEN } from './order-key.ts'
import { siblingKeys } from './sibling-keys.ts'

const NONE: ReadonlySet<string> = new Set()
const rising = (keys: readonly string[]) => keys.every((key, i) => i === 0 || keys[i - 1] < key)
const changed = (before: readonly (string | null)[], after: readonly string[]) => after.filter((key, i) => key !== before[i]).length

describe('siblingKeys', () => {
  test('새 문서는 a0 부터 차례로 · 빈 문서', () => {
    assert.deepEqual(siblingKeys([null, null, null], NONE), ['a0', 'a1', 'a2'])
    assert.deepEqual(siblingKeys([], NONE), [])
  })

  test('★ 바뀐 것이 없으면 그대로', () => {
    const keys = ['a0', 'a0V', 'a3', 'a9']
    assert.deepEqual(siblingKeys(keys, NONE), keys)
  })

  test('★ 맨 위 · 가운데 · 맨 끝에 끼우면 그것만 새 키', () => {
    for (const before of [
      [null, 'a0', 'a1', 'a2'],
      ['a0', null, null, 'a1', 'a2'],
      ['a0', 'a1', 'a2', null],
    ]) {
      const after = siblingKeys(before, NONE)
      assert.ok(rising(after), after.join())
      assert.equal(changed(before, after), before.filter((k) => k === null).length, after.join())
    }
  })

  test('★ 하나를 옮기면 그 하나만 — 위로 · 아래로', () => {
    for (const before of [
      ['a3', 'a0', 'a1', 'a2', 'a4'],
      ['a1', 'a2', 'a3', 'a0', 'a4'],
    ]) {
      const after = siblingKeys(before, NONE)
      assert.ok(rising(after), after.join())
      assert.equal(changed(before, after), 1, after.join())
    }
  })

  test('뒤집혀도 오름차순 · 임시 키는 자리가 아니다', () => {
    const flipped = siblingKeys(['a3', 'a2', 'a1', 'a0'], NONE)
    assert.ok(rising(flipped), flipped.join())
    const mixed = siblingKeys(['a0', '~11111111-1111-4111-8111-111111111111', 'a1'], NONE)
    assert.ok(rising(mixed) && mixed[0] === 'a0' && mixed[2] === 'a1' && !mixed[1].startsWith('~'), mixed.join())
  })

  test('★ 문서 밖 형제가 쥔 키는 비켜 간다 — 끝 · 사이', () => {
    assert.deepEqual(siblingKeys([null, null], new Set(['a0', 'a2'])), ['a1', 'a3'])
    const between = siblingKeys(['a0', null, 'a1'], new Set(['a0V']))
    assert.ok(rising(between) && !between.includes('a0V'), between.join())
  })

  test('★ 같은 자리에 거듭 끼워도 상한을 넘지 않고, 형제 전체를 다시 쓰는 것은 드물다', () => {
    let keys = siblingKeys([null, null, null], NONE)
    let rewrites = 0
    for (let i = 0; i < 1000; i += 1) {
      // 늘 맨 끝 바로 앞에 — Enter 를 이어 치는 모양
      const before = [...keys.slice(0, -1), null, keys[keys.length - 1]]
      keys = siblingKeys(before, NONE)
      assert.ok(rising(keys))
      if (changed(before, keys) > 1) rewrites += 1
    }
    assert.ok(Math.max(...keys.map((k) => k.length)) <= ORDER_KEY_MAX_LEN)
    assert.ok(rewrites <= 10, `${rewrites}번 다시 썼다`)
  })
})
