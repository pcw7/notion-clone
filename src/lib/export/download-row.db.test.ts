/**
 * 행 페이지 내보내기 — RX-1 (DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 루트가 데이터베이스의 **행**이면 그 행의 파일은 데이터베이스 ZIP 속 같은 행의 파일과 **같은 글**이다 — 본문 앞에 속성 줄(Markdown · HTML 둘 다)
 *   ② 속성 줄의 열은 그 행의 데이터베이스의 것 — 고유 ID · 만든 시각 같은 셀 아닌 열도 같다 · 개수는 페이지 1(표의 행으로 세지 않는다)
 *   ③ 같은 문 — 내보내기 금지 설정은 멤버에게 policy_disabled · 소유자는 통과 · 볼 수 없는 행은 not_found · 거기서 열 이름이 새지 않는다
 *   ④ "Markdown 으로 복사"(MD-5)도 행에서 같은 속성 줄이 앞에 붙는다 — 공개 API 의 읽기는 그대로(본문만)
 *   ⑤ 인쇄(EX-3)는 행도 한 장짜리 문서다
 *
 * DDL 을 쓰지 않는다 — 정책은 `writeExportPolicyIn` 으로만 바꾼다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import type { ApiLinks } from '../api/rich-text.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { addProperty } from '../database/property.ts'
import { addSelectOption } from '../database/property-options.ts'
import { getSchema } from '../database/property-schema.ts'
import { createRow } from '../database/row.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { withTransaction } from '../db/tx.ts'
import { grantAccess, revokeAccess } from '../permissions/acl.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { prepareExport, type PrepareOptions, type PreparedExport } from './download.ts'
import { copyPageMarkdown } from './page-markdown-copy.ts'
import { readPageMarkdown } from './page-markdown.ts'
import { preparePrint } from './print.ts'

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
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
  }
})

// ── 도우미 ────────────────────────────────────────────────────────────

const LINKS: ApiLinks = { origin: 'https://x', pageUrl: (id) => `https://x/${id}`, fileUrl: () => ({ url: 'https://x/f', expiry_time: '2099-01-01T00:00:00.000Z' }) }

async function freshWorkspace(): Promise<{ workspaceId: Awaited<ReturnType<typeof createBareWorkspace>>; owner: Actor; member: Actor }> {
  const workspaceId = await createBareWorkspace('행 내보내기')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('멤버'), 'member')
  return { workspaceId, owner, member }
}

async function prep(actor: Actor, rootId: string, options: PrepareOptions = {}): Promise<PreparedExport> {
  const result = await prepareExport(actor.ctx, { kind: 'page', rootId }, options)
  assert.equal(result.ok, true, result.ok ? '' : result.reason)
  if (!result.ok) throw new Error('unreachable')
  return result.value
}

const textOf = (ready: PreparedExport, path: string): string => {
  const entry = ready.plan.entries.find((e) => e.path === path)
  assert.ok(entry !== undefined && entry.kind === 'text', `${path} 가 있다 — ${ready.plan.entries.map((e) => e.path).join(' | ')}`)
  return entry.text
}

type Fixture = { readonly databaseId: string; readonly dataSourceId: string; readonly rowId: string; readonly otherRowId: string }

/** 열 셋(상태 · 메모 · 번호[고유 ID])과 행 둘 — 첫 행은 값이 있고 둘째는 비어 있다. 첫 행 본문에 문단 하나. */
async function makeTable(owner: Actor, name = '할 일'): Promise<Fixture> {
  const created = await createDatabase(owner.ctx, { name })
  if (!created.ok) throw new Error('unreachable')
  const { id: databaseId, dataSourceId } = created.value
  for (const [propName, type] of [['상태', 'select'], ['메모', 'rich_text']] as const) {
    const added = await addProperty(owner.ctx, dataSourceId, { name: propName, type })
    if (!added.ok) throw new Error(added.reason)
  }
  const added = await addProperty(owner.ctx, dataSourceId, { name: '번호', type: 'unique_id', prefix: 'tk' })
  if (!added.ok) throw new Error(added.reason)
  const schema = await getSchema(owner.ctx, dataSourceId)
  if (!schema.ok) throw new Error('unreachable')
  const idOf = (n: string): string => schema.value.properties.find((p) => p.name === n)?.id as string
  const option = await addSelectOption(owner.ctx, dataSourceId, idOf('상태'), { name: '진행 중' })
  if (!option.ok) throw new Error(option.reason)

  const first = await createRow(owner.ctx, dataSourceId, {
    cells: [
      { propertyId: idOf('이름'), value: { type: 'title', title: [textRun('첫 행')] } },
      { propertyId: idOf('상태'), value: { type: 'select', select: { id: option.value.option.id } } },
      { propertyId: idOf('메모'), value: { type: 'rich_text', rich_text: [textRun('별표 *가 든 메모')] } },
    ],
  })
  const second = await createRow(owner.ctx, dataSourceId, { cells: [{ propertyId: idOf('이름'), value: { type: 'title', title: [textRun('둘째 행')] } }] })
  if (!first.ok || !second.ok) throw new Error('unreachable')

  const body = await loadPageBody(owner.ctx, first.value.id as never)
  assert.ok(body !== null)
  const paragraph: EditorBlock = { id: randomUUID(), type: 'paragraph', title: [textRun('행 본문')] }
  const doc: EditorDoc = { blocks: [...body.doc.blocks, paragraph] }
  const saved = await savePageBody(owner.ctx, first.value.id as never, doc, { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
  return { databaseId, dataSourceId, rowId: first.value.id, otherRowId: second.value.id }
}

// ── ① 데이터베이스 안의 행과 같은 글 ───────────────────────────────────

describe('① 행이 루트 — 데이터베이스 ZIP 속 같은 행과 같은 글', () => {
  test('★ Markdown — 속성 줄이 본문 앞에 · 데이터베이스 내보내기 속 그 행의 파일과 글자까지 같다 · 개수는 페이지 1', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const fx = await makeTable(owner)

    const row = await prep(owner, fx.rowId)
    const table = await prep(owner, fx.databaseId)
    const text = textOf(row, '첫 행.md')
    assert.ok(text.includes('**상태**: 진행 중'), text)
    assert.ok(text.includes('**번호**: TK-1'), text)
    assert.ok(text.indexOf('**상태**') < text.indexOf('행 본문'), '속성 줄이 본문 앞이다')
    assert.equal(text, textOf(table, '할 일/첫 행.md'), '같은 행의 같은 글')
    assert.deepEqual(row.plan.report.counts, { pages: 1, databases: 0, rows: 0, attachments: 0 })
    assert.equal(row.fileName, '첫 행.zip')
    // 값이 하나도 없는 열은 줄이 없다(번호는 늘 있다)
    const other = await prep(owner, fx.otherRowId)
    assert.equal(textOf(other, '둘째 행.md'), textOf(table, '할 일/둘째 행.md'))
    assert.ok(!textOf(other, '둘째 행.md').includes('**상태**'))
  })

  test('★ HTML — 같은 행 · 같은 글 · 하위 페이지 빼기도 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const fx = await makeTable(owner)

    const row = await prep(owner, fx.rowId, { format: 'html' })
    const table = await prep(owner, fx.databaseId, { format: 'html' })
    const html = textOf(row, '첫 행.html')
    assert.ok(html.includes('상태') && html.includes('진행 중') && html.includes('TK-1'), html)
    assert.equal(html, textOf(table, '할 일/첫 행.html'))
    const single = await prep(owner, fx.rowId, { format: 'html', subpages: false })
    assert.equal(textOf(single, '첫 행.html'), html)
  })

  test('행 아래의 하위 페이지도 페이지와 같은 규칙 — 행 폴더 밑에 · 속성 줄 없이', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const fx = await makeTable(owner)
    await createPage(owner.ctx, { parentPageId: fx.rowId as never, title: titleFromPlainText('행의 하위') })

    const row = await prep(owner, fx.rowId)
    assert.deepEqual(row.plan.entries.map((e) => e.path), ['첫 행.md', '첫 행/행의 하위.md'])
    assert.ok(!textOf(row, '첫 행/행의 하위.md').includes('**상태**'))
    assert.deepEqual(row.plan.report.counts, { pages: 2, databases: 0, rows: 0, attachments: 0 })
  })
})

