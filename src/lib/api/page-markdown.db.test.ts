/**
 * 공개 API 의 페이지 Markdown 읽기 — 라우트 수준 (MD-1 · F-09-22 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-1] · [보강 API-1] ⑮ · [보강 MCP-1] ④ ⑤
 *
 * 라우트 파일은 `v1Route(handler)` 한 줄이라 같은 것을 여기서 만들어 `Request` 로 부른다(`pages.db.test.ts` 와 같다).
 *
 *   ★ 권한 — 없는 id 404 · 모양이 틀린 id 400 · 볼 수 없는 페이지 404 · 읽기 능력 없는 토큰 403 · 읽기 전용 토큰은 된다 · 내보내기 정책 off 면 멤버 403
 *   ★ 모양 — `page_markdown` · 빈 페이지는 빈 글 · 제목 줄이 없다
 *   ★ 블록 종류 — 문단 · 머리 · 목록 · 할 일 · 토글 · 콜아웃 · 코드 · 수식 · 표 · 그림 · 하위 페이지 링크 · 멘션
 *   ★ `<unknown>` 사유 셋 — 지원 안 함 · 볼 수 없음 · 잘림 / 볼 수 없는 하위 페이지의 id · 제목이 새지 않는다 / 볼 수 없는 멘션의 제목이 새지 않는다
 *   ★ 잘림 — 얕은 층부터 상한까지 · `truncated` · `unknown_block_ids`(최대 100)
 *   ★ MCP `fetch` 와 같은 본문 · 공식 SDK(`pages.retrieveMarkdown`)가 응답을 받는다
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Client } from '@notionhq/client'

import { createApiToken } from './api-token.ts'
import { pageMarkdownHandler, retrievePageMarkdown } from './page-markdown.ts'
import { v1Route } from './v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from './v1-protocol.ts'
import { READ_ONLY_CAPABILITIES, type TokenCapability } from './token-capabilities.ts'
import { createPage } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { pageMentionRun, textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { writeExportPolicyIn } from '../workspace/security-policy.ts'
import { PAGE_MARKDOWN_MAX_BLOCKS } from '../export/page-markdown.ts'
import { handleMcpPost, MCP_RATE_NAMESPACE, MCP_SEARCH_RATE_NAMESPACE } from '../mcp/server.ts'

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

// ── 부르기 ────────────────────────────────────────────────────────────

type Caller = Actor & { readonly api: string; readonly apiId: string }

async function withToken(actor: Actor, capabilities?: readonly TokenCapability[]): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: 'MD-1 시험', ...(capabilities === undefined ? {} : { capabilities }) })
  if (!made.ok) throw new Error(made.reason)
  return { ...actor, api: made.value.token, apiId: made.value.summary.id }
}

type Reply = { readonly status: number; readonly body: Record<string, unknown> }

const SMALL = 5
const routes = { normal: v1Route(retrievePageMarkdown), small: v1Route(pageMarkdownHandler(SMALL)) }

async function getMarkdown(who: Caller, id: string, which: keyof typeof routes = 'normal'): Promise<Reply> {
  await reset(API_RATE_NAMESPACE, who.apiId)
  const res = await routes[which](
    new Request(`http://localhost/v1/pages/${id}/markdown`, { headers: { authorization: `Bearer ${who.api}`, 'notion-version': NOTION_VERSION } }),
    { params: Promise.resolve({ page_id: id }) },
  )
  return { status: res.status, body: (await res.json()) as Record<string, unknown> }
}

const markdownOf = (r: Reply): string => {
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.object, 'page_markdown')
  assert.equal(typeof r.body.markdown, 'string')
  return r.body.markdown as string
}

/** MCP `fetch` — 같은 본문을 주는가. */
async function mcpFetch(who: Caller, id: string): Promise<string> {
  await reset(MCP_RATE_NAMESPACE, who.apiId)
  await reset(MCP_SEARCH_RATE_NAMESPACE, who.apiId)
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 't', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} }
  const res = await handleMcpPost(
    new Request('http://localhost/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${who.api}`,
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': 'fetch',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fetch', arguments: { id }, _meta: meta } }),
    }),
  )
  const body = (await res.json()) as { result: { content: { text: string }[] } }
  return body.result.content[0].text
}

