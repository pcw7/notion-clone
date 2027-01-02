/**
 * 앱의 "Markdown 으로 복사" — 읽는 길 (MD-5 · F-09-22 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-5]
 *
 *   ★ 보이는 페이지 → 글(첫 줄 `# 제목`) · 하위 페이지 링크는 앱 주소의 절대 URL
 *   ★ 볼 수 없는 페이지 · 없는 페이지 · 휴지통 → 같은 `not_found`(내용이 새지 않는다)
 *   ★ 볼 수 없는 멘션 → `(inaccessible page)` · 저장된 제목이 새지 않는다
 *   ★ 공개 API(`GET /v1/pages/{id}/markdown`)와 본문이 같다 — 다른 것은 첫 줄의 `# 제목` 하나
 *   ★ 상한을 넘으면 잘린 글 + 끝의 표지 · `truncated`
 *   ★ 내보내기 정책이 꺼지면 멤버는 `policy_disabled` · 소유자는 그대로
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createApiToken } from '../api/api-token.ts'
import { apiLinks } from '../api/pages.ts'
import { retrievePageMarkdown } from '../api/page-markdown.ts'
import { v1Route } from '../api/v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from '../api/v1-protocol.ts'
import { createPage } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { pageMentionRun, textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { copyPageMarkdown } from './page-markdown-copy.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
// 링크를 `http://localhost` 로 못 박는다 — 앱 주소를 준 환경(.env)에서도 요청의 출처를 쓰게
delete process.env.NEXT_PUBLIC_APP_URL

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
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

// ── 준비 ──────────────────────────────────────────────────────────────

const links = (ctx: SessionContext) => apiLinks(ctx, new Request('http://localhost/app'))

async function workspace(name: string) {
  const ws = await createBareWorkspace(name)
  const owner = await joinAs(ws, await createUser(`${name} 소유자`), 'owner')
  const member = await joinAs(ws, await createUser(`${name} 멤버`), 'member')
  return { ws, owner, member }
}

const block = (type: string, title: string | readonly RichTextRun[], extra: Partial<Omit<EditorBlock, 'id' | 'type' | 'title'>> = {}): EditorBlock =>
  ({ id: randomUUID(), type: type as EditorBlock['type'], title: typeof title === 'string' ? (title === '' ? [] : [textRun(title)]) : title, ...extra })

async function setBody(who: Actor, pageId: string, blocks: readonly EditorBlock[]): Promise<void> {
  const body = await loadPageBody(who.ctx, pageId as never)
  assert.ok(body !== null)
  const saved = await savePageBody(who.ctx, pageId as never, { blocks: [...blocks] }, { expectedVersion: body.version })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}

/** 상속을 끊고 워크스페이스 전체의 보기를 거둔다 — 만든 사람만 본다. */
async function hide(owner: Actor, pageId: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

async function refBlock(who: Actor, parentId: string, childId: string): Promise<EditorBlock> {
  const body = await loadPageBody(who.ctx, parentId as never)
  const ref = body?.doc.blocks.find((b) => b.id === childId)
  assert.ok(ref !== undefined, '하위 페이지 참조')
  return ref
}

async function copied(who: Actor, pageId: string, maxBlocks?: number): Promise<string> {
  const r = await copyPageMarkdown(who.ctx, pageId, links(who.ctx), maxBlocks === undefined ? {} : { maxBlocks })
  assert.equal(r.ok, true, JSON.stringify(r))
  return r.ok ? r.markdown : ''
}

// ── 시험 ──────────────────────────────────────────────────────────────

describe('MD-5 복사 — 읽는 길', () => {
  test('★ 보이는 페이지 → 첫 줄 # 제목 · 본문 · 하위 페이지는 앱 주소의 절대 링크', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-5 보임')
    const page = await createPage(owner.ctx, { title: [textRun('복사 제목')] })
    const child = await createPage(owner.ctx, { title: [textRun('복사 하위')], parentPageId: page.id })
    await setBody(owner, page.id, [block('paragraph', '복사 본문 한 줄'), await refBlock(owner, page.id, child.id)])
    for (const who of [owner, member]) {
      const md = await copied(who, page.id)
      assert.ok(md.startsWith('# 복사 제목\n'), md)
      assert.ok(md.includes('복사 본문 한 줄'), md)
      assert.ok(md.includes(`[복사 하위](http://localhost/w/${ws}/${child.id})`), md)
    }
    const r = await copyPageMarkdown(owner.ctx, page.id, links(owner.ctx))
    assert.deepEqual(r.ok && r.truncated, false)
  })

  test('★ 볼 수 없는 페이지 · 없는 페이지 · 휴지통 → 같은 not_found · 내용이 새지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD-5 거절')
    const secret = await createPage(owner.ctx, { title: [textRun('복사 비밀 제목')] })
    await setBody(owner, secret.id, [block('paragraph', '복사 비밀 본문')])
    await hide(owner, secret.id)
    const denied = await copyPageMarkdown(member.ctx, secret.id, links(member.ctx))
    assert.deepEqual(denied, { ok: false, reason: 'not_found' })
    assert.deepEqual(await copyPageMarkdown(member.ctx, randomUUID(), links(member.ctx)), { ok: false, reason: 'not_found' })
    assert.deepEqual(await copyPageMarkdown(member.ctx, 'not-a-uuid', links(member.ctx)), { ok: false, reason: 'not_found' })
    assert.match(await copied(owner, secret.id), /복사 비밀 본문/)

    const gone = await createPage(owner.ctx, { title: [textRun('버릴 페이지')] })
    assert.equal((await trashPage(owner.ctx, gone.id)).pageId, gone.id)
    assert.deepEqual(await copyPageMarkdown(owner.ctx, gone.id, links(owner.ctx)), { ok: false, reason: 'not_found' })
  })

  test('★ 볼 수 없는 멘션 → (inaccessible page) · 저장된 제목이 새지 않는다 · 볼 수 있는 사람은 지금의 제목 링크', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-5 멘션')
    const page = await createPage(owner.ctx, { title: [textRun('복사 멘션 페이지')] })
    const secret = await createPage(owner.ctx, { title: [textRun('복사 멘션 비밀QQ')] })
    await hide(owner, secret.id)
    await setBody(owner, page.id, [block('paragraph', [textRun('보라: '), { ...pageMentionRun(secret.id), plain_text: '복사 멘션 비밀QQ' }, textRun(' 끝')])])
    const seen = await copied(member, page.id)
    assert.ok(seen.includes('보라: (inaccessible page) 끝'), seen)
    assert.ok(!seen.includes('복사 멘션 비밀QQ') && !seen.includes(secret.id), seen)
    const own = await copied(owner, page.id)
    assert.ok(own.includes(`[복사 멘션 비밀QQ](http://localhost/w/${ws}/${secret.id})`), own)
  })

  test('★ 공개 API 와 본문이 같다 — 다른 것은 첫 줄의 # 제목 하나', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-5 같음')
    const page = await createPage(owner.ctx, { title: [textRun('같음 제목')] })
    const secret = await createPage(owner.ctx, { title: [textRun('같음 비밀')] })
    await hide(owner, secret.id)
    const hiddenChild = await createPage(owner.ctx, { title: [textRun('같음 숨은 하위')], parentPageId: page.id })
    await hide(owner, hiddenChild.id)
    const openChild = await createPage(owner.ctx, { title: [textRun('같음 열린 하위')], parentPageId: page.id })
    await setBody(owner, page.id, [
      block('heading_2', '머리'),
      block('paragraph', [textRun('멘션 '), { ...pageMentionRun(secret.id), plain_text: '같음 비밀' }]),
      await refBlock(owner, page.id, hiddenChild.id),
      await refBlock(owner, page.id, openChild.id),
      block('unsupported', '', { properties: { original_type: 'future_widget' } }),
      block('to_do', '할 일', { properties: { checked: true } }),
    ])
    const made = await createApiToken(member.ctx, { name: 'MD-5 시험' })
    if (!made.ok) throw new Error(made.reason)
    await reset(API_RATE_NAMESPACE, made.value.summary.id)
    const res = await v1Route(retrievePageMarkdown)(
      new Request(`http://localhost/v1/pages/${page.id}/markdown`, { headers: { authorization: `Bearer ${made.value.token}`, 'notion-version': NOTION_VERSION } }),
      { params: Promise.resolve({ page_id: page.id }) },
    )
    assert.equal(res.status, 200)
    const api = ((await res.json()) as { markdown: string }).markdown
    const mine = await copied(member, page.id)
    assert.ok(api.includes('(inaccessible page)') && api.includes('reason="forbidden"'), api)
    assert.equal(mine, `# 같음 제목\n\n${api}`, `\n앱:\n${mine}\n공개 API:\n${api}`)
    void ws
  })

  test('★ 상한을 넘으면 잘린 글 + 끝의 표지 · truncated · 상한 안이면 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-5 상한')
    const page = await createPage(owner.ctx, { title: [textRun('긴 복사 페이지')] })
    await setBody(owner, page.id, Array.from({ length: 12 }, (_, i) => block('paragraph', `줄 ${String(i).padStart(2, '0')}`)))
    const cut = await copyPageMarkdown(owner.ctx, page.id, links(owner.ctx), { maxBlocks: 5 })
    assert.equal(cut.ok && cut.truncated, true)
    const md = cut.ok ? cut.markdown : ''
    assert.ok(md.startsWith('# 긴 복사 페이지'), md)
    assert.ok(md.includes('줄 00') && !md.includes('줄 11'), md)
    assert.ok(md.trimEnd().endsWith('<!-- unknown blocks reason="truncated" limit="5" -->'), md)
    const whole = await copyPageMarkdown(owner.ctx, page.id, links(owner.ctx))
    assert.equal(whole.ok && whole.truncated, false)
    assert.ok(whole.ok && whole.markdown.includes('줄 11') && !whole.markdown.includes('truncated'))
  })

  test('★ 내보내기 정책을 끄면 멤버 policy_disabled · 소유자는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-5 정책')
    const page = await createPage(owner.ctx, { title: [textRun('정책 복사')] })
    await setBody(owner, page.id, [block('paragraph', '정책 복사 본문')])
    await withTransaction((tx) => writeExportPolicyIn(tx, ws, false))
    assert.deepEqual(await copyPageMarkdown(member.ctx, page.id, links(member.ctx)), { ok: false, reason: 'policy_disabled' })
    assert.match(await copied(owner, page.id), /정책 복사 본문/)
  })
})