// ── ③ 같은 문 ─────────────────────────────────────────────────────────

describe('③ 같은 문 — 정책 · 권한은 페이지와 같다', () => {
  test('★ allow_export 꺼짐 — 멤버는 행도 policy_disabled · 소유자는 통과', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member } = await freshWorkspace()
    const fx = await makeTable(owner)
    await withTransaction((tx) => writeExportPolicyIn(tx, workspaceId, false))
    for (const format of ['markdown', 'html'] as const) {
      assert.deepEqual(await prepareExport(member.ctx, { kind: 'page', rootId: fx.rowId }, { format }), { ok: false, reason: 'policy_disabled' }, format)
      assert.equal((await prepareExport(owner.ctx, { kind: 'page', rootId: fx.rowId }, { format })).ok, true)
    }
    assert.deepEqual(await copyPageMarkdown(member.ctx, fx.rowId, LINKS), { ok: false, reason: 'policy_disabled' })
  })

  test('★ 볼 수 없는 데이터베이스의 행은 not_found — 열 이름 · 값이 새지 않는다 · 보이는 멤버는 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await freshWorkspace()
    const fx = await makeTable(owner)
    assert.equal((await prepareExport(member.ctx, { kind: 'page', rootId: fx.rowId })).ok, true)

    assert.equal((await grantAccess(owner.ctx, fx.databaseId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, fx.databaseId, { type: 'workspace_everyone' })).ok, true)
    assert.deepEqual(await prepareExport(member.ctx, { kind: 'page', rootId: fx.rowId }), { ok: false, reason: 'not_found' })
    assert.equal((await prepareExport(owner.ctx, { kind: 'page', rootId: fx.rowId })).ok, true)
  })

  test('행만 따로 열어 준 멤버 — 데이터베이스를 못 읽으면 속성 줄(열 이름)은 없다 · 본문은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await freshWorkspace()
    const fx = await makeTable(owner)
    assert.equal((await grantAccess(owner.ctx, fx.databaseId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, fx.databaseId, { type: 'workspace_everyone' })).ok, true)
    // 행에도 따로 열 수 있다(서버의 문) — 화면은 행에 공유를 세우지 않지만 데이터베이스를 못 읽는 사람이 행만 읽는 경우가 생길 수 있다
    assert.equal((await grantAccess(owner.ctx, fx.rowId, { type: 'user', id: member.userId }, 'view')).ok, true)

    const result = await prepareExport(member.ctx, { kind: 'page', rootId: fx.rowId })
    assert.equal(result.ok, true, '행은 따로 읽을 수 있다')
    if (!result.ok) throw new Error('unreachable')
    const text = textOf(result.value, '첫 행.md')
    assert.ok(!text.includes('상태') && !text.includes('TK-1') && !text.includes('진행 중'), text)
    assert.ok(text.includes('행 본문'))
    // 복사도 같다 — 데이터베이스를 못 읽는 사람에게 열 이름 · 값이 가지 않는다
    const copied = await copyPageMarkdown(member.ctx, fx.rowId, LINKS)
    assert.equal(copied.ok, true)
    if (!copied.ok) throw new Error('unreachable')
    assert.ok(!copied.markdown.includes('**') && copied.markdown.includes('행 본문'), copied.markdown)
  })
})

