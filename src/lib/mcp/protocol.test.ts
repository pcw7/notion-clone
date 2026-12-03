/**
 * MCP 프로토콜 — 순수 시험 (MC-1 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-1] ③ · 명세 2026-07-28 · 2025-11-25
 */

import { createHash } from 'node:crypto'
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { argsDigest } from './call-log.ts'
import {
  classifyMessage,
  decodeHeaderValue,
  fetchTargetOf,
  finishResult,
  headerMismatch,
  MCP_FETCH_MAX_CHARS,
  MCP_LATEST_VERSION,
  MCP_SUPPORTED_VERSIONS,
  META_CAPABILITIES,
  META_SERVER_INFO,
  META_VERSION,
  negotiateEra,
  negotiateInitialize,
  parseJson,
  RPC,
  truncateText,
} from './protocol.ts'
import { parseFetchArgs, parseSearchArgs, propertyText } from './tools.ts'

const MODERN_PARAMS = { _meta: { [META_VERSION]: MCP_LATEST_VERSION, [META_CAPABILITIES]: {} } }
const ID = '3f2a9c10-1b2d-4e5f-8a6b-7c8d9e0f1a2b'

describe('JSON-RPC 모양', () => {
  test('요청 · 알림 · 응답 · 잘못된 것을 가른다', () => {
    assert.equal(classifyMessage({ jsonrpc: '2.0', id: 1, method: 'ping' }).kind, 'request')
    assert.equal(classifyMessage({ jsonrpc: '2.0', id: 'a', method: 'tools/list', params: {} }).kind, 'request')
    assert.equal(classifyMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }).kind, 'notification')
    assert.equal(classifyMessage({ jsonrpc: '2.0', id: 1, result: {} }).kind, 'response')
    assert.equal(classifyMessage({ jsonrpc: '2.0', id: 1, error: { code: 1, message: 'x' } }).kind, 'response')
  })

  test('★ 잘못된 것 — 버전 없음 · id 가 null · params 가 배열 · 메서드가 글이 아니다 · 객체가 아니다', () => {
    for (const bad of [{ id: 1, method: 'ping' }, { jsonrpc: '2.0', id: null, method: 'ping' }, { jsonrpc: '2.0', id: 1, method: 'ping', params: [] }, { jsonrpc: '2.0', id: 1, method: 5 }, 'text', null, 7, { jsonrpc: '2.0' }]) {
      assert.equal(classifyMessage(bad).kind, 'invalid', JSON.stringify(bad))
    }
    // 오류 답에 쓸 id 는 읽을 수 있으면 돌려준다
    assert.deepEqual(classifyMessage({ jsonrpc: '2.0', id: 9, method: 5 }), { kind: 'invalid', id: 9 })
  })

  test('JSON 파싱 — 깨지면 ok 가 거짓', () => {
    assert.deepEqual(parseJson('{"a":1}'), { ok: true, value: { a: 1 } })
    assert.deepEqual(parseJson('{"a":'), { ok: false })
    assert.deepEqual(parseJson(''), { ok: false })
  })
})

