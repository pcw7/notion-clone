/**
 * 본문 안의 표의 도구줄이 서는 때 — 순수 (IB-3 · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 *   ① 걸린 조건 — 거르기 · 정렬 · 나만의 것 · 검색어 하나라도
 *   ② 처음에는 접혀 있고 조건이 걸려 있으면 펴져 있다 · 편 뒤에 조건이 없어져도 접히지 않는다 · 사람이 접은 것은 조건이 있어도 접힌 채다
 *   ③ 뷰를 바꾸면 처음부터다(되돌아와도) · 바뀐 것이 없으면 같은 것을 돌려준다
 *
 * 반사실: 접힘을 조건만으로 정하면(`open: conditions`) ② 의 "접히지 않는다" 가, 뷰를 견주지 않으면 ③ 이, 개인 정렬을 빼먹으면 ① 이 실패한다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { FOLDED, hasConditions, settleFold } from './inline-tools.ts'

const bare: Parameters<typeof hasConditions>[0] = { filter: null, sorts: [], personal: null, search: null }

test('① 걸린 조건 — 하나라도 있으면', () => {
  assert.equal(hasConditions(bare), false)
  assert.equal(hasConditions({ ...bare, filter: { op: 'and', children: [] } as never }), true)
  assert.equal(hasConditions({ ...bare, sorts: [{ property_id: 'p', direction: 'asc' }] }), true)
  assert.equal(hasConditions({ ...bare, search: '찾을 글' }), true)
  // 공유 정렬을 "정렬 없음" 으로 덮은 사람 — 걸린 것은 없어 보이지만 모두가 보는 차례와 다르다
  assert.equal(hasConditions({ ...bare, personal: { filter: false, sorts: true } }), true)
})

test('② ★ 조건이 걸려 있으면 펴져 있고 · 패널에서 마지막 조건을 지워도 접히지 않는다', () => {
  assert.equal(settleFold(FOLDED, 'v1', false).open, null, '조건이 없으면 접혀 있다')
  const opened = settleFold(FOLDED, 'v1', true)
  assert.equal(opened.open, true)
  assert.equal(settleFold(opened, 'v1', false), opened, '지운 패널이 아직 열려 있다')
  // 접혀 있던 사이 남이 걸었다 — 행이 줄어든 까닭이 보인다
  assert.equal(settleFold(settleFold(FOLDED, 'v1', false), 'v1', true).open, true)
})

test('② ★ 사람이 접은 것은 조건이 있어도 접힌 채다', () => {
  const folded = { viewId: 'v1', open: false, panel: null } as const
  assert.equal(settleFold(folded, 'v1', true), folded)
})

test('③ ★ 뷰를 바꾸면 그 뷰의 처음부터 — 되돌아와도 기억하지 않는다 · 열 패널도 남지 않는다', () => {
  const mine = { viewId: 'v1', open: true, panel: 'group' } as const
  const other = settleFold(mine, 'v2', false)
  assert.deepEqual(other, { viewId: 'v2', open: null, panel: null })
  assert.equal(settleFold(other, 'v2', false), other, '바뀐 것이 없으면 같은 것 — 그릴 때마다 견준다')
  assert.equal(settleFold(other, 'v1', false).open, null)
  assert.equal(settleFold(mine, 'v2', true).open, true, '그 뷰에 조건이 있으면 펴진 채')
})
