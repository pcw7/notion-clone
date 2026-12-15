/**
 * 트리 실시간의 "더 새로 읽은 쪽이 이긴다" 판정 (ST-4 · F-07-16)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { SIDEBAR_LIVE_EVENT, TREE_CHANGED_EVENT, newerSidebar } from './tree-live-events.ts'

const live = (at: number) => ({ at, tree: [] })

test('이벤트 이름은 창 이벤트의 이름 공간(nc:)을 쓴다', () => {
  assert.equal(TREE_CHANGED_EVENT, 'nc:tree-changed')
  assert.equal(SIDEBAR_LIVE_EVENT, 'nc:sidebar-live')
})

test('실시간으로 받은 것이 없으면 props 를 쓴다', () => {
  assert.equal(newerSidebar(null, 1000), null)
})

test('실시간이 서버 렌더보다 새로우면 실시간이 이긴다', () => {
  const l = live(2000)
  assert.equal(newerSidebar(l, 1000), l)
})

test('서버 렌더가 더 새로우면(이동 · 다른 다시 읽기) props 가 이긴다', () => {
  assert.equal(newerSidebar(live(1000), 2000), null)
})

test('같은 시각이면 props 가 이긴다', () => {
  assert.equal(newerSidebar(live(1000), 1000), null)
})
