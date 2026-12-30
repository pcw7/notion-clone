/**
 * MCP 서버 — 쓰기 도구 셋 (MC-2 · F-09-19 · DB · Valkey)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-2]
 *
 * HTTP 수준(`handleMcpPost`)으로 부른다 — 읽은 것은 같은 길의 `fetch` 로 다시 읽어 확인한다.
 *
 *   ★ create-pages — 페이지 밑 · 데이터 소스 행(속성 종류별 · 없는 옵션 거부 · 못 받는 종류의 문장) · Markdown 왕복 · 한 번에 20개 · 출처 `api`
 *   ★ update-page — append · replace_text(0건 · 여러 건 · all · 서식 걸침) · 속성 · 델타만(사람이 쓴 것이 남는다) · **원자성**
 *   ★ 권한 — 잠긴 페이지 · 읽기만 되는 사람 · 볼 수 없는 것 = 없는 것 = 휴지통 · 정책 꺼짐 · 삭제 · 옮기기 도구 없음
 *   ★ create-comment · 호출 기록(만든 · 고친 페이지가 target_id)
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { createPage } from '../block/page.ts'
import { trashPage } from '../block/trash.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { pageMentionRun, textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import { addRelationProperty } from '../database/relation.ts'
import { createRow } from '../database/row.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { asBlockId } from '../ids.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE, handleMcpPost } from './server.ts'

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

// ── 부르기 ──────────────────────────────────────────────────

type Caller = Actor & { readonly api: string; readonly apiId: string; readonly ws: string }

async function withToken(actor: Actor, ws: string): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: 'MCP 쓰기 시험' })
  if (!made.ok) throw new Error(made.reason)
  return { ...actor, api: made.value.token, apiId: made.value.summary.id, ws }
}

async function workspace(name: string) {
  const ws = await createBareWorkspace(name)
  const owner = await withToken(await joinAs(ws, await createUser(`${name} 소유자`), 'owner'), ws)
  const member = await withToken(await joinAs(ws, await createUser(`${name} 멤버`), 'member'), ws)
  return { ws, owner, member }
}

const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Reply = { readonly status: number; readonly body: any }

async function modern(who: Caller, method: string, params: Record<string, unknown> = {}): Promise<Reply> {
  await reset(MCP_RATE_NAMESPACE, who.apiId)
  await reset(MCP_SEARCH_RATE_NAMESPACE, who.apiId)
  const name: Record<string, string> = typeof params.name === 'string' ? { 'mcp-name': params.name } : {}
  const res = await handleMcpPost(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${who.api}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': method,
        ...name,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: META } }),
    }),
  )
  const text = await res.text()
  return { status: res.status, body: text === '' ? null : JSON.parse(text) }
}

const call = (who: Caller, name: string, args: unknown) => modern(who, 'tools/call', { name, arguments: args })

type Out = { readonly text: string; readonly isError: boolean }
async function run(who: Caller, name: string, args: unknown): Promise<Out> {
  const r = await call(who, name, args)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return { text: r.body.result.content[0].text as string, isError: r.body.result.isError === true }
}
const okText = async (who: Caller, name: string, args: unknown): Promise<string> => {
  const r = await run(who, name, args)
  assert.equal(r.isError, false, r.text)
  return r.text
}
const errText = async (who: Caller, name: string, args: unknown): Promise<string> => {
  const r = await run(who, name, args)
  assert.equal(r.isError, true, r.text)
  return r.text
}

/** 만든 페이지 줄들의 id(문서 순서). */
const idsIn = (text: string): string[] => [...text.matchAll(/id: ([0-9a-f-]{36})/g)].map((m) => m[1])