// ── ④ Markdown 복사 ───────────────────────────────────────────────────

describe('④ Markdown 으로 복사(MD-5) — 행도 속성 줄이 앞에', () => {
  test('★ 복사는 제목 다음에 속성 줄 · 공개 API 의 읽기는 본문만(쓰기와 같은 구간 맵을 지킨다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const fx = await makeTable(owner)
    const links = LINKS

    const copied = await copyPageMarkdown(owner.ctx, fx.rowId, links)
    assert.equal(copied.ok, true)
    if (!copied.ok) throw new Error('unreachable')
    assert.ok(copied.markdown.startsWith('# 첫 행\n'), copied.markdown)
    assert.ok(copied.markdown.includes('**상태**: 진행 중') && copied.markdown.includes('**번호**: TK-1'), copied.markdown)
    assert.ok(copied.markdown.indexOf('**상태**') < copied.markdown.indexOf('행 본문'))
    // 데이터베이스 ZIP 속 행 파일의 속성 줄과 같다
    const zipText = textOf(await prep(owner, fx.rowId), '첫 행.md')
    for (const line of zipText.split('\n').filter((l) => l.startsWith('**'))) assert.ok(copied.markdown.includes(line), line)

    const api = await readPageMarkdown(owner.ctx, fx.rowId, links, { heading: false, truncate: true })
    assert.equal(api.ok, true)
    if (!api.ok) throw new Error('unreachable')
    assert.ok(!api.markdown.includes('**상태**'), api.markdown)

    // 페이지(행이 아님)는 그대로
    const page = await createPage(owner.ctx, { parentPageId: null as never, title: titleFromPlainText('그냥 페이지') })
    const plain = await copyPageMarkdown(owner.ctx, page.id, links)
    assert.equal(plain.ok && plain.markdown.startsWith('# 그냥 페이지'), true)
  })
})

// ── ⑤ 인쇄 ────────────────────────────────────────────────────────────

describe('⑤ 인쇄(EX-3)', () => {
  test('★ 행도 한 장짜리 문서 — 속성 줄이 앞에', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const fx = await makeTable(owner)
    const printed = await preparePrint(owner.ctx, fx.rowId)
    assert.equal(printed.ok, true, JSON.stringify(printed))
    if (!printed.ok) throw new Error('unreachable')
    assert.ok(printed.html.includes('진행 중') && printed.html.includes('TK-1') && printed.html.includes('행 본문'))
  })
})