// ── 준비 ──────────────────────────────────────────────────────────────

async function workspace(name: string) {
  const ws = await createBareWorkspace(name)
  const owner = await withToken(await joinAs(ws, await createUser(`${name} 소유자`), 'owner'))
  const member = await withToken(await joinAs(ws, await createUser(`${name} 멤버`), 'member'))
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

/** 상속을 끊고 워크스페이스 전체의 보기를 거둔다 — 만든 사람만 본다(멤버는 볼 수 없다). */
async function hide(owner: Actor, pageId: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  const granted = await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')
  assert.equal(granted.ok, true, JSON.stringify(granted))
  const revoked = await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })
  assert.equal(revoked.ok, true, JSON.stringify(revoked))
}

/** 부모 본문에 이미 들어 있는 하위 페이지 참조 블록. */
async function refBlock(who: Actor, parentId: string, childId: string): Promise<EditorBlock> {
  const body = await loadPageBody(who.ctx, parentId as never)
  const ref = body?.doc.blocks.find((b) => b.id === childId)
  assert.ok(ref !== undefined, '하위 페이지 참조')
  return ref
}

// ── 시험 ──────────────────────────────────────────────────────────────

describe('권한 · 모양', () => {
  test('★ 없는 id 404 · 모양이 틀린 id 400 · 볼 수 없는 페이지 404 · 능력 없는 토큰 403 · 읽기 전용 토큰은 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-1 권한')
    const page = await createPage(owner.ctx, { title: [textRun('열린 페이지')] })
    await setBody(owner, page.id, [block('paragraph', '열린 본문')])
    const secret = await createPage(owner.ctx, { title: [textRun('비밀 페이지')] })
    await setBody(owner, secret.id, [block('paragraph', '비밀 본문')])
    await hide(owner, secret.id)

    const missing = await getMarkdown(member, randomUUID())
    assert.equal(missing.status, 404)
    assert.equal(missing.body.code, 'object_not_found')
    assert.equal((await getMarkdown(member, 'not-a-uuid')).status, 400)
    const hidden = await getMarkdown(member, secret.id)
    assert.equal(hidden.status, 404)
    assert.ok(!JSON.stringify(hidden.body).includes('비밀'), '있는지 · 무엇인지 새지 않는다')
    assert.match(markdownOf(await getMarkdown(owner, secret.id)), /비밀 본문/)

    const noRead = await withToken(member, ['insert_content', 'update_content'])
    const denied = await getMarkdown(noRead, page.id)
    assert.equal(denied.status, 403)
    assert.equal(denied.body.code, 'restricted_resource')
    const readOnly = await withToken(member, READ_ONLY_CAPABILITIES)
    assert.match(markdownOf(await getMarkdown(readOnly, page.id)), /열린 본문/)
    void ws
  })

  test('★ 내보내기 정책을 끄면 멤버 403 · 소유자는 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-1 정책')
    const page = await createPage(owner.ctx, { title: [textRun('정책 페이지')] })
    await setBody(owner, page.id, [block('paragraph', '정책 본문')])
    await withTransaction((tx) => writeExportPolicyIn(tx, ws, false))
    const denied = await getMarkdown(member, page.id)
    assert.equal(denied.status, 403)
    assert.equal(denied.body.code, 'restricted_resource')
    assert.match(markdownOf(await getMarkdown(owner, page.id)), /정책 본문/)
  })

  test('★ 휴지통의 페이지는 없는 것 — 만든 사람에게도 404(페이지 객체는 in_trash 로 보여도 본문은 주지 않는다)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-1 휴지통')
    const page = await createPage(owner.ctx, { title: [textRun('버릴 페이지')] })
    await setBody(owner, page.id, [block('paragraph', '버릴 본문')])
    assert.match(markdownOf(await getMarkdown(owner, page.id)), /버릴 본문/)
    assert.equal((await trashPage(owner.ctx, page.id)).pageId, page.id)
    const gone = await getMarkdown(owner, page.id)
    assert.equal(gone.status, 404)
    assert.equal(gone.body.code, 'object_not_found')
    assert.ok(!JSON.stringify(gone.body).includes('버릴 본문'))
  })

  test('★ 모양 — 빈 페이지는 빈 글 · 제목 줄이 없다 · 기록 객체 모양', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-1 모양')
    const empty = await createPage(owner.ctx, { title: [textRun('빈 페이지')] })
    const r = await getMarkdown(owner, empty.id)
    assert.deepEqual(r.body, { object: 'page_markdown', id: empty.id, markdown: '', truncated: false, unknown_block_ids: [] })
    const full = await createPage(owner.ctx, { title: [textRun('제목은 본문이 아니다')] })
    await setBody(owner, full.id, [block('paragraph', '한 줄')])
    assert.equal(markdownOf(await getMarkdown(owner, full.id)), '한 줄\n')
  })
})