/** `fetch` 로 읽은 페이지의 본문 Markdown — 머리와 `---` 로 갈린다. */
async function bodyOf(who: Caller, id: string): Promise<string> {
  const text = await okText(who, 'fetch', { id })
  const body = text.split('\n\n---\n\n').slice(1).join('\n\n---\n\n').trim()
  // 내보내기는 본문 맨 앞에 제목 헤딩 한 줄을 붙인다 — 본문만 본다
  return body.replace(/^# [^\n]*(\n\n|$)/, '')
}

const must = <T>(r: { ok: boolean; value?: T; reason?: string }, what: string): T => {
  if (!r.ok) throw new Error(`${what} 준비 실패: ${r.reason}`)
  return r.value as T
}

const para = (...runs: ReturnType<typeof textRun>[]): EditorBlock => ({ id: randomUUID(), type: 'paragraph', title: runs })

async function setBody(who: Actor, pageId: string, blocks: EditorBlock[]): Promise<void> {
  const body = await loadPageBody(who.ctx, pageId as never)
  assert.ok(body !== null)
  const saved = await savePageBody(who.ctx, pageId as never, { blocks }, { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

const callRows = (tokenId: string) =>
  query<{ tool: string; status: string; args_digest: string; target_id: string | null }>(`SELECT tool, status, args_digest, target_id FROM mcp_tool_call WHERE api_token_id = $1 ORDER BY created_at, id`, [tokenId])

const updateOrigins = (pageId: string) => query<{ origin: string; actor_id: string | null }>(`SELECT origin, actor_id FROM doc_update WHERE page_id = $1 ORDER BY seq`, [pageId])

/** 여러 종류의 속성을 가진 표 하나. */
async function makeTable(owner: Caller, name: string) {
  const table = must(await createDatabase(owner.ctx, { name }), '표')
  const ds = table.dataSourceId
  const other = must(await createDatabase(owner.ctx, { name: `${name} 대상` }), '대상 표')
  for (const [propName, type] of [
    ['메모', 'rich_text'],
    ['수량', 'number'],
    ['단계', 'select'],
    ['태그', 'multi_select'],
    ['진행', 'status'],
    ['마감', 'date'],
    ['완료', 'checkbox'],
    ['링크', 'url'],
    ['메일', 'email'],
    ['전화', 'phone_number'],
    ['담당', 'people'],
    ['첨부', 'files'],
    ['만든 시각', 'created_time'],
  ] as const) {
    must(await addProperty(owner.ctx, ds, { name: propName, type }), propName)
  }
  must(await addRelationProperty(owner.ctx, ds, { name: '관련', targetDataSourceId: other.dataSourceId }), '관련')
  let schema = must(await getSchema(owner.ctx, ds), '스키마')
  const idOf = (n: string) => schema.properties.find((p) => p.name === n)!.id
  for (const o of ['초안', '검토']) must(await addSelectOption(owner.ctx, ds, idOf('단계'), { name: o, color: 'blue' }), o)
  for (const o of ['급함', '나중']) must(await addSelectOption(owner.ctx, ds, idOf('태그'), { name: o, color: 'red' }), o)
  schema = must(await getSchema(owner.ctx, ds), '스키마')
  const titleId = schema.properties.find((p) => p.type === 'title')!.id
  const statusNames = (schema.properties.find((p) => p.name === '진행')!.options ?? []).map((o) => o.name)
  return { table, ds, titleId, statusNames, rows: () => query<{ id: string }>(`SELECT id FROM page WHERE data_source_id = $1`, [ds]) }
}

// ── 도구 목록 ───────────────────────────────────────────────

describe('쓰기 도구 — 목록 · 주석 · 없는 도구', () => {
  test('★ tools/list — 읽기 둘 다음 쓰기 셋 · 주석 · 영어 설명 · 삭제 · 휴지통 · 옮기기 도구는 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MC2 목록')
    const l = await modern(member, 'tools/list')
    const tools = l.body.result.tools as { name: string; description: string; annotations: Record<string, boolean>; inputSchema: { required: string[] } }[]
    assert.deepEqual(tools.map((x) => x.name), ['search', 'fetch', 'search-skills', 'query-data-source', 'create-pages', 'update-page', 'create-comment'])
    const by = Object.fromEntries(tools.map((x) => [x.name, x]))
    assert.deepEqual(
      ['create-pages', 'update-page', 'create-comment'].map((n) => [by[n].annotations.readOnlyHint, by[n].annotations.destructiveHint, by[n].annotations.idempotentHint]),
      [[false, false, false], [false, true, false], [false, false, false]],
    )
    for (const x of tools) assert.match(x.description, /^[\x20-\x7e]+$/, `${x.name} 영어 설명`)
    assert.match(by['update-page'].description, /deltas only/i)
    assert.match(by['update-page'].description, /Fetch the page first/)
    assert.deepEqual(by['create-pages'].inputSchema.required, ['parent', 'pages'])
    for (const gone of ['delete-page', 'trash-page', 'move-page', 'archive-page', 'replace-page']) {
      const r = await call(member, gone, {})
      assert.equal(r.body.error?.code, -32602, gone)
      assert.match(r.body.error.message, /Unknown tool/)
    }
  })
})

// ── create-pages ────────────────────────────────────────────

describe('create-pages', () => {
  test('★ 페이지 밑 — 둘을 한 번에 · Markdown 본문 · fetch 로 다시 읽는다 · 출처 api · 만든 이는 토큰의 사람 · 호출 기록(target = 첫째)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 만들기')
    const parent = await createPage(owner.ctx, { title: [textRun('만들기 부모')] })
    const text = await okText(member, 'create-pages', {
      parent: { page_id: parent.id },
      pages: [
        { title: '첫 장', content: '# 소제목\n\n문단 **굵게** 와 `코드`\n\n- 하나\n- 둘\n\n```ts\nconst a = 1\n```\n' },
        { title: '둘째 장' },
      ],
    })
    assert.match(text, /^Created 2 pages:/)
    const [first, second] = idsIn(text)
    assert.ok(first && second)
    assert.match(text, /\*\*첫 장\*\* — id: .* — URL: http/)

    const body = await bodyOf(member, first)
    assert.match(body, /^# 소제목/)
    assert.match(body, /문단 \*\*굵게\*\* 와 `코드`/)
    assert.match(body, /- 하나\n- 둘/)
    assert.match(body, /```typescript\nconst a = 1\n```/)
    assert.match(await okText(member, 'fetch', { id: second }), /^Page: 둘째 장/)
    // 부모의 하위로 달린다
    assert.match(await okText(member, 'fetch', { id: parent.id }), /Sub-pages:[\s\S]*첫 장[\s\S]*둘째 장/)

    const origins = await updateOrigins(first)
    assert.equal(origins.at(-1)?.origin, 'api', '본문의 마지막 쓰기는 출처 api(앞의 import 는 새 페이지의 빈 시작 본문)')
    assert.equal(origins.at(-1)?.actor_id, member.userId)
    const row = await query<{ created_by: string }>(`SELECT created_by FROM block WHERE id = $1`, [first])
    assert.equal(row[0].created_by, member.userId)

    const log = await callRows(member.apiId)
    assert.deepEqual(log.map((r) => [r.tool, r.status, r.target_id]), [['create-pages', 'ok', first], ['fetch', 'ok', first], ['fetch', 'ok', second], ['fetch', 'ok', parent.id]])
    assert.match(log[0].args_digest, /^[0-9a-f]{64}$/, '인자 원문은 남지 않는다')
  })

  test('★ 우리 내보내기 Markdown 을 읽고 다시 쓰면 같은 모양이 된다(왕복)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 왕복')
    const parent = await createPage(owner.ctx, { title: [textRun('왕복 부모')] })
    const source = await createPage(owner.ctx, { parentPageId: parent.id, title: [textRun('원본')] })
    const md = [
      '# 큰 제목',
      '',
      '## 중간 제목',
      '',
      '본문 *기울임* **굵게** ~~취소~~ [링크](https://example.com/a)',
      '',
      '1. 첫째',
      '2. 둘째',
      '',
      '- [ ] 할 일',
      '- [x] 한 일',
      '',
      '> 인용문',
      '',
      '---',
      '',
      '```python',
      'print("hi")',
      '```',
    ].join('\n')
    const made = idsIn(await okText(owner, 'create-pages', { parent: { page_id: parent.id }, pages: [{ title: '원본 사본', content: md }] }))[0]
    const body = await bodyOf(owner, made)
    // 읽고 다시 쓴다
    const again = idsIn(await okText(owner, 'create-pages', { parent: { page_id: parent.id }, pages: [{ title: '다시', content: body }] }))[0]
    assert.equal(await bodyOf(owner, again), body)
    assert.ok(source.id && member.userId)
  })

  test('★ 데이터 소스 행 — 속성 종류별로 만들고 fetch 로 읽으면 같은 값 · 제목은 title 인자', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 행')
    const { ds, statusNames } = await makeTable(owner, '쓰기 표')
    const pick = statusNames[0]
    const text = await okText(member, 'create-pages', {
      parent: { data_source_id: ds },
      pages: [
        {
          title: '새 행',
          content: '행 본문입니다',
          properties: { 메모: '긴 메모', 수량: 7, 단계: '검토', 태그: ['급함', '나중'], 진행: pick, 마감: { start: '2026-12-25', end: '2026-12-28' }, 완료: true, 링크: 'https://example.com', 메일: 'a@b.co', 전화: '010-0000-0000' },
        },
      ],
    })
    assert.match(text, /^Created 1 page \(database rows\):/)
    const id = idsIn(text)[0]
    const read = await okText(member, 'fetch', { id })
    assert.match(read, /^Page: 새 행/)
    for (const line of ['- 메모: 긴 메모', '- 수량: 7', '- 단계: 검토', '- 태그: 급함, 나중', `- 진행: ${pick}`, '- 마감: 2026-12-25 → 2026-12-28', '- 완료: yes', '- 링크: https://example.com', '- 메일: a@b.co']) {
      assert.ok(read.includes(line), `${line}\n${read}`)
    }
    assert.match(read, /행 본문입니다/)
    assert.equal((await updateOrigins(id)).at(-1)?.origin, 'api')
    // 표의 행으로 보인다
    assert.match(await okText(member, 'fetch', { id: (await query<{ id: string }>(`SELECT owner_database_id AS id FROM data_source WHERE id = $1`, [ds]))[0].id }), /Rows: 1/)
  })

  test('★ 없는 옵션은 거부(있는 옵션을 알려 준다) · 못 받는 종류는 영어 문장 · 틀린 값 하나면 아무것도 만들지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 거부')
    const { ds, rows } = await makeTable(owner, '거부 표')
    const noOption = await errText(member, 'create-pages', { parent: { data_source_id: ds }, pages: [{ title: '가', properties: { 단계: '없는 단계' } }] })
    assert.match(noOption, /pages\[0\]: Property "단계" has no option named "없는 단계"\. Available options: "초안", "검토"/)
    assert.match(noOption, /Nothing was created\./)
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ 담당: ['x'] }, /person property.*can't set.*ask a person to assign people in the app/],
      [{ 관련: [] }, /relation property.*can't set.*ask a person to link pages in the app/],
      [{ 첨부: [] }, /files property.*can't set.*ask a person to attach files in the app/],
      [{ '만든 시각': '2026-01-01' }, /computed property \(created_time\).*Leave it out/],
    ]
    for (const [properties, re] of cases) {
      const r = await errText(member, 'create-pages', { parent: { data_source_id: ds }, pages: [{ title: '나', properties }] })
      assert.match(r, re)
    }
    // 둘째 페이지가 틀리면 첫째도 만들지 않는다
    const mixed = await errText(member, 'create-pages', { parent: { data_source_id: ds }, pages: [{ title: '좋음', properties: { 수량: 1 } }, { title: '나쁨', properties: { 수량: 'x' } }] })
    assert.match(mixed, /pages\[1\]: Property "수량" \(number\) expects a number/)
    assert.equal((await rows()).length, 0, '틀린 값이 하나라도 있으면 아무 행도 만들지 않는다')
    // 모르는 속성 이름 — 있는 속성을 알려 준다
    assert.match(await errText(member, 'create-pages', { parent: { data_source_id: ds }, pages: [{ properties: { 없는칸: 1 } }] }), /"없는칸" is not a property here\. Available properties: .*"수량" \(number\)/)
    // 페이지 부모의 속성은 제목뿐
    const page = await createPage(owner.ctx, { title: [textRun('속성 없는 부모')] })
    assert.match(await errText(member, 'create-pages', { parent: { page_id: page.id }, pages: [{ properties: { 수량: 1 } }] }), /is not a property here/)
  })

  test('★ 한 번에 스물까지 · 스물하나는 거부 · 부모가 없거나 못 보면 같은 글 · 읽기만 되는 부모는 읽기 전용 글', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MC2 상한')
    const parent = await createPage(owner.ctx, { title: [textRun('상한 부모')] })
    const twenty = Array.from({ length: 20 }, (_, i) => ({ title: `쪽 ${i}` }))
    assert.match(await okText(member, 'create-pages', { parent: { page_id: parent.id }, pages: twenty }), /^Created 20 pages:/)
    assert.match(await errText(member, 'create-pages', { parent: { page_id: parent.id }, pages: [...twenty, { title: '넘침' }] }), /at most 20 pages per call/)

    const secret = await createPage(owner.ctx, { title: [textRun('비밀 부모')], privateTop: true })
    const hidden = await errText(member, 'create-pages', { parent: { page_id: secret.id }, pages: [{ title: 'x' }] })
    const missing = await errText(member, 'create-pages', { parent: { page_id: randomUUID() }, pages: [{ title: 'x' }] })
    assert.equal(hidden, missing, '볼 수 없는 것 = 없는 것')
    assert.match(hidden, /Parent not found or you don't have access\./)

    const reader = await withToken(await joinAs(ws, await createUser('MC2 읽기만'), 'member'), ws)
    must(await grantAccess(owner.ctx, secret.id, { type: 'user', id: reader.userId }, 'view'), '보기')
    assert.match(await errText(reader, 'create-pages', { parent: { page_id: secret.id }, pages: [{ title: 'x' }] }), /view-only/)
    const log = await callRows(reader.apiId)
    assert.deepEqual(log.map((r) => r.status), ['denied'])
  })

  test('★ 잠긴 부모는 쓰지 못한다 · 정책이 꺼지면 멤버의 쓰기도 막힌다(denied) · 소유자는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MC2 정책')
    const parent = await createPage(owner.ctx, { title: [textRun('정책 부모')] })
    await withTransaction((tx) => writeExportPolicyIn(tx, ws, false))
    try {
      for (const [name, args] of [
        ['create-pages', { parent: { page_id: parent.id }, pages: [{ title: 'x' }] }],
        ['update-page', { page_id: parent.id, title: '바꿈' }],
        ['update-page', { page_id: parent.id, content: [{ op: 'append', markdown: '정책이 막아야 하는 글' }] }],
        ['create-comment', { page_id: parent.id, text: '안녕' }],
      ] as const) {
        const r = await errText(member, name, args)
        assert.match(r, /export policy/)
      }
      assert.equal((await callRows(member.apiId)).every((r) => r.status === 'denied'), true)
      assert.match(await okText(owner, 'create-pages', { parent: { page_id: parent.id }, pages: [{ title: '소유자는 된다' }] }), /^Created 1 page:/)
    } finally {
      await withTransaction((tx) => writeExportPolicyIn(tx, ws, true))
    }
    assert.equal((await query(`SELECT 1 FROM block WHERE parent_id = $1 AND type = 'page'`, [parent.id])).length, 1, '막힌 동안은 아무것도 만들어지지 않았다')
  })
})

