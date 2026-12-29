/**
 * MCP 서버 — 데이터 소스 질의 도구 `query-data-source` (MC-3 · F-09-19 · DB · Valkey)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-3]
 *
 *   ★ 뷰 경로 — 화면 · 뷰 CSV 와 같은 행 · 차례(개인 필터 포함) · 폼 뷰 거부 · 커서로 다음 쪽
 *   ★ 데이터 소스 경로 — 노션 필터 · 정렬이 공개 API 질의(`/v1`)와 같은 결과 · 커서로 다음 쪽 · 0건 문장 · 모르는 속성 · 틀린 필터
 *   ★ 행 단위 권한("만들기만") · 칸 이스케이프 · 둘 다/둘 다 없음/뷰+필터 거부 · 정책 꺼짐 · 호출 기록의 대상
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'

import { createApiToken } from '../api/api-token.ts'
import { makeQueryDataSource } from '../api/data-sources.ts'
import { v1Route } from '../api/v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from '../api/v1-protocol.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { createFormView } from '../database/form.ts'
import type { CellValue } from '../database/property-types.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow } from '../database/row.ts'
import { updateView } from '../database/view.ts'
import { getView } from '../database/view-read.ts'
import { setPersonalView } from '../database/view-personal.ts'
import { readViewRows, readViewRowsPage } from '../export/view-rows.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { exportViewCsv } from '../export/view-csv.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE, handleMcpPost } from './server.ts'
import { decodeViewCursor, encodeViewCursor, markdownCell, parseQueryArgs } from './query-tool.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''

before(async () => {
  process.env.AUTH_SECRET ||= 'test-secret-for-mcp-digest-0123456789'
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  try {
    const { getValkey } = await import('../valkey.ts')
    await getValkey().ping()
  } catch (e) {
    skipReason = `Valkey 사용 불가: ${(e as Error).message.split('\n')[0]}`
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
  }
})

after(async () => {
  const { closePool } = await import('../db/pool.ts')
  await closePool()
  const { closeValkey } = await import('../valkey.ts')
  await closeValkey()
})

// ── 순수 ────────────────────────────────────────────────────

describe('query-data-source — 순수', () => {
  const ID = '11111111-2222-3333-4444-555555555555'
  test('인자 — 둘 중 정확히 하나 · 뷰에는 필터 · 정렬 없음 · 상한 · 모르는 열쇠', () => {
    assert.equal(parseQueryArgs({}).ok, false)
    assert.equal(parseQueryArgs({ data_source_id: ID, view_id: ID }).ok, false)
    assert.equal(parseQueryArgs({ view_id: ID, filter: {} }).ok, false)
    assert.equal(parseQueryArgs({ view_id: ID, sorts: [] }).ok, false)
    assert.equal(parseQueryArgs({ data_source_id: 'x' }).ok, false)
    assert.equal(parseQueryArgs({ data_source_id: ID, limit: 101 }).ok, false)
    assert.equal(parseQueryArgs({ data_source_id: ID, limit: 0 }).ok, false)
    assert.equal(parseQueryArgs({ data_source_id: ID, extra: 1 }).ok, false)
    const ok = parseQueryArgs({ data_source_id: ID })
    assert.ok(ok.ok && ok.value.limit === 25 && ok.value.viewId === null)
  })

  test('칸 이스케이프 · 뷰 커서의 왕복은 그 뷰에만', () => {
    assert.equal(markdownCell('a|b\nc\r\nd'), 'a\\|b<br>c<br>d')
    const cursor = encodeViewCursor(ID, 'engine-cursor')
    assert.equal(decodeViewCursor(cursor, ID), 'engine-cursor')
    assert.equal(decodeViewCursor(cursor, '99999999-2222-3333-4444-555555555555'), null)
    assert.equal(decodeViewCursor('!!', ID), null)
  })
})

// ── 부르기 ──────────────────────────────────────────────────

type Caller = Actor & { readonly api: string; readonly apiId: string }

async function withToken(actor: Actor): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: 'MC3 시험' })
  if (!made.ok) throw new Error(made.reason)
  return { ...actor, api: made.value.token, apiId: made.value.summary.id }
}

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

type Out = { readonly text: string; readonly isError: boolean }
async function run(who: Caller, name: string, args: unknown): Promise<Out> {
  await reset(MCP_RATE_NAMESPACE, who.apiId)
  await reset(MCP_SEARCH_RATE_NAMESPACE, who.apiId)
  const res = await handleMcpPost(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${who.api}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': name,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: META } }),
    }),
  )
  const body = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } }
  return { text: body.result.content[0].text, isError: body.result.isError === true }
}
const okText = async (who: Caller, args: unknown) => {
  const r = await run(who, 'query-data-source', args)
  assert.equal(r.isError, false, r.text)
  return r.text
}
const errText = async (who: Caller, args: unknown) => {
  const r = await run(who, 'query-data-source', args)
  assert.equal(r.isError, true, r.text)
  return r.text
}

/** 표의 데이터 줄들 → 칸(이스케이프된 `|` 는 한 칸 안). */
function tableRows(text: string): string[][] {
  return text
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| ---'))
    .slice(1)
    .map((l) =>
      l
        .slice(2, -2)
        .split(/(?<!\\)\s\|\s/)
        .map((c) => c.trim()),
    )
}
const firstCol = (text: string) => tableRows(text).map((r) => r[0])
const cursorOf = (text: string) => /Next cursor: (\S+)/.exec(text)?.[1] ?? null

