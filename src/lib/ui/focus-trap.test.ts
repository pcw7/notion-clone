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

import { FOCUSABLE_SELECTOR, OTHER_LAYER_SELECTOR, shouldSkipTrap, trapTarget } from './focus-trap.ts'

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

const skip = (skipEditable: boolean, inside: boolean, handled: boolean, inOtherLayer: boolean) => shouldSkipTrap({ skipEditable, inside, handled, inOtherLayer })

test('⑦ 옵션을 끄면 건너뛰지 않는다(기존 모달 9곳)', () => {
  for (const inside of [true, false]) for (const h of [true, false]) for (const l of [true, false]) assert.equal(skip(false, inside, h, l), false)
})

test('⑧ 상자 안에서 편집기가 Tab 을 이미 썼으면 건너뛴다 · 안 썼으면 가둔다', () => {
  assert.equal(skip(true, true, true, false), true)
  assert.equal(skip(true, true, false, false), false)
  assert.equal(skip(true, true, false, true), false, '상자 안의 메뉴 표지는 상자 안이라 가둔다')
})

test('⑨ 상자 밖이면 다른 층일 때만 건너뛴다', () => {
  assert.equal(skip(true, false, false, true), true)
  assert.equal(skip(true, false, false, false), false)
  assert.equal(skip(true, false, true, false), true, '누가 이미 썼으면 건너뛴다')
})

test('⑩ 다른 층 선택자 — 대화 상자 · 목록 · 메뉴 · 포털 층', () => {
  for (const part of ['[data-anchored-layer]', '[role="dialog"]', '[role="listbox"]', '[role="menu"]']) assert.ok(OTHER_LAYER_SELECTOR.includes(part), part)
})