describe('판 협상', () => {
  test('★ 최신 판 — 머리 · _meta 의 판 · 능력이 맞으면 modern', () => {
    const r = negotiateEra(MCP_LATEST_VERSION, MODERN_PARAMS)
    assert.deepEqual(r, { ok: true, era: { kind: 'modern', version: MCP_LATEST_VERSION } })
  })

  test('★ 최신 판 — _meta 의 판 · 능력이 없으면 400 -32602', () => {
    for (const params of [undefined, {}, { _meta: {} }, { _meta: { [META_VERSION]: MCP_LATEST_VERSION } }, { _meta: { [META_CAPABILITIES]: {} } }]) {
      const r = negotiateEra(MCP_LATEST_VERSION, params)
      assert.ok(!r.ok && r.status === 400 && r.code === RPC.invalidParams, JSON.stringify(params))
    }
  })

  test('★ 머리와 본문의 판이 다르면 400 -32020 · 머리가 없는데 본문이 최신 판이면 400 -32020', () => {
    const differs = negotiateEra(MCP_LATEST_VERSION, { _meta: { [META_VERSION]: '2025-11-25', [META_CAPABILITIES]: {} } })
    assert.ok(!differs.ok && differs.code === RPC.headerMismatch && differs.status === 400)
    const missing = negotiateEra(null, MODERN_PARAMS)
    assert.ok(!missing.ok && missing.code === RPC.headerMismatch)
  })

  test('★ 앞 판 셋은 legacy · 머리가 없으면 2025-03-26 로 본다(앞 클라이언트는 머리가 없었다)', () => {
    for (const v of ['2025-11-25', '2025-06-18', '2025-03-26']) assert.deepEqual(negotiateEra(v, {}), { ok: true, era: { kind: 'legacy', version: v } })
    assert.deepEqual(negotiateEra(null, undefined), { ok: true, era: { kind: 'legacy', version: '2025-03-26' } })
  })

  test('★ 모르는 판 — 400 -32022 와 받는 판 목록 · 요청한 판', () => {
    const r = negotiateEra('1900-01-01', {})
    assert.ok(!r.ok)
    assert.equal(r.status, 400)
    assert.equal(r.code, RPC.unsupportedVersion)
    assert.deepEqual(r.data, { supported: [...MCP_SUPPORTED_VERSIONS], requested: '1900-01-01' })
    assert.deepEqual(MCP_SUPPORTED_VERSIONS, ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26'])
  })

  test('initialize 의 판 — 받는 앞 판이면 그대로 · 아니면 우리의 가장 새 앞 판', () => {
    assert.equal(negotiateInitialize('2025-06-18'), '2025-06-18')
    assert.equal(negotiateInitialize('2024-11-05'), '2025-11-25')
    assert.equal(negotiateInitialize('2026-07-28'), '2025-11-25')
    assert.equal(negotiateInitialize(undefined), '2025-11-25')
  })

  test('결과의 꼬리 — 최신 판은 resultType · 서버 정보, 앞 판은 그대로', () => {
    const modern = finishResult({ kind: 'modern', version: MCP_LATEST_VERSION }, { tools: [] })
    assert.equal(modern.resultType, 'complete')
    assert.ok((modern._meta as Record<string, unknown>)[META_SERVER_INFO])
    assert.deepEqual(finishResult({ kind: 'legacy', version: '2025-11-25' }, { tools: [] }), { tools: [] })
  })
})

describe('머리 ↔ 본문 (최신 판)', () => {
  test('★ Mcp-Method 가 없거나 다르면 어긋남 · 맞으면 통과', () => {
    assert.match(headerMismatch({ method: null, name: null }, 'tools/list', {}) ?? '', /Mcp-Method/)
    assert.match(headerMismatch({ method: 'tools/call', name: null }, 'tools/list', {}) ?? '', /does not match/)
    assert.equal(headerMismatch({ method: 'tools/list', name: null }, 'tools/list', {}), null)
  })

  test('★ tools/call 은 Mcp-Name 이 params.name 과 같아야 한다 · base64 표지를 푼다', () => {
    assert.match(headerMismatch({ method: 'tools/call', name: null }, 'tools/call', { name: 'search' }) ?? '', /Mcp-Name/)
    assert.match(headerMismatch({ method: 'tools/call', name: 'fetch' }, 'tools/call', { name: 'search' }) ?? '', /does not match/)
    assert.equal(headerMismatch({ method: 'tools/call', name: 'search' }, 'tools/call', { name: 'search' }), null)
    const encoded = `=?base64?${Buffer.from('검색', 'utf8').toString('base64')}?=`
    assert.equal(decodeHeaderValue(encoded), '검색')
    assert.equal(decodeHeaderValue('plain'), 'plain')
    assert.equal(headerMismatch({ method: 'tools/call', name: encoded }, 'tools/call', { name: '검색' }), null)
  })
})

describe('fetch 의 id', () => {
  test('self · uuid · 대시 없는 uuid', () => {
    assert.deepEqual(fetchTargetOf('self'), { kind: 'self' })
    assert.deepEqual(fetchTargetOf('  SELF '), { kind: 'self' })
    assert.deepEqual(fetchTargetOf(ID), { kind: 'id', id: ID })
    assert.deepEqual(fetchTargetOf(ID.toUpperCase()), { kind: 'id', id: ID })
    assert.deepEqual(fetchTargetOf(ID.replaceAll('-', '')), { kind: 'id', id: ID })
  })

  test('★ 앱 주소 — 경로의 마지막 uuid(앞의 것은 워크스페이스) · /p/ · /db/ · 쿼리 · 해시', () => {
    const ws = '11111111-2222-4333-8444-555555555555'
    assert.deepEqual(fetchTargetOf(`https://app.example.com/w/${ws}/${ID}`), { kind: 'id', id: ID })
    assert.deepEqual(fetchTargetOf(`http://localhost:3000/p/${ID}?x=1#abc`), { kind: 'id', id: ID })
    assert.deepEqual(fetchTargetOf(`/db/${ID}`), { kind: 'id', id: ID })
    assert.deepEqual(fetchTargetOf(`https://x.test/w/${ws}/${ID.replaceAll('-', '')}`), { kind: 'id', id: ID })
  })

  test('uuid 가 없는 글 · 빈 글 · 이상한 글은 invalid', () => {
    for (const bad of ['', '   ', 'hello', 'https://x.test/w/abc', '1234', `${ID}x`.slice(0, 35)]) assert.equal(fetchTargetOf(bad).kind, 'invalid', bad)
  })
})

describe('자르기', () => {
  test('상한 안은 그대로', () => {
    assert.deepEqual(truncateText('짧다', 10), { text: '짧다', truncated: false })
    assert.equal(truncateText('x'.repeat(100), 100).truncated, false)
  })

  test('★ 넘으면 자르고 끝에 잘렸다는 표시와 다음 행동(search · fetch by id)', () => {
    const out = truncateText('가나다라마\n'.repeat(500), 1000)
    assert.equal(out.truncated, true)
    assert.match(out.text, /\[Truncated:/)
    assert.match(out.text, /fetch/)
    assert.ok(out.text.length < 1000 + 400)
    // 줄 경계에서 잘렸다 — 마지막 본문 줄이 온전하다
    assert.ok(out.text.split('\n\n[Truncated')[0].endsWith('마'))
  })

  test('★ 서로게이트 쌍의 가운데를 자르지 않는다', () => {
    const out = truncateText('😀'.repeat(10), 5)
    assert.equal(out.truncated, true)
    const head = out.text.split('\n\n[Truncated')[0]
    assert.ok(!/[\ud800-\udbff]$/.test(head))
    assert.ok(MCP_FETCH_MAX_CHARS === 100_000)
  })
})

describe('도구의 인자', () => {
  test('search — query 는 비어 있지 않은 글 · limit 는 1..25 정수(기본 10)', () => {
    assert.deepEqual(parseSearchArgs({ query: ' 알파  베타 ' }), { ok: true, query: '알파 베타', limit: 10 })
    assert.deepEqual(parseSearchArgs({ query: 'a', limit: 25 }), { ok: true, query: 'a', limit: 25 })
    for (const bad of [undefined, null, [], 'x', {}, { query: '' }, { query: '   ' }, { query: 5 }, { query: 'a', limit: 0 }, { query: 'a', limit: 26 }, { query: 'a', limit: 1.5 }, { query: 'a', limit: '5' }]) {
      const r = parseSearchArgs(bad)
      assert.ok(!r.ok, JSON.stringify(bad))
      assert.match(r.message, /^Invalid arguments/)
    }
  })

  test('fetch — id 는 비어 있지 않은 글', () => {
    assert.deepEqual(parseFetchArgs({ id: 'self' }), { ok: true, raw: 'self' })
    for (const bad of [undefined, {}, { id: '' }, { id: '  ' }, { id: 3 }, []]) assert.ok(!parseFetchArgs(bad).ok, JSON.stringify(bad))
  })

  test('속성 값을 글로 — 제목 · 선택 · 날짜 · 사람 · 수식', () => {
    assert.equal(propertyText({ type: 'rich_text', rich_text: [{ plain_text: '가' }, { plain_text: '나' }] }), '가나')
    assert.equal(propertyText({ type: 'select', select: { name: '진행' } }), '진행')
    assert.equal(propertyText({ type: 'select', select: null }), '')
    assert.equal(propertyText({ type: 'multi_select', multi_select: [{ name: 'a' }, { name: 'b' }] }), 'a, b')
    assert.equal(propertyText({ type: 'date', date: { start: '2026-12-01', end: '2026-12-03' } }), '2026-12-01 → 2026-12-03')
    assert.equal(propertyText({ type: 'checkbox', checkbox: true }), 'yes')
    assert.equal(propertyText({ type: 'number', number: 3.5 }), '3.5')
    assert.equal(propertyText({ type: 'formula', formula: { type: 'number', number: 7 } }), '7')
    assert.equal(propertyText({ type: 'unique_id', unique_id: { prefix: 'TASK', number: 12 } }), 'TASK-12')
    assert.equal(propertyText({ type: 'mystery' }), '')
    assert.equal(propertyText(null), '')
  })
})

describe('호출 기록의 digest', () => {
  test('★ 같은 인자는 같은 digest(열쇠 순서 무관) · 다른 인자 · 도구 · 워크스페이스는 다르다 · 64자 hex · 인자의 sha256 이 아니다', () => {
    process.env.AUTH_SECRET ||= 'test-secret-for-mcp-digest-0123456789'
    const a = argsDigest(ID, 'search', { query: '비밀', limit: 5 })
    assert.match(a, /^[0-9a-f]{64}$/)
    assert.equal(a, argsDigest(ID, 'search', { limit: 5, query: '비밀' }))
    assert.notEqual(a, argsDigest(ID, 'search', { query: '비밀', limit: 6 }))
    assert.notEqual(a, argsDigest(ID, 'fetch', { query: '비밀', limit: 5 }))
    assert.notEqual(a, argsDigest('11111111-2222-4333-8444-555555555555', 'search', { query: '비밀', limit: 5 }))
    assert.ok(!a.includes('비밀'))
    // ★ 키가 없는 sha256 이면 짧은 검색어를 사전 대입으로 되돌린다 — 어느 쪽 sha256 과도 달라야 한다
    for (const plain of [`${ID}\nsearch\n{"limit":5,"query":"비밀"}`, `search\n{"limit":5,"query":"비밀"}`, '{"limit":5,"query":"비밀"}']) {
      assert.notEqual(a, createHash('sha256').update(plain).digest('hex'))
    }
  })
})
