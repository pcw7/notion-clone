// 북마크 메타의 캐시(F-4a · 정본 §3.4 [보강 F-4] ① ② ④) — 살아 있는 캐시 · 음성 캐시 · http 는 건너뜀 · 동시 요청은 하나 · 만료 뒤 다시.
import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import type { HtmlResult } from '../net/outbound.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase } from '../testing/db-fixtures.ts'
import { ensureLinkPreview, normalizePreviewUrl, previewKey, readLinkPreviews, refreshLinkPreview } from './link-preview.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  // 속도 제한(`consume`)이 연 Valkey 연결을 닫는다 — 두면 이 파일의 프로세스가 끝나지 않는다(login-code.db.test 와 같다)
  const { closeValkey } = await import('../valkey.ts')
  await closeValkey().catch(() => {})
  if (!skipReason) {
    // 이 판이 만든 주소의 캐시 줄만 지운다
    const { withTransaction } = await import('../db/tx.ts')
    await withTransaction((tx) => tx.query(`DELETE FROM link_preview WHERE url_hash = ANY($1::text[])`, [made.map((url) => previewKey(normalizePreviewUrl(url) as string))]))
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

let seq = 0
const made: string[] = []
const uniqueUrl = (path: string) => {
  const url = `https://preview-${Date.now()}-${(seq += 1)}.example/${path}`
  made.push(url)
  return url
}
const RATE = { limit: 1000, windowSeconds: 60 }

async function someone() {
  const ws = await createBareWorkspace('메타')
  return joinAs(ws, await createUser('메타 쓰는 사람'), 'owner')
}

const html = (body: string, finalUrl: string): HtmlResult => ({ ok: true, status: 200, finalUrl, html: body, truncated: false })

describe('ensureLinkPreview', () => {
  test('★ 가져와 적고 두 번째는 캐시 — 가져오지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    const url = uniqueUrl('a')
    let calls = 0
    const fetcher = async (u: string) => {
      calls += 1
      return html('<head><meta property="og:title" content="제목"><meta property="og:image" content="/c.png"></head>', u)
    }
    const first = await ensureLinkPreview(me.ctx, url, { fetcher, rate: RATE })
    assert.ok(first.ok)
    assert.equal(first.cached, false)
    assert.deepEqual(first.preview, { status: 'ok', title: '제목', description: null, imageUrl: new URL('/c.png', url).href, siteName: null })
    const second = await ensureLinkPreview(me.ctx, `${url}#section`, { fetcher, rate: RATE })
    assert.ok(second.ok)
    assert.equal(second.cached, true, '해시를 뗀 같은 주소')
    assert.equal(calls, 1)
    const read = await readLinkPreviews([url])
    assert.equal(read.get(normalizePreviewUrl(url) as string)?.title, '제목')
  })

  test('★ 못 가져온 것도 적는다(음성 캐시) · http 는 건너뛰고 막힌 모양은 실패 — 둘 다 가져오지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    let calls = 0
    const failing = async () => {
      calls += 1
      return { ok: false, reason: 'http_error', status: 404, detail: 'HTTP 404' } as HtmlResult
    }
    const url = uniqueUrl('missing')
    const failed = await ensureLinkPreview(me.ctx, url, { fetcher: failing, rate: RATE })
    assert.deepEqual(failed.ok ? failed.preview.status : null, 'failed')
    await ensureLinkPreview(me.ctx, url, { fetcher: failing, rate: RATE })
    assert.equal(calls, 1, '음성 캐시')
    const http = await ensureLinkPreview(me.ctx, `http://plain-${Date.now()}.example/`, { fetcher: failing, rate: RATE })
    assert.deepEqual(http.ok ? http.preview : null, { status: 'skipped', title: null, description: null, imageUrl: null, siteName: null })
    const metadata = await ensureLinkPreview(me.ctx, 'https://169.254.169.254/latest/meta-data/', { fetcher: failing, rate: RATE })
    assert.deepEqual(metadata.ok ? metadata.preview.status : null, 'failed')
    assert.equal(calls, 1, 'http · 막힌 모양은 가져오지 않았다')
  })

  test('주소가 아니면 invalid_url · 속도 제한을 넘으면 rate_limited(캐시하지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    assert.deepEqual(await ensureLinkPreview(me.ctx, 'javascript:alert(1)'), { ok: false, reason: 'invalid_url' })
    const fetcher = async (u: string) => html('<title>t</title>', u)
    const tight = { limit: 1, windowSeconds: 60 }
    const a = await ensureLinkPreview(me.ctx, uniqueUrl('r1'), { fetcher, rate: tight })
    const b = await ensureLinkPreview(me.ctx, uniqueUrl('r2'), { fetcher, rate: tight })
    assert.ok(a.ok)
    // Valkey 가 없으면 fail-open 이라 통과한다 — 그때는 이 단언을 건너뛴다
    if (!b.ok) assert.equal(b.reason, 'rate_limited')
  })

  test('★ 같은 주소의 동시 요청은 하나 · 만료 뒤에는 다시 가져온다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    const url = uniqueUrl('flight')
    let calls = 0
    const slow = async (u: string) => {
      calls += 1
      await new Promise((r) => setTimeout(r, 50))
      return html('<title>느린</title>', u)
    }
    const [x, y] = await Promise.all([ensureLinkPreview(me.ctx, url, { fetcher: slow, rate: RATE }), ensureLinkPreview(me.ctx, url, { fetcher: slow, rate: RATE })])
    assert.ok(x.ok && y.ok)
    assert.equal(calls, 1)
    const later = new Date(Date.now() + 8 * 86400 * 1000)
    const again = await ensureLinkPreview(me.ctx, url, { fetcher: slow, rate: RATE, now: later })
    assert.ok(again.ok)
    assert.equal(again.cached, false)
    assert.equal(calls, 2)
    assert.equal(previewKey(normalizePreviewUrl(url) as string).length, 64)
  })
})