// ── update-page ─────────────────────────────────────────────

describe('update-page — 본문 델타', () => {
  test('★ append — 끝에 붙는다 · 앞 글은 그대로 · 출처 api · fetch 로 다시 읽는다 · target = 고친 페이지', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 붙이기')
    const page = await createPage(owner.ctx, { title: [textRun('붙일 페이지')] })
    await setBody(owner, page.id, [para(textRun('원래 글'))])
    const text = await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'append', markdown: '## 더한 제목\n\n- 더한 항목' }, { op: 'append', markdown: '또 하나' }] })
    assert.match(text, /^Updated page:/)
    assert.match(text, /appended 3 blocks/)
    assert.equal(await bodyOf(member, page.id), '원래 글\n\n## 더한 제목\n\n- 더한 항목\n\n또 하나')
    const origins = await updateOrigins(page.id)
    assert.equal(origins.at(-1)?.origin, 'api')
    assert.equal(origins.at(-1)?.actor_id, member.userId)
    assert.deepEqual((await callRows(member.apiId)).map((r) => [r.tool, r.target_id]).slice(0, 1), [['update-page', page.id]])
  })

  test('★ replace_text — 한 곳 · 0건(오류) · 여러 건(몇 건인지) · all · 서식 걸침 거부 · 서식 이어받기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 바꾸기')
    const page = await createPage(owner.ctx, { title: [textRun('바꿀 페이지')] })
    await setBody(owner, page.id, [para(textRun('사과 와 배')), para(textRun('사과 사과')), para(textRun('hello '), textRun('world', { bold: true })), para(textRun('굵은 '), textRun('글자', { bold: true }))])
    const send = (content: unknown[]) => run(member, 'update-page', { page_id: page.id, content })

    const none = await send([{ op: 'replace_text', find: '귤', replace: '감' }])
    assert.equal(none.isError, true)
    assert.match(none.text, /content\[0\]: text not found — fetch the page again/)

    const many = await send([{ op: 'replace_text', find: '사과', replace: '귤' }])
    assert.equal(many.isError, true)
    assert.match(many.text, /matches 3 places\. Use a longer "find"/)
    assert.match(many.text, /"all": true/)

    const span = await send([{ op: 'replace_text', find: 'lo wor', replace: 'XX' }])
    assert.equal(span.isError, true)
    assert.match(span.text, /different formatting/)
    // 실패는 아무것도 바꾸지 않는다
    assert.match(await bodyOf(member, page.id), /^사과 와 배\n\n사과 사과\n\nhello \*\*world\*\*/)

    const one = await send([{ op: 'replace_text', find: '와 배', replace: '와 감' }])
    assert.equal(one.isError, false, one.text)
    assert.match(one.text, /replaced 1 occurrence of text/)
    const all = await send([{ op: 'replace_text', find: '사과', replace: '귤', all: true }])
    assert.match(all.text, /replaced 3 occurrences of text/)
    // 서식이 같은 조각 안의 글은 서식을 이어받는다
    await send([{ op: 'replace_text', find: '글자', replace: '문장' }])
    assert.equal(await bodyOf(member, page.id), '귤 와 감\n\n귤 귤\n\nhello **world**\n\n굵은 **문장**')
  })

  test('★ 원자성 — 둘째 연산이 실패하면 첫째도 적용되지 않는다 · 속성이 틀려도 본문은 그대로 · 본문이 틀려도 속성은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 원자성')
    const page = await createPage(owner.ctx, { title: [textRun('원자성 페이지')] })
    await setBody(owner, page.id, [para(textRun('기준 글'))])
    const before = await updateOrigins(page.id)

    const failed = await run(member, 'update-page', {
      page_id: page.id,
      content: [{ op: 'append', markdown: '들어가면 안 되는 글' }, { op: 'replace_text', find: '기준', replace: '바뀐' }, { op: 'replace_text', find: '없는 글', replace: 'x' }],
    })
    assert.equal(failed.isError, true)
    assert.match(failed.text, /content\[2\]: text not found/)
    assert.match(failed.text, /Nothing was changed/)
    assert.equal(await bodyOf(member, page.id), '기준 글', '앞의 두 연산도 적용되지 않았다')
    assert.equal((await updateOrigins(page.id)).length, before.length, '본문 로그에 아무것도 쌓이지 않았다')

    // 제목(속성) 이 틀리면 본문 연산도 하지 않는다 — 데이터 소스 행에서
    const { ds, titleId } = await makeTable(owner, '원자성 표')
    const row = must(await createRow(owner.ctx, ds, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('행 제목')] } }] }), '행')
    await setBody(owner, row.id, [para(textRun('행 본문'))])
    const badProp = await run(member, 'update-page', { page_id: row.id, properties: { 단계: '없는 단계' }, content: [{ op: 'append', markdown: '들어가면 안 됨' }] })
    assert.equal(badProp.isError, true)
    assert.match(badProp.text, /no option named/)
    assert.equal(await bodyOf(member, row.id), '행 본문')
    // 본문 연산이 틀리면 속성도 바뀌지 않는다
    const badBody = await run(member, 'update-page', { page_id: row.id, properties: { 수량: 9 }, content: [{ op: 'replace_text', find: '없는 글', replace: 'x' }] })
    assert.equal(badBody.isError, true)
    assert.doesNotMatch(await okText(member, 'fetch', { id: row.id }), /수량: 9/)
  })

  test('★ 델타만 — 읽고-고치는 사이 사람이 쓴 것은 남는다 · 사람이 이미 고친 글은 못 찾는다(덮어쓰지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 동시')
    const page = await createPage(owner.ctx, { title: [textRun('동시 편집')] })
    await setBody(owner, page.id, [para(textRun('에이전트가 읽은 글')), para(textRun('사람이 곧 고칠 글'))])
    await okText(member, 'fetch', { id: page.id })
    // 읽은 뒤에 사람이 새 문단을 쓰고 한 문단을 고친다
    await setBody(owner, page.id, [para(textRun('에이전트가 읽은 글')), para(textRun('사람이 고친 글')), para(textRun('사람이 새로 쓴 글'))])
    // 에이전트의 델타는 자기 몫만 바꾼다
    await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'replace_text', find: '읽은 글', replace: '읽고 고친 글' }, { op: 'append', markdown: '에이전트가 붙인 글' }] })
    assert.equal(await bodyOf(member, page.id), '에이전트가 읽고 고친 글\n\n사람이 고친 글\n\n사람이 새로 쓴 글\n\n에이전트가 붙인 글')
    // 사람이 이미 고친 글은 낡은 글로 못 찾는다 — 오류가 다시 읽으라고 한다
    const stale = await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'replace_text', find: '사람이 곧 고칠 글', replace: '덮어쓰기' }] })
    assert.match(stale, /text not found — fetch the page again/)
    assert.match(await bodyOf(member, page.id), /사람이 고친 글/)
  })

  test('★ 속성 · 제목 — 행의 값을 고친다 · 없는 옵션 거부 · 비우기(null) · 페이지는 제목만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 속성')
    const { ds, titleId } = await makeTable(owner, '속성 표')
    const row = must(await createRow(owner.ctx, ds, { cells: [{ propertyId: titleId, value: { type: 'title', title: [textRun('옛 제목')] } }] }), '행')
    const done = await okText(member, 'update-page', { page_id: row.id, title: '새 제목', properties: { 수량: 3, 단계: '초안', 완료: false } })
    assert.match(done, /Changed: title; properties \(수량, 단계, 완료\)\./)
    let read = await okText(member, 'fetch', { id: row.id })
    assert.match(read, /^Page: 새 제목/)
    assert.match(read, /- 수량: 3/)
    assert.match(read, /- 단계: 초안/)
    await okText(member, 'update-page', { page_id: row.id, properties: { 수량: null, 단계: null } })
    read = await okText(member, 'fetch', { id: row.id })
    assert.doesNotMatch(read, /- 수량:/)
    assert.doesNotMatch(read, /- 단계:/)
    assert.match(await errText(member, 'update-page', { page_id: row.id, properties: { 단계: '없음' } }), /no option named "없음"/)

    const page = await createPage(owner.ctx, { title: [textRun('옛 페이지')] })
    await okText(member, 'update-page', { page_id: page.id, title: '바뀐 페이지' })
    assert.match(await okText(member, 'fetch', { id: page.id }), /^Page: 바뀐 페이지/)
    assert.match(await errText(member, 'update-page', { page_id: page.id, properties: { 수량: 1 } }), /is not a property here/)
    // 삭제 · 휴지통은 받지 않는다
    assert.match(await errText(member, 'update-page', { page_id: page.id, in_trash: true }), /"in_trash" is not a field/)
    assert.match(await okText(member, 'fetch', { id: page.id }), /^Page: 바뀐 페이지/)
  })

  test('★ 잠긴 페이지 · 읽기만 되는 사람 · 볼 수 없는 것 = 없는 것 = 휴지통 — 모델이 따라 할 문장', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MC2 권한')
    const locked = await createPage(owner.ctx, { title: [textRun('잠글 페이지')] })
    await setBody(owner, locked.id, [para(textRun('잠긴 글'))])
    must(await setPageLock(owner.ctx, locked.id, true), '잠금')
    for (const args of [
      { page_id: locked.id, title: '바꿈' },
      { page_id: locked.id, content: [{ op: 'append', markdown: '더함' }] },
      { page_id: locked.id, content: [{ op: 'replace_text', find: '잠긴', replace: '푼' }] },
    ]) {
      assert.equal(await errText(member, 'update-page', args), 'This page is locked. Ask a person to unlock it in the app.')
    }
    assert.equal(await bodyOf(member, locked.id), '잠긴 글')
    must(await setPageLock(owner.ctx, locked.id, false), '풀기')
    await okText(member, 'update-page', { page_id: locked.id, content: [{ op: 'append', markdown: '풀린 뒤' }] })

    const secret = await createPage(owner.ctx, { title: [textRun('비밀')], privateTop: true })
    await setBody(owner, secret.id, [para(textRun('비밀 글'))])
    const reader = await withToken(await joinAs(ws, await createUser('MC2 읽기만'), 'member'), ws)
    must(await grantAccess(owner.ctx, secret.id, { type: 'user', id: reader.userId }, 'view'), '보기')
    assert.match(await okText(reader, 'fetch', { id: secret.id }), /비밀 글/)
    for (const args of [{ page_id: secret.id, title: 'x' }, { page_id: secret.id, content: [{ op: 'append', markdown: 'x' }] }]) {
      assert.match(await errText(reader, 'update-page', args), /view-only/)
    }
    assert.equal(await bodyOf(owner, secret.id), '비밀 글')

    const hidden = await errText(member, 'update-page', { page_id: secret.id, title: 'x' })
    const missing = await errText(member, 'update-page', { page_id: randomUUID(), title: 'x' })
    assert.equal(hidden, missing)
    assert.match(hidden, /^Page not found or you don't have access\./)
    const gone = await createPage(owner.ctx, { title: [textRun('버릴 것')] })
    await trashPage(owner.ctx, asBlockId(gone.id))
    assert.equal(await errText(owner, 'update-page', { page_id: gone.id, title: 'x' }), missing, '휴지통 = 없는 것')
    assert.equal(await errText(owner, 'create-comment', { page_id: gone.id, text: 'x' }), missing)
    const statuses = (await callRows(member.apiId)).map((r) => r.status)
    assert.deepEqual(statuses.slice(-2), ['denied', 'denied'])
  })
})