describe('블록 종류별 출력', () => {
  test('★ 문단 · 머리 · 목록 · 할 일 · 토글 · 콜아웃 · 코드 · 수식 · 표 · 그림 · 하위 페이지 링크 · 멘션', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-1 종류')
    const parent = await createPage(owner.ctx, { title: [textRun('종류 부모')] })
    const child = await createPage(owner.ctx, { title: [textRun('보이는 하위'), ], parentPageId: parent.id })
    const mentioned = await createPage(owner.ctx, { title: [textRun('멘션 대상 새 제목')] })
    const ref = await refBlock(owner, parent.id, child.id)
    const cell = (s: string): RichTextRun[] => [textRun(s)]
    await setBody(owner, parent.id, [
      block('paragraph', '본문 문단'),
      block('heading_2', '둘째 머리'),
      block('bulleted_list_item', '글머리'),
      block('numbered_list_item', '번호'),
      block('to_do', '끝낸 일', { properties: { checked: true } }),
      block('toggle', '접힘', { children: [block('paragraph', '접힌 안')] }),
      block('callout', '알림 글'),
      block('code', 'const x = 1', { properties: { language: 'typescript' } }),
      block('equation', '', { properties: { expression: 'E=mc^2' } }),
      block('table', '', {
        properties: { has_column_header: true },
        children: [block('table_row', '', { properties: { cells: [cell('A'), cell('B')] } }), block('table_row', '', { properties: { cells: [cell('1'), cell('2')] } })],
      }),
      block('image', '', { properties: { source: { type: 'external', url: 'https://example.com/a.png' } } }),
      ref,
      block('paragraph', [textRun('멘션: '), { ...pageMentionRun(mentioned.id), plain_text: '오래된 제목' }]),
    ])
    for (const who of [owner, member]) {
      const md = markdownOf(await getMarkdown(who, parent.id))
      for (const part of [
        '본문 문단',
        '## 둘째 머리',
        '- 글머리',
        '1. 번호',
        '- [x] 끝낸 일',
        '<details>',
        '<summary>접힘</summary>',
        '접힌 안',
        '<aside>',
        '알림 글',
        '```typescript\nconst x = 1\n```',
        '$$\nE=mc^2\n$$',
        '| A | B |',
        '| --- | --- |',
        '| 1 | 2 |',
        '![](https://example.com/a.png)',
        `[보이는 하위](http://localhost/w/${ws}/${child.id})`,
        `[멘션 대상 새 제목](http://localhost/w/${ws}/${mentioned.id})`,
      ]) {
        assert.ok(md.includes(part), `${JSON.stringify(part)} 가 없다:\n${md}`)
      }
      assert.ok(!md.includes('오래된 제목'), '멘션은 저장된 글이 아니라 지금의 제목')
      assert.ok(!md.includes('# 종류 부모'), '제목 줄이 없다')
      assert.ok(!md.includes('접힌 안\n\n접힌 안'))
    }
  })
})

