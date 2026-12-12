/**
 * 익스포트 HTML 형식 · 하위 페이지 빼기 — F-09-14 · EX-2 (DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① `format=html` 의 ZIP — 파일은 `.html`(표는 `.html` + `.csv`) · 내부 링크는 `.html` 상대 경로 · 통째로 python zipfile 이 읽는다
 *   ② 볼 수 없는 하위 페이지는 HTML 에서도 빠진다(권한 거르기 그대로) · 제목이 새지 않는다
 *   ③ `subpages=false` — 고른 페이지만 · 본문의 그 자리는 제목 글만(없는 파일로 가는 링크가 없다) · 워크스페이스 · 데이터베이스 루트는 늘 포함
 *   ④ 정책(`allow_export`) · 소유자 전용 문은 형식과 무관하게 같다 — 속도 제한은 형식을 모르는 같은 몫
 *
 * DDL 을 쓰지 않는다 — 정책은 `writeExportPolicyIn` 으로만 바꾼다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { findPython, runPythonJson, unavailable } from '../testing/external-tools.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { withTransaction } from '../db/tx.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { exportMayPrepare, exportZipStream, prepareExport, type PrepareOptions, type PreparedExport } from './download.ts'
import { exportRateGate } from './rate.ts'
import type { ExportScopeInput } from './snapshot.ts'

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

async function freshWorkspace(): Promise<{ workspaceId: string; owner: Actor; member: Actor }> {
  const workspaceId = await createBareWorkspace('HTML 내보내기')
  const owner = await joinAs(workspaceId, await createUser('소유자'), 'owner')
  const member = await joinAs(workspaceId, await createUser('멤버'), 'member')
  return { workspaceId, owner, member }
}

const mkPage = async (actor: Actor, title: string, parentPageId: string | null = null) =>
  createPage(actor.ctx, { parentPageId: parentPageId as never, title: titleFromPlainText(title) })

async function saveBody(actor: Actor, pageId: string, edit: (doc: EditorDoc) => EditorDoc): Promise<void> {
  const body = await loadPageBody(actor.ctx, pageId as never)
  assert.ok(body !== null)
  const saved = await savePageBody(actor.ctx, pageId as never, edit(body.doc), { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

async function prep(actor: Actor, scope: ExportScopeInput, options: PrepareOptions = {}): Promise<PreparedExport> {
  const result = await prepareExport(actor.ctx, scope, options)
  assert.equal(result.ok, true, result.ok ? '' : result.reason)
  if (!result.ok) throw new Error('unreachable')
  return result.value
}

const paths = (ready: PreparedExport): string[] => ready.plan.entries.map((e) => e.path)
const textOf = (ready: PreparedExport, path: string): string => {
  const entry = ready.plan.entries.find((e) => e.path === path)
  assert.ok(entry !== undefined && entry.kind === 'text', `${path} 가 있다`)
  return entry.text
}

/** 부모 본문에 하위 페이지 자리(id 가 곧 그 페이지)를 둔다 — 이미 있으면 그대로. */
async function ensureChildBlock(actor: Actor, parentId: string, childId: string): Promise<void> {
  const body = await loadPageBody(actor.ctx, parentId as never)
  assert.ok(body !== null)
  if (body.doc.blocks.some((b) => b.id === childId)) return
  const block: EditorBlock = { id: childId, type: 'page', title: [] }
  await saveBody(actor, parentId, (doc) => ({ blocks: [...doc.blocks, block] }))
}

const READ_ZIP = [
  'import sys, json, zipfile',
  'z = zipfile.ZipFile(sys.argv[1])',
  'print(json.dumps({"bad": z.testzip(), "names": [i.filename for i in z.infolist()]}))',
].join('\n')

// ── ① 형식 ────────────────────────────────────────────────────────────

