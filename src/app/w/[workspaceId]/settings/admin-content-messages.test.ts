/**
 * 관리자 콘텐츠 검색 화면의 순수 부분 (74번 트랙 CS-2 · F-07-15)
 *
 * ① 조건 → 요청 본문(빈 조건은 싣지 않는다 · 날짜는 그날의 처음 · 끝 · 거꾸로면 바로잡는다) ② 문구 ③ "더 보기" 잇기
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { AdminContentItem } from '../../../../lib/search/admin-content-model.ts'
import {
  NO_ADMIN_CONDITIONS,
  activeAdminFilters,
  adminActionErrorLabel,
  adminContentErrorLabel,
  appendAdminItems,
  dayBoundary,
  emptyAdminContentLabel,
  locationLabel,
  matchedLabel,
  orderedDays,
  principalLabel,
  purgeConfirmLabel,
  removeAdminItem,
  replaceAdminItem,
  requestBodyOf,
  revokeConfirmLabel,
  sharesLabel,
  unpublishConfirmLabel,
} from './admin-content-messages.ts'

const USER = '3f1c8a52-0000-4000-8000-000000000001'

const item = (pageId: string): AdminContentItem => ({
  pageId,
  title: pageId,
  location: [],
  status: 'live',
  createdBy: null,
  createdAt: null,
  lastEditedBy: null,
  lastEditedAt: null,
  audience: 'private',
  directShares: 0,
  inheritedShares: 0,
  publishRootId: null,
  publishRootTitle: null,
  matched: { title: false, body: false },
})

test('① 빈 조건은 본문에 싣지 않는다 — 찾는 말만(공백은 접는다)', () => {
  assert.deepEqual(requestBodyOf(NO_ADMIN_CONDITIONS), { query: '', filters: {} })
  assert.deepEqual(requestBodyOf({ ...NO_ADMIN_CONDITIONS, query: '  분기   보고  ' }), { query: '분기 보고', filters: {} })
})

test('① 고른 조건만 싣는다 · 상태 "모두" 는 싣지 않는다 · 쪽 이음표는 그대로', () => {
  const body = requestBodyOf({ ...NO_ADMIN_CONDITIONS, createdBy: USER, audiences: ['public', 'private'], status: 'trashed' }, 'next-1')
  assert.deepEqual(body, { query: '', filters: { createdBy: USER, audiences: ['public', 'private'], statuses: ['trashed'] }, cursor: 'next-1' })
  assert.deepEqual(requestBodyOf({ ...NO_ADMIN_CONDITIONS, status: 'live' }).filters, { statuses: ['live'] })
})

test('① 날짜 — 시작은 그날의 처음 · 끝은 그날의 끝(양끝 포함) · 날짜가 아니면 비운 것으로', () => {
  assert.equal(dayBoundary('2026-03-05', 'start'), new Date(2026, 2, 5, 0, 0, 0, 0).toISOString())
  assert.equal(dayBoundary('2026-03-05', 'end'), new Date(2026, 2, 5, 23, 59, 59, 999).toISOString())
  assert.equal(dayBoundary('', 'start'), null)
  assert.equal(dayBoundary('내일', 'end'), null)
  const body = requestBodyOf({ ...NO_ADMIN_CONDITIONS, createdFrom: '2026-03-05', createdTo: '2026-03-06' })
  assert.equal(body.filters.createdFrom, new Date(2026, 2, 5).toISOString())
  assert.equal(body.filters.createdTo, new Date(2026, 2, 6, 23, 59, 59, 999).toISOString())
})

test('① 거꾸로 된 날짜 범위는 바로잡는다', () => {
  assert.deepEqual(orderedDays('2026-03-09', '2026-03-01'), { from: '2026-03-01', to: '2026-03-09' })
  assert.deepEqual(orderedDays('2026-03-01', ''), { from: '2026-03-01', to: '' })
  const body = requestBodyOf({ ...NO_ADMIN_CONDITIONS, createdFrom: '2026-03-09', createdTo: '2026-03-01' })
  assert.ok(body.filters.createdFrom! < body.filters.createdTo!)
})

test('① 필터 수 — 찾는 말은 세지 않는다', () => {
  assert.equal(activeAdminFilters(NO_ADMIN_CONDITIONS), 0)
  assert.equal(activeAdminFilters({ ...NO_ADMIN_CONDITIONS, query: '가나다' }), 0)
  assert.equal(activeAdminFilters({ ...NO_ADMIN_CONDITIONS, createdTo: '2026-03-01', createdBy: USER, audiences: ['public'], status: 'live' }), 4)
})

test('② 오류 코드의 말 — 모르는 코드는 일반 문구', () => {
  assert.match(adminContentErrorLabel('query_too_short'), /너무 짧/)
  assert.match(adminContentErrorLabel('invalid_filter'), /필터/)
  assert.match(adminContentErrorLabel('plan_required'), /엔터프라이즈/)
  assert.match(adminContentErrorLabel('forbidden'), /소유자/)
  assert.match(adminContentErrorLabel(undefined), /찾지 못했습니다/)
})

test('② 어디에 걸렸나 · 위치 · 공유 · 빈 결과', () => {
  assert.equal(matchedLabel({ title: true, body: false }), '제목에서')
  assert.equal(matchedLabel({ title: false, body: true }), '본문에서')
  assert.equal(matchedLabel({ title: true, body: true }), '제목 · 본문에서')
  assert.equal(matchedLabel({ title: false, body: false }), '')
  assert.equal(locationLabel([]), '최상위')
  assert.equal(locationLabel([{ id: 'a', title: '회사' }, { id: 'b', title: ' ' }]), '회사 / 제목 없음')
  assert.equal(sharesLabel({ directShares: 2, inheritedShares: 1 }), '직접 2 · 상속 1')
  assert.equal(emptyAdminContentLabel(0, false), '찾을 페이지가 없습니다.')
  assert.equal(emptyAdminContentLabel(1, false), '조건에 맞는 페이지가 없습니다.')
  assert.equal(emptyAdminContentLabel(0, true), '조건에 맞는 페이지가 없습니다.')
})

test('③ 더 보기 — 겹친 줄은 한 번만', () => {
  const joined = appendAdminItems([item('a'), item('b')], [item('b'), item('c')])
  assert.deepEqual(joined.map((i) => i.pageId), ['a', 'b', 'c'])
})

test('④ 동작(CS-3) — 확인 문구는 대상 이름 · 되돌릴 수 없다는 말 · 게시 루트 제목을 말한다', () => {
  const own = { ...item('p'), title: '재무', publishRootId: 'p', publishRootTitle: '재무' }
  const below = { ...item('c'), title: '예산', publishRootId: 'r', publishRootTitle: '회사' }
  assert.match(unpublishConfirmLabel(own), /"재무"/)
  assert.match(unpublishConfirmLabel(own), /되돌릴 수 없고/)
  assert.match(unpublishConfirmLabel(below), /상위 페이지 "회사"/)
  assert.match(purgeConfirmLabel(own), /영구 삭제/)
  assert.match(purgeConfirmLabel(own), /되살릴 수 없습니다/)
  assert.match(revokeConfirmLabel(own, { principalType: 'user', name: '손님', email: 'g@x.com' }), /손님 \(g@x\.com\)/)
  assert.equal(principalLabel({ principalType: 'workspace_everyone', name: null, email: null }), '워크스페이스 모두')
  assert.equal(principalLabel({ principalType: 'group', name: '디자인', email: null }), '그룹 디자인')
})

test('⑤ 동작 오류 말 · 줄 바꾸기 · 줄 빼기', () => {
  for (const code of ['not_found', 'not_published', 'not_in_trash', 'not_a_trash_root', 'not_direct', 'would_orphan', 'forbidden']) {
    assert.notEqual(adminActionErrorLabel(code), adminActionErrorLabel('unknown'), code)
  }
  const a = item('a')
  const b = item('b')
  const changed = { ...a, audience: 'public' as const }
  assert.deepEqual(replaceAdminItem([a, b], changed).map((i) => i.audience), ['public', 'private'])
  assert.deepEqual(removeAdminItem([a, b], 'a').map((i) => i.pageId), ['b'])
})