// ── update-page — Markdown 엔진 (MD-4) ────────────────────────

/** 본문 블록들(id 로 견주려고). */
async function blocksOf(who: Actor, pageId: string): Promise<EditorBlock[]> {
  const body = await loadPageBody(who.ctx, pageId as never)
  assert.ok(body !== null)
  return [...body.doc.blocks]
}
const plainOf = (b: EditorBlock): string => b.title.map((r) => r.plain_text).join('')

async function hide(owner: Actor, pageId: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

describe('update-page — Markdown 엔진(update · insert · allow_deleting_content · MD-4)', () => {
  test('★ tools/list — 입력 스키마에 update · insert · allow_deleting_content · 설명에 replace_text 와의 차이 · replace_content 는 열지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { member } = await workspace('MD4 목록')
    const l = await modern(member, 'tools/list')
    const tool = (l.body.result.tools as { name: string; description: string; inputSchema: { properties: Record<string, { items?: { properties: { op: { enum: string[] } } } }> } }[]).find((x) => x.name === 'update-page')!
    assert.deepEqual(tool.inputSchema.properties.content!.items!.properties.op.enum, ['update', 'insert', 'append', 'replace_text'])
    assert.ok('allow_deleting_content' in tool.inputSchema.properties)
    assert.match(tool.description, /update.*finds text exactly as fetch shows it/)
    assert.match(tool.description, /replace_text.*inside one formatting run of one block \(use update/)
    assert.doesNotMatch(tool.description, /replace_content/)
    assert.match(await errText(member, 'update-page', { page_id: randomUUID(), content: [{ op: 'replace_content', markdown: 'x' }] }), /There is no operation that replaces the whole page/)
  })

  test('★ update — 블록을 넘는 일치 · 손대지 않은 블록의 id 와 색 · 여럿은 오류 · replace_all_matches · no_match 는 오류(아무것도 안 바뀐다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD4 바꾸기')
    const a = para(textRun('첫째 문단'))
    const b = para(textRun('둘째 '), textRun('굵은', { bold: true }), textRun(' 문단'))
    const c = { ...para(textRun('셋째 문단')), format: { block_color: 'red' } } as EditorBlock
    const d = para(textRun('반복 반복'))
    const page = await createPage(owner.ctx, { title: [textRun('엔진 바꾸기')] })
    await setBody(owner, page.id, [a, b, c, d])
    const before = await updateOrigins(page.id)

    // 서식 · 블록 경계를 넘는 일치 — fetch 가 보여 주는 글 그대로
    const out = await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '둘째 **굵은** 문단\n\n셋째', new_str: '둘째 바뀐 글\n\n셋째' }] })
    assert.match(out, /edited text with 1 update/)
    assert.equal(await bodyOf(member, page.id), '첫째 문단\n\n둘째 바뀐 글\n\n셋째 문단\n\n반복 반복')
    const after = await blocksOf(owner, page.id)
    assert.equal(after[0]!.id, a.id, '손대지 않은 첫 블록은 id 그대로')
    assert.equal(after[3]!.id, d.id, '손대지 않은 끝 블록은 id 그대로')
    assert.equal((await updateOrigins(page.id)).at(-1)?.origin, 'api')
    assert.ok((await updateOrigins(page.id)).length > before.length)

    // 여럿 — 오류 · 아무것도 안 바뀐다
    const many = await run(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '반복', new_str: '한번' }] })
    assert.equal(many.isError, true)
    assert.match(many.text, /content\[0\]: old_str "반복" matches 2 places/)
    assert.match(many.text, /Nothing was changed/)
    assert.equal(await bodyOf(member, page.id), '첫째 문단\n\n둘째 바뀐 글\n\n셋째 문단\n\n반복 반복')
    // replace_all_matches
    await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '반복', new_str: '한번', replace_all_matches: true }] })
    assert.equal(plainOf((await blocksOf(owner, page.id))[3]!), '한번 한번')
    // no_match
    const none = await run(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '없는 글', new_str: 'x' }] })
    assert.equal(none.isError, true)
    assert.match(none.text, /content\[0\]: old_str "없는 글" was not found in the page/)
    assert.match(none.text, /Nothing was changed/)
    assert.equal(await bodyOf(member, page.id), '첫째 문단\n\n둘째 바뀐 글\n\n셋째 문단\n\n한번 한번')
  })

  test('★ 엄격 파서 거절 · 보이지 않는 것(자리 표시 · 볼 수 없는 멘션) 막기', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD4 엄격')
    const odd = { id: randomUUID(), type: 'unsupported', title: [], properties: { original_type: 'future_widget' } } as unknown as EditorBlock
    const secret = await createPage(owner.ctx, { title: [textRun('엄격 비밀')] })
    await hide(owner, secret.id)
    const ment = para(textRun('보라: '), { ...pageMentionRun(secret.id), plain_text: '엄격 비밀' }, textRun(' 끝'))
    const page = await createPage(owner.ctx, { title: [textRun('엄격 페이지')] })
    await setBody(owner, page.id, [para(textRun('앞쪽')), odd, para(textRun('뒤쪽')), ment])

    // 엄격 파서 — 우리가 못 담는 HTML 은 거절(조용히 버리지 않는다)
    const html = await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '앞쪽', new_str: '<span style="color:red">앞</span>' }] })
    assert.match(html, /content\[0\]: .*parts the page can't hold exactly.*HTML/)
    assert.match(await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'insert', markdown: '<div>x</div>' }] }), /parts the page can't hold exactly/)
    // 자리 표시 주석 · 볼 수 없는 멘션은 못 건드린다
    assert.match(await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: 'future_widget', new_str: 'x' }] }), /placeholder comment/)
    assert.match(await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: 'inaccessible', new_str: 'x' }] }), /mention of a page you can't see/)
    // 같은 블록의 다른 글을 고쳐도 멘션은 남는다
    await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '끝', new_str: '마침' }] })
    const kept = (await blocksOf(owner, page.id)).find((b) => b.id === ment.id)!
    assert.equal(kept.title.find((r) => r.type === 'mention')?.mention?.page && (kept.title.find((r) => r.type === 'mention')!.mention!.page as { id: string }).id, secret.id)
    assert.ok(plainOf(kept).endsWith('마침'))
  })

  test('★ 하위 페이지를 지우는 편집은 allow_deleting_content 가 필요하다(오류 글에 이름) · 볼 수 없는 것은 플래그로도 못 지운다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD4 지우기')
    const parent = await createPage(owner.ctx, { title: [textRun('지우기 부모')] })
    const child = await createPage(owner.ctx, { title: [textRun('지울 하위 페이지')], parentPageId: parent.id })
    const secret = await createPage(owner.ctx, { title: [textRun('숨은 하위 페이지')], parentPageId: parent.id })
    await hide(owner, secret.id)
    const body0 = await blocksOf(owner, parent.id)
    const keep = para(textRun('남는 글'))
    await setBody(owner, parent.id, [keep, body0.find((b) => b.id === child.id)!, body0.find((b) => b.id === secret.id)!])
    const seen = await bodyOf(member, parent.id)
    const link = seen.split('\n').find((l) => l.startsWith('[지울 하위 페이지]'))!

    const refused = await errText(member, 'update-page', { page_id: parent.id, content: [{ op: 'update', old_str: link, new_str: '' }] })
    assert.match(refused, /would delete a child page or database: "지울 하위 페이지"/)
    assert.match(refused, /Set allow_deleting_content to true/)
    assert.ok((await bodyOf(member, parent.id)).includes('[지울 하위 페이지]'), '거절은 아무것도 지우지 않는다')
    // 볼 수 없는 하위 페이지의 자리 표시 — 플래그가 있어도 막힌다
    assert.match(
      await errText(member, 'update-page', { page_id: parent.id, allow_deleting_content: true, content: [{ op: 'update', old_str: '<!-- unknown block type="page" reason="forbidden" -->', new_str: '' }] }),
      /placeholder comment/,
    )
    // 보이는 하위 페이지는 플래그가 있으면 지워진다 · 숨은 하위는 그 자리에 남는다
    await okText(member, 'update-page', { page_id: parent.id, allow_deleting_content: true, content: [{ op: 'update', old_str: link, new_str: '' }] })
    assert.deepEqual((await blocksOf(owner, parent.id)).map((b) => b.id), [keep.id, secret.id])
    assert.match(await errText(member, 'update-page', { page_id: parent.id, allow_deleting_content: 'yes', content: [{ op: 'update', old_str: 'a', new_str: 'b' }] }), /allow_deleting_content" must be true or false/)
  })

  test('★ insert — start · end · after(블록 끝이면 새 블록) · 없는 자리는 오류 · 손댄 블록만 바뀐다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD4 끼우기')
    const a = { ...para(textRun('가 문단 끝')), format: { block_color: 'red' } } as EditorBlock
    const b = para(textRun('나 문단 끝'))
    const page = await createPage(owner.ctx, { title: [textRun('엔진 끼우기')] })
    await setBody(owner, page.id, [a, b])
    const done = await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'insert', markdown: '처음 글', position: 'start' }, { op: 'insert', markdown: '끝 글' }, { op: 'insert', markdown: '사이 글', after: '가...문단 끝' }] })
    assert.match(done, /inserted Markdown 3 times/)
    assert.equal(await bodyOf(member, page.id), '처음 글\n\n가 문단 끝\n\n사이 글\n\n나 문단 끝\n\n끝 글')
    const after = await blocksOf(owner, page.id)
    assert.equal(after[1]!.id, a.id)
    assert.equal(after[1]!.format?.block_color, 'red')
    assert.equal(after[3]!.id, b.id)
    assert.match(await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'insert', markdown: 'x', after: '없는 글...없는 끝' }] }), /content\[0\]: after "없는 글\.\.\.없는 끝" was not found/)
    assert.match(await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'insert', markdown: 'x', after: '가', position: 'end' }] }), /takes "after" or "position", not both/)
  })

  test('★ 원자성 — 뒤 연산이 틀리면 앞 연산(옛 연산 · 새 연산 섞어서)도 적용되지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD4 원자성')
    const page = await createPage(owner.ctx, { title: [textRun('엔진 원자성')] })
    await setBody(owner, page.id, [para(textRun('기준 글')), para(textRun('다음 글'))])
    const before = await updateOrigins(page.id)
    const failed = await run(member, 'update-page', {
      page_id: page.id,
      content: [{ op: 'append', markdown: '들어가면 안 되는 글' }, { op: 'update', old_str: '기준 글', new_str: '바뀐 글' }, { op: 'insert', markdown: '들어가면 안 되는 글 둘', position: 'start' }, { op: 'update', old_str: '없는 글', new_str: 'x' }],
    })
    assert.equal(failed.isError, true)
    assert.match(failed.text, /content\[3\]: old_str "없는 글" was not found/)
    assert.match(failed.text, /Nothing was changed/)
    assert.equal(await bodyOf(member, page.id), '기준 글\n\n다음 글')
    assert.equal((await updateOrigins(page.id)).length, before.length, '본문 로그에 아무것도 쌓이지 않았다')
    // 앞 연산의 결과를 뒤 연산이 본다(차례대로)
    await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '기준 글', new_str: '새 글' }, { op: 'update', old_str: '새 글', new_str: '최종 글' }, { op: 'replace_text', find: '다음', replace: '그다음' }, { op: 'append', markdown: '끝에' }] })
    assert.equal(await bodyOf(member, page.id), '최종 글\n\n그다음 글\n\n끝에')
  })

  test('★ 옛 연산은 그대로 된다 — append(느슨한 Markdown) · replace_text(평문 한 서식 조각 안) (읽기 전용 토큰이 update-page 를 못 보는 것은 token-capabilities.db.test.ts 가 지킨다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD4 호환')
    const page = await createPage(owner.ctx, { title: [textRun('호환 페이지')] })
    await setBody(owner, page.id, [para(textRun('사과 '), textRun('배', { bold: true }))])
    await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'replace_text', find: '사과', replace: '귤' }, { op: 'append', markdown: '덧붙임' }] })
    assert.equal(await bodyOf(member, page.id), '귤 **배**\n\n덧붙임')
    // replace_text 는 서식 조각을 넘지 못한다 — 같은 글을 update 는 넘는다
    assert.match(await errText(member, 'update-page', { page_id: page.id, content: [{ op: 'replace_text', find: '귤 배', replace: '감' }] }), /different formatting/)
    await okText(member, 'update-page', { page_id: page.id, content: [{ op: 'update', old_str: '귤 **배**', new_str: '감' }] })
    assert.equal(await bodyOf(member, page.id), '감\n\n덧붙임')
  })
})