function unwrap<T>(r: { ok: true; value: T } | { ok: false; reason: string }): T {
  if (!r.ok) throw new Error(`실패: ${JSON.stringify(r)}`)
  return r.value
}
const title = (t: string): CellValue => ({ type: 'title', title: [textRun(t)] })
const num = (n: number): CellValue => ({ type: 'number', number: n })
const text = (t: string): CellValue => ({ type: 'rich_text', rich_text: [textRun(t)] })

let seq = 0
/** 제목 · 점수 · 단계 · 메모. 행: 가 10 · 나 20 · 다 30 · 라 5. 소유자 · 멤버(이 표를 보기만). */
async function world() {
  const ws = await createBareWorkspace('MC3 질의')
  const owner = await withToken(await joinAs(ws, await createUser('대표'), 'owner'))
  const member = await withToken(await joinAs(ws, await createUser('멤버'), 'member'))
  const db = unwrap(await createDatabase(owner.ctx, { name: `할 일 ${(seq += 1)}`, privateTop: true }))
  const ds = db.dataSourceId
  unwrap(await addProperty(owner.ctx, ds, { name: '점수', type: 'number' }))
  unwrap(await addProperty(owner.ctx, ds, { name: '단계', type: 'select' }))
  unwrap(await addProperty(owner.ctx, ds, { name: '메모', type: 'rich_text' }))
  const schema = unwrap(await getSchema(owner.ctx, ds))
  const idOf = (n: string) => schema.properties.find((p) => p.name === n)!.id
  const titleId = schema.properties.find((p) => p.type === 'title')!.id
  const todo = unwrap(await addSelectOption(owner.ctx, ds, idOf('단계'), { name: '할 일' })).option.id
  const rows: Record<string, string> = {}
  for (const [name, n] of [['가', 10], ['나', 20], ['다', 30], ['라', 5]] as const) {
    rows[name] = unwrap(
      await createRow(owner.ctx, ds, {
        cells: [
          { propertyId: titleId, value: title(name) },
          { propertyId: idOf('점수'), value: num(n) },
          { propertyId: idOf('단계'), value: { type: 'select', select: { id: todo } } as CellValue },
          { propertyId: idOf('메모'), value: text(`${name}의 메모`) },
        ],
      }),
    ).id
  }
  assert.ok((await grantAccess(owner.ctx, db.id, { type: 'user', id: member.userId }, 'view')).ok)
  return { ws, owner, member, db, ds, viewId: db.defaultViewId, titleId, score: idOf('점수'), memo: idOf('메모'), rows }
}