describe('① format=html', () => {
  test('★ ZIP 구조는 Markdown 과 같고 확장자만 .html — 표는 .html + .csv · 내부 링크는 .html 상대 경로 · python zipfile 이 읽는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const python = findPython()
    if (python === null) return t.skip(unavailable('python'))
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '회의록')
    const child = await mkPage(owner, '하위', root.id)
    await ensureChildBlock(owner, root.id, child.id)
    const grand = await mkPage(owner, '손자', child.id)
    await ensureChildBlock(owner, child.id, grand.id)

    const md = await prep(owner, { kind: 'page', rootId: root.id })
    const html = await prep(owner, { kind: 'page', rootId: root.id }, { format: 'html' })
    assert.deepEqual(paths(md), ['회의록.md', '회의록/하위.md', '회의록/하위/손자.md'])
    assert.deepEqual(paths(html), ['회의록.html', '회의록/하위.html', '회의록/하위/손자.html'])
    assert.equal(html.format, 'html')
    assert.equal(html.subpages, true)
    assert.deepEqual(html.plan.report.counts, md.plan.report.counts)
    assert.equal(html.fileName, md.fileName)

    const main = textOf(html, '회의록.html')
    assert.ok(main.startsWith('<!doctype html>'))
    assert.match(main, /<h1>회의록<\/h1>/)
    assert.match(main, /<a href="회의록\/하위\.html">하위<\/a>/)
    assert.match(textOf(html, '회의록/하위.html'), /<a href="하위\/손자\.html">손자<\/a>/)

    // 실제 ZIP — 스트림을 끝까지 읽어 우리가 짜지 않은 구현이 연다
    const bytes = Buffer.from(await new Response(exportZipStream(owner.ctx, html.plan)).arrayBuffer())
    const dir = mkdtempSync(join(tmpdir(), 'export-html-'))
    try {
      const file = join(dir, 'export.zip')
      writeFileSync(file, bytes)
      const read = runPythonJson(python, READ_ZIP, [file]) as { bad: string | null; names: string[] }
      assert.equal(read.bad, null)
      assert.deepEqual(read.names, ['회의록.html', '회의록/하위.html', '회의록/하위/손자.html', '_export_report.json'])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('데이터베이스는 HTML 표 + CSV · 표 파일의 제목 칸은 행 문서로 잇는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const created = await createDatabase(owner.ctx, { name: '할 일' })
    assert.equal(created.ok, true)
    if (!created.ok) throw new Error('unreachable')
    const ready = await prep(owner, { kind: 'page', rootId: created.value.id }, { format: 'html' })
    assert.deepEqual(paths(ready), ['할 일.html', '할 일.csv'])
    const table = textOf(ready, '할 일.html')
    assert.match(table, /<table>/)
    assert.match(table, /<h1>할 일<\/h1>/)
  })

  test('본문 글자가 태그로 서지 않는다 — <script> 제목 · 본문', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '<script>alert(1)</script>')
    await saveBody(owner, root.id, () => ({ blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('<img src=x onerror=alert(1)>')] }] }))
    const ready = await prep(owner, { kind: 'page', rootId: root.id }, { format: 'html' })
    const [path] = paths(ready)
    const doc = textOf(ready, path!)
    assert.doesNotMatch(doc, /<script|<img/i)
    assert.match(doc, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  })
})

// ── ② 권한 거르기 ─────────────────────────────────────────────────────

describe('② 볼 수 없는 하위 페이지는 HTML 에서도 빠진다', () => {
  test('★ 멤버가 못 보는 하위 페이지 — 파일도 링크도 제목도 없다 · 소유자는 있다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const open = await mkPage(owner, '열린 자식', root.id)
    const hidden = await mkPage(owner, '비밀 자식', root.id)
    await ensureChildBlock(owner, root.id, open.id)
    await ensureChildBlock(owner, root.id, hidden.id)
    assert.equal((await stopInheriting(owner.ctx, hidden.id)).ok, true)
    assert.equal((await grantAccess(owner.ctx, hidden.id, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, hidden.id, { type: 'workspace_everyone' })).ok, true)

    const seen = await prep(member, { kind: 'page', rootId: root.id }, { format: 'html' })
    assert.deepEqual(paths(seen), ['루트.html', '루트/열린 자식.html'])
    const main = textOf(seen, '루트.html')
    assert.equal(main.includes('비밀 자식'), false)
    assert.match(main, /열린 자식/)

    const all = await prep(owner, { kind: 'page', rootId: root.id }, { format: 'html' })
    assert.deepEqual([...paths(all)].sort(), ['루트.html', '루트/비밀 자식.html', '루트/열린 자식.html'].sort())
  })
})

// ── ③ subpages ────────────────────────────────────────────────────────

