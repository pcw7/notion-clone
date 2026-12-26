/** 하위 메뉴의 자리(BM-1) — 오른쪽 · 왼쪽 · 겹침 · 위아래로 당기기 */

import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { placeMenu, placeSubmenu } from './submenu-place.ts'

const VIEW = { width: 1280, height: 800 }
const SIZE = { width: 208, height: 300 }

describe('placeMenu', () => {
  const box = (top: number, left: number, width = 208, height = 300) => ({ top, left, right: left + width, bottom: top + height })

  test('화면 안이면 그대로', () => {
    assert.deepEqual(placeMenu(box(100, 330), VIEW, 0), { x: 0, y: 0 })
    assert.deepEqual(placeMenu(box(492, 330), VIEW, 0), { x: 0, y: 0 })
  })

  test('왼쪽 · 오른쪽으로 나가면 그만큼 당긴다', () => {
    assert.deepEqual(placeMenu(box(100, -22), { width: 390, height: 844 }, 0), { x: 30, y: 0 })
    assert.deepEqual(placeMenu(box(100, 1100), VIEW, 0), { x: -36, y: 0 })
  })

  test('★ 아래에 자리가 없으면 핸들 줄 위에 — 줄을 덮지 않는다', () => {
    // 메뉴의 윗변 600 = 핸들 줄의 아랫변. 줄은 576 ~ 600 이고 메뉴는 276 ~ 576 에 선다
    assert.deepEqual(placeMenu(box(600, 330), VIEW, 0), { x: 0, y: -324 })
  })

  test('★ 늦게 붙을 줄의 자리를 미리 비운다', () => {
    assert.deepEqual(placeMenu(box(480, 330), VIEW, 0), { x: 0, y: 0 })
    assert.deepEqual(placeMenu(box(480, 330), VIEW, 29), { x: 0, y: -353 })
  })

  test('위에도 없으면 안으로 당긴다 · 화면보다 크면 왼쪽 위 끝 · 위로 굴러 나간 것은 내리지 않는다', () => {
    assert.deepEqual(placeMenu(box(200, 330), { width: 1280, height: 480 }, 0), { x: 0, y: -28 })
    assert.deepEqual(placeMenu(box(100, 50, 500, 900), { width: 390, height: 844 }, 0), { x: -42, y: -92 })
    assert.deepEqual(placeMenu(box(-40, 330), VIEW, 0), { x: 0, y: 0 })
  })
})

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