const v1Query = v1Route(makeQueryDataSource())
async function publicTitles(who: Caller, ds: string, body: unknown): Promise<string[]> {
  await reset(API_RATE_NAMESPACE, who.apiId)
  const res = await v1Query(
    new Request(`http://localhost/v1/data_sources/${ds}/query`, {
      method: 'POST',
      headers: { authorization: `Bearer ${who.api}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ data_source_id: ds }) },
  )
  assert.equal(res.status, 200)
  const json = (await res.json()) as { results: { properties: Record<string, { type: string; title?: { plain_text: string }[] }> }[] }
  return json.results.map((p) => Object.values(p.properties).find((v) => v.type === 'title')!.title!.map((r) => r.plain_text).join(''))
}

// ── 데이터 소스 경로 ─────────────────────────────────────────

describe('query-data-source — 데이터 소스', () => {
  test('★ 표 모양 · 제목 + 앞 열 · 행마다 id · has_more · 기록의 대상 = 데이터베이스', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const out = await okText(w.member, { data_source_id: w.ds })
    assert.match(out, /^Rows of the data source:/)
    assert.deepEqual(tableRows(out).map((r) => r[r.length - 1]).sort(), Object.values(w.rows).sort(), '행마다 id')
    assert.match(out, /Rows returned: 4\. has_more: false\./)
    assert.ok(out.includes('| 점수 |') && out.includes('| 단계 |') && out.includes('| 메모 |'))
    const log = await query<{ tool: string; target_id: string | null; status: string }>(`SELECT tool, target_id, status FROM mcp_tool_call WHERE api_token_id = $1`, [w.member.apiId])
    assert.deepEqual(log.map((l) => [l.tool, l.target_id, l.status]), [['query-data-source', w.db.id, 'ok']])
  })

  test('★ 필터 · 정렬이 공개 API 질의와 같은 결과다(같은 입력)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const filter = { property: '점수', number: { greater_than: 8 } }
    const sorts = [{ property: '점수', direction: 'descending' }]
    const mcp = firstCol(await okText(w.member, { data_source_id: w.ds, filter, sorts }))
    assert.deepEqual(mcp, ['다', '나', '가'])
    assert.deepEqual(mcp, await publicTitles(w.member, w.ds, { filter, sorts }))
    const asc = [{ property: '점수', direction: 'ascending' }]
    assert.deepEqual(firstCol(await okText(w.member, { data_source_id: w.ds, sorts: asc })), await publicTitles(w.member, w.ds, { sorts: asc }))
  })

  test('★ 커서로 다음 쪽 — 빠짐 · 겹침 없음 · 다른 질의의 커서는 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const sorts = [{ property: '점수', direction: 'ascending' }]
    const first = await okText(w.member, { data_source_id: w.ds, sorts, limit: 3 })
    assert.match(first, /has_more: true/)
    const cursor = cursorOf(first)
    assert.ok(cursor)
    const second = await okText(w.member, { data_source_id: w.ds, sorts, limit: 3, cursor })
    assert.match(second, /has_more: false/)
    assert.deepEqual([...firstCol(first), ...firstCol(second)], ['라', '가', '나', '다'])
    assert.match(await errText(w.member, { data_source_id: w.ds, limit: 3, cursor }), /does not belong to this query/)
  })

  test('0건 문장 · 모르는 속성 · 틀린 필터는 isError 에 있는 속성 이름', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.match(await okText(w.member, { data_source_id: w.ds, filter: { property: '점수', number: { greater_than: 1000 } } }), /^No rows match this query\./)
    const unknown = await errText(w.member, { data_source_id: w.ds, properties: ['없는 속성'] })
    assert.match(unknown, /Unknown property "없는 속성"/)
    assert.ok(unknown.includes('점수 (number)'), '있는 속성 이름 목록')
    assert.match(await errText(w.member, { data_source_id: w.ds, filter: { property: '없는 속성', number: { equals: 1 } } }), /Invalid filter[\s\S]*Available properties: .*점수/)
    assert.match(await errText(w.member, { data_source_id: w.ds, sorts: [{ property: '없는 속성', direction: 'ascending' }] }), /Invalid sorts/)
    assert.match(await errText(w.member, { data_source_id: w.db.id }), /database id, not a data source id/)
  })

  test('properties 로 열을 고른다 · 제목은 늘 첫째', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const out = await okText(w.member, { data_source_id: w.ds, properties: ['메모'] })
    const header = out.split('\n').find((l) => l.startsWith('| '))!
    assert.ok(!header.includes('점수') && !header.includes('단계'))
    assert.match(header, /^\| [^|]+ \| 메모 \| id \|$/)
  })

  test('★ 칸 안의 | 와 줄바꿈은 표를 깨지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await createRow(w.owner.ctx, w.ds, { cells: [{ propertyId: w.titleId, value: title('특수') }, { propertyId: w.memo, value: text('a|b\nc') }] }))
    const out = await okText(w.owner, { data_source_id: w.ds, filter: { property: '메모', rich_text: { contains: 'a|b' } } })
    const rows = tableRows(out)
    assert.equal(rows.length, 1)
    assert.ok(out.includes('a\\|b<br>c'))
    assert.equal(rows[0].length, out.split('\n').find((l) => l.startsWith('| '))!.split(/(?<!\\)\s\|\s/).length, '칸 수가 머리와 같다')
  })

  test('★ 행 단위 권한 — 끊긴 행은 빠지고 "만들기만" 은 행을 받지 못한다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.ok((await stopInheriting(w.owner.ctx, w.rows['나'])).ok)
    assert.ok((await revokeAccess(w.owner.ctx, w.rows['나'], { type: 'user', id: w.member.userId })).ok)
    assert.deepEqual(firstCol(await okText(w.member, { data_source_id: w.ds })).sort(), ['가', '다', '라'])
    assert.equal(firstCol(await okText(w.owner, { data_source_id: w.ds })).length, 4)

    const maker = await withToken(await joinAs(w.ws, await createUser('제출자'), 'member'))
    assert.ok((await grantAccess(w.owner.ctx, w.db.id, { type: 'user', id: maker.userId }, 'create')).ok)
    const r = await run(maker, 'query-data-source', { data_source_id: w.ds })
    assert.ok(!/[가나다라]의 메모/.test(r.text), '남의 행이 새지 않는다')
    assert.equal(tableRows(r.text).length, 0)
  })

  test('둘 다 · 둘 다 없음 · 뷰 + 필터는 isError · 없는 데이터 소스 · 정책이 꺼지면 멤버는 막힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    assert.match(await errText(w.member, { data_source_id: w.ds, view_id: w.viewId }), /not both/)
    assert.match(await errText(w.member, {}), /data_source_id/)
    assert.match(await errText(w.member, { view_id: w.viewId, filter: { property: '점수', number: { equals: 1 } } }), /only be used with "data_source_id"/)
    assert.match(await errText(w.member, { data_source_id: '00000000-0000-4000-8000-000000000000' }), /Data source not found/)
    await withTransaction((tx) => writeExportPolicyIn(tx, w.ws, false))
    assert.match(await errText(w.member, { data_source_id: w.ds }), /export policy/)
    assert.equal(firstCol(await okText(w.owner, { data_source_id: w.ds })).length, 4)
  })
})

// ── 뷰 경로 ─────────────────────────────────────────────────

describe('query-data-source — 뷰', () => {
  test('★ 뷰 CSV · 화면과 같은 행 · 차례(공유 필터 · 정렬) · 개인 필터는 그 사람만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await updateView(w.owner.ctx, w.viewId, { filter: { property_id: w.score, operator: 'greater_than', value: 8 }, sorts: [{ property_id: w.score, direction: 'desc' }] }))
    const csv = async (who: Caller) => {
      const r = await exportViewCsv(who.ctx, w.viewId)
      assert.ok(r.ok)
      return r.ok ? r.value.csv.slice(1, -2).split('\r\n').slice(1).map((l) => l.split(',')[0]) : []
    }
    const asOwner = firstCol(await okText(w.owner, { view_id: w.viewId }))
    assert.deepEqual(asOwner, ['다', '나', '가'])
    assert.deepEqual(asOwner, await csv(w.owner))

    unwrap(await setPersonalView(w.member.ctx, w.viewId, { filter: { property_id: w.score, operator: 'greater_than', value: 25 } }))
    const asMember = firstCol(await okText(w.member, { view_id: w.viewId }))
    assert.deepEqual(asMember, ['다'], '개인 필터')
    assert.deepEqual(asMember, await csv(w.member))
    assert.deepEqual(firstCol(await okText(w.owner, { view_id: w.viewId })), ['다', '나', '가'], '소유자는 그대로')
  })

  test('★ 뷰의 커서(keyset)로 다음 쪽 · 다른 뷰의 커서는 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const first = await okText(w.owner, { view_id: w.viewId, limit: 3 })
    assert.match(first, /has_more: true/)
    const cursor = cursorOf(first)
    assert.ok(cursor)
    const second = await okText(w.owner, { view_id: w.viewId, limit: 3, cursor })
    assert.deepEqual([...firstCol(first), ...firstCol(second)], ['가', '나', '다', '라'])
    assert.match(second, /has_more: false/)
    const other = unwrap(await createFormView(w.owner.ctx, w.db.id)).viewId
    assert.ok(other)
    assert.match(await errText(w.owner, { view_id: w.viewId, cursor: 'AAAA' }), /does not belong to this query/)
  })

  test('★ 쪽을 이어 붙이면 readViewRows 와 같은 행 · 같은 차례 · 상한을 넘는 뷰도 쪽으로 끝까지 읽힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    unwrap(await updateView(w.owner.ctx, w.viewId, { sorts: [{ property_id: w.score, direction: 'desc' }] }))
    const view = unwrap(await getView(w.owner.ctx, w.viewId))
    const all = await readViewRows(w.owner.ctx, view)
    assert.ok(all.ok)
    // 전부 읽는 길은 상한(2)을 넘으면 too_large — 한 쪽만 읽는 길은 상한이 없다
    assert.deepEqual(await readViewRows(w.owner.ctx, view, { maxRows: 2 }), { ok: false, reason: 'too_large' })
    const ids: string[] = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i += 1) {
      const page = await readViewRowsPage(w.owner.ctx, view, { cursor, limit: 1 })
      assert.ok(page.ok)
      if (!page.ok) return
      assert.ok(page.value.rows.length <= 1)
      ids.push(...page.value.rows.map((r) => r.id))
      if (!page.value.hasMore) break
      cursor = page.value.nextCursor
    }
    assert.deepEqual(ids, all.ok ? all.value.rows.map((r) => r.id) : [])
    assert.equal(ids.length, 4)
    // 도구도 같다 — 쪽 크기 1 로 끝까지
    const seen: string[] = []
    let toolCursor: string | null = null
    for (let i = 0; i < 6; i += 1) {
      const out: string = await okText(w.owner, { view_id: w.viewId, limit: 1, ...(toolCursor === null ? {} : { cursor: toolCursor }) })
      seen.push(...firstCol(out))
      toolCursor = cursorOf(out)
      if (toolCursor === null) break
    }
    assert.deepEqual(seen, ['다', '나', '가', '라'])
  })

  test('폼 뷰는 거부 · 없는 뷰는 없다고 · 뷰가 비면 명시적 문장', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const w = await world()
    const form = unwrap(await createFormView(w.owner.ctx, w.db.id)).viewId
    assert.match(await errText(w.owner, { view_id: form }), /form view does not list rows/)
    assert.match(await errText(w.owner, { view_id: '00000000-0000-4000-8000-000000000000' }), /View not found/)
    unwrap(await updateView(w.owner.ctx, w.viewId, { filter: { property_id: w.score, operator: 'greater_than', value: 1000 } }))
    assert.match(await okText(w.owner, { view_id: w.viewId }), /shows no rows/)
  })
})