describe('③ subpages=false', () => {
  test('★ 고른 페이지만 — 하위 페이지 파일이 없고 본문의 그 자리는 링크 없이 제목 글만(두 형식 모두)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const child = await mkPage(owner, '자식', root.id)
    await ensureChildBlock(owner, root.id, child.id)
    const grand = await mkPage(owner, '손자', child.id)
    await ensureChildBlock(owner, child.id, grand.id)

    for (const format of ['html', 'markdown'] as const) {
      const ext = format === 'html' ? '.html' : '.md'
      const ready = await prep(owner, { kind: 'page', rootId: root.id }, { format, subpages: false })
      assert.deepEqual(paths(ready), [`루트${ext}`], format)
      assert.equal(ready.subpages, false)
      assert.deepEqual(ready.plan.report.counts, { pages: 1, databases: 0, rows: 0, attachments: 0 })
      const text = textOf(ready, `루트${ext}`)
      assert.match(text, /자식/)
      assert.doesNotMatch(text, /<a |\]\(/, '링크가 없다')
      assert.equal(text.includes('손자'), false)
      assert.equal(ready.plan.report.markdown_losses.omitted_pages, 0)
    }
  })

  test('워크스페이스 범위 · 데이터베이스 루트는 subpages=false 여도 늘 포함', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    await mkPage(owner, '자식', root.id)
    const whole = await prep(owner, { kind: 'workspace' }, { format: 'html', subpages: false })
    assert.equal(whole.subpages, true)
    assert.deepEqual(paths(whole), ['루트.html', '루트/자식.html'])

    const created = await createDatabase(owner.ctx, { name: '표' })
    assert.equal(created.ok, true)
    if (!created.ok) throw new Error('unreachable')
    const table = await prep(owner, { kind: 'page', rootId: created.value.id }, { format: 'html', subpages: false })
    assert.equal(table.subpages, true)
  })
})

// ── ④ 같은 문 ─────────────────────────────────────────────────────────

describe('④ 정책 · 소유자 전용 · 속도 제한은 형식과 무관하다', () => {
  test('★ allow_export 꺼짐 — 멤버는 두 형식 모두 policy_disabled · 소유자는 통과', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const scope = { kind: 'page', rootId: root.id } as const
    await withTransaction((tx) => writeExportPolicyIn(tx, workspaceId, false))

    for (const format of ['markdown', 'html'] as const) {
      assert.deepEqual(await prepareExport(member.ctx, scope, { format }), { ok: false, reason: 'policy_disabled' }, format)
      assert.equal(await exportMayPrepare(member.ctx, scope), false)
      assert.equal((await prepareExport(owner.ctx, scope, { format })).ok, true)
    }
  })

  test('워크스페이스 전체는 형식과 무관하게 소유자만 · too_large 도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    assert.deepEqual(await prepareExport(member.ctx, { kind: 'workspace' }, { format: 'html' }), { ok: false, reason: 'forbidden' })
    assert.deepEqual(await prepareExport(owner.ctx, { kind: 'page', rootId: root.id }, { format: 'html', maxBlocks: 0 }), { ok: false, reason: 'too_large' })
    const ready = await prep(owner, { kind: 'page', rootId: root.id }, { format: 'html' })
    assert.deepEqual(await prepareExport(owner.ctx, { kind: 'page', rootId: root.id }, { format: 'html', maxBytes: ready.estimate.bytes - 1 }), { ok: false, reason: 'too_large' })
  })

  test('속도 제한은 형식을 모른다 — 두 형식이 같은 열쇠 · 같은 몫을 깎는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const scope = { kind: 'page', rootId: root.id } as const
    const counts = new Map<string, number>()
    const options = {
      counter: async (namespace: string, identity: string) => {
        const key = `${namespace}|${identity}`
        counts.set(key, (counts.get(key) ?? 0) + 1)
        return { allowed: true, remaining: 1, resetSeconds: 1, limit: 10 } as never
      },
    }
    // 라우트는 형식에 상관없이 같은 문(`exportMayPrepare` → `exportRateGate`)을 지난다
    assert.equal(await exportRateGate(owner.ctx, 'download', await exportMayPrepare(owner.ctx, scope), options), null)
    const after1 = [...counts.entries()]
    assert.equal(await exportRateGate(owner.ctx, 'download', await exportMayPrepare(owner.ctx, scope), options), null)
    assert.deepEqual([...counts.keys()], after1.map(([k]) => k), '다른 열쇠가 생기지 않는다')
  })
})
