/**
 * 숫자 게이지 — NG-1 (03 F-03-03 · 정본 [보강 NG-1]) · 순수
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { gaugeOf, parseShowAs, readShowAs } from './gauge.ts'
import { gaugeChoice } from './derived-format.ts'
import { withDateLooks, dateLookSignature } from './date-look.ts'
import type { RollupColumnInfo, RollupFunction } from './rollup-functions.ts'

const bar = { type: 'bar', divide_by: 100, color: 'blue', show_number: true } as const

describe('gaugeOf — 채울 비율', () => {
  const of = (n: number | null, divide_by = 100) => gaugeOf(n, { divide_by })

  test('★ 값이 없거나 유한하지 않으면 그리지 않는다(0 이 아니다)', () => {
    assert.equal(of(null), null)
    assert.equal(of(Number.NaN), null)
    assert.equal(of(Number.POSITIVE_INFINITY), null)
    assert.equal(of(Number.NEGATIVE_INFINITY), null)
  })

  test('0 · 절반 · 음수는 0 · 넘치면 가득', () => {
    assert.equal(of(0), 0)
    assert.equal(of(50), 0.5)
    assert.equal(of(0.5, 1), 0.5)
    assert.equal(of(-3), 0)
    assert.equal(of(120), 1)
    assert.equal(of(1.2, 1), 1)
  })

  test('지수로 적히는 크기도 비율은 된다', () => {
    assert.equal(of(1e21), 1)
    assert.equal(of(1e-7, 1e-6), 0.1)
    assert.equal(of(Number.MAX_VALUE, Number.MIN_VALUE), 1)
  })
})

describe('설정 읽기', () => {
  test('빠진 키는 기본 · 모르는 키는 버린다', () => {
    assert.deepEqual(parseShowAs({ type: 'bar' }, 100), bar)
    assert.deepEqual(parseShowAs({ type: 'ring', extra: 1 }, 1), { type: 'ring', divide_by: 1, color: 'blue', show_number: true })
    assert.deepEqual(parseShowAs({ type: 'bar', divide_by: 5, color: 'red', show_number: false }, 100), {
      type: 'bar',
      divide_by: 5,
      color: 'red',
      show_number: false,
    })
  })

  test('★ 모르는 종류 · 0 · 음수 · 글 · 모르는 색 · 참거짓이 아닌 값은 틀리다', () => {
    for (const bad of [
      null,
      'bar',
      [],
      {},
      { type: 'pie' },
      { type: 'bar', divide_by: 0 },
      { type: 'bar', divide_by: -1 },
      { type: 'bar', divide_by: '100' },
      { type: 'bar', divide_by: null },
      { type: 'bar', divide_by: Number.POSITIVE_INFINITY },
      { type: 'bar', color: 'teal' },
      { type: 'bar', show_number: 'yes' },
    ]) {
      assert.equal(parseShowAs(bad, 100), null, JSON.stringify(bad))
    }
  })

  test('config 에서 — 없거나 읽을 수 없으면 "숫자"', () => {
    assert.equal(readShowAs(null), undefined)
    assert.equal(readShowAs({ format: 'won' }), undefined)
    assert.equal(readShowAs({ show_as: { type: 'pie', divide_by: 1 } }), undefined)
    assert.deepEqual(readShowAs({ format: 'won', show_as: bar }), bar)
  })
})

describe('gaugeChoice — 고를 수 있는가 · 기본 나눌 값', () => {
  const info = (fn: RollupFunction, targetFormat?: 'percent' | 'won'): RollupColumnInfo => ({
    state: 'ok',
    function: fn,
    relationPropertyId: 'r',
    targetPropertyId: 't',
    targetType: 'number',
    targetOptions: [],
    ...(targetFormat === undefined ? {} : { targetFormat }),
  })
  const divide = (column: Parameters<typeof gaugeChoice>[0], rollup?: RollupColumnInfo) => {
    const choice = gaugeChoice(column, rollup)
    return choice === null ? null : [choice.defaultDivideBy, choice.fixedDivide]
  }

  test('★ 퍼센트 형식의 기본 나눌 값은 1 · 그 밖은 100', () => {
    assert.deepEqual(divide({ type: 'number' }), [100, false])
    assert.deepEqual(divide({ type: 'number', numberFormat: 'won' }), [100, false])
    assert.deepEqual(divide({ type: 'number', numberFormat: 'percent' }), [1, false])
    assert.deepEqual(divide({ type: 'formula', formula: { resultType: 'number' }, numberFormat: 'percent' }), [1, false])
  })

  test('★ percent_* 롤업은 늘 1 · 개수 롤업도 받는다 · 합계는 물려받은 형식을 따른다', () => {
    assert.deepEqual(divide({ type: 'rollup' }, info('percent_checked')), [1, true])
    assert.deepEqual(divide({ type: 'rollup', numberFormat: 'won' }, info('percent_complete')), [1, true])
    assert.deepEqual(divide({ type: 'rollup' }, info('count')), [100, false])
    assert.deepEqual(divide({ type: 'rollup' }, info('sum', 'percent')), [1, false])
    assert.deepEqual(divide({ type: 'rollup', numberFormat: 'number' }, info('sum', 'percent')), [100, false])
    // 저장된 나눌 값이 100 이어도 퍼센트 결과에는 1 로 읽는다
    assert.equal(gaugeChoice({ type: 'rollup', showAs: bar }, info('percent_empty'))!.value!.divide_by, 1)
  })

  test('값 목록 · 날짜 · 일수 롤업 · 글 수식 · 다른 타입에는 없다', () => {
    for (const fn of ['show_original', 'show_unique', 'earliest_date', 'latest_date', 'date_range'] as const) {
      assert.equal(gaugeChoice({ type: 'rollup' }, info(fn)), null, fn)
    }
    assert.equal(gaugeChoice({ type: 'rollup' }, { state: 'target_missing' }), null)
    assert.equal(gaugeChoice({ type: 'rollup' }), null)
    assert.equal(gaugeChoice({ type: 'formula', formula: { resultType: 'text' } }), null)
    for (const type of ['title', 'rich_text', 'date', 'select', 'checkbox', 'unique_id']) assert.equal(gaugeChoice({ type }), null, type)
  })
})

describe('열 상태에 옮기기', () => {
  test('★ 막대 · 고리도 서버의 것을 옮긴다 · 지문이 달라진다', () => {
    const current = [{ propertyId: 'a', width: 10 }]
    const server = [{ propertyId: 'a', showAs: bar }]
    assert.notEqual(dateLookSignature(current), dateLookSignature(server))
    const next = withDateLooks<{ propertyId: string; width: number; showAs?: typeof bar }>(current, server)
    assert.deepEqual(next[0]!.showAs, bar)
    assert.equal(next[0]!.width, 10)
    assert.equal(withDateLooks(next, server), next, '같으면 같은 배열')
    assert.equal(withDateLooks(next, [{ propertyId: 'a' }])[0]!.showAs, undefined, '"숫자" 로 돌아간 것도 옮긴다')
  })
})