// ── create-comment ──────────────────────────────────────────

describe('create-comment', () => {
  test('★ 페이지에 코멘트 — 앱의 코멘트 길 · 토큰의 사람이 쓴 이 · 호출 기록 · 빈 글 · 긴 글 거부', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 코멘트')
    const page = await createPage(owner.ctx, { title: [textRun('코멘트 페이지')] })
    const text = await okText(member, 'create-comment', { page_id: page.id, text: '에이전트의 코멘트입니다' })
    const commentId = text.match(/comment id: ([0-9a-f-]{36})/)![1]
    const row = await query<{ created_by: string }>(`SELECT created_by FROM comment WHERE id = $1`, [commentId])
    assert.equal(row.length, 1)
    assert.equal(row[0].created_by, member.userId)
    assert.match(await errText(member, 'create-comment', { page_id: page.id, text: '   ' }), /non-empty string/)
    assert.match(await errText(member, 'create-comment', { page_id: page.id, text: 'x'.repeat(2001) }), /too long/)
    assert.equal(await errText(member, 'create-comment', { page_id: randomUUID(), text: 'x' }), "Page not found or you don't have access. Use search to find it again.")
    const log = await callRows(member.apiId)
    assert.deepEqual(log.slice(0, 1).map((r) => [r.tool, r.status, r.target_id]), [['create-comment', 'ok', page.id]])
  })

  test('볼 수 없는 페이지에는 코멘트도 못 단다(없는 것과 같은 글)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MC2 코멘트 권한')
    const secret = await createPage(owner.ctx, { title: [textRun('비밀 코멘트')], privateTop: true })
    assert.match(await errText(member, 'create-comment', { page_id: secret.id, text: 'x' }), /^Page not found or you don't have access\./)
  })
})
