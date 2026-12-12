/**
 * 페이지 인쇄 문서 — F-09-14 · EX-3 (DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 내려받기와 같은 문 — 볼 수 없는 페이지 404 · `allow_export` 꺼짐 403(`policy_disabled`) · 속도 제한은 내려받기 몫
 *   ② 페이지만 — 데이터베이스는 `not_printable`(라우트가 400) · 하위 페이지의 내용은 문서에 없다(제목 글만 · 링크 없음)
 *   ③ 문서 — 스크립트가 없다(제목이 `<script>` 여도) · 내부 링크는 앱 주소 · 인쇄 스타일이 인라인 `<style>` 하나에 있다
 *   ④ 응답 머리 — CSP 가 스크립트를 허용하지 않는다 · nosniff · no-store · inline
 *
 * DDL 을 쓰지 않는다 — 정책은 `writeExportPolicyIn` 으로만 바꾼다.
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { createPage, titleFromPlainText } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { withTransaction } from '../db/tx.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { exportMayPrepare } from './download.ts'
import { exportRateGate } from './rate.ts'
import { PRINT_CSP, preparePrint, printResponseHeaders } from './print.ts'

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

async function freshWorkspace(): Promise<{ workspaceId: string; owner: Actor; member: Actor }> {
  const workspaceId = await createBareWorkspace('인쇄')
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

/** 부모 본문에 하위 페이지 자리(id 가 곧 그 페이지)를 둔다 — 이미 있으면 그대로. */
async function ensureChildBlock(actor: Actor, parentId: string, childId: string): Promise<void> {
  const body = await loadPageBody(actor.ctx, parentId as never)
  assert.ok(body !== null)
  if (body.doc.blocks.some((b) => b.id === childId)) return
  const block: EditorBlock = { id: childId, type: 'page', title: [] }
  await saveBody(actor, parentId, (doc) => ({ blocks: [...doc.blocks, block] }))
}

const linkRun =(content: string, url: string): RichTextRun => ({ ...textRun(content), text: { content, link: { url } } })

async function printOk(actor: Actor, rootId: string): Promise<string> {
  const result = await preparePrint(actor.ctx, rootId)
  assert.equal(result.ok, true, result.ok ? '' : result.reason)
  if (!result.ok) throw new Error('unreachable')
  return result.html
}

describe('① 내려받기와 같은 문', () => {
  test('★ 볼 수 없는 페이지 · 없는 페이지는 not_found — 둘을 구분하지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await freshWorkspace()
    const root = await mkPage(owner, '소유자만의 페이지')
    // 개인 페이지는 다른 멤버가 볼 수 없다 — 여기서는 다른 워크스페이스의 id 와 무작위 id 로 본다
    const other = await freshWorkspace()
    const foreign = await mkPage(other.owner, '남의 워크스페이스')
    assert.deepEqual(await preparePrint(owner.ctx, foreign.id), { ok: false, reason: 'not_found' })
    assert.deepEqual(await preparePrint(owner.ctx, randomUUID()), { ok: false, reason: 'not_found' })
    assert.deepEqual(await preparePrint(member.ctx, ''), { ok: false, reason: 'not_found' })
    assert.equal((await preparePrint(owner.ctx, root.id)).ok, true)
  })

  test('★ allow_export 꺼짐 — 멤버는 policy_disabled · 소유자는 통과', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner, member } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    await withTransaction((tx) => writeExportPolicyIn(tx, workspaceId, false))
    assert.deepEqual(await preparePrint(member.ctx, root.id), { ok: false, reason: 'policy_disabled' })
    assert.equal(await exportMayPrepare(member.ctx, { kind: 'page', rootId: root.id }), false)
    assert.equal((await preparePrint(owner.ctx, root.id)).ok, true)
  })

  test('속도 제한은 내려받기 몫을 같이 쓴다 — 라우트가 부르는 문이 download 열쇠다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const keys: string[] = []
    const counter = async (namespace: string, identity: string): Promise<{ allowed: true; remaining: number; resetSeconds: number }> => {
      keys.push(`${namespace}:${identity}`)
      return { allowed: true, remaining: 1, resetSeconds: 1 }
    }
    const scope = { kind: 'page', rootId: randomUUID() } as const
    assert.equal(await exportRateGate(owner.ctx, 'download', await exportMayPrepare(owner.ctx, scope), { counter: counter as never }), null)
    assert.deepEqual(keys, [`export:download:user:${owner.ctx.userId}`, `export:download:workspace:${owner.ctx.workspaceId}`])
  })
})

