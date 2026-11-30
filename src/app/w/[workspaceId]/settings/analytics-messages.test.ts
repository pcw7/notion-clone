/**
 * 워크스페이스 분석 · 멤버 탭의 순수 부분 — 기간 · 정렬 · 가장 활발한 편집자 · 글 (61번 트랙 조회 분석 VA-3 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] ④ ⑤
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { analyticsOptionsOf } from '../../../../lib/analytics/page-view.ts'
import { WORKSPACE_ANALYTICS_DEFAULT_DAYS, type MemberActivity } from '../../../../lib/analytics/workspace-analytics.ts'
import {
  activeReadout,
  ariaSort,
  DEFAULT_MEMBER_SORT,
  lastActiveLabel,
  MEMBER_DEFAULT_DAYS,
  MEMBER_RANGE_CHOICES,
  membersUrl,
  nextSort,
  rangeLabel,
  sortMembers,
  topEditors,
} from './analytics-messages.ts'

const member = (name: string, views: number, edits: number, lastActiveAt: string | null): MemberActivity => ({
  userId: `id-${name}`,
  name,
  email: null,
  avatarUrl: null,
  role: 'member',
  views,
  edits,
  lastActiveAt,
  viewHistoryOff: false,
})
// 서버가 준 차례(조회 → 편집 → 마지막 활동 → 이름)
const SERVER = [
  member('가', 9, 1, '2026-11-30T01:00:00.000Z'),
  member('나', 4, 7, '2026-11-29T01:00:00.000Z'),
  member('다', 4, 0, '2026-11-30T05:00:00.000Z'),
  member('라', 0, 7, '2026-10-01T00:00:00.000Z'),
  member('마', 0, 0, null),
]
const names = (list: readonly MemberActivity[]) => list.map((m) => m.name).join('')

test('★ 기간 — 30 · 90일 · 1년 · 처음은 서버의 기본(90일)과 같다 · 셋 다 서버가 받는다', () => {
  assert.deepEqual(MEMBER_RANGE_CHOICES.map((c) => c.days), [30, 90, 365])
  assert.equal(MEMBER_DEFAULT_DAYS, WORKSPACE_ANALYTICS_DEFAULT_DAYS, '화면과 API 가 같은 기본 기간을 본다')
  for (const { days } of MEMBER_RANGE_CHOICES) assert.deepEqual(analyticsOptionsOf({ days: String(days), tz: 'Asia/Seoul' }), { days, timeZone: 'Asia/Seoul' })
  assert.deepEqual(analyticsOptionsOf({}, WORKSPACE_ANALYTICS_DEFAULT_DAYS), { days: 90, timeZone: 'UTC' }, '날을 주지 않으면 90일')
  assert.equal(rangeLabel(365), '1년')
  assert.equal(rangeLabel(14), '14일')
})

test('★ 정렬 — 처음은 서버의 차례 그대로(= CSV) · 같으면 서버의 차례 · 활동이 없는 사람은 방향과 상관없이 맨 뒤', () => {
  assert.equal(names(sortMembers(SERVER, DEFAULT_MEMBER_SORT)), '가나다라마', '처음 정렬은 서버의 차례')
  assert.equal(names(sortMembers(SERVER, { key: 'views', dir: 'asc' })), '라마나다가', '같은 수는 서버의 차례')
  assert.equal(names(sortMembers(SERVER, { key: 'edits', dir: 'desc' })), '나라가다마')
  assert.equal(names(sortMembers(SERVER, { key: 'lastActive', dir: 'desc' })), '다가나라마')
  assert.equal(names(sortMembers(SERVER, { key: 'lastActive', dir: 'asc' })), '라나가다마', '활동이 없으면 오름차순에서도 맨 뒤')
})

test('★ 머리를 누르면 — 같은 칸은 뒤집고 다른 칸은 많은 것부터 · aria-sort 는 고른 칸만', () => {
  assert.deepEqual(nextSort(DEFAULT_MEMBER_SORT, 'views'), { key: 'views', dir: 'asc' })
  assert.deepEqual(nextSort({ key: 'views', dir: 'asc' }, 'views'), { key: 'views', dir: 'desc' })
  assert.deepEqual(nextSort({ key: 'views', dir: 'asc' }, 'edits'), { key: 'edits', dir: 'desc' })
  assert.equal(ariaSort(DEFAULT_MEMBER_SORT, 'views'), 'descending')
  assert.equal(ariaSort({ key: 'edits', dir: 'asc' }, 'edits'), 'ascending')
  assert.equal(ariaSort(DEFAULT_MEMBER_SORT, 'lastActive'), 'none')
})

test('★ 가장 활발한 편집자 — 편집이 많은 차례 · 없는 사람은 빠진다 · 다섯까지', () => {
  assert.equal(names(topEditors(SERVER)), '나라가')
  assert.equal(names(topEditors(SERVER, 2)), '나라')
  const many = Array.from({ length: 8 }, (_, i) => member(String(i), 0, 8 - i, null))
  assert.equal(topEditors(many).length, 5)
})

test('글 — 고른 날 · 마지막 활동 · 읽기 주소', () => {
  assert.equal(activeReadout({ day: '2026-11-30', active: 3 }, '2026-11-30'), '오늘 · 활동한 멤버 3명')
  assert.equal(activeReadout({ day: '2026-11-03', active: 0 }, '2026-11-30'), '11월 3일 · 활동한 멤버 0명')
  assert.equal(lastActiveLabel(null), '—')
  assert.match(lastActiveLabel('2026-11-30T03:00:00.000Z', new Date('2026-11-30T05:00:00.000Z'), 'UTC'), /^오늘 /)
  assert.equal(membersUrl('w1', 90, 'Asia/Seoul'), '/api/workspaces/w1/analytics/members?days=90&tz=Asia%2FSeoul')
  assert.equal(membersUrl('w1', 30, 'UTC', true), '/api/workspaces/w1/analytics/members/csv?days=30&tz=UTC')
})
