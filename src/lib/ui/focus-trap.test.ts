/**
 * 모달의 포커스 가두기 판정 (FT-1 · DOM 없음)
 *
 *   ① 가운데에서는 브라우저에 맡긴다(null)
 *   ② 끝에서 Tab 은 처음으로 · 처음에서 Shift+Tab 은 끝으로
 *   ③ 항목이 하나면 어느 쪽이든 제자리로 돌아온다
 *   ④ 항목이 없으면 상자 자체에 붙들어 둔다
 *   ⑤ 상자 밖 · 상자 자체에 포커스가 있으면 안쪽 끝으로 끌어들인다
 *   ⑥ 선택자가 select · textarea · tabindex 를 포함한다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { FOCUSABLE_SELECTOR, trapTarget } from './focus-trap.ts'

const t = (count: number, activeIndex: number, shift: boolean, inside = true) => trapTarget({ count, activeIndex, shift, inside })

test('① 가운데에서는 null', () => {
  assert.equal(t(3, 1, false), null)
  assert.equal(t(3, 1, true), null)
  assert.equal(t(3, 0, false), null, '처음에서 Tab 은 다음으로(브라우저)')
  assert.equal(t(3, 2, true), null, '끝에서 Shift+Tab 은 앞으로(브라우저)')
})

test('② 끝에서 Tab 은 처음 · 처음에서 Shift+Tab 은 끝', () => {
  assert.equal(t(3, 2, false), 'first')
  assert.equal(t(3, 0, true), 'last')
})

test('③ 항목이 하나면 어느 쪽이든 되돌아온다', () => {
  assert.equal(t(1, 0, false), 'first')
  assert.equal(t(1, 0, true), 'last')
})

test('④ 항목이 없으면 상자 자체', () => {
  assert.equal(t(0, -1, false), 'box')
  assert.equal(t(0, -1, true), 'box')
  assert.equal(t(0, -1, false, false), 'box')
})

test('⑤ 상자 밖 · 상자 자체 · 항목이 아닌 자리에서는 안쪽 끝으로', () => {
  assert.equal(t(3, -1, false, false), 'first', '밖에서 Tab')
  assert.equal(t(3, -1, true, false), 'last', '밖에서 Shift+Tab')
  assert.equal(t(3, -1, false, true), 'first', '상자 자체에서 Tab')
  assert.equal(t(3, -1, true, true), 'last', '상자 자체에서 Shift+Tab')
  assert.equal(t(3, 1, false, false), 'first', 'inside 가 거짓이면 index 를 믿지 않는다')
})

test('⑥ 선택자 — select · textarea · tabindex · contenteditable 을 빠뜨리지 않는다', () => {
  for (const part of ['a[href]', 'button:not([disabled])', 'input:not([disabled])', 'select:not([disabled])', 'textarea:not([disabled])', '[tabindex]:not([tabindex="-1"])', '[contenteditable="true"]']) {
    assert.ok(FOCUSABLE_SELECTOR.includes(part), part)
  }
})