describe('<unknown> 사유 · 새지 않음', () => {
  test('★ 표현 못 하는 블록은 지원 안 함 주석 · 볼 수 없는 하위 페이지는 forbidden 주석(id · 제목 없음)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD-1 사유')
    const parent = await createPage(owner.ctx, { title: [textRun('사유 부모')] })
    const open = await createPage(owner.ctx, { title: [textRun('열린 하위')], parentPageId: parent.id })
    const secret = await createPage(owner.ctx, { title: [textRun('숨은 하위 제목QQ')], parentPageId: parent.id })
    await hide(owner, secret.id)
    const openRef = await refBlock(owner, parent.id, open.id)
    const secretRef = await refBlock(owner, parent.id, secret.id)
    const odd = block('unsupported', '', { properties: { original_type: 'future_widget' } })
    await setBody(owner, parent.id, [block('paragraph', '앞'), openRef, secretRef, odd, block('paragraph', '뒤')])

    const seen = markdownOf(await getMarkdown(member, parent.id))
    assert.ok(seen.includes('[열린 하위]('), seen)
    assert.ok(seen.includes('<!-- unknown block type="page" reason="forbidden" -->'), seen)
    assert.ok(!seen.includes('숨은 하위 제목QQ') && !seen.includes(secret.id), '볼 수 없는 하위 페이지의 제목 · id 가 새지 않는다')
    assert.ok(seen.includes(`<!-- unsupported block type="future_widget" id="${odd.id}" -->`), seen)
    // 위치도 맞다 — 앞 · 열린 · 볼 수 없음 · 지원 안 함 · 뒤
    assert.ok(seen.indexOf('앞') < seen.indexOf('열린 하위') && seen.indexOf('forbidden') < seen.indexOf('future_widget') && seen.indexOf('future_widget') < seen.indexOf('뒤'), seen)
    // 만든 사람(볼 수 있다)에게는 링크
    const own = markdownOf(await getMarkdown(owner, parent.id))
    assert.ok(own.includes('[숨은 하위 제목QQ]('), own)
    assert.ok(!own.includes('forbidden'), own)
  })

  test('★ 볼 수 없는 페이지 멘션 — 저장된 제목을 쓰지 않는다(글자 하나로) · 볼 수 있는 사람은 지금의 제목 링크', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-1 멘션')
    const page = await createPage(owner.ctx, { title: [textRun('멘션 페이지')] })
    const secret = await createPage(owner.ctx, { title: [textRun('멘션 비밀 제목ZZ')] })
    await hide(owner, secret.id)
    await setBody(owner, page.id, [
      block('paragraph', [textRun('보라: '), { ...pageMentionRun(secret.id), plain_text: '멘션 비밀 제목ZZ' }, textRun(' 끝')]),
      block('table', '', { children: [block('table_row', '', { properties: { cells: [[{ ...pageMentionRun(secret.id), plain_text: '멘션 비밀 제목ZZ' }], [textRun('x')]] } })] }),
    ])
    const seen = markdownOf(await getMarkdown(member, page.id))
    assert.ok(seen.includes('보라: (inaccessible page) 끝'), seen)
    assert.ok(!seen.includes('멘션 비밀 제목ZZ') && !seen.includes(secret.id), seen)
    assert.ok(seen.includes('| (inaccessible page) | x |'), '표 칸 안의 멘션도')
    const own = markdownOf(await getMarkdown(owner, page.id))
    assert.ok(own.includes(`[멘션 비밀 제목ZZ](http://localhost/w/${ws}/${secret.id})`), own)
  })
})

