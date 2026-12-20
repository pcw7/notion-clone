/**
 * 트리 신호로 열린 편집기가 이름 맵만 새로 받는다 (ST-4 · F-07-16) — 가짜 fetch 로 묻는 것 · 합치는 것을 본다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { RefLabelMaps } from './ref-labels.ts'
import { refreshTreeLabels } from './tree-labels-refresh.ts'

const PAGE = '11111111-1111-4111-8111-111111111111'
const CHILD = '22222222-2222-4222-8222-222222222222'
const TARGET = '33333333-3333-4333-8333-333333333333'

function maps(): RefLabelMaps {
  return {
    titles: new Map([[CHILD, '옛 하위']]),
    users: new Map(),
    groups: new Map(),
    pages: new Map([[TARGET, '옛 대상']]),
    emoji: new Map(),
    icons: new Map(),
    verified: new Set(),
    databases: new Set(),
    inline: new Map(),
  }
}

function fakeFetch(bodies: Record<string, unknown>, asked: string[] = []): typeof fetch {
  return (async (url: string) => {
    asked.push(url)
    for (const [needle, body] of Object.entries(bodies)) {
      if (url.includes(needle)) return new Response(JSON.stringify(body), { status: 200 })
    }
    return new Response('{}', { status: 404 })
  }) as unknown as typeof fetch
}

test('하위 페이지 참조와 페이지 멘션의 새 이름 · 아이콘을 합친다', async () => {
  const m = maps()
  const asked: string[] = []
  const changed = await refreshTreeLabels(
    { workspaceId: 'w', pageId: PAGE, maps: m },
    fakeFetch(
      {
        'page-ref-titles': { pageRefTitles: { [CHILD]: '새 하위' }, pageIcons: { [CHILD]: { type: 'emoji', emoji: '🔥' } } },
        'mention-labels': { pages: { [TARGET]: '새 대상' }, databases: { [TARGET]: true } },
      },
      asked,
    ),
  )
  assert.equal(changed, true)
  assert.equal(m.titles.get(CHILD), '새 하위')
  assert.deepEqual(m.icons.get(CHILD), { type: 'emoji', emoji: '🔥' })
  assert.equal(m.pages.get(TARGET), '새 대상')
  assert.equal(m.databases.has(TARGET), true)
  assert.equal(asked.some((u) => u.includes(`/pages/${PAGE}/page-ref-titles`)), true)
  assert.equal(asked.some((u) => u.includes(`mention-labels?pages=${TARGET}`)), true)
})

test('같은 값이면 바뀐 것이 없다(노드 뷰를 다시 그리지 않는다)', async () => {
  const m = maps()
  const changed = await refreshTreeLabels(
    { workspaceId: 'w', pageId: PAGE, maps: m },
    fakeFetch({ 'page-ref-titles': { pageRefTitles: { [CHILD]: '옛 하위' }, pageIcons: {} }, 'mention-labels': { pages: { [TARGET]: '옛 대상' } } }),
  )
  assert.equal(changed, false)
})

test('서버가 말하지 않은 id 는 건드리지 않는다', async () => {
  const m = maps()
  const other = '44444444-4444-4444-8444-444444444444'
  m.titles.set(other, '편집 중 새로 단 참조')
  await refreshTreeLabels({ workspaceId: 'w', pageId: PAGE, maps: m }, fakeFetch({ 'page-ref-titles': { pageRefTitles: { [CHILD]: '새 하위' }, pageIcons: {} } }))
  assert.equal(m.titles.get(other), '편집 중 새로 단 참조')
})

test('볼 수 없게 된 것은 서버가 주는 모양(null) 그대로 받는다', async () => {
  const m = maps()
  const changed = await refreshTreeLabels({ workspaceId: 'w', pageId: PAGE, maps: m }, fakeFetch({ 'mention-labels': { pages: { [TARGET]: null } } }))
  assert.equal(changed, true)
  assert.equal(m.pages.get(TARGET), null)
})

test('참조가 없으면 아무것도 묻지 않는다', async () => {
  const m = maps()
  m.titles.clear()
  m.pages.clear()
  const asked: string[] = []
  assert.equal(await refreshTreeLabels({ workspaceId: 'w', pageId: PAGE, maps: m }, fakeFetch({}, asked)), false)
  assert.deepEqual(asked, [])
})

test('요청이 실패하면 맵을 그대로 두고 false', async () => {
  const m = maps()
  const failing = (async () => {
    throw new Error('offline')
  }) as unknown as typeof fetch
  assert.equal(await refreshTreeLabels({ workspaceId: 'w', pageId: PAGE, maps: m }, failing), false)
  assert.equal(m.titles.get(CHILD), '옛 하위')
})
