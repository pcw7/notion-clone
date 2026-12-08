// 익스포트 속도 제한(EX-1) — 한도까지 통과 · 넘으면 429 + Retry-After · 사용자 · 워크스페이스는 따로 · 권한 없으면 세지 않음 · 저장소 장애면 통과.
// 앞의 시험은 가짜 카운터(고정 윈도우 흉내)라 Valkey 가 없어도 돈다. 마지막 시험은 실제 `consume` 이 저장소 장애에 열리는지 본다.
import { test } from 'node:test'
import assert from 'node:assert/strict'

import type { RateLimitResult, RateLimitRule } from '../rate-limit.ts'
import {
  EXPORT_DOWNLOAD_USER_RATE,
  EXPORT_DOWNLOAD_WORKSPACE_RATE,
  EXPORT_SUMMARY_USER_RATE,
  exportRateGate,
  type ExportRateOptions,
} from './rate.ts'

const ctxOf = (u: string, w: string) => ({ userId: u, workspaceId: w }) as never

/** 고정 윈도우를 흉내 낸 가짜 저장소 — 같은 (namespace, identity) 가 같은 칸이다. */
function fakeStore(resetSeconds = 123) {
  const counts = new Map<string, number>()
  const key = (n: string, i: string) => `${n}|${i}`
  const result = (c: number, rule: RateLimitRule): RateLimitResult => ({
    allowed: c <= rule.limit,
    remaining: Math.max(0, rule.limit - c),
    resetSeconds,
    degraded: false,
  })
  const options: ExportRateOptions = {
    counter: async (n, i, rule) => {
      const c = (counts.get(key(n, i)) ?? 0) + 1
      counts.set(key(n, i), c)
      return result(c, rule)
    },
    looker: async (n, i, rule) => {
      const c = counts.get(key(n, i)) ?? 0
      return { ...result(c, rule), allowed: c < rule.limit }
    },
  }
  return { options, counts, key }
}

// 아래 시험은 이 세 값으로 센다 — 한도를 바꿔도 시험이 따라온다(값 자체는 첫 시험이 못 박는다)
const U = EXPORT_DOWNLOAD_USER_RATE.limit
const W = EXPORT_DOWNLOAD_WORKSPACE_RATE.limit
const S = EXPORT_SUMMARY_USER_RATE.limit

test('★ 규칙 값 — 내려받기 사용자 10 · 워크스페이스 30 · 요약 사용자 30(모두 10분)', () => {
  assert.deepEqual(EXPORT_DOWNLOAD_USER_RATE, { limit: 10, windowSeconds: 600 })
  assert.deepEqual(EXPORT_DOWNLOAD_WORKSPACE_RATE, { limit: 30, windowSeconds: 600 })
  assert.deepEqual(EXPORT_SUMMARY_USER_RATE, { limit: 30, windowSeconds: 600 })
  assert.ok(W % U === 0 && W > U, '워크스페이스 몫은 사용자 몫의 배수이고 더 크다(아래 나눠 쓰기 시험의 전제)')
})

test('★ 한도까지는 통과 · 넘으면 429 + Retry-After(초) + 오류 본문', async () => {
  const { options } = fakeStore(123)
  const ctx = ctxOf('u1', 'w1')
  for (let i = 0; i < U; i += 1) assert.equal(await exportRateGate(ctx, 'download', true, options), null, `${i + 1}번째`)
  const res = await exportRateGate(ctx, 'download', true, options)
  assert.ok(res !== null)
  assert.equal(res.status, 429)
  assert.equal(res.headers.get('Retry-After'), '123')
  assert.deepEqual(await res.json(), { error: 'rate_limited', retryAfterSeconds: 123 })
})

test('★ 다른 사용자는 따로 · 워크스페이스 몫은 사람들이 나눠 쓴다 · 사용자가 거절되면 워크스페이스는 깎이지 않는다', async () => {
  const { options, counts, key } = fakeStore()
  const a = ctxOf('a', 'w1')
  for (let i = 0; i < U; i += 1) await exportRateGate(a, 'download', true, options)
  assert.equal((await exportRateGate(a, 'download', true, options))?.status, 429, 'a 는 바닥')
  assert.equal(counts.get(key('export:download:workspace', 'w1')), U, '거절된 a 의 다음 요청은 워크스페이스 몫을 깎지 않았다')
  assert.equal(await exportRateGate(ctxOf('b', 'w1'), 'download', true, options), null, '같은 워크스페이스의 다른 사람은 열려 있다')
  assert.equal(await exportRateGate(ctxOf('c', 'w2'), 'download', true, options), null, '다른 워크스페이스도 따로다')

  // 워크스페이스 몫(W) — W/U 사람이 U 씩 쓰면 그 워크스페이스는 바닥, 다음 사람은 자기 몫이 남았어도 막힌다
  const shared = fakeStore()
  const people = W / U
  for (let u = 0; u < people; u += 1) for (let i = 0; i < U; i += 1) assert.equal(await exportRateGate(ctxOf(`u${u}`, 'w'), 'download', true, shared.options), null)
  assert.equal((await exportRateGate(ctxOf(`u${people}`, 'w'), 'download', true, shared.options))?.status, 429, `${W + 1}번째는 새 사람이라도 워크스페이스 몫이 바닥`)
})