describe('잘림', () => {
  test('★ 상한을 넘으면 얕은 층부터 상한까지 · truncated · unknown_block_ids · 끝의 주석 · 상한 안이면 아니다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-1 잘림')
    const page = await createPage(owner.ctx, { title: [textRun('긴 페이지')] })
    const paras = Array.from({ length: 12 }, (_, i) => block('paragraph', `줄 ${String(i).padStart(2, '0')}`))
    await setBody(owner, page.id, paras)
    const cut = await getMarkdown(owner, page.id, 'small')
    const md = markdownOf(cut)
    assert.equal(cut.body.truncated, true)
    // 상한 5 = 루트 + 문단 넷
    for (let i = 0; i < 4; i += 1) assert.ok(md.includes(`줄 0${i}`), md)
    assert.ok(!md.includes('줄 04') && !md.includes('줄 11'), md)
    assert.deepEqual(cut.body.unknown_block_ids, paras.slice(4).map((p) => p.id))
    assert.ok(md.trimEnd().endsWith(`<!-- unknown blocks reason="truncated" limit="${SMALL}" -->`), md)
    // 상한 안(기본 20,000)이면 다 읽는다
    const whole = await getMarkdown(owner, page.id)
    assert.equal(whole.body.truncated, false)
    assert.deepEqual(whole.body.unknown_block_ids, [])
    assert.ok(markdownOf(whole).includes('줄 11') && !markdownOf(whole).includes('unknown blocks'))
    assert.equal(PAGE_MARKDOWN_MAX_BLOCKS, 20_000)
  })

  test('★ unknown_block_ids 는 최대 100', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-1 백개')
    const page = await createPage(owner.ctx, { title: [textRun('아주 긴 페이지')] })
    await setBody(owner, page.id, Array.from({ length: 130 }, (_, i) => block('paragraph', `행 ${i}`)))
    const cut = await getMarkdown(owner, page.id, 'small')
    assert.equal(cut.body.truncated, true)
    assert.equal((cut.body.unknown_block_ids as string[]).length, 100)
  })
})

describe('MCP fetch · SDK', () => {
  test('★ MCP fetch 와 같은 본문(같은 함수) — 제목 줄만 다르다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD-1 같은 본문')
    const parent = await createPage(owner.ctx, { title: [textRun('같은 부모')] })
    const child = await createPage(owner.ctx, { title: [textRun('같은 하위')], parentPageId: parent.id })
    const secret = await createPage(owner.ctx, { title: [textRun('같은 비밀')], parentPageId: parent.id })
    await hide(owner, secret.id)
    await setBody(owner, parent.id, [
      block('heading_1', '같은 머리'),
      block('paragraph', '같은 문단 **별표** 와 _밑줄_'),
      await refBlock(owner, parent.id, child.id),
      await refBlock(owner, parent.id, secret.id),
      block('toggle', '접힘', { children: [block('paragraph', '안')] }),
    ])
    for (const who of [owner, member]) {
      const api = markdownOf(await getMarkdown(who, parent.id))
      const mcp = await mcpFetch(who, parent.id)
      assert.ok(api.length > 0)
      assert.ok(mcp.includes(`# 같은 부모\n\n${api}`), `MCP 본문이 API 본문을 그대로 담는다:\n${mcp}\n---\n${api}`)
    }
  })

  test('★ 공식 SDK pages.retrieveMarkdown 이 응답을 받는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-1 SDK')
    const page = await createPage(owner.ctx, { title: [textRun('SDK 페이지')] })
    await setBody(owner, page.id, [block('paragraph', 'SDK 로 읽은 본문')])
    await reset(API_RATE_NAMESPACE, owner.apiId)
    const notion = new Client({
      auth: owner.api,
      baseUrl: 'http://localhost',
      notionVersion: NOTION_VERSION,
      fetch: (async (url: string, init?: RequestInit) => {
        const id = /\/v1\/pages\/([^/?]+)\/markdown/.exec(url)?.[1]
        assert.equal(id, page.id)
        return routes.normal(new Request(url, init), { params: Promise.resolve({ page_id: id }) })
      }) as never,
    })
    const got = await notion.pages.retrieveMarkdown({ page_id: page.id })
    assert.equal(got.object, 'page_markdown')
    assert.equal(got.id, page.id)
    assert.equal(got.markdown, 'SDK 로 읽은 본문\n')
    assert.equal(got.truncated, false)
    assert.deepEqual(got.unknown_block_ids, [])
  })
})