describe('② 페이지만 · 하위 페이지는 없다', () => {
  test('★ 데이터베이스 루트는 not_printable', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const created = await createDatabase(owner.ctx, { name: '할 일' })
    assert.equal(created.ok, true)
    if (!created.ok) throw new Error('unreachable')
    assert.deepEqual(await preparePrint(owner.ctx, created.value.id), { ok: false, reason: 'not_printable' })
  })

  test('★ 하위 페이지의 내용은 없다 — 본문의 그 자리는 제목 글만(링크 없음)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const child = await mkPage(owner, '자식 제목', root.id)
    await ensureChildBlock(owner, root.id, child.id)
    await saveBody(owner, child.id, (doc) => ({ blocks: [...doc.blocks, { id: randomUUID(), type: 'paragraph', title: [textRun('자식 본문 비밀')] }] }))
    const grand = await mkPage(owner, '손자 제목', child.id)
    await ensureChildBlock(owner, child.id, grand.id)

    const html = await printOk(owner, root.id)
    assert.match(html, /자식 제목/)
    assert.equal(html.includes('자식 본문 비밀'), false)
    assert.equal(html.includes('손자 제목'), false)
    assert.doesNotMatch(html, /<a /, '하위 페이지로 가는 링크가 없다')
  })
})

describe('③ 문서', () => {
  test('★ 스크립트가 없다 — 제목 · 본문이 <script> 여도 글자로만 선다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '<script>alert(1)</script>')
    await saveBody(owner, root.id, () => ({
      blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('<script>alert(2)</script><img src=x onerror=alert(3)>')] }],
    }))
    const html = await printOk(owner, root.id)
    assert.doesNotMatch(html, /<script/i)
    assert.doesNotMatch(html, /<img/i)
    assert.doesNotMatch(html, /<[a-z][^>]*\son\w+\s*=/i, '태그 안에 이벤트 속성 없음(글자로 이스케이프된 것은 태그가 아니다)')
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
  })

  test('내부 링크는 ZIP 상대 경로가 아니라 앱 주소(/w/…) · 위험한 주소는 글만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner } = await freshWorkspace()
    const root = await mkPage(owner, '링크 페이지')
    const other = await mkPage(owner, '다른 페이지')
    await saveBody(owner, root.id, () => ({
      blocks: [
        { id: randomUUID(), type: 'paragraph', title: [linkRun('앱 링크', `/w/${workspaceId}/${other.id}`), linkRun('나쁜 링크', 'javascript:alert(1)')] },
      ],
    }))
    const html = await printOk(owner, root.id)
    assert.ok(html.includes(`<a href="/w/${workspaceId}/${other.id}">앱 링크</a>`), html)
    assert.doesNotMatch(html, /\.html"/, 'ZIP 상대 경로가 아니다')
    assert.doesNotMatch(html, /javascript:/i)
  })

  test('인쇄 스타일이 고정 인라인 <style> 하나에 있다 — @page · 제목 뒤 나눔 · 표 머리 · 그림', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '인쇄 스타일')
    const html = await printOk(owner, root.id)
    assert.ok(html.startsWith('<!doctype html>'))
    assert.equal(html.match(/<style>/g)?.length, 1)
    assert.match(html, /@page\{margin:/)
    assert.match(html, /break-after:avoid/)
    assert.match(html, /thead\{display:table-header-group\}/)
    assert.match(html, /img\{max-width:100%/)
    assert.match(html, /<title>인쇄 스타일<\/title>/)
  })
})

describe('④ 응답 머리', () => {
  test('★ CSP 가 스크립트를 허용하지 않는다 · nosniff · no-store · inline', () => {
    const headers = printResponseHeaders()
    const csp = headers['content-security-policy'] ?? ''
    assert.equal(csp, PRINT_CSP)
    assert.match(csp, /^default-src 'none'/)
    assert.doesNotMatch(csp, /script-src/)
    assert.doesNotMatch(csp, /'unsafe-eval'/)
    assert.match(csp, /frame-ancestors 'self'/)
    assert.equal(headers['x-content-type-options'], 'nosniff')
    assert.equal(headers['cache-control'], 'no-store')
    assert.equal(headers['content-disposition'], 'inline')
    assert.equal(headers['content-type'], 'text/html; charset=utf-8')
  })
})
