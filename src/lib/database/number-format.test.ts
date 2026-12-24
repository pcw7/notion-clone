/**
 * 숫자 표시 형식 — NF-1 (03 F-03-03 · 순수, DB 없음)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { formatNumber, isNumberFormat, NUMBER_FORMATS, parseNumber, pastedNumber, readNumberFormat, type NumberFormat } from './number-format.ts'

/** 수마다 아홉 형식의 글 — 순서는 `NUMBER_FORMATS`. */
const TABLE: readonly (readonly [number, readonly string[]])[] = [
  [0, ['0', '0', '0%', '₩0', '$0.00', '€0.00', '¥0', '£0.00', 'CN¥0.00']],
  [-1200, ['-1200', '-1,200', '-120000%', '-₩1,200', '-$1,200.00', '-€1,200.00', '-¥1,200', '-£1,200.00', '-CN¥1,200.00']],
  [1200.5, ['1200.5', '1,200.5', '120050%', '₩1,200.5', '$1,200.50', '€1,200.50', '¥1,200.5', '£1,200.50', 'CN¥1,200.50']],
  [
    1234567.891,
    ['1234567.891', '1,234,567.891', '123456789.1%', '₩1,234,567.891', '$1,234,567.89', '€1,234,567.89', '¥1,234,567.891', '£1,234,567.89', 'CN¥1,234,567.89'],
  ],
  // 지수로 적히는 크기는 형식을 걸지 않는다
  [1e21, Array(9).fill('1e+21')],
  [1e-7, Array(9).fill('1e-7')],
]

describe('formatNumber', () => {
  test('★ 아홉 형식 × 0 · 음수 · 소수 · 큰 수 · 지수 크기', () => {
    for (const [n, expected] of TABLE) {
      assert.deepEqual(
        NUMBER_FORMATS.map((f: NumberFormat) => formatNumber(n, f)),
        expected,
        String(n),
      )
    }
  })

  test('★ 퍼센트에 부동소수 찌꺼기가 남지 않는다', () => {
    assert.equal(formatNumber(0.07, 'percent'), '7%')
    assert.equal(formatNumber(0.145, 'percent'), '14.5%')
    assert.equal(formatNumber(0.29, 'percent'), '29%')
    assert.equal(formatNumber(-0.57, 'percent'), '-57%')
    assert.equal(formatNumber(1, 'percent'), '100%')
  })

  test('두 자리 통화는 십진 자리로 반올림하고 0 이 되면 - 를 붙이지 않는다', () => {
    assert.equal(formatNumber(1.005, 'dollar'), '$1.01')
    assert.equal(formatNumber(-0.001, 'dollar'), '$0.00')
    assert.equal(formatNumber(999.999, 'euro'), '€1,000.00')
    assert.equal(formatNumber(-0.5, 'won'), '-₩0.5')
  })

  test('형식을 주지 않으면 그대로', () => {
    assert.equal(formatNumber(1234.5), '1234.5')
  })
})

describe('형식의 이름', () => {
  test('아홉 가지만 받고, config 에 없거나 모르면 number', () => {
    assert.equal(NUMBER_FORMATS.length, 9)
    for (const f of NUMBER_FORMATS) assert.equal(isNumberFormat(f), true)
    for (const bad of ['', 'Won', 'krw', 1, null, undefined]) assert.equal(isNumberFormat(bad), false, String(bad))
    assert.equal(readNumberFormat({ format: 'yen' }), 'yen')
    for (const config of [{}, { format: 'krw' }, null, undefined, 'won']) assert.equal(readNumberFormat(config), 'number')
  })
})

describe('글에서 수 읽기', () => {
  test('★ 형식으로 적힌 글을 다시 읽는다', () => {
    for (const n of [0, 7, -1200, 1200.5, 1234567.89, 0.07]) {
      for (const f of NUMBER_FORMATS) assert.equal(pastedNumber(formatNumber(n, f)), n, `${f} ${n}`)
    }
  })

  test('쉼표 · 통화 기호 · 원 · 퍼센트', () => {
    assert.equal(pastedNumber('1,200'), 1200)
    assert.equal(pastedNumber('$1,200'), 1200)
    assert.equal(pastedNumber('₩1,200원'), 1200)
    assert.equal(pastedNumber('CN¥3'), 3)
    assert.equal(pastedNumber('50%'), 0.5)
    assert.equal(pastedNumber('7%'), 0.07)
    assert.equal(pastedNumber('50'), 50)
    for (const bad of ['', '원', '%', '1,2', 'abc', '$']) assert.equal(pastedNumber(bad), null, bad)
  })

  test('parseNumber 는 기호를 받지 않는다', () => {
    assert.equal(parseNumber('1,234'), 1234)
    assert.equal(parseNumber('$1'), null)
    assert.equal(parseNumber('50%'), null)
  })
})