test('★ 권한 없는 요청(permitted=false)은 세지 않고 통과시킨다 — 거부는 뒤의 prepareExport 몫', async () => {
  const { options, counts } = fakeStore()
  for (let i = 0; i < 30; i += 1) assert.equal(await exportRateGate(ctxOf('x', 'w'), 'download', false, options), null)
  assert.equal(counts.size, 0, '아무 열쇠도 올리지 않았다')
})

test('★ 요약은 따로 S번 · 내려받기 몫이 바닥이면 요약이 먼저 429(읽기만 — 깎지 않는다)', async () => {
  const s = fakeStore(77)
  const ctx = ctxOf('u', 'w')
  for (let i = 0; i < S; i += 1) assert.equal(await exportRateGate(ctx, 'summary', true, s.options), null)
  assert.equal((await exportRateGate(ctx, 'summary', true, s.options))?.status, 429, `요약 ${S + 1}번째`)

  const d = fakeStore(77)
  for (let i = 0; i < U; i += 1) await exportRateGate(ctx, 'download', true, d.options)
  const before = d.counts.get(d.key('export:download:user', 'u'))
  const res = await exportRateGate(ctx, 'summary', true, d.options)
  assert.equal(res?.status, 429, `내려받기 ${U}번을 쓴 사람의 요약은 429`)
  assert.equal(res?.headers.get('Retry-After'), '77')
  assert.equal(d.counts.get(d.key('export:download:user', 'u')), before, '읽기만 했다')
  assert.equal(await exportRateGate(ctxOf('other', 'w2'), 'summary', true, d.options), null, '다른 사람의 요약은 열려 있다')
})

test('★ Retry-After 는 1초 이상의 정수', async () => {
  const { options } = fakeStore(0.2)
  const ctx = ctxOf('u', 'w')
  for (let i = 0; i < U; i += 1) await exportRateGate(ctx, 'download', true, options)
  assert.equal((await exportRateGate(ctx, 'download', true, options))?.headers.get('Retry-After'), '1')
})

test('★ 두 라우트가 스냅샷 앞(prepareExport 앞)에서 제 종류로 센다 — 배선 · 순서(권한 문 → 속도 제한 → 스냅샷)', async () => {
  const { readFileSync } = await import('node:fs')
  const dir = 'src/app/api/workspaces/[workspaceId]/export'
  for (const [file, kind] of [[`${dir}/route.ts`, 'download'], [`${dir}/summary/route.ts`, 'summary']] as const) {
    const src = readFileSync(file, 'utf8')
    const session = src.indexOf('requireWorkspaceSession(workspaceId)')
    const gate = src.indexOf(`exportRateGate(session.ctx, '${kind}', await exportMayPrepare(session.ctx, scope))`)
    const prepare = src.indexOf('await prepareExport(')
    assert.ok(session >= 0 && gate > session && prepare > gate, `${file}: 세션 → 속도 제한 → prepareExport`)
  }
})

test('★ 저장소 장애면 통과(fail-open) — 실제 consume · peek 이 Valkey 에 닿지 못할 때', async () => {
  const keep = { url: process.env.REDIS_URL, timeout: process.env.VALKEY_COMMAND_TIMEOUT_MS, retries: process.env.VALKEY_MAX_RETRIES }
  const restore = (name: string, value: string | undefined): void => {
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  const { closeValkey } = await import('../valkey.ts')
  // 닿지 않는 주소로 — consume 은 오류를 삼키고 연다(로그만 남긴다)
  const origError = console.error
  console.error = () => {}
  try {
    await closeValkey().catch(() => {})
    process.env.REDIS_URL = 'redis://127.0.0.1:1'
    process.env.VALKEY_COMMAND_TIMEOUT_MS = '200'
    process.env.VALKEY_MAX_RETRIES = '0'
    const ctx = ctxOf('u-fail', 'w-fail')
    // 한도(5)를 넘는 횟수로 불러도 통과한다
    for (let i = 0; i < 7; i += 1) assert.equal(await exportRateGate(ctx, 'download', true), null, `${i + 1}번째도 통과`)
    assert.equal(await exportRateGate(ctx, 'summary', true), null)
  } finally {
    console.error = origError
    restore('REDIS_URL', keep.url)
    restore('VALKEY_COMMAND_TIMEOUT_MS', keep.timeout)
    restore('VALKEY_MAX_RETRIES', keep.retries)
    await closeValkey().catch(() => {})
  }
})
