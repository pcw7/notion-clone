/**
 * 트리 신호로 머리 경로를 새로 받는다 (ST-5 · F-07-16) — 한 번에 하나 · 겹치면 한 번 더 · 같으면 알리지 않는다
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { BreadcrumbTrail } from '../block/breadcrumb.ts'
import { createTrailRefresher, trailUrlOf } from './page-trail-refresh.ts'

const W = '11111111-1111-4111-8111-111111111111'
const P = '22222222-2222-4222-8222-222222222222'

const trailOf = (label: string): BreadcrumbTrail => [
  { kind: 'workspace', id: W, label: '워크스페이스', icon: null, href: `/w/${W}` },
  { kind: 'current', id: P, label, icon: null, href: null },
]

function fakeFetch(answers: Array<{ status: number; body?: unknown } | 'throw'>, asked: string[]): typeof fetch {
  let i = 0
  return (async (url: string) => {
    asked.push(url)
    const a = answers[Math.min(i, answers.length - 1)]!
    i += 1
    if (a === 'throw') throw new Error('network')
    return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body }
  }) as unknown as typeof fetch
}

test('다른 경로를 받으면 알린다 · 주소는 그 페이지의 /trail', async () => {
  const asked: string[] = []
  const got: BreadcrumbTrail[] = []
  const r = createTrailRefresher({
    target: { kind: 'page', workspaceId: W, pageId: P },
    current: () => trailOf('옛 이름'),
    publish: (t) => got.push(t),
    fetchImpl: fakeFetch([{ status: 200, body: { trail: trailOf('새 이름') } }], asked),
  })
  await r.run()
  assert.deepEqual(asked, [`/api/workspaces/${W}/pages/${P}/trail`])
  assert.equal(got.length, 1)
  assert.equal(got[0]![1]!.label, '새 이름')
})

test('화면마다 주소를 고른다 — 페이지 · 데이터베이스 · 템플릿', () => {
  assert.equal(trailUrlOf({ kind: 'page', workspaceId: W, pageId: P }), `/api/workspaces/${W}/pages/${P}/trail`)
  assert.equal(trailUrlOf({ kind: 'database', workspaceId: W, databaseId: P }), `/api/workspaces/${W}/databases/${P}/trail`)
  assert.equal(
    trailUrlOf({ kind: 'template', workspaceId: W, databaseId: P, templateId: W }),
    `/api/workspaces/${W}/databases/${P}/trail?template=${W}`,
  )
})

test('데이터베이스 · 템플릿 화면도 같은 규칙 — 다르면 알리고 그 주소를 묻는다', async () => {
  const asked: string[] = []
  const got: BreadcrumbTrail[] = []
  const r = createTrailRefresher({
    target: { kind: 'template', workspaceId: W, databaseId: P, templateId: W },
    current: () => trailOf('옛 이름'),
    publish: (t) => got.push(t),
    fetchImpl: fakeFetch([{ status: 200, body: { trail: trailOf('새 이름') } }], asked),
  })
  await r.run()
  assert.deepEqual(asked, [`/api/workspaces/${W}/databases/${P}/trail?template=${W}`])
  assert.equal(got.length, 1)
})

test('sameTrail 이면 알리지 않는다', async () => {
  const got: BreadcrumbTrail[] = []
  const r = createTrailRefresher({
    target: { kind: 'page', workspaceId: W, pageId: P },
    current: () => trailOf('같은 이름'),
    publish: (t) => got.push(t),
    fetchImpl: fakeFetch([{ status: 200, body: { trail: trailOf('같은 이름') } }], []),
  })
  await r.run()
  assert.equal(got.length, 0)
})

test('401 · 403 · 404 · 오류 · 모양이 아닌 답이면 아무것도 바꾸지 않는다', async () => {
  for (const answer of [{ status: 401 }, { status: 403 }, { status: 404 }, 'throw', { status: 200, body: { trail: 'x' } }, { status: 200, body: {} }] as const) {
    const got: BreadcrumbTrail[] = []
    const r = createTrailRefresher({
      target: { kind: 'page', workspaceId: W, pageId: P },
      current: () => trailOf('옛'),
      publish: (t) => got.push(t),
      fetchImpl: fakeFetch([answer], []),
    })
    await r.run()
    assert.equal(got.length, 0, JSON.stringify(answer))
  }
})

test('한 번에 하나 — 묻는 동안 여러 번 와도 끝난 뒤 한 번만 더 묻는다', async () => {
  const asked: string[] = []
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const fetchImpl = (async (url: string) => {
    asked.push(url)
    calls += 1
    if (calls === 1) await gate
    return { ok: true, status: 200, json: async () => ({ trail: trailOf('이름') }) }
  }) as unknown as typeof fetch
  const r = createTrailRefresher({ target: { kind: 'page', workspaceId: W, pageId: P }, current: () => trailOf('이름'), publish: () => {}, fetchImpl })
  const first = r.run()
  const second = r.run()
  const third = r.run()
  assert.equal(asked.length, 1, '묻는 동안 새로 묻지 않는다')
  release()
  await Promise.all([first, second, third])
  assert.equal(asked.length, 2, '겹친 신호는 끝난 뒤 한 번')
  await r.run()
  assert.equal(asked.length, 3, '끝난 뒤에는 다시 묻는다')
})
