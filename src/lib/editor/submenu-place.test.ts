/** 하위 메뉴의 자리(BM-1) — 오른쪽 · 왼쪽 · 겹침 · 위아래로 당기기 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { placeSubmenu } from './submenu-place.ts'

const VIEW = { width: 1280, height: 800 }
const SIZE = { width: 208, height: 300 }

describe('placeSubmenu', () => {
  test('메뉴의 오른쪽 · 첫 항목이 연 항목과 같은 높이', () => {
    assert.deepEqual(placeSubmenu({ top: 200 }, { left: 330, right: 540 }, SIZE, VIEW), { top: 196, left: 542 })
  })

  test('오른쪽에 자리가 없으면 왼쪽', () => {
    assert.deepEqual(placeSubmenu({ top: 200 }, { left: 1000, right: 1210 }, SIZE, VIEW), { top: 196, left: 790 })
  })

  test('딱 맞으면 오른쪽 · 1px 모자라면 왼쪽', () => {
    const right = VIEW.width - 8 - SIZE.width - 2
    assert.equal(placeSubmenu({ top: 200 }, { left: right - 210, right }, SIZE, VIEW).left, right + 2)
    assert.equal(placeSubmenu({ top: 200 }, { left: right - 209, right: right + 1 }, SIZE, VIEW).left, right - 209 - 2 - SIZE.width)
  })

  test('좁은 화면 — 양쪽 다 없으면 오른쪽 끝에 맞춰 겹친다', () => {
    assert.deepEqual(placeSubmenu({ top: 200 }, { left: 20, right: 230 }, SIZE, { width: 390, height: 844 }), { top: 196, left: 174 })
  })

  test('아래로 넘치면 위로 당긴다 · 화면보다 길면 위 끝에서 시작한다', () => {
    assert.equal(placeSubmenu({ top: 700 }, { left: 330, right: 540 }, SIZE, VIEW).top, 492)
    assert.equal(placeSubmenu({ top: 100 }, { left: 330, right: 540 }, { width: 208, height: 900 }, VIEW).top, 8)
  })

  test('항목이 화면 위로 굴러 나가도 안에 있다', () => {
    assert.equal(placeSubmenu({ top: -40 }, { left: 330, right: 540 }, SIZE, VIEW).top, 8)
  })
})