describe('refreshLinkPreview (BK-1)', () => {
  /** 가져올 때마다 `next` 를 따른다 — 'fail' 이면 404. */
  const scripted = () => {
    const state = { calls: 0, next: '처음' }
    const fetcher = async (u: string): Promise<HtmlResult> => {
      state.calls += 1
      return state.next === 'fail' ? { ok: false, reason: 'http_error', status: 404, detail: 'HTTP 404' } : html(`<title>${state.next}</title>`, u)
    }
    return { state, fetcher }
  }
  const titleIn = async (url: string) => (await readLinkPreviews([url])).get(normalizePreviewUrl(url) as string)?.title ?? null
  /** 1분이 지난 것처럼 — 이 시험이 방금 만든 열쇠 하나만 지운다. */
  const passMinute = async (url: string) => {
    const { getValkey } = await import('../valkey.ts')
    await getValkey().del(`once:link-preview:refresh:${previewKey(normalizePreviewUrl(url) as string)}`)
  }

  test('★ 살아 있는 ok 를 새 것으로 · 1분 안의 둘째는 가져오지 않는다(recent) · 실패해도 ok 가 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    const other = await someone()
    const url = uniqueUrl('again')
    const { state, fetcher } = scripted()
    await ensureLinkPreview(me.ctx, url, { fetcher, rate: RATE })
    state.next = '고친'
    const fresh = await refreshLinkPreview(me.ctx, url, { fetcher, rate: RATE })
    assert.ok(fresh.ok && fresh.refreshed)
    assert.equal(fresh.preview.title, '고친')
    assert.equal(state.calls, 2, '캐시가 살아 있어도 가져온다 · 처음 읽기는 1분을 쥐지 않는다')
    state.next = '셋째'
    const soon = await refreshLinkPreview(other.ctx, `${url}#part`, { fetcher, rate: RATE })
    assert.deepEqual(soon.ok && !soon.refreshed ? [soon.reason, soon.preview?.title] : soon, ['recent', '고친'], '다른 사람에게도 전역')
    assert.equal(state.calls, 2)
    await passMinute(url)
    state.next = 'fail'
    const failed = await refreshLinkPreview(me.ctx, url, { fetcher, rate: RATE })
    assert.deepEqual(failed.ok && !failed.refreshed ? [failed.reason, failed.preview?.status, failed.preview?.title] : failed, ['failed', 'ok', '고친'])
    assert.equal(state.calls, 3)
    assert.equal(await titleIn(url), '고친')
  })

  test('★ failed 를 다시 가져와 ok 로 · ok 가 없으면 실패를 적는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    const url = uniqueUrl('dead')
    const { state, fetcher } = scripted()
    state.next = 'fail'
    const first = await refreshLinkPreview(me.ctx, url, { fetcher, rate: RATE })
    assert.deepEqual(first.ok && !first.refreshed ? [first.reason, first.preview?.status] : first, ['failed', 'failed'])
    await ensureLinkPreview(me.ctx, url, { fetcher, rate: RATE })
    assert.equal(state.calls, 1, '적힌 failed 가 음성 캐시')
    await passMinute(url)
    state.next = '살아남'
    const back = await refreshLinkPreview(me.ctx, url, { fetcher, rate: RATE })
    assert.ok(back.ok && back.refreshed)
    assert.equal(await titleIn(url), '살아남')
  })

  test('http · 막힌 모양은 가져오지 않는다(unfetchable) · 주소가 아니면 invalid_url', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    const { state, fetcher } = scripted()
    for (const [url, status] of [[`http://plain-${Date.now()}.example/`, 'skipped'], ['https://169.254.169.254/latest/meta-data/', 'failed']] as const) {
      const result = await refreshLinkPreview(me.ctx, url, { fetcher, rate: RATE })
      assert.deepEqual(result.ok && !result.refreshed ? [result.reason, result.preview?.status] : result, ['unfetchable', status])
    }
    assert.equal(state.calls, 0)
    assert.deepEqual(await refreshLinkPreview(me.ctx, 'javascript:alert(1)'), { ok: false, reason: 'invalid_url' })
  })

  test('사람의 분당 한도를 함께 센다 — 걸린 요청은 그 주소의 1분을 쥐지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const me = await someone()
    const other = await someone()
    const { state, fetcher } = scripted()
    const tight = { limit: 1, windowSeconds: 60 }
    await ensureLinkPreview(me.ctx, uniqueUrl('spend'), { fetcher, rate: tight })
    const url = uniqueUrl('limited')
    const limited = await refreshLinkPreview(me.ctx, url, { fetcher, rate: tight })
    // Valkey 가 없으면 fail-open 이라 통과한다 — 그때는 아래 단언을 건너뛴다
    if (limited.ok) return
    assert.equal(limited.reason, 'rate_limited')
    assert.equal(state.calls, 1)
    const theirs = await refreshLinkPreview(other.ctx, url, { fetcher, rate: tight })
    assert.ok(theirs.ok && theirs.refreshed)
  })
})
