/**
 * 공개 API 의 페이지 Markdown 쓰기 — 라우트 수준 (MD-2 · F-09-22 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-2]
 *
 *   ★ insert_content — start · end · after 선택(블록 끝 · 블록 중간 · 없음 · 여럿) · after+position 400
 *   ★ update_content — 하나 · 여럿 · replace_all_matches · 블록 경계를 넘는 일치 · no_match 경고 · 모두 안 맞음 400 · 100 초과
 *   ★ 손대지 않은 블록의 id · 색이 그대로 · 한 블록 안의 글만 바뀌면 그 블록의 id · 색 · 자식이 그대로
 *   ★ 지우는 편집 — allow_deleting_content · 볼 수 없는 하위 페이지는 있어도 400 · 자리 표시 · 볼 수 없는 멘션에 걸리면 400
 *   ★ 엄격 파서 · 원자성 · 능력 · 권한 · 잠금 · 휴지통 · markdown_version
 *   ★ POST /v1/pages 의 markdown — 제목 추출 · children 과 함께 400 · 5,000 초과 400
 *   ★ 공식 SDK pages.updateMarkdown · pages.create({ markdown }) · 쓴 뒤 GET 이 같은 글
 *
 * MD-3 (정본 [보강 MD-3])
 *   ★ replace_content — 끝에 한 줄(앞 id 보존) · 가운데 문단 · 빈 글(하위 페이지 400/플래그) · 한 번의 기록 · 자리 표시 보존/이동/삭제 400 · 볼 수 없는 하위 · 엄격 파서 · 표
 *   ★ replace_content_range — 선택 · 없음 · 여럿 · 대소문자
 *   ★ ETag · If-Match — GET/PATCH 의 같은 값 · 낡은 값 409(네 모드) · 없으면 됨 · * · 목록 · 약한 값 · 다른 길로 바뀌면 값이 바뀜
 *   ★ 공식 SDK 네 모드
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { Client } from '@notionhq/client'

import { createApiToken } from './api-token.ts'
import { createApiPage } from './pages.ts'
import { retrievePageMarkdown, updatePageMarkdown } from './page-markdown.ts'
import { v1Route } from './v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from './v1-protocol.ts'
import type { TokenCapability } from './token-capabilities.ts'
import { createPage } from '../block/page.ts'
import { loadPageBody, savePageBody } from '../block/save-page-body.ts'
import { trashPage } from '../block/trash.ts'
import { pageMentionRun, textRun, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { grantAccess, revokeAccess, stopInheriting } from '../permissions/acl.ts'
import { setPageLock } from '../permissions/lock.ts'
import { reset } from '../rate-limit.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'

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
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

// ── 부르기 ────────────────────────────────────────────────────────────

type Caller = Actor & { readonly api: string; readonly apiId: string }

async function withToken(actor: Actor, capabilities?: readonly TokenCapability[]): Promise<Caller> {
  const made = await createApiToken(actor.ctx, { name: 'MD-2 시험', ...(capabilities === undefined ? {} : { capabilities }) })
  if (!made.ok) throw new Error(made.reason)
  return { ...actor, api: made.value.token, apiId: made.value.summary.id }
}

type Reply = { readonly status: number; readonly body: Record<string, unknown>; readonly headers: Headers }

const routes = {
  get: v1Route(retrievePageMarkdown),
  patch: v1Route(updatePageMarkdown),
  post: v1Route(createApiPage),
}

async function send(
  who: Caller,
  route: 'get' | 'patch' | 'post',
  method: string,
  path: string,
  pageId: string | null,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<Reply> {
  await reset(API_RATE_NAMESPACE, who.apiId)
  const res = await routes[route](
    new Request(`http://localhost${path}`, {
      method,
      headers: { authorization: `Bearer ${who.api}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json', ...headers },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    { params: Promise.resolve(pageId === null ? {} : { page_id: pageId }) },
  )
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, headers: res.headers }
}

const getMd = async (who: Caller, id: string): Promise<string> => {
  const r = await send(who, 'get', 'GET', `/v1/pages/${id}/markdown`, id)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  return r.body.markdown as string
}
const patch = (who: Caller, id: string, body: unknown): Promise<Reply> => send(who, 'patch', 'PATCH', `/v1/pages/${id}/markdown`, id, body)
const update = (who: Caller, id: string, updates: { old_str: string; new_str: string; replace_all_matches?: boolean }[], extra: Record<string, unknown> = {}): Promise<Reply> =>
  patch(who, id, { type: 'update_content', update_content: { content_updates: updates, ...extra } })
const insert = (who: Caller, id: string, inner: Record<string, unknown>): Promise<Reply> => patch(who, id, { type: 'insert_content', insert_content: inner })

const ok = (r: Reply): string => {
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.object, 'page_markdown')
  return r.body.markdown as string
}
const bad = (r: Reply, pattern: RegExp, status = 400, code = 'validation_error'): void => {
  assert.equal(r.status, status, JSON.stringify(r.body))
  assert.equal(r.body.code, code, JSON.stringify(r.body))
  assert.match(String(r.body.message), pattern)
}

// ── 준비 ─────────────────────────────────────────────────────────────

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

async function bodyOf(who: Actor, pageId: string): Promise<EditorBlock[]> {
  const body = await loadPageBody(who.ctx, pageId as never)
  assert.ok(body !== null)
  return [...body.doc.blocks]
}

async function pageWith(who: Actor, blocks: readonly EditorBlock[], title = '쓰기 페이지'): Promise<string> {
  const page = await createPage(who.ctx, { title: [textRun(title)] })
  await setBody(who, page.id, blocks)
  return page.id
}

async function hide(owner: Actor, pageId: string): Promise<void> {
  assert.equal((await stopInheriting(owner.ctx, pageId)).ok, true)
  assert.equal((await grantAccess(owner.ctx, pageId, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
  assert.equal((await revokeAccess(owner.ctx, pageId, { type: 'workspace_everyone' })).ok, true)
}

const plain = (b: EditorBlock): string => b.title.map((r) => r.plain_text).join('')
const RED = { block_color: 'red' } as EditorBlock['format']

// ── 시험 ─────────────────────────────────────────────────────────────

describe('insert_content', () => {
  test('★ start · end(생략도) · 새 블록이 들어가고 기존 블록은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 끼우기')
    const a = block('paragraph', '가', { format: RED })
    const b = block('paragraph', '나')
    const id = await pageWith(owner, [a, b])
    assert.equal(ok(await insert(owner, id, { content: '처음', position: { type: 'start' } })), '처음\n\n가\n\n나\n')
    assert.equal(ok(await insert(owner, id, { content: '끝' })), '처음\n\n가\n\n나\n\n끝\n')
    assert.equal(ok(await insert(owner, id, { content: '또 끝', position: { type: 'end' } })), '처음\n\n가\n\n나\n\n끝\n\n또 끝\n')
    const body = await bodyOf(owner, id)
    assert.deepEqual(body.map(plain), ['처음', '가', '나', '끝', '또 끝'])
    assert.equal(body[1]!.id, a.id)
    assert.equal(body[1]!.format?.block_color, 'red')
    assert.equal(body[2]!.id, b.id)
  })

  test('★ after 줄임표 선택 — 블록 끝이면 새 블록 · 블록 중간이면 그 글에 이어 붙고 · 없음 · 여럿 · after+position 은 400', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 선택')
    const id = await pageWith(owner, [block('paragraph', '첫째 문단 끝'), block('paragraph', '둘째 문단 끝'), block('paragraph', '셋째')])
    assert.equal(ok(await insert(owner, id, { content: '새 문단', after: '첫째...문단 끝' })), '첫째 문단 끝\n\n새 문단\n\n둘째 문단 끝\n\n셋째\n')
    // 블록 중간 — 선택이 끝나는 자리에 글을 끼운다
    assert.equal(ok(await insert(owner, id, { content: '(덧붙임)', after: '둘째 문단' })), '첫째 문단 끝\n\n새 문단\n\n둘째 문단(덧붙임) 끝\n\n셋째\n')
    bad(await insert(owner, id, { content: 'x', after: '없는 글...없는 끝' }), /was not found/)
    bad(await insert(owner, id, { content: 'x', after: '문단' }), /matches \d+ places/)
    bad(await insert(owner, id, { content: 'x', after: '셋째', position: { type: 'end' } }), /after should be not present when body\.insert_content\.position/)
    bad(await insert(owner, id, { content: 'x', after_content: '셋째' }), /after_content should be not present/)
    assert.equal((await getMd(owner, id)).includes('x\n'), false)
  })
})

describe('update_content', () => {
  test('★ 하나를 바꾸면 그 블록의 id · 색이 그대로이고 손대지 않은 블록도 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 하나')
    const a = block('paragraph', '고칠 글 알파', { format: RED })
    const b = block('heading_2', '제목 베타', { format: RED })
    const c = block('paragraph', '그대로 감마')
    const id = await pageWith(owner, [a, b, c])
    const md = ok(await update(owner, id, [{ old_str: '알파', new_str: '**오메가**' }]))
    assert.equal(md, '고칠 글 **오메가**\n\n## 제목 베타\n\n그대로 감마\n')
    const body = await bodyOf(owner, id)
    assert.deepEqual(body.map((x) => x.id), [a.id, b.id, c.id])
    assert.equal(body[0]!.format?.block_color, 'red')
    assert.equal(body[1]!.format?.block_color, 'red')
    assert.equal(body[0]!.title.some((r) => r.annotations.bold && r.plain_text === '오메가'), true)
    assert.equal(await getMd(owner, id), md, '쓴 뒤 GET 이 같은 글')
  })

  test('★ 여럿에 맞으면 400 · replace_all_matches 면 모두 · 대소문자를 가린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 여럿')
    const x = block('paragraph', 'foo one foo')
    const y = block('bulleted_list_item', 'foo two')
    const id = await pageWith(owner, [x, y, block('paragraph', 'FOO')])
    bad(await update(owner, id, [{ old_str: 'foo', new_str: 'bar' }]), /matches 3 places/)
    assert.equal(await getMd(owner, id), 'foo one foo\n\n- foo two\n\nFOO\n')
    assert.equal(ok(await update(owner, id, [{ old_str: 'foo', new_str: 'bar', replace_all_matches: true }])), 'bar one bar\n\n- bar two\n\nFOO\n')
    const body = await bodyOf(owner, id)
    assert.deepEqual([body[0]!.id, body[1]!.id], [x.id, y.id])
  })

  test('★ 블록 경계를 넘는 일치 — 걸린 블록만 다시 읽고 앞 블록 id 를 잇고 손대지 않은 이웃은 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 경계')
    const a = block('paragraph', '앞 문단 끝말', { format: RED })
    const b = block('paragraph', '뒤 문단 첫말')
    const before = block('paragraph', '그 앞의 문단', { format: RED })
    const after = block('paragraph', '그 뒤의 문단', { format: RED })
    const id = await pageWith(owner, [before, a, b, after])
    const md = ok(await update(owner, id, [{ old_str: '끝말\n\n뒤 문단', new_str: '끝말 합침 문단' }]))
    assert.equal(md, '그 앞의 문단\n\n앞 문단 끝말 합침 문단 첫말\n\n그 뒤의 문단\n')
    const body = await bodyOf(owner, id)
    assert.equal(body.length, 3)
    assert.equal(body[0]!.id, before.id)
    assert.equal(body[0]!.format?.block_color, 'red')
    assert.equal(body[1]!.id, a.id, '앞 블록의 id 를 잇는다')
    assert.equal(body[2]!.id, after.id)
    assert.equal(body[2]!.format?.block_color, 'red')
  })

  test('★ 자식이 있는 목록 항목의 글만 고치면 그 항목 · 자식 id 가 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 중첩')
    const kid = block('bulleted_list_item', '아이 하나', { format: RED })
    const kid2 = block('bulleted_list_item', '아이 둘')
    const parent = block('bulleted_list_item', '부모 항목', { children: [kid, kid2], format: RED })
    const id = await pageWith(owner, [parent])
    const md = ok(await update(owner, id, [{ old_str: '부모 항목', new_str: '고친 부모' }]))
    assert.ok(md.startsWith('- 고친 부모\n'), md)
    const body = await bodyOf(owner, id)
    assert.equal(body[0]!.id, parent.id)
    assert.equal(body[0]!.format?.block_color, 'red')
    assert.deepEqual(body[0]!.children?.map((c) => c.id), [kid.id, kid2.id])
    // 아이의 글을 고치면 그 아이만
    ok(await update(owner, id, [{ old_str: '아이 둘', new_str: '아이 둘째' }]))
    const again = await bodyOf(owner, id)
    assert.deepEqual(again[0]!.children?.map((c) => c.id), [kid.id, kid2.id])
    assert.equal(plain(again[0]!.children![1]!), '아이 둘째')
    assert.equal(again[0]!.children![0]!.format?.block_color, 'red')
  })

  test('★ 앞 항목이 안 맞으면 경고 · 하나도 안 맞으면 400 · 100 초과 400 · 빈 old_str 400', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 경고')
    const id = await pageWith(owner, [block('paragraph', '있는 글')])
    const r = await update(owner, id, [{ old_str: '없는 글', new_str: 'x' }, { old_str: '있는', new_str: '바뀐' }])
    assert.equal(ok(r), '바뀐 글\n')
    assert.deepEqual((r.body.warnings as { code: string }[]).map((w) => w.code), ['no_match'])
    const none = await update(owner, id, [{ old_str: '없다', new_str: 'x' }])
    bad(none, /None of the 1 content_updates matched/)
    assert.equal(await getMd(owner, id), '바뀐 글\n')
    bad(await update(owner, id, Array.from({ length: 101 }, () => ({ old_str: 'a', new_str: 'b' }))), /at most 100/)
    bad(await update(owner, id, [{ old_str: '', new_str: 'b' }]), /old_str should be a non-empty string/)
  })

  test('★ 원자성 — 뒤 항목이 틀리면 앞 항목도 적용되지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 원자')
    const id = await pageWith(owner, [block('paragraph', '하나 둘'), block('paragraph', '둘 셋')])
    bad(await update(owner, id, [{ old_str: '하나', new_str: '첫' }, { old_str: '둘', new_str: '두' }]), /content_updates\[1\].*matches 2 places/)
    assert.equal(await getMd(owner, id), '하나 둘\n\n둘 셋\n')
    bad(await update(owner, id, [{ old_str: '하나', new_str: '첫' }, { old_str: '셋', new_str: '<div>x</div>' }]), /can't hold exactly/)
    assert.equal(await getMd(owner, id), '하나 둘\n\n둘 셋\n')
  })

  test('★ 엄격 파서 — 새 글이 표현 못 하는 것을 담으면 400(조용히 버리지 않는다) · insert 도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 엄격')
    const id = await pageWith(owner, [block('paragraph', '평범한 글')])
    bad(await update(owner, id, [{ old_str: '평범한', new_str: '<div>상자</div>' }]), /HTML/)
    bad(await update(owner, id, [{ old_str: '평범한', new_str: '[링크](javascript:alert(1))' }]), /links/)
    bad(await insert(owner, id, { content: '![](./local.png)' }), /images/)
    assert.equal(await getMd(owner, id), '평범한 글\n')
  })
})

describe('왕복 손실이 없다', () => {
  test('★ 같은 블록의 다른 글을 고쳐도 밑줄 · 보이는 멘션 · 속성(할 일 체크)이 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 왕복')
    const target = await createPage(owner.ctx, { title: [textRun('멘션 대상')] })
    const underlined = block('paragraph', [textRun('밑줄 '), textRun('가나', { underline: true }), textRun(' 그리고 끝')])
    const mentioned = block('paragraph', [textRun('보세요 '), pageMentionRun(target.id), textRun(' 그리고 끝')])
    const todo = block('to_do', '할 일 글', { properties: { checked: true }, format: RED })
    const id = await pageWith(owner, [underlined, mentioned, todo])
    ok(await update(owner, id, [{ old_str: '그리고 끝', new_str: '그래서 끝', replace_all_matches: true }, { old_str: '할 일 글', new_str: '한 일 글' }]))
    const body = await bodyOf(owner, id)
    assert.deepEqual(body.map((b) => b.id), [underlined.id, mentioned.id, todo.id])
    assert.ok(body[0]!.title.some((r) => r.annotations.underline && r.plain_text === '가나'), JSON.stringify(body[0]!.title))
    assert.ok(body[1]!.title.some((r) => r.type === 'mention'), JSON.stringify(body[1]!.title))
    assert.equal((body[2]!.properties as { checked?: boolean }).checked, true)
    assert.equal(body[2]!.format?.block_color, 'red')
  })

  test('★ 글에 안 나오는 빈 문단은 이웃을 고쳐도 그 자리에 남고 · 표에 걸리면 400', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 빈 문단 · 표')
    const a = block('paragraph', '위 문단 끝')
    const empty = block('paragraph', '')
    const b = block('paragraph', '아래 문단 처음')
    const table = block('table', '', { properties: { has_column_header: true }, children: [block('table_row', '', { properties: { cells: [[textRun('칸')], [textRun('둘')]] } })] })
    const id = await pageWith(owner, [a, empty, b, table])
    ok(await update(owner, id, [{ old_str: '끝\n\n아래', new_str: '끝 아래' }]))
    const body = await bodyOf(owner, id)
    assert.deepEqual(body.map((x) => x.id).includes(empty.id), true, '빈 문단이 남는다')
    assert.equal(body[body.length - 1]!.id, table.id)
    bad(await update(owner, id, [{ old_str: '칸', new_str: '고침' }]), /table block, which can't be edited as Markdown/)
    bad(await update(owner, id, [{ old_str: '처음\n\n| 칸', new_str: 'x' }]), /table/)
  })
})

describe('보이지 않는 것 · 지우는 것', () => {
  test('★ 하위 페이지를 지우게 되는 편집 — 플래그 없으면 400(이름) · 있으면 휴지통으로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 하위 지우기')
    const parent = await createPage(owner.ctx, { title: [textRun('부모')] })
    const child = await createPage(owner.ctx, { title: [textRun('지울 하위 페이지')], parentPageId: parent.id })
    const body0 = await loadPageBody(owner.ctx, parent.id as never)
    const ref = body0!.doc.blocks.find((b) => b.id === child.id)!
    const keep = block('paragraph', '남는 글')
    await setBody(owner, parent.id, [keep, ref])
    const link = (await getMd(owner, parent.id)).split('\n').find((l) => l.startsWith('[지울 하위 페이지]'))!
    bad(await update(owner, parent.id, [{ old_str: link, new_str: '' }]), /would delete a child page or database: "지울 하위 페이지"/)
    assert.ok((await getMd(owner, parent.id)).includes('[지울 하위 페이지]'))
    ok(await update(owner, parent.id, [{ old_str: link, new_str: '' }], { allow_deleting_content: true }))
    const after = await bodyOf(owner, parent.id)
    assert.deepEqual(after.map((b) => b.id), [keep.id])
    // 하위 페이지는 휴지통으로 갔다 — 부모의 본문에서 빠졌다
    assert.equal((await getMd(owner, parent.id)).includes('지울 하위 페이지'), false)
  })

  test('★ 볼 수 없는 하위 페이지는 allow_deleting_content 가 있어도 못 건드리고 · 다른 곳을 고쳐도 그 자리에 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD-2 볼 수 없는')
    const parent = await createPage(owner.ctx, { title: [textRun('부모')] })
    const secret = await createPage(owner.ctx, { title: [textRun('숨은 하위')], parentPageId: parent.id })
    await hide(owner, secret.id)
    const body0 = await loadPageBody(owner.ctx, parent.id as never)
    const ref = body0!.doc.blocks.find((b) => b.id === secret.id)!
    const para = block('paragraph', '앞 글 하나')
    await setBody(owner, parent.id, [para, ref, block('paragraph', '뒤 글 둘')])
    const seen = await getMd(member, parent.id)
    assert.ok(seen.includes('<!-- unknown block type="page" reason="forbidden" -->'), seen)
    // 주석 자체를 지우려 하면 — 플래그가 있어도 400
    bad(await update(member, parent.id, [{ old_str: '<!-- unknown block type="page" reason="forbidden" -->', new_str: '' }], { allow_deleting_content: true }), /placeholder comment/)
    // 앞 글에서 뒤 글까지 지우는 구간 — 주석이 걸리므로 400
    bad(await update(member, parent.id, [{ old_str: seen.slice(0, seen.length - 1), new_str: '' }], { allow_deleting_content: true }), /placeholder comment/)
    // 다른 곳을 고쳐도 숨은 하위 참조는 그 자리에 남는다
    ok(await update(member, parent.id, [{ old_str: '앞 글', new_str: '고친 앞 글' }, { old_str: '뒤 글', new_str: '고친 뒤 글' }]))
    const after = await bodyOf(owner, parent.id)
    assert.deepEqual(after.map((b) => b.id), [para.id, secret.id, after[2]!.id])
    assert.equal(plain(after[2]!), '고친 뒤 글 둘')
  })

  test('★ 자리 표시(지원 안 함) 주석에 걸리면 400 · 그 앞뒤의 글은 고쳐진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 자리 표시')
    const odd = block('unsupported', '', { properties: { original_type: 'future_widget' } })
    const id = await pageWith(owner, [block('paragraph', '앞쪽'), odd, block('paragraph', '뒤쪽')])
    bad(await update(owner, id, [{ old_str: 'future_widget', new_str: 'x' }]), /placeholder comment/)
    bad(await insert(owner, id, { content: 'x', after: '앞쪽...future_widget" id' }), /placeholder comment|was not found/)
    ok(await update(owner, id, [{ old_str: '앞쪽', new_str: '앞쪽 고침' }]))
    const body = await bodyOf(owner, id)
    assert.equal(body[1]!.id, odd.id)
  })

  test('★ 볼 수 없는 멘션 — 그 글에 걸리면 400 · 같은 블록의 다른 글을 고쳐도 멘션은 남는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD-2 멘션')
    const secret = await createPage(owner.ctx, { title: [textRun('멘션 비밀')] })
    await hide(owner, secret.id)
    const p = block('paragraph', [textRun('보라: '), { ...pageMentionRun(secret.id), plain_text: '멘션 비밀' }, textRun(' 끝')])
    const id = await pageWith(owner, [p])
    assert.equal(await getMd(member, id), '보라: (inaccessible page) 끝\n')
    bad(await update(member, id, [{ old_str: 'inaccessible', new_str: 'x' }]), /mention of a page you can't see/)
    bad(await update(member, id, [{ old_str: '보라: (inaccessible page)', new_str: 'x' }]), /mention of a page you can't see/)
    ok(await update(member, id, [{ old_str: '끝', new_str: '마침' }, { old_str: '보라', new_str: '보세요' }]))
    const body = await bodyOf(owner, id)
    assert.equal(body.length, 1)
    assert.equal(body[0]!.id, p.id)
    const mention = body[0]!.title.find((r) => r.type === 'mention')
    assert.equal(mention?.mention?.page && (mention.mention.page as { id: string }).id, secret.id)
    assert.ok(body[0]!.title.map((r) => r.plain_text || '').join('').startsWith('보세요'))
  })
})

describe('권한 · 능력 · 잠금 · 휴지통 · 모양', () => {
  test('★ 능력 — update_content 없는 토큰 403 · 편집 못 하는 사람 403 · 볼 수 없으면 404 · 잠금 · 휴지통 400', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { ws, owner, member } = await workspace('MD-2 권한')
    const id = await pageWith(owner, [block('paragraph', '권한 글')])
    const readOnly = await withToken(owner, ['read_content'])
    const insertOnly = await withToken(owner, ['insert_content', 'read_content'])
    const updateOnly = await withToken(owner, ['update_content'])
    bad(await update(readOnly, id, [{ old_str: '권한', new_str: 'x' }]), /./, 403, 'restricted_resource')
    bad(await update(insertOnly, id, [{ old_str: '권한', new_str: 'x' }]), /./, 403, 'restricted_resource')
    ok(await update(updateOnly, id, [{ old_str: '권한', new_str: '능력' }]))
    // 볼 수만 있는 사람 — 403
    const viewerUser = await joinAs(ws, await createUser('MD-2 보기만'), 'member')
    assert.equal((await stopInheriting(owner.ctx, id)).ok, true)
    assert.equal((await grantAccess(owner.ctx, id, { type: 'user', id: owner.userId }, 'full_access')).ok, true)
    assert.equal((await grantAccess(owner.ctx, id, { type: 'user', id: viewerUser.userId }, 'view')).ok, true)
    assert.equal((await revokeAccess(owner.ctx, id, { type: 'workspace_everyone' })).ok, true)
    const viewer = await withToken(viewerUser)
    bad(await update(viewer, id, [{ old_str: '능력', new_str: 'x' }]), /./, 403, 'restricted_resource')
    // 볼 수 없는 사람 — 404
    bad(await update(member, id, [{ old_str: '능력', new_str: 'x' }]), /Could not find page/, 404, 'object_not_found')
    // 잠금 · 휴지통
    assert.equal((await setPageLock(owner.ctx, id, true)).ok, true)
    bad(await update(owner, id, [{ old_str: '능력', new_str: 'x' }]), /locked/i)
    assert.equal((await setPageLock(owner.ctx, id, false)).ok, true)
    await trashPage(owner.ctx, id as never)
    bad(await update(owner, id, [{ old_str: '능력', new_str: 'x' }]), /trash/i)
  })

  test('★ markdown_version 은 생략만(PATCH · GET · POST) · allow_async 는 받고 동기로 끝난다 · 몸통 검사', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 모양')
    const id = await pageWith(owner, [block('paragraph', '모양 글')])
    bad(await patch(owner, id, { type: 'insert_content', insert_content: { content: 'x' }, markdown_version: 'v2' }), /markdown_version is not supported/)
    const got = await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown?markdown_version=v1`, id)
    bad(got, /markdown_version is not supported/)
    bad(await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown?include_transcript=true`, id), /include_transcript is not supported/)
    bad(await send(owner, 'post', 'POST', '/v1/pages', null, { parent: { page_id: id }, markdown: 'x', markdown_version: 'v2' }), /markdown_version is not supported/)
    const asyncOk = await patch(owner, id, { type: 'insert_content', insert_content: { content: '비동기' }, allow_async: true })
    assert.equal(ok(asyncOk), '모양 글\n\n비동기\n')
    bad(await patch(owner, id, { type: 'replace_content', replace_content: { new_str: 1 } }), /new_str should be a string/)
    bad(await patch(owner, id, { type: 'replace_content', replace_content: { new_str: 'x', content: 'y' } }), /replace_content\.content should be not present/)
    bad(await patch(owner, id, { type: 'replace_content_range', replace_content_range: { content: 'x' } }), /content_range should be a string/)
    bad(await patch(owner, id, { type: 'replace_content_range', replace_content_range: { content: 'x', content_range: '' } }), /content_range must not be empty/)
    bad(await patch(owner, id, { insert_content: { content: 'x' } }), /body\.type should be/)
    bad(await patch(owner, id, { type: 'insert_content', update_content: { content_updates: [] }, insert_content: { content: 'x' } }), /body\.update_content should be not present/)
    bad(await patch(owner, id, { type: 'update_content', update_content: { content_updates: [] } }), /non-empty array/)
    bad(await patch(owner, 'nope', { type: 'insert_content', insert_content: { content: 'x' } }), /path\.page_id/)
    assert.equal(await getMd(owner, id), '모양 글\n\n비동기\n')
  })
})

describe('POST /v1/pages 의 markdown', () => {
  test('★ 첫 # 제목이 제목 · properties.title 이 있으면 그것 · children 과 함께 400 · 5,000 초과 400', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 만들기')
    const parent = await pageWith(owner, [block('paragraph', '부모')], '부모 페이지')
    const made = await send(owner, 'post', 'POST', '/v1/pages', null, { parent: { page_id: parent }, markdown: '# 새 제목\n\n본문 하나\n\n- 항목\n' })
    assert.equal(made.status, 200, JSON.stringify(made.body))
    const newId = made.body.id as string
    assert.equal(await getMd(owner, newId), '본문 하나\n\n- 항목\n')
    const titleProp = (made.body.properties as Record<string, { title: { plain_text: string }[] }>).title
    assert.equal(titleProp.title.map((r) => r.plain_text).join(''), '새 제목')

    const given = await send(owner, 'post', 'POST', '/v1/pages', null, {
      parent: { page_id: parent },
      properties: { title: { title: [{ type: 'text', text: { content: '준 제목' } }] } },
      markdown: '# 글의 제목\n\n본문\n',
    })
    assert.equal(given.status, 200, JSON.stringify(given.body))
    assert.equal(((given.body.properties as Record<string, { title: { plain_text: string }[] }>).title).title[0]!.plain_text, '준 제목')
    assert.equal(await getMd(owner, given.body.id as string), '# 글의 제목\n\n본문\n')

    const both = await send(owner, 'post', 'POST', '/v1/pages', null, { parent: { page_id: parent }, markdown: 'x', children: [] })
    bad(both, /body\.markdown should be not present when body\.children or body\.content/)
    const withContent = await send(owner, 'post', 'POST', '/v1/pages', null, { parent: { page_id: parent }, markdown: 'x', content: [] })
    bad(withContent, /body\.markdown should be not present/)
    const huge = Array.from({ length: 5001 }, (_, i) => `줄 ${i}`).join('\n\n')
    bad(await send(owner, 'post', 'POST', '/v1/pages', null, { parent: { page_id: parent }, markdown: huge }), /more than 5000 blocks/)
    bad(await send(owner, 'post', 'POST', '/v1/pages', null, { parent: { page_id: parent }, markdown: '<div>x</div>' }), /can't hold exactly/)
  })
})

describe('공식 SDK', () => {
  test('★ pages.updateMarkdown(네 모드) · pages.create({ markdown })', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-2 SDK')
    const id = await pageWith(owner, [block('paragraph', '에스디케이 글')])
    await reset(API_RATE_NAMESPACE, owner.apiId)
    const notion = new Client({
      auth: owner.api,
      baseUrl: 'http://localhost',
      notionVersion: NOTION_VERSION,
      fetch: (async (url: string, init?: RequestInit) => {
        const u = new URL(url)
        const page = /\/v1\/pages\/([^/?]+)\/markdown/.exec(u.pathname)?.[1]
        await reset(API_RATE_NAMESPACE, owner.apiId)
        if (page !== undefined) {
          const route = init?.method === 'PATCH' ? routes.patch : routes.get
          return route(new Request(url, init), { params: Promise.resolve({ page_id: page }) })
        }
        return routes.post(new Request(url, init), { params: Promise.resolve({}) })
      }) as never,
    })
    const inserted = await notion.pages.updateMarkdown({ page_id: id, type: 'insert_content', insert_content: { content: '덧붙임', position: { type: 'end' } } })
    assert.equal(inserted.object, 'page_markdown')
    assert.equal(inserted.markdown, '에스디케이 글\n\n덧붙임\n')
    const updated = await notion.pages.updateMarkdown({
      page_id: id,
      type: 'update_content',
      update_content: { content_updates: [{ old_str: '에스디케이', new_str: 'SDK' }, { old_str: '없는 글', new_str: 'x' }] },
    })
    assert.equal(updated.markdown, 'SDK 글\n\n덧붙임\n')
    assert.deepEqual((updated as unknown as { warnings: { code: string }[] }).warnings.map((w) => w.code), ['no_match'])
    const created = await notion.pages.create({ parent: { page_id: id }, properties: {}, markdown: '# SDK 새 페이지\n\n내용\n' } as never)
    assert.equal(created.object, 'page')
    assert.equal(await getMd(owner, created.id), '내용\n')
    // 네 모드가 모두 지원이다(MD-3)
    const ranged = await notion.pages.updateMarkdown({
      page_id: id,
      type: 'replace_content_range',
      replace_content_range: { content: '범위 바꿈', content_range: 'SDK...덧붙임' },
    })
    // (앞에서 만든 하위 페이지의 링크 한 줄이 끝에 붙어 있다)
    assert.ok(ranged.markdown.startsWith('범위 바꿈\n\n[SDK 새 페이지]('), ranged.markdown)
    const replaced = await notion.pages.updateMarkdown({
      page_id: id,
      type: 'replace_content',
      replace_content: { new_str: `통째로\n\n바꿈\n\n${ranged.markdown.split('\n').at(-2)!}` },
    })
    assert.ok(replaced.markdown.startsWith('통째로\n\n바꿈\n\n[SDK 새 페이지]('), replaced.markdown)
  })
})

// ── MD-3 — replace_content · replace_content_range · ETag / If-Match ─────

const etagOf = (r: Reply): string => {
  const tag = r.headers.get('etag')
  assert.ok(tag !== null && /^"v\d+"$/.test(tag), String(tag))
  return tag
}
const replaceAll = (who: Caller, id: string, newStr: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Reply> =>
  send(who, 'patch', 'PATCH', `/v1/pages/${id}/markdown`, id, { type: 'replace_content', replace_content: { new_str: newStr, ...extra } }, headers)
const replaceRange = (who: Caller, id: string, range: string, content: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}): Promise<Reply> =>
  send(who, 'patch', 'PATCH', `/v1/pages/${id}/markdown`, id, { type: 'replace_content_range', replace_content_range: { content, content_range: range, ...extra } }, headers)

describe('replace_content', () => {
  test('★ 끝에 한 줄을 더하면 앞 블록들의 id · 색이 그대로 · 가운데 문단만 고치면 그 블록만 바뀐다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-3 통째')
    const a = block('heading_1', '제목 가', { format: RED })
    const b = block('paragraph', '문단 나')
    const c = block('bulleted_list_item', '항목 다', { children: [block('paragraph', '자식 라')] })
    const id = await pageWith(owner, [a, b, c])
    const text = await getMd(owner, id)
    ok(await replaceAll(owner, id, `${text}\n새로 더한 줄\n`))
    let body = await bodyOf(owner, id)
    assert.deepEqual(body.slice(0, 3).map((x) => x.id), [a.id, b.id, c.id])
    assert.equal(body[0]!.format?.block_color, 'red')
    assert.equal(body[2]!.children?.[0]?.id, c.children![0]!.id)
    assert.equal(plain(body[3]!), '새로 더한 줄')
    // 가운데 문단만 고친다 — 나머지 id 는 그대로
    const edited = (await getMd(owner, id)).replace('문단 나', '문단 나 고침')
    ok(await replaceAll(owner, id, edited))
    body = await bodyOf(owner, id)
    assert.equal(body[0]!.id, a.id)
    assert.equal(body[1]!.id, b.id, '같은 종류의 고친 블록은 id 를 잇는다')
    assert.equal(plain(body[1]!), '문단 나 고침')
    assert.equal(body[2]!.id, c.id)
    assert.equal(body.length, 4)
  })

  test('★ 빈 글 — 하위 페이지가 없으면 본문이 비고 · 있으면 400 · 플래그가 있으면 되고 하위는 휴지통으로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-3 빈 글')
    const plainPage = await pageWith(owner, [block('paragraph', '지울 글'), block('paragraph', '둘')])
    assert.equal(ok(await replaceAll(owner, plainPage, '')), '')
    assert.equal((await bodyOf(owner, plainPage)).length, 0)
    // 빈 본문에 바꾸기 — 새 글이 본문이 된다
    assert.equal(ok(await replaceAll(owner, plainPage, '다시 쓴 글')), '다시 쓴 글\n')

    const parent = await createPage(owner.ctx, { title: [textRun('부모')] })
    const child = await createPage(owner.ctx, { title: [textRun('하위 쪽')], parentPageId: parent.id })
    const body0 = await loadPageBody(owner.ctx, parent.id as never)
    const ref = body0!.doc.blocks.find((x) => x.id === child.id)!
    await setBody(owner, parent.id, [block('paragraph', '부모 글'), ref])
    bad(await replaceAll(owner, parent.id, ''), /would delete a child page or database: "하위 쪽"/)
    assert.ok((await getMd(owner, parent.id)).includes('[하위 쪽]'))
    assert.equal(ok(await replaceAll(owner, parent.id, '', { allow_deleting_content: true })), '')
    assert.equal((await bodyOf(owner, parent.id)).length, 0)
  })

  test('★ 한 번에 한 편집 — 활동 · 편집 기록에 한 번으로 남는다(전체 삭제도)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-3 기록')
    const id = await pageWith(owner, [block('paragraph', '기록 글 하나'), block('paragraph', '기록 글 둘'), block('paragraph', '기록 글 셋')])
    const { query } = await import('../db/pool.ts')
    const count = async (): Promise<number> => {
      const rows = await query<{ n: string }>(`SELECT count(*)::text AS n FROM doc_update WHERE page_id = $1`, [id])
      return Number(rows[0]!.n)
    }
    const before = await count()
    ok(await replaceAll(owner, id, ''))
    assert.equal((await count()) - before, 1, '지우는 바꾸기는 본문 로그에 한 번')
    const mid = await count()
    ok(await replaceAll(owner, id, '새 글\n\n둘째\n\n셋째'))
    assert.equal((await count()) - mid, 1)
  })

  test('★ 자리 표시를 그대로 두면 된다 · 빼거나 옮기거나 고치거나 덧붙이면 400 · 볼 수 없는 하위는 플래그로도 400', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD-3 자리 표시')
    const odd = block('unsupported', '', { properties: { original_type: 'future_widget' } })
    const odd2 = block('unsupported', '', { properties: { original_type: 'other_widget' } })
    const first = block('paragraph', '앞 문단')
    const last = block('paragraph', '뒤 문단')
    const id = await pageWith(owner, [first, odd, block('paragraph', '가운데'), odd2, last])
    const text = await getMd(owner, id)
    const comments = text.split('\n').filter((l) => l.startsWith('<!--'))
    assert.equal(comments.length, 2, text)
    // 그대로 + 글만 고침 — 주석은 옛 블록 그대로 제자리
    ok(await replaceAll(owner, id, text.replace('가운데', '가운데 고침').replace('뒤 문단', '뒤 문단 고침')))
    let body = await bodyOf(owner, id)
    assert.deepEqual([body[0]!.id, body[1]!.id, body[3]!.id, body[4]!.id], [first.id, odd.id, odd2.id, last.id])
    assert.equal(plain(body[2]!), '가운데 고침')
    // 새 글을 주석 사이에 끼워도 주석의 앞뒤 자리가 새 글을 따른다
    ok(await replaceAll(owner, id, text.replace(comments[0]!, `새 문단\n\n${comments[0]!}`)))
    body = await bodyOf(owner, id)
    assert.equal(body.findIndex((x) => x.id === odd.id), body.findIndex((x) => plain(x) === '새 문단') + 1)
    const before = await getMd(owner, id)
    const fresh = before.split('\n').filter((l) => l.startsWith('<!--'))
    // 빼기 · 옮기기(순서 바꾸기) · 고치기 · 덧붙이기 — 모두 400 · 본문 그대로
    bad(await replaceAll(owner, id, before.replace(`${fresh[0]!}\n`, '')), /placeholder comment/)
    bad(await replaceAll(owner, id, before.replace(fresh[0]!, '@@A@@').replace(fresh[1]!, fresh[0]!).replace('@@A@@', fresh[1]!)), /placeholder comment/)
    bad(await replaceAll(owner, id, before.replace('future_widget', 'forged_widget')), /placeholder comment/)
    bad(await replaceAll(owner, id, `${before}\n${fresh[0]!}\n`), /placeholder comment/)
    bad(await replaceAll(owner, id, '아무것도 없는 새 글', { allow_deleting_content: true }), /placeholder comment/)
    assert.equal(await getMd(owner, id), before)

    // 볼 수 없는 하위 페이지 — 플래그가 있어도 못 지운다
    const parent = await createPage(owner.ctx, { title: [textRun('숨김 부모')] })
    const secret = await createPage(owner.ctx, { title: [textRun('숨은 하위')], parentPageId: parent.id })
    await hide(owner, secret.id)
    const ref = (await loadPageBody(owner.ctx, parent.id as never))!.doc.blocks.find((x) => x.id === secret.id)!
    await setBody(owner, parent.id, [block('paragraph', '숨김 앞'), ref, block('paragraph', '숨김 뒤')])
    const seen = await getMd(member, parent.id)
    assert.ok(seen.includes('reason="forbidden"'), seen)
    bad(await replaceAll(member, parent.id, '', { allow_deleting_content: true }), /placeholder comment/)
    bad(await replaceAll(member, parent.id, '숨김 앞\n\n숨김 뒤', { allow_deleting_content: true }), /placeholder comment/)
    ok(await replaceAll(member, parent.id, seen.replace('숨김 앞', '숨김 앞 고침')))
    assert.deepEqual((await bodyOf(owner, parent.id)).map((x) => x.id).slice(1, 2), [secret.id])
  })

  test('★ 엄격 파서 거절 · 볼 수 없는 멘션이 든 페이지는 400 · 표는 글이 같으면 그대로', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner, member } = await workspace('MD-3 엄격')
    const id = await pageWith(owner, [block('paragraph', '엄격 글')])
    bad(await replaceAll(owner, id, '<div>x</div>'), /can't hold exactly/)
    bad(await replaceRange(owner, id, '엄격', '![로컬](a.png)'), /can't hold exactly/)
    assert.equal(await getMd(owner, id), '엄격 글\n')

    const secret = await createPage(owner.ctx, { title: [textRun('멘션 비밀 셋')] })
    await hide(owner, secret.id)
    const p = block('paragraph', [textRun('보라: '), { ...pageMentionRun(secret.id), plain_text: '멘션 비밀 셋' }, textRun(' 끝')])
    const withMention = await pageWith(owner, [p, block('paragraph', '멘션 옆')])
    bad(await replaceAll(member, withMention, '다 지움'), /mention of a page you can't see/)
    ok(await update(member, withMention, [{ old_str: '멘션 옆', new_str: '멘션 옆 고침' }]))

    const table = block('table', '', {
      properties: { has_column_header: true },
      children: [
        block('table_row', '', { properties: { cells: [[textRun('칸 하나')], [textRun('칸 둘')]] } }),
        block('table_row', '', { properties: { cells: [[textRun('값 하나')], [textRun('값 둘')]] } }),
      ],
    })
    const head = block('paragraph', '표 앞')
    const tid = await pageWith(owner, [head, table])
    const tableText = await getMd(owner, tid)
    ok(await replaceAll(owner, tid, `${tableText}\n표 뒤 글\n`))
    const tbody = await bodyOf(owner, tid)
    assert.deepEqual(tbody.slice(0, 2).map((x) => x.id), [head.id, table.id], '글이 같은 표는 옛 블록 그대로')
    assert.equal(plain(tbody[2]!), '표 뒤 글')
  })
})

describe('replace_content_range', () => {
  test('★ 선택한 구간만 바뀐다 · 없으면 400 · 여럿이면 400 · 대소문자를 가린다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-3 구간')
    const a = block('paragraph', '첫 문단 Alpha')
    const b = block('paragraph', '둘째 문단 Beta')
    const c = block('paragraph', '셋째 문단 Gamma')
    const id = await pageWith(owner, [a, b, c])
    ok(await replaceRange(owner, id, '둘째...Beta', '둘째 바뀜'))
    let body = await bodyOf(owner, id)
    assert.deepEqual(body.map((x) => x.id), [a.id, b.id, c.id])
    assert.deepEqual(body.map(plain), ['첫 문단 Alpha', '둘째 바뀜', '셋째 문단 Gamma'])
    // 블록 경계를 넘는다
    ok(await replaceRange(owner, id, 'Alpha...둘째', '합친'))
    body = await bodyOf(owner, id)
    assert.equal(body[0]!.id, a.id)
    assert.equal(body[body.length - 1]!.id, c.id)
    // 대소문자 · 없음 · 여럿
    bad(await replaceRange(owner, id, 'gamma', 'x'), /was not found/)
    bad(await replaceRange(owner, id, '없는 글...없는 끝', 'x'), /was not found/)
    bad(await replaceRange(owner, id, '문', 'x'), /matches \d+ places/)
    bad(await replaceRange(owner, id, '', 'x'), /must not be empty/)
    // 같은 끝이라도 시작이 다르면 다른 구간이다
    const dup = await pageWith(owner, [block('paragraph', 'a a c')])
    bad(await replaceRange(owner, dup, 'a...c', 'x'), /matches 2 places/)
    assert.equal(await getMd(owner, dup), 'a a c\n')
  })
})

describe('ETag · If-Match', () => {
  test('★ GET 과 PATCH 의 ETag 는 같은 본문이면 같다 · 맞는 If-Match 는 되고 · 낡은 If-Match 는 409 로 본문이 그대로 · 없으면 된다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-3 ETag')
    const id = await pageWith(owner, [block('paragraph', '버전 글')])
    const got = await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown`, id)
    const first = etagOf(got)
    // 같은 본문을 두 번 읽으면 같다
    assert.equal(etagOf(await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown`, id)), first)
    // 맞는 If-Match — 되고, 응답의 ETag 는 이제 GET 과 같다(새 값)
    const wrote = await replaceAll(owner, id, '버전 글\n\n둘째', {}, { 'if-match': first })
    ok(wrote)
    const second = etagOf(wrote)
    assert.notEqual(second, first)
    assert.equal(etagOf(await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown`, id)), second)
    // 낡은 If-Match — 네 모드 모두 409 · 본문이 그대로 · 응답에 지금 ETag
    const stale = { 'if-match': first }
    const checks: Reply[] = [
      await replaceAll(owner, id, '덮어쓰기', {}, stale),
      await replaceRange(owner, id, '버전', '덮어쓰기', {}, stale),
      await send(owner, 'patch', 'PATCH', `/v1/pages/${id}/markdown`, id, { type: 'update_content', update_content: { content_updates: [{ old_str: '버전', new_str: '덮어쓰기' }] } }, stale),
      await send(owner, 'patch', 'PATCH', `/v1/pages/${id}/markdown`, id, { type: 'insert_content', insert_content: { content: '덮어쓰기' } }, stale),
    ]
    for (const r of checks) {
      bad(r, /changed since the version in If-Match/, 409, 'conflict_error')
      assert.equal(etagOf(r), second)
    }
    assert.equal(await getMd(owner, id), '버전 글\n\n둘째\n')
    // If-Match 가 없으면 된다 · * 는 늘 맞다 · 목록 중 하나만 맞아도 된다 · 약한 값은 안 맞는다 · 꼴이 틀리면 400
    ok(await replaceAll(owner, id, '없이 씀'))
    ok(await replaceAll(owner, id, '별표로 씀', {}, { 'if-match': '*' }))
    const now = etagOf(await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown`, id))
    ok(await replaceAll(owner, id, '목록으로 씀', {}, { 'if-match': `"v0", ${now}` }))
    const latest = etagOf(await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown`, id))
    bad(await replaceAll(owner, id, '약한 값', {}, { 'if-match': `W/${latest}` }), /changed since/, 409, 'conflict_error')
    bad(await replaceAll(owner, id, '꼴이 틀림', {}, { 'if-match': 'v12' }), /If-Match should be/)
    assert.equal(await getMd(owner, id), '목록으로 씀\n')
  })

  test('★ 다른 길(블록 API · 앱의 본문 저장)로 본문이 바뀌면 ETag 가 바뀌고 낡은 If-Match 가 막힌다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-3 다른 길')
    const a = block('paragraph', '다른 길 글')
    const id = await pageWith(owner, [a])
    const read = await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown`, id)
    const tag = etagOf(read)
    // 본문 저장(앱의 편집이 가는 길 — 투영까지 끝난다)
    await setBody(owner, id, [a, block('paragraph', '다른 사람이 쓴 글')])
    const moved = etagOf(await send(owner, 'get', 'GET', `/v1/pages/${id}/markdown`, id))
    assert.notEqual(moved, tag)
    bad(await replaceAll(owner, id, '내 글로 덮기', {}, { 'if-match': tag }), /changed since/, 409, 'conflict_error')
    assert.ok((await getMd(owner, id)).includes('다른 사람이 쓴 글'), '남이 쓴 글이 날아가지 않았다')
    // 투영이 밀려도 안전하다 — 새 ETag 를 받아 다시 쓰면 된다
    ok(await replaceAll(owner, id, '내 글로 덮기', {}, { 'if-match': moved }))
  })
})

describe('공식 SDK — replace', () => {
  test('★ pages.updateMarkdown 의 replace_content · replace_content_range · allow_deleting_content', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { owner } = await workspace('MD-3 SDK')
    const id = await pageWith(owner, [block('paragraph', '에스 하나'), block('paragraph', '에스 둘')])
    const notion = new Client({
      auth: owner.api,
      baseUrl: 'http://localhost',
      notionVersion: NOTION_VERSION,
      fetch: (async (url: string, init?: RequestInit) => {
        const page = /\/v1\/pages\/([^/?]+)\/markdown/.exec(new URL(url).pathname)?.[1]
        await reset(API_RATE_NAMESPACE, owner.apiId)
        return (init?.method === 'PATCH' ? routes.patch : routes.get)(new Request(url, init), { params: Promise.resolve({ page_id: page }) })
      }) as never,
    })
    const range = await notion.pages.updateMarkdown({ page_id: id, type: 'replace_content_range', replace_content_range: { content: '범위', content_range: '하나' } })
    assert.equal(range.markdown, '에스 범위\n\n에스 둘\n')
    const all = await notion.pages.updateMarkdown({ page_id: id, type: 'replace_content', replace_content: { new_str: '전부 새 글', allow_deleting_content: true } })
    assert.equal(all.markdown, '전부 새 글\n')
    assert.deepEqual((await bodyOf(owner, id)).map(plain), ['전부 새 글'])
  })
})
