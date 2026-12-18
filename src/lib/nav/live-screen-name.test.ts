/**
 * 경로에서 지금 화면의 이름 · 아이콘 — ST-7 (F-07-16)
 *
 *   ① 페이지 · 데이터베이스는 마지막 칸(current) · 템플릿은 database 칸
 *   ② 빈 이름은 '' (서버의 contentTitle('') 과 같은 "제목 없음"이 되게)
 *   ③ 아이콘 없음 → null · 칸이 없으면 null
 */
import assert from 'node:assert/strict'
import test from 'node:test'

import { breadcrumbTrail, databaseTrail, templateTrail } from '../block/breadcrumb.ts'
import { contentTitle, templateTitle } from './screen-title.ts'
import { liveScreenOf } from './live-screen-name.ts'

const WS = '9c0b1c1e-0a4a-4a4e-8b0a-0a4a4a4e8b0a'
const fire = { type: 'emoji', emoji: '🔥' } as const

test('페이지 — 마지막 칸의 이름 · 아이콘', () => {
  const trail = breadcrumbTrail({
    workspaceId: WS,
    teamspace: null,
    ancestors: [{ id: 'a', plainTitle: '윗글', icon: null }],
    page: { id: 'p', plainTitle: '지금 글', icon: fire },
  })
  assert.deepEqual(liveScreenOf('page', trail), { name: '지금 글', icon: fire })
})

test('데이터베이스 — 마지막 칸 · 윗 페이지 이름이 섞이지 않는다', () => {
  const trail = databaseTrail({
    workspaceId: WS,
    ancestors: [{ id: 'h', plainTitle: '놓인 글', icon: null }],
    database: { id: 'd', name: '표', icon: null },
  })
  assert.deepEqual(liveScreenOf('database', trail), { name: '표', icon: null })
})

test('템플릿 — database 칸(current 의 "템플릿" 이 아니다)', () => {
  const trail = templateTrail({ workspaceId: WS, database: { id: 'd', name: '틀표', icon: fire }, templateId: 't' })
  assert.deepEqual(liveScreenOf('template', trail), { name: '틀표', icon: fire })
})

test('빈 이름 — 서버 렌더와 같은 제목이 된다', () => {
  const page = breadcrumbTrail({ workspaceId: WS, teamspace: null, ancestors: [], page: { id: 'p', plainTitle: '', icon: null } })
  const db = databaseTrail({ workspaceId: WS, ancestors: [], database: { id: 'd', name: '', icon: null } })
  const tpl = templateTrail({ workspaceId: WS, database: { id: 'd', name: '', icon: null }, templateId: 't' })
  assert.equal(liveScreenOf('page', page)?.name, '')
  assert.equal(liveScreenOf('database', db)?.name, '')
  assert.equal(liveScreenOf('template', tpl)?.name, '')
  assert.equal(contentTitle(liveScreenOf('page', page)!.name), contentTitle(''))
  assert.equal(templateTitle(liveScreenOf('template', tpl)!.name), templateTitle(''))
})

test('칸이 없으면 null', () => {
  assert.equal(liveScreenOf('page', []), null)
  assert.equal(liveScreenOf('template', []), null)
})
