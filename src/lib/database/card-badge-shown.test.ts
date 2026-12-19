/**
 * 카드에 배지가 서는가 (CC-1 · DB 없음) — `CardBadges` 와 캘린더의 줄 수 세기가 같이 쓰는 판정.
 *
 * 지키는 것: 빈 값은 서지 않는다 · 체크박스는 켜진 것만 · 관계는 하나라도 있을 때 · rollup 은 받은 값이 있을 때만 · 수식은 빈 값 ·
 * 거짓 · 식 오류가 아닐 때만 · 검증 · 만든/고친 시각은 서지 않는다 · 버튼은 세울 때만 · 뷰 순서를 지킨다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { badgeShown, shownBadgeColumns, type BadgeRow } from './card-badge-shown.ts'
import { textRun } from '../contracts/rich-text.ts'
import type { ViewColumn } from './view-columns.ts'

const col = (type: string, propertyId: string, extra: Record<string, unknown> = {}): ViewColumn =>
  ({ propertyId, name: propertyId, visible: true, type, options: [], ...extra }) as unknown as ViewColumn

const row = (properties: Record<string, unknown>, uniqueSeq: number | null = null): BadgeRow => ({ id: 'r1', properties, uniqueSeq })

const LIVE = '11111111-1111-4111-8111-111111111111'
const GONE = '22222222-2222-4222-8222-222222222222'

describe('badgeShown', () => {
  test('글 · 선택 · 사람 — 빈 값은 서지 않고 값이 있으면 선다', () => {
    const text = col('rich_text', 'p-text')
    const select = col('select', 'p-sel', { options: [{ id: 'o1', name: '진행', color: 'blue' }] })
    assert.equal(badgeShown(row({}), text), false)
    assert.equal(badgeShown(row({ 'p-text': { type: 'rich_text', rich_text: [] } }), text), false)
    assert.equal(badgeShown(row({ 'p-text': { type: 'rich_text', rich_text: [textRun('메모')] } }), text), true)
    assert.equal(badgeShown(row({ 'p-sel': { type: 'select', select: null } }), select), false)
    assert.equal(badgeShown(row({ 'p-sel': { type: 'select', select: { id: 'o1' } } }), select), true)
  })

  test('지운 선택지만 남은 칸은 서지 않는다 — 다중 선택은 남은 것이 하나라도 있으면 선다', () => {
    const options = [{ id: LIVE, name: '진행', color: 'blue' }]
    const select = col('select', 'p-sel', { options })
    const multi = col('multi_select', 'p-multi', { options })
    assert.equal(badgeShown(row({ 'p-sel': { type: 'select', select: { id: GONE } } }), select), false)
    assert.equal(badgeShown(row({ 'p-multi': { type: 'multi_select', multi_select: [{ id: GONE }] } }), multi), false)
    assert.equal(badgeShown(row({ 'p-multi': { type: 'multi_select', multi_select: [{ id: GONE }, { id: LIVE }] } }), multi), true)
  })

  test('관계 — 제목을 알거나 볼 수 없다고 아는 것이 있을 때 · 휴지통의 행만 가리키면 서지 않는다', () => {
    const rel = col('relation', 'p-rel')
    const one = row({ 'p-rel': { type: 'relation', relation: [{ id: 'a' }], count: 1 } })
    assert.equal(badgeShown(row({}), rel, { relationLabels: {} }), false)
    assert.equal(badgeShown(one, rel), true)
    assert.equal(badgeShown(one, rel, { relationLabels: { a: '알파' } }), true)
    assert.equal(badgeShown(one, rel, { relationLabels: { a: null } }), true)
    assert.equal(badgeShown(one, rel, { relationLabels: {} }), false)
    assert.equal(badgeShown(row({ 'p-rel': { type: 'relation', relation: [{ id: 'a' }], count: 30 } }), rel, { relationLabels: {} }), true)
  })

  test('체크박스는 켜진 것만', () => {
    const box = col('checkbox', 'p-box')
    assert.equal(badgeShown(row({ 'p-box': { type: 'checkbox', checkbox: false } }), box), false)
    assert.equal(badgeShown(row({}), box), false)
    assert.equal(badgeShown(row({ 'p-box': { type: 'checkbox', checkbox: true } }), box), true)
  })

  test('버튼은 세울 때만 · 검증 · 만든 시각은 서지 않는다', () => {
    assert.equal(badgeShown(row({}), col('button', 'p-btn')), false)
    assert.equal(badgeShown(row({}), col('button', 'p-btn'), { hasButton: true }), true)
    assert.equal(badgeShown(row({ 'p-v': { type: 'verification' } }), col('verification', 'p-v')), false)
    assert.equal(badgeShown(row({}), col('created_time', 'p-ct')), false)
  })

  test('고유 ID 는 행의 번호가 있을 때만', () => {
    const id = col('unique_id', 'p-id', { uniqueId: { prefix: 'TASK' } })
    assert.equal(badgeShown(row({}, null), id), false)
    assert.equal(badgeShown(row({}, 7), id), true)
  })

  test('수식 — 식 오류 · 값 없음은 서지 않고 값이 있으면 선다', () => {
    const f = col('formula', 'p-f')
    assert.equal(badgeShown(row({}), f), false)
    assert.equal(badgeShown(row({}), f, { formulaValues: { 'p-f': { type: 'text', value: '안녕' } } as never }), true)
    assert.equal(badgeShown(row({}), f, { formulaValues: { 'p-f': { type: 'text', value: '안녕' } } as never, formulaErrors: { 'p-f': '식 오류' } }), false)
  })
})

describe('shownBadgeColumns', () => {
  test('뷰의 순서를 지키고 빈 것은 건너뛴다', () => {
    const a = col('checkbox', 'p-a')
    const b = col('checkbox', 'p-b')
    const c = col('checkbox', 'p-c')
    const r = row({ 'p-a': { type: 'checkbox', checkbox: true }, 'p-c': { type: 'checkbox', checkbox: true } })
    assert.deepEqual(
      shownBadgeColumns(r, [c, a, b]).map((x) => x.propertyId),
      ['p-c', 'p-a'],
    )
    assert.deepEqual(shownBadgeColumns(r, []), [])
  })
})
