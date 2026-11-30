/**
 * 워크스페이스 분석 · 콘텐츠 탭의 순수 부분 — 주소 · 쪽 잇기 · 글 · CSV (61번 트랙 조회 분석 VA-4 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4]
 *
 * 화면이 만든 주소를 서버의 조건 읽기(`contentListOptionsOf`)가 같은 조건으로 읽는지를 묶는다 — 둘이 어긋나면 화면이 고른 필터가 400 이거나
 * 말없이 빠진다.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { CONTENT_CSV_HEADER, contentCsv, contentCsvFilename } from '../../../../lib/analytics/content-csv.ts'
import { WORKSPACE_ANALYTICS_DEFAULT_DAYS } from '../../../../lib/analytics/workspace-analytics.ts'
import {
  CONTENT_ME as SERVER_ME,
  CONTENT_PAGE_SIZE,
  CONTENT_SORT_KEYS,
  contentListOptionsOf,
  DEFAULT_CONTENT_LIST,
  type ContentPage,
} from '../../../../lib/analytics/workspace-content.ts'
import { MEMBER_DEFAULT_DAYS } from './analytics-messages.ts'
import {
  activeContentFilters,
  appendContentPages,
  CONTENT_ME,
  CONTENT_PAGE,
  CONTENT_SORT_KEYS_SHOWN,
  contentCountLabel,
  contentTitle,
  contentUrl,
  DEFAULT_CONTENT_SORT,
  emptyContentLabel,
  orderedCreatedRange,
  type ContentConditions,
} from './content-messages.ts'

const WS = '11111111-1111-4111-8111-111111111111'
const BOB = '22222222-2222-4222-8222-222222222222'
const TEAM = '33333333-3333-4333-8333-333333333333'
const BASE: ContentConditions = {
  days: 90,
  timeZone: 'Asia/Seoul',
  query: '',
  createdFrom: '',
  createdTo: '',
  createdBy: null,
  teamspace: null,
  sort: DEFAULT_CONTENT_SORT,
}
const paramsOf = (url: string) => new URL(url, 'http://localhost').searchParams

test('화면의 값이 서버와 같다 — 쪽 크기 · "나" · 정렬 칸 · 처음 정렬 · 기본 기간', () => {
  assert.equal(CONTENT_PAGE, CONTENT_PAGE_SIZE)
  assert.equal(CONTENT_ME, SERVER_ME)
  assert.deepEqual([...CONTENT_SORT_KEYS_SHOWN], [...CONTENT_SORT_KEYS])
  assert.deepEqual(DEFAULT_CONTENT_SORT, { key: DEFAULT_CONTENT_LIST.sort, dir: DEFAULT_CONTENT_LIST.dir })
  assert.equal(MEMBER_DEFAULT_DAYS, WORKSPACE_ANALYTICS_DEFAULT_DAYS, '콘텐츠 탭도 멤버 탭과 같은 90일에서 시작한다')
})

test('주소 — 빈 조건은 싣지 않고 · 서버가 같은 조건으로 읽는다(왕복)', () => {
  const plain = contentUrl(WS, BASE, { offset: 0, limit: CONTENT_PAGE })
  assert.equal(plain, `/api/workspaces/${WS}/analytics/content?days=90&tz=Asia%2FSeoul&sort=views&dir=desc&offset=0&limit=50`)
  assert.deepEqual(contentListOptionsOf(paramsOf(plain)), DEFAULT_CONTENT_LIST)

  const full: ContentConditions = {
    ...BASE,
    query: '  3분기   보고 ',
    createdFrom: '2026-03-01',
    createdTo: '2026-01-01', // 거꾸로 — 화면이 바꿔 묻는다
    createdBy: BOB,
    teamspace: TEAM,
    sort: { key: 'lastEdited', dir: 'asc' },
  }
  const url = contentUrl(WS, full, { offset: 50, limit: 50 })
  assert.deepEqual(contentListOptionsOf(paramsOf(url)), {
    query: '3분기 보고',
    createdFrom: '2026-01-01',
    createdTo: '2026-03-01',
    createdBy: BOB,
    teamspace: TEAM,
    sort: 'lastEdited',
    dir: 'asc',
    offset: 50,
    limit: 50,
  })
  assert.equal(contentListOptionsOf(paramsOf(contentUrl(WS, { ...BASE, createdBy: CONTENT_ME }, { offset: 0, limit: 50 })))?.createdBy, SERVER_ME)

  // CSV — 같은 조건 · 쪽은 없다
  const csv = contentUrl(WS, full, 'csv')
  assert.ok(csv.startsWith(`/api/workspaces/${WS}/analytics/content/csv?`))
  assert.equal(paramsOf(csv).get('offset'), null)
  assert.equal(paramsOf(csv).get('limit'), null)
  assert.equal(paramsOf(csv).get('q'), '3분기 보고')
})

test('만든 때 — 거꾸로면 바꾼다 · 한쪽만이면 그대로', () => {
  assert.deepEqual(orderedCreatedRange('2026-05-01', '2026-04-01'), { createdFrom: '2026-04-01', createdTo: '2026-05-01' })
  assert.deepEqual(orderedCreatedRange('2026-05-01', ''), { createdFrom: '2026-05-01', createdTo: '' })
  assert.deepEqual(orderedCreatedRange('', '2026-04-01'), { createdFrom: '', createdTo: '2026-04-01' })
})

test('고른 필터의 수 · 빈 목록의 말 · 수의 머리 · 제목 없음', () => {
  const none = { query: ' ', createdFrom: '', createdTo: '', createdBy: null, teamspace: null }
  assert.equal(activeContentFilters(none), 0)
  assert.equal(activeContentFilters({ ...none, query: '보고', createdTo: '2026-01-01', createdBy: BOB, teamspace: TEAM }), 4)
  assert.equal(activeContentFilters({ ...none, createdFrom: '2026-01-01', createdTo: '2026-02-01' }), 1, '만든 때는 하나')
  assert.equal(emptyContentLabel(0), '이 기간에 볼 수 있는 페이지가 없습니다.')
  assert.equal(emptyContentLabel(2), '조건에 맞는 페이지가 없습니다.')
  assert.equal(contentCountLabel(120, 50), '페이지 120개 중 50개')
  assert.equal(contentCountLabel(3, 3), '페이지 3개')
  assert.equal(contentTitle('  '), '제목 없음')
  assert.equal(contentTitle('회의록'), '회의록')
})

const page = (pageId: string, title = pageId): ContentPage => ({
  pageId,
  title,
  icon: null,
  row: false,
  views: 1,
  viewers: 1,
  lastEdited: { at: '2026-11-30T00:00:00.000Z', by: { userId: BOB, name: '밥, 편집자', avatarUrl: null } },
  created: { at: '2026-11-01T00:00:00.000Z', by: null },
  teamspace: null,
})

test('"더 보기" 로 이은 쪽 — 다시 온 줄은 한 번만 · 차례는 그대로', () => {
  assert.deepEqual(appendContentPages([page('a'), page('b')], [page('b'), page('c')]).map((p) => p.pageId), ['a', 'b', 'c'])
})

test('CSV — 머리 · 칸 · 쉼표 · 따옴표 · 수식 막기 · 파일 이름', () => {
  const csv = contentCsv([page('p1', '=1+2'), page('p2', '보고서, "최종"')])
  const lines = csv.slice(1).split('\r\n')
  assert.equal(lines[0], CONTENT_CSV_HEADER.join(','))
  assert.equal(lines[1], `'=1+2,,1,1,2026-11-30T00:00:00.000Z,"밥, 편집자",2026-11-01T00:00:00.000Z,,p1`)
  assert.equal(lines[2], `"보고서, ""최종""",,1,1,2026-11-30T00:00:00.000Z,"밥, 편집자",2026-11-01T00:00:00.000Z,,p2`)
  assert.equal(contentCsvFilename(90), 'content-analytics-90d.csv')
})
