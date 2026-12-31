// 북마크 카드의 메타 캐시(F-4b · 정본 §3.4 [보강 F-4] ⑤) — 주소(해시를 뗀 것)로 기억 · 못 읽은 것은 기억하지 않는다 · 동시 요청은 하나.
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { bookmarkMetaOfResponse, bookmarkMetaSource, bookmarkMetaSourceOf, bookmarkRefreshOfResponse, type BookmarkMeta } from './bookmark-meta.ts'

const meta = (title: string): BookmarkMeta => ({ status: 'ok', title, description: null, imageUrl: null, siteName: null })

describe('bookmarkMetaSource', () => {
  test('★ 해시를 뗀 같은 주소는 한 번만 묻는다 · 동시 요청은 하나 · 주소가 아니면 묻지 않는다', async () => {
    let calls = 0
    const asked: string[] = []
    const source = bookmarkMetaSource(async (url) => {
      calls += 1
      asked.push(url)
      await new Promise((r) => setTimeout(r, 5))
      return meta('제목')
    })
    const [a, b] = await Promise.all([source.get('https://a.test/x#one'), source.get('https://a.test/x#two')])
    assert.deepEqual(a, meta('제목'))
    assert.deepEqual(b, a)
    assert.equal(calls, 1)
    assert.deepEqual(asked, ['https://a.test/x'])
    assert.deepEqual(source.peek('https://a.test/x'), meta('제목'))
    assert.equal(await source.get('javascript:alert(1)'), null)
    assert.equal(calls, 1)
  })

  test('못 읽은 것(null · 예외)은 기억하지 않는다', async () => {
    let calls = 0
    const source = bookmarkMetaSource(async () => {
      calls += 1
      if (calls === 1) return null
      if (calls === 2) throw new Error('끊김')
      return meta('셋째')
    })
    assert.equal(await source.get('https://b.test/'), null)
    assert.equal(await source.get('https://b.test/'), null)
    assert.deepEqual(await source.get('https://b.test/'), meta('셋째'))
  })
})

describe('다시 가져오기(BK-1)', () => {
  test('★ 기억을 바꾸고 시작 · 끝을 알린다 · 동시 요청은 하나 · 메타가 없으면 옛 기억 그대로', async () => {
    let calls = 0
    const source = bookmarkMetaSource(
      async () => meta('옛'),
      async (url) => {
        calls += 1
        await new Promise((r) => setTimeout(r, 5))
        if (calls === 1) return { outcome: 'refreshed', meta: meta(`새 ${url}`) }
        if (calls === 2) return { outcome: 'recent', meta: null }
        throw new Error('끊김')
      },
    )
    await source.get('https://a.test/x')
    const seen: (string | boolean | null)[] = []
    const stop = source.subscribe('https://a.test/x#here', () => seen.push(source.refreshing('https://a.test/x'), source.peek('https://a.test/x')!.title))
    const [a, b] = await Promise.all([source.refresh('https://a.test/x#one'), source.refresh('https://a.test/x')])
    assert.deepEqual([a, b, calls], ['refreshed', 'refreshed', 1])
    assert.deepEqual(seen, [true, '옛', false, '새 https://a.test/x'])
    assert.equal(await source.refresh('https://a.test/x'), 'recent')
    assert.equal(source.peek('https://a.test/x')!.title, '새 https://a.test/x')
    stop()
    seen.length = 0
    assert.equal(await source.refresh('https://a.test/x'), 'failed')
    assert.deepEqual(seen, [], '그만 들은 뒤에는 부르지 않는다')
    assert.equal(source.refreshing('https://a.test/x'), false)
    assert.equal(await source.refresh('javascript:alert(1)'), 'unfetchable')
  })

  test('라우트로 — POST 한 번 · 메타가 왔으면 GET 의 브라우저 캐시를 새로 받는다 · 429', async () => {
    const asked: string[] = []
    let status = 200
    const request = (async (input: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${input} ${init?.cache ?? ''} ${init?.body ?? ''}`.trim())
      return Response.json({ preview: { status: 'ok', title: '새' }, refreshed: true }, { status })
    }) as typeof fetch
    const source = bookmarkMetaSourceOf('w1', request)
    assert.equal(await source.refresh('https://a.test/'), 'refreshed')
    const get = '/api/workspaces/w1/link-preview?url=https%3A%2F%2Fa.test%2F'
    assert.deepEqual(asked, ['POST /api/workspaces/w1/link-preview  {"url":"https://a.test/"}', `GET ${get} reload`])
    status = 429
    assert.equal(await source.refresh('https://a.test/'), 'rate_limited')
    assert.equal(asked.length, 3, '메타가 없으면 다시 읽지 않는다')
  })
})

describe('bookmarkRefreshOfResponse', () => {
  test('라우트의 답 — refreshed · recent · unfetchable · 그 밖은 failed', () => {
    const preview = { status: 'ok', title: '제목' }
    assert.equal(bookmarkRefreshOfResponse(200, { preview, refreshed: true }).outcome, 'refreshed')
    assert.equal(bookmarkRefreshOfResponse(200, { preview: null, refreshed: false, reason: 'recent' }).meta, null)
    assert.equal(bookmarkRefreshOfResponse(200, { preview, refreshed: false, reason: 'unfetchable' }).outcome, 'unfetchable')
    assert.equal(bookmarkRefreshOfResponse(200, { preview, refreshed: false, reason: 'failed' }).meta?.title, '제목')
    assert.deepEqual(bookmarkRefreshOfResponse(401, { preview }), { outcome: 'failed', meta: null })
    assert.equal(bookmarkRefreshOfResponse(429, null).outcome, 'rate_limited')
  })
})

describe('bookmarkMetaOfResponse', () => {
  test('라우트의 답을 읽는다 · 빈 글은 null · ★ 그림은 http(s) 만 · 틀린 모양은 null', () => {
    assert.deepEqual(
      bookmarkMetaOfResponse({ ok: true, preview: { status: 'ok', title: '제목', description: '', imageUrl: 'https://a.test/c.png', siteName: '사이트' } }),
      { status: 'ok', title: '제목', description: null, imageUrl: 'https://a.test/c.png', siteName: '사이트' },
    )
    assert.equal(bookmarkMetaOfResponse({ preview: { status: 'ok', imageUrl: 'javascript:alert(1)' } })?.imageUrl, null)
    assert.equal(bookmarkMetaOfResponse({ preview: { status: 'weird' } }), null)
    assert.equal(bookmarkMetaOfResponse(null), null)
  })
})
