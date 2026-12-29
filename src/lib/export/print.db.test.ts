/**
 * 페이지 인쇄 문서 — F-09-14 · EX-3 (DB)
 *
 * 이 파일이 지키는 것.
 *
 *   ① 내려받기와 같은 문 — 볼 수 없는 페이지 404 · `allow_export` 꺼짐 403(`policy_disabled`) · 속도 제한은 내려받기 몫
 *   ② 페이지만 — 데이터베이스는 `not_printable`(라우트가 400) · 기본은 하위 페이지의 내용이 문서에 없다(제목 글만 · 링크 없음) · 고르면(PP-1) 새 쪽마다 이어 붙인다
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
import { pageMentionRun, textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { createDatabase, createInlineDatabase } from '../database/database.ts'
import { createRow } from '../database/row.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { PRINT_STYLE } from './html.ts'
import { MAX_PRINT_PAGES } from './plan.ts'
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

describe('⑤ 하위 페이지까지(PP-1)', () => {
  const printAll = async (actor: Actor, rootId: string): Promise<string> => {
    const result = await preparePrint(actor.ctx, rootId, true)
    assert.equal(result.ok, true, result.ok ? '' : result.reason)
    if (!result.ok) throw new Error('unreachable')
    return result.html
  }
  const titles = (html: string): string[] => [...html.matchAll(/<h1>(.*?)<\/h1>/g)].map((m) => m[1]!)

  test('★ 본문 차례대로 깊이 우선 · 페이지마다 article 하나 · 새 쪽 · 안쪽 링크', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { workspaceId, owner } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const outside = await mkPage(owner, '밖의 페이지')
    const first = await mkPage(owner, '첫째', root.id)
    const second = await mkPage(owner, '둘째', root.id)
    const grand = await mkPage(owner, '첫째의 자식', first.id)
    await ensureChildBlock(owner, root.id, first.id)
    await ensureChildBlock(owner, root.id, second.id)
    await ensureChildBlock(owner, first.id, grand.id)
    // 본문의 차례를 만든 순서와 반대로 — 둘째가 앞
    await saveBody(owner, root.id, (doc) => ({
      blocks: [
        { id: randomUUID(), type: 'paragraph', title: [pageMentionRun(grand.id), pageMentionRun(outside.id), linkRun('글자 링크', `/w/${workspaceId}/${first.id}`)] },
        doc.blocks.find((b) => b.id === second.id)!,
        doc.blocks.find((b) => b.id === first.id)!,
      ],
    }))
    const html = await printAll(owner, root.id)
    assert.deepEqual(titles(html), ['루트', '둘째', '첫째', '첫째의 자식'])
    assert.deepEqual([...html.matchAll(/<article id="p-([^"]+)">/g)].map((m) => m[1]), [root.id, second.id, first.id, grand.id])
    assert.match(html, /article\+article\{break-before:page/)
    assert.equal(html.match(/<style>/g)?.length, 1)
    assert.match(html, /<title>루트<\/title>/)
    assert.doesNotMatch(html, /<script/i)
    assert.ok(html.includes(`<a href="#p-${second.id}">둘째</a>`), html)
    // 루트의 article 안 — 멘션(문서 안은 #p- · 밖은 앱 주소)과 글자 링크(그대로)
    const rootArticle = html.slice(html.indexOf(`<article id="p-${root.id}">`), html.indexOf('</article>'))
    assert.ok(rootArticle.includes(`<a href="#p-${grand.id}">첫째의 자식</a>`), rootArticle)
    assert.ok(rootArticle.includes(`<a href="/w/${workspaceId}/${outside.id}">밖의 페이지</a>`), rootArticle)
    assert.ok(rootArticle.includes(`<a href="/w/${workspaceId}/${first.id}">글자 링크</a>`), rootArticle)
  })

  test('★ 인라인 데이터베이스 · 그 행 · 행의 하위 페이지는 넣지 않는다 — 자리는 제목 글만', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const created = await createInlineDatabase(owner.ctx, { name: '안의 표', parentPageId: root.id })
    assert.equal(created.ok, true)
    if (!created.ok) throw new Error('unreachable')
    const row = await createRow(owner.ctx, created.value.dataSources[0]!.id, {})
    assert.equal(row.ok, true, JSON.stringify(row))
    if (!row.ok) throw new Error('unreachable')
    const under = await mkPage(owner, '행의 하위 페이지', row.value.id)
    const html = await printAll(owner, root.id)
    assert.deepEqual(titles(html), ['루트'])
    assert.equal(html.includes(under.id), false)
    assert.doesNotMatch(html, /href="#p-/)
    assert.deepEqual(await preparePrint(owner.ctx, created.value.id, true), { ok: false, reason: 'not_printable' })
    // 행이 루트면 그 행과 하위 페이지
    assert.match(await printAll(owner, row.value.id), new RegExp(`<article id="p-${under.id}">`))
  })

  test('★ 못 보는 하위 페이지와 그 자손은 빠진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const hidden = await mkPage(owner, '숨긴 자식', root.id)
    const grand = await mkPage(owner, '숨긴 손자', hidden.id)
    await ensureChildBlock(owner, root.id, hidden.id)
    await ensureChildBlock(owner, hidden.id, grand.id)
    assert.equal((await stopInheriting(owner.ctx, hidden.id)).ok, true)
    assert.equal((await grantAccess(owner.ctx, hidden.id, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, hidden.id, { type: 'workspace_everyone' })).ok, true)
    const html = await printAll(member, root.id)
    assert.deepEqual(titles(html), ['루트'])
    assert.equal(html.includes('숨긴'), false, html)
  })

  test('★ 100쪽까지 — 101쪽이면 too_many_pages(자르지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '큰 루트')
    for (let i = 1; i < MAX_PRINT_PAGES; i += 1) await mkPage(owner, `쪽 ${i}`, root.id)
    assert.equal(titles(await printAll(owner, root.id)).length, MAX_PRINT_PAGES)
    await mkPage(owner, '넘친 쪽', root.id)
    assert.deepEqual(await preparePrint(owner.ctx, root.id, true), { ok: false, reason: 'too_many_pages' })
    assert.equal((await preparePrint(owner.ctx, root.id)).ok, true, '한 장은 그대로 된다')
  })

  test('제목이 <script> 인 하위 페이지도 글자로만 선다 · subpages 없는 문서에는 article id · 새 쪽 규칙이 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await freshWorkspace()
    const root = await mkPage(owner, '루트')
    const child = await mkPage(owner, '<script>alert(1)</script>', root.id)
    await ensureChildBlock(owner, root.id, child.id)
    const html = await printAll(owner, root.id)
    assert.doesNotMatch(html, /<script/i)
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
    // 예전(EX-3)과 글자 그대로 — 본문 · 스타일의 끝
    const single = await printOk(owner, root.id)
    assert.ok(single.includes('<body>\n<article>\n<h1>루트</h1>\n<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>\n</article>\n</body>'), single)
    assert.ok(single.includes(`${PRINT_STYLE}</style>`), '덧 스타일은 인쇄 스타일까지뿐')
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
