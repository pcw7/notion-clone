/**
 * 관리자 콘텐츠 검색 — 순수한 부분 (74번 트랙 CS-1 · F-07-15)
 *
 * ① 공개 범위 사다리 네 칸 · 상속된 항목 · 만든 사람 자신은 세지 않는다
 * ② 필터 다듬기 — 틀린 값은 거부(조용히 버리지 않는다)
 * ③ CSV — 수식 막기 · 머리 · 시각
 * ④ ★ 허가는 리터럴로 못 만든다(타입) · 일반 검색 경로는 이 파일을 import 하지 않는다(소스 훑기)
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import type { AdminContentGrant } from './admin-content.ts'
import {
  ADMIN_CONTENT_CSV_HEADER,
  NO_ADMIN_CONTENT_FILTERS,
  adminContentCsv,
  audienceOf,
  audienceOfEntries,
  normalizeAdminContentFilters,
  type AdminContentItem,
  type ShareEntry,
} from './admin-content-model.ts'

const USER = '3f1c8a52-0000-4000-8000-000000000001'

const entry = (principalType: ShareEntry['principalType'], memberRole: string | null = null, isCreator = false): ShareEntry => ({
  principalType,
  memberRole,
  isCreator,
})

test('① 사다리 네 칸 — 웹 공개 > 외부 > 안 > 비공개', () => {
  assert.equal(audienceOf({ published: true, external: true, internal: true }), 'public')
  assert.equal(audienceOf({ published: false, external: true, internal: true }), 'external')
  assert.equal(audienceOf({ published: false, external: false, internal: true }), 'internal')
  assert.equal(audienceOf({ published: false, external: false, internal: false }), 'private')
})

test('① 항목에서 — 게스트는 외부 · 멤버 · 그룹 · 팀스페이스 · 모두는 안 · 만든 사람 자신은 세지 않는다', () => {
  assert.equal(audienceOfEntries([], false), 'private')
  assert.equal(audienceOfEntries([entry('user', 'owner', true)], false), 'private', '만든 사람 자신뿐이면 혼자')
  assert.equal(audienceOfEntries([entry('user', 'member')], false), 'internal')
  assert.equal(audienceOfEntries([entry('user', 'restricted_member')], false), 'internal')
  assert.equal(audienceOfEntries([entry('group')], false), 'internal')
  assert.equal(audienceOfEntries([entry('teamspace')], false), 'internal')
  assert.equal(audienceOfEntries([entry('workspace_everyone')], false), 'internal')
  assert.equal(audienceOfEntries([entry('user', 'guest')], false), 'external')
  assert.equal(audienceOfEntries([entry('user', null)], false), 'external', '멤버가 아닌 사람도 밖이다')
  assert.equal(audienceOfEntries([entry('workspace_everyone'), entry('user', 'guest')], false), 'external', '더 넓은 쪽')
  assert.equal(audienceOfEntries([entry('user', 'guest')], true), 'public', '게시가 가장 넓다')
})

test('② 필터 — 비면 거르지 않는다 · 다듬는다 · 틀린 값은 거부', () => {
  assert.deepEqual(normalizeAdminContentFilters(undefined), NO_ADMIN_CONTENT_FILTERS)
  assert.deepEqual(normalizeAdminContentFilters({}), NO_ADMIN_CONTENT_FILTERS)
  const f = normalizeAdminContentFilters({
    createdFrom: '2026-01-01',
    createdTo: '2026-12-31T00:00:00Z',
    createdBy: USER.toUpperCase(),
    audiences: ['public', 'public', 'private'],
    statuses: ['trashed'],
  })
  assert.ok(f !== null)
  assert.equal(f.createdFrom, '2026-01-01', '날은 날로 둔다 — 시간대는 질의가 정한다(LR-1)')
  assert.equal(f.createdTo, '2026-12-31T00:00:00.000Z', '시각은 UTC ISO 로')
  assert.equal(f.createdBy, USER)
  assert.deepEqual(f.audiences, ['public', 'private'])
  assert.deepEqual(f.statuses, ['trashed'])

  assert.equal(normalizeAdminContentFilters('x'), null)
  assert.equal(normalizeAdminContentFilters({ audiences: ['everyone'] }), null)
  assert.equal(normalizeAdminContentFilters({ audiences: 'public' }), null)
  assert.equal(normalizeAdminContentFilters({ statuses: ['purged'] }), null)
  assert.equal(normalizeAdminContentFilters({ createdBy: 'not-a-uuid' }), null)
  assert.equal(normalizeAdminContentFilters({ createdFrom: 'not-a-date' }), null)
  assert.equal(normalizeAdminContentFilters({ createdFrom: '2026-12-01', createdTo: '2026-01-01' }), null, '거꾸로 된 기간')
})

const item = (over: Partial<AdminContentItem> = {}): AdminContentItem => ({
  pageId: 'p1',
  title: '분기 보고',
  location: [{ id: 'a', title: '회사' }, { id: 'b', title: '재무' }],
  status: 'live',
  createdBy: { userId: 'u1', name: '김대표' },
  createdAt: '2026-10-01T00:00:00.000Z',
  lastEditedBy: null,
  lastEditedAt: null,
  audience: 'internal',
  directShares: 1,
  inheritedShares: 2,
  publishRootId: null,
  publishRootTitle: null,
  matched: { title: true, body: false },
  ...over,
})

test('③ CSV — 머리 · 한 줄 모양 · 수식 막기(제목 · 이름 · 위치)', () => {
  const csv = adminContentCsv([item(), item({ pageId: 'p2', title: '=HYPERLINK("http://x","y")', createdBy: { userId: 'u', name: '+SUM(A1)' }, location: [{ id: 'a', title: '@루트' }] })])
  const lines = csv.replace(/^﻿/, '').split('\r\n')
  assert.equal(lines[0], ADMIN_CONTENT_CSV_HEADER.join(','))
  assert.equal(lines[1], 'p1,분기 보고,회사 / 재무,살아 있음,김대표,2026-10-01T00:00:00.000Z,,,워크스페이스 안,1,2')
  assert.ok(lines[2]!.includes(`"'=HYPERLINK(""http://x"",""y"")"`), lines[2])
  assert.ok(lines[2]!.includes(`'+SUM(A1)`), lines[2])
  assert.ok(lines[2]!.includes(`'@루트`), lines[2])
  assert.equal(lines.length, 4, '머리 + 두 줄 + 끝 줄바꿈')
})

test('③ CSV — 비면 머리 줄만', () => {
  assert.equal(adminContentCsv([]).replace(/^﻿/, ''), `${ADMIN_CONTENT_CSV_HEADER.join(',')}\r\n`)
})

test('④ ★ 허가는 리터럴로 만들 수 없다(타입) — 브랜드가 막는다', () => {
  // @ts-expect-error 브랜드 칸이 없는 리터럴은 AdminContentGrant 가 아니다 — openAdminContentGrant 만 발급한다
  const forged: AdminContentGrant = { workspaceId: 'w', ownerUserId: 'u', sessionId: null }
  assert.equal(forged.workspaceId, 'w')
})

function* sourceFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) yield* sourceFiles(path)
    else if (/\.(ts|tsx|mjs)$/.test(name)) yield path
  }
}

test('④ ★ 일반 검색 경로는 관리자 콘텐츠 검색을 import 하지 않는다 — 허용된 곳은 이 조각의 파일 · 라우트뿐', () => {
  const root = join(process.cwd(), 'src')
  // 화면(CS-2) — 설정 절을 세우는 `panels.ts`(허가 판정 `canOpenAdminContent`만) · 화면 파일(`admin-content-*` — 순수한 모델의 라벨 · 타입뿐 · 우회 질의는 부르지 않는다)
  const allowed = (rel: string): boolean =>
    rel.startsWith(`lib${sep}search${sep}admin-content`) ||
    rel.startsWith(join('app', 'api', 'workspaces', '[workspaceId]', 'admin', 'content-search') + sep) ||
    rel === join('lib', 'settings', 'panels.ts') ||
    // 관리 역할(AR-1)의 시험 — 받은 권한이 허가 발급(`openAdminContentGrant`)에 닿는지 확인한다(우회 질의는 부르지 않는다)
    rel === join('lib', 'workspace', 'admin-role.db.test.ts') ||
    rel.startsWith(join('app', 'w', '[workspaceId]', 'settings', 'admin-content'))
  const offenders: string[] = []
  for (const file of sourceFiles(root)) {
    const rel = relative(root, file)
    if (allowed(rel)) continue
    if (/(?:from|import)\s*\(?\s*['"][^'"]*admin-content(?:-model|-actions)?(?:\.ts)?['"]/.test(readFileSync(file, 'utf8'))) offenders.push(rel)
  }
  assert.deepEqual(offenders, [], `관리자 콘텐츠 검색을 가져오는 곳이 더 있다 — 허가 없이 우회가 새는 길이 된다: ${offenders.join(', ')}`)
})
