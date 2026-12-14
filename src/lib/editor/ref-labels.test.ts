/**
 * 열린 편집기 참조의 이름 · 아이콘 합치기(ST-2 · F-07-16 · 순수)
 *
 *   ① 새 값이 이긴다 · 볼 수 없게 된 것은 null 로 받는다
 *   ② 같은 값이면 false(아무것도 하지 않는다)
 *   ③ 서버가 말하지 않은 id 는 건드리지 않는다
 *   ④ 아이콘을 뗀 것은 지워진다 · 물지 않은 id 의 아이콘은 남는다
 *   ⑤ 검증 표시도 서버가 말한 대로
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { mergeRefLabels, type RefLabelMaps } from './ref-labels.ts'
import type { PageIcon } from '../block/page-icon.ts'

const A = '0A000000-0000-4000-8000-000000000001'
const B = '0A000000-0000-4000-8000-000000000002'
const smile: PageIcon = { type: 'emoji', emoji: '😀' }
const star: PageIcon = { type: 'emoji', emoji: '⭐' }

function maps(): RefLabelMaps {
  return {
    titles: new Map([[A, '옛 제목']]),
    users: new Map(),
    groups: new Map(),
    pages: new Map([[A, '옛 제목']]),
    emoji: new Map(),
    icons: new Map([[A, smile], [B, star]]),
    verified: new Set(),
    databases: new Set(),
  }
}

test('새 제목 · 새 아이콘이 이긴다', () => {
  const m = maps()
  const changed = mergeRefLabels(m, { titles: { [A]: '새 제목' }, pages: { [A]: '새 제목' }, icons: { [A]: star } })
  assert.equal(changed, true)
  assert.equal(m.titles.get(A), '새 제목')
  assert.equal(m.pages.get(A), '새 제목')
  assert.deepEqual(m.icons.get(A), star)
})

test('맵 하나만 바뀌어도 true — 하위 페이지 제목만 · 멘션 이름만', () => {
  const onlyTitle = maps()
  assert.equal(mergeRefLabels(onlyTitle, { titles: { [A]: '새 제목' }, pages: {}, icons: { [A]: smile } }), true)
  assert.equal(onlyTitle.titles.get(A), '새 제목')
  const onlyMention = maps()
  assert.equal(mergeRefLabels(onlyMention, { titles: {}, pages: { [A]: '새 제목' }, icons: { [A]: smile } }), true)
  assert.equal(onlyMention.pages.get(A), '새 제목')
})

test('볼 수 없게 된 것은 null 로 받는다', () => {
  const m = maps()
  assert.equal(mergeRefLabels(m, { titles: { [A]: null }, pages: { [A]: null }, icons: {} }), true)
  assert.equal(m.titles.get(A), null)
  assert.equal(m.icons.has(A), false)
})

test('같은 값이면 false — 맵이 그대로다', () => {
  const m = maps()
  const incoming = { titles: { [A]: '옛 제목' }, pages: { [A]: '옛 제목' }, icons: { [A]: { type: 'emoji', emoji: '😀' } as PageIcon } }
  assert.equal(mergeRefLabels(m, incoming), false)
  assert.equal(mergeRefLabels(m, incoming), false)
})

test('서버가 말하지 않은 id 는 건드리지 않는다', () => {
  const m = maps()
  m.titles.set(B, '내가 방금 단 것')
  mergeRefLabels(m, { titles: { [A]: '새 제목' }, pages: {}, icons: {} })
  assert.equal(m.titles.get(B), '내가 방금 단 것')
  assert.deepEqual(m.icons.get(B), star)
})

test('아이콘을 뗀 것은 지워진다', () => {
  const m = maps()
  assert.equal(mergeRefLabels(m, { titles: { [A]: '옛 제목' }, pages: {}, icons: {} }), true)
  assert.equal(m.icons.has(A), false)
  assert.equal(m.icons.has(B), true)
})

test('검증 표시는 서버가 말한 대로', () => {
  const m = maps()
  assert.equal(mergeRefLabels(m, { titles: {}, pages: { [A]: '옛 제목' }, icons: { [A]: smile }, verified: { [A]: true } }), true)
  assert.equal(m.verified.has(A), true)
  assert.equal(mergeRefLabels(m, { titles: {}, pages: { [A]: '옛 제목' }, icons: { [A]: smile } }), true)
  assert.equal(m.verified.has(A), false)
})

test('데이터베이스인가(DM-1)도 서버가 말한 대로 · 말하지 않은 id 는 그대로', () => {
  const m = maps()
  m.databases.add(B)
  assert.equal(mergeRefLabels(m, { titles: {}, pages: { [A]: '표' }, icons: {}, databases: { [A]: true } }), true)
  assert.equal(m.databases.has(A), true)
  assert.equal(m.databases.has(B), true) // 묻지 않은 id
  // 같은 값이면 바뀐 것이 없다
  assert.equal(mergeRefLabels(m, { titles: {}, pages: { [A]: '표' }, icons: {}, databases: { [A]: true } }), false)
  // 서버가 더는 데이터베이스라 하지 않거나 볼 수 없게 되면 지워진다
  assert.equal(mergeRefLabels(m, { titles: {}, pages: { [A]: null }, icons: {} }), true)
  assert.equal(m.databases.has(A), false)
})
