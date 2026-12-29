/**
 * "API 로" — 개인 토큰으로 한 일의 표지가 읽기 모델마다 보인다 (60번 트랙 AC-4 · F-14-14)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑪ [AC-4] · 마이그레이션 0159 · `db/actor.ts` · `api/via-api.ts`
 *
 * 토큰의 행위는 그 사람의 것이다(같은 `user_id` — 봇 행이 없다). 다른 것은 길뿐이고, 그 길은 DB 가 트랜잭션의 행위자에서 채운다. 여기서는
 * 실제 문(`v1Route`)으로 부르고 앱의 읽기 모델을 본다 — 페이지의 마지막 편집 · 만든 사람 · 블록의 편집 정보 · 버전의 고친 사람 · 코멘트의
 * 작성자 · 페이지 활동 · 감사 · 데이터베이스의 "마지막 편집 사람" 칸. 앱(로그인 세션)에서 한 일은 표지가 없다.
 *
 * 반사실: `stampActor` 가 아무것도 적지 않으면 이 파일의 ★ 가 모두 떨어진다(표지가 켜지지 않는다).
 */

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { auditActor } from '../audit/audit-labels.ts'
import { listWorkspaceAudit, recordForContextIn } from '../audit/audit.ts'
import { setWorkspacePlan } from '../billing/plan.ts'
import { readBlockEditInfo } from '../block/edit-info.ts'
import { createPage, getPage, renamePage, titleFromPlainText } from '../block/page.ts'
import { createDiscussion, listDiscussions } from '../comment/discussion.ts'
import { textRun } from '../contracts/rich-text.ts'
import { createDatabase } from '../database/database.ts'
import { rowJson } from '../database/http.ts'
import { getSchema } from '../database/property-schema.ts'
import { queryRows } from '../database/query.ts'
import { createRow } from '../database/row.ts'
import { asActorOf } from '../db/actor.ts'
import { query } from '../db/pool.ts'
import { withTransaction } from '../db/tx.ts'
import { setFileStorage, type FileStorage } from '../file/storage.ts'
import { formatEditors } from '../history/format.ts'
import { listVersions } from '../history/version.ts'
import { asBlockId } from '../ids.ts'
import { listPageActivity } from '../notification/page-activity.ts'
import { reset } from '../rate-limit.ts'
import { resolveSessionContext, type SessionContext } from '../auth/session-context.ts'
import { createBareWorkspace, createUser, joinAs, probeDatabase, type Actor } from '../testing/db-fixtures.ts'
import { activityActorLabel } from '../../app/w/[workspaceId]/[pageId]/activity-messages.ts'
import { createApiToken } from './api-token.ts'
import { appendBlockChildren } from './blocks.ts'
import { createApiComment, updateApiComment } from './comments.ts'
import { createApiPage, updateApiPage } from './pages.ts'
import { v1Route } from './v1.ts'
import { API_RATE_NAMESPACE, NOTION_VERSION } from './v1-protocol.ts'
import { withViaApi } from './via-api.ts'

const REQUIRE_DB = process.env.REQUIRE_DB === '1'
let skipReason = ''
const store = new Map<string, Uint8Array>()

const memoryStorage = (): FileStorage => ({
  kind: 'memory',
  async put(key, bytes) {
    store.set(key, bytes)
  },
  async read(key) {
    return store.get(key) ?? null
  },
  async remove(key) {
    store.delete(key)
  },
})

type Caller = Actor & { readonly api: string; readonly apiId: string; readonly tokenCtx: SessionContext }
let me: Caller
const NAME = 'API 로 일하는 사람'

before(async () => {
  const problem = await probeDatabase()
  if (problem) {
    skipReason = problem
    if (REQUIRE_DB) throw new Error(`REQUIRE_DB=1 인데 ${skipReason}`)
    return
  }
  setFileStorage(memoryStorage())
  const ws = await createBareWorkspace('API 로')
  // 감사 로그는 Enterprise 만(6d-2)
  const plan = await setWorkspacePlan(ws, 'enterprise')
  if (!plan.ok) throw new Error(plan.reason)
  const owner = await joinAs(ws, await createUser(NAME), 'owner')
  const made = await createApiToken(owner.ctx, { name: 'AC-4 API 로' })
  if (!made.ok) throw new Error(made.reason)
  const resolved = await resolveSessionContext({ apiToken: made.value.token })
  if (!resolved.ok) throw new Error(resolved.reason)
  me = { ...owner, api: made.value.token, apiId: made.value.summary.id, tokenCtx: resolved.context }
})

after(async () => {
  setFileStorage(null)
  if (!skipReason) {
    const { closePool } = await import('../db/pool.ts')
    await closePool()
    const { closeValkey } = await import('../valkey.ts')
    await closeValkey()
  }
})

// ── 부르기 ────────────────────────────────────────────────────────────

const ROUTES = {
  patchPage: v1Route(updateApiPage),
  postPage: v1Route(createApiPage),
  append: v1Route(appendBlockChildren),
  comment: v1Route(createApiComment),
  patchComment: v1Route(updateApiComment),
}

async function call(route: keyof typeof ROUTES, method: string, path: string, params: Record<string, string>, body: unknown): Promise<Record<string, unknown>> {
  await reset(API_RATE_NAMESPACE, me.apiId)
  const res = await ROUTES[route](
    new Request(`http://localhost${path}`, {
      method,
      headers: { authorization: `Bearer ${me.api}`, 'notion-version': NOTION_VERSION, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve(params) },
  )
  const json = (await res.json()) as Record<string, unknown>
  assert.equal(res.status, 200, JSON.stringify(json))
  return json
}

const title = (text: string) => ({ title: [{ text: { content: text } }] })
const rt = (text: string) => [{ text: { content: text } }]
const VIA = `${NAME} (API 로)`

// ── ① 페이지 ──────────────────────────────────────────────────────────

describe('① 페이지 — 마지막 편집 · 만든 사람', () => {
  test('★ API 로 고치면 마지막 편집이 "API 로" · 같은 사람 · 앱에서 다시 고치면 표지가 사라진다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(me.ctx, { title: titleFromPlainText('API 로 고칠 페이지') })
    const fresh = await getPage(me.ctx, asBlockId(page.id))
    assert.equal(fresh?.lastEditedViaApi, false, '앱에서 만든 페이지')
    assert.equal(fresh?.createdViaApi, false)

    await call('patchPage', 'PATCH', `/v1/pages/${page.id}`, { page_id: page.id }, { properties: { title: title('API 로 바꾼 제목') } })
    const edited = await getPage(me.ctx, asBlockId(page.id))
    assert.equal(edited?.lastEditedBy, me.userId, '토큰의 행위는 그 사람의 것이다(봇 행이 없다)')
    assert.equal(edited?.lastEditedViaApi, true)
    assert.equal(edited?.createdViaApi, false, '만든 길은 그대로')

    await renamePage(me.ctx, asBlockId(page.id), titleFromPlainText('앱에서 바꾼 제목'))
    assert.equal((await getPage(me.ctx, asBlockId(page.id)))?.lastEditedViaApi, false, '앱의 편집이 마지막이면 표지가 없다')
  })

  test('★ API 로 만든 페이지는 만든 사람 · 마지막 편집 모두 "API 로"', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const parent = await createPage(me.ctx, { title: titleFromPlainText('API 부모') })
    const made = await call('postPage', 'POST', '/v1/pages', {}, { parent: { page_id: parent.id }, properties: { title: title('API 로 만든 페이지') } })
    const child = await getPage(me.ctx, asBlockId(String(made.id)))
    assert.equal(child?.createdBy, me.userId)
    assert.equal(child?.createdViaApi, true)
    assert.equal(child?.lastEditedViaApi, true)
  })
})

// ── ② 블록 · 버전 ─────────────────────────────────────────────────────

describe('② 본문 — 블록의 편집 정보 · 버전의 고친 사람', () => {
  test('★ API 로 쌓은 본문 — doc_update.via_api · 블록의 이름표 · 버전의 고친 사람이 "API 로"(origin 이 아니라 표지)', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(me.ctx, { title: titleFromPlainText('API 본문') })
    const appended = await call('append', 'PATCH', `/v1/blocks/${page.id}/children`, { block_id: page.id }, {
      children: [{ type: 'paragraph', paragraph: { rich_text: rt('API 로 쓴 문단') } }],
    })
    const blockId = (appended.results as { id: string }[])[0].id
    const log = await query<{ origin: string; via_api: boolean; actor_id: string }>(
      `SELECT origin, via_api, actor_id FROM doc_update WHERE page_id = $1 ORDER BY seq DESC LIMIT 1`,
      [page.id],
    )
    assert.deepEqual(log[0], { origin: 'api', via_api: true, actor_id: me.userId })

    const info = await readBlockEditInfo(me.ctx, page.id, blockId)
    assert.equal(info.ok && info.edited?.label, VIA)

    // 쉼 버전 — 마지막 편집에서 3분이 지나면 목록을 열 때 선다(version.db.test 와 같은 흐름)
    await query(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [page.id])
    const listed = await listVersions(me.ctx, page.id)
    assert.equal(listed.ok, true)
    if (!listed.ok) return
    assert.equal(listed.value.versions.length >= 1, true, JSON.stringify(listed.value))
    assert.deepEqual(listed.value.versions[0].editors, [{ id: me.userId, name: NAME, viaApi: true }])
    assert.equal(formatEditors(listed.value.versions[0].editors), VIA)
  })

  test('★ 앱에서만 쓴 본문의 버전은 표지가 없다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const { savePageBody } = await import('../block/save-page-body.ts')
    const page = await createPage(me.ctx, { title: titleFromPlainText('앱 본문') })
    const saved = await savePageBody(me.ctx, asBlockId(page.id), {
      blocks: [{ id: randomUUID(), type: 'paragraph', title: [textRun('앱에서 쓴 문단')], properties: {}, format: {}, children: [] }],
    })
    assert.equal(saved.ok, true)
    await query(`UPDATE doc_update SET created_at = created_at - interval '3 minutes' WHERE page_id = $1`, [page.id])
    const listed = await listVersions(me.ctx, page.id)
    assert.equal(listed.ok && listed.value.versions[0]?.editors[0]?.viaApi, false)
    assert.equal(listed.ok && formatEditors(listed.value.versions[0].editors), NAME)
  })
})

// ── ③ 코멘트 · 활동 ───────────────────────────────────────────────────

describe('③ 코멘트의 작성자 줄 · 페이지 활동', () => {
  test('★ API 로 단 · 고친 코멘트는 "API 로" · 앱의 코멘트는 아니다 · 활동 줄도 같다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(me.ctx, { title: titleFromPlainText('코멘트') })
    const byApi = await call('comment', 'POST', '/v1/comments', {}, { parent: { page_id: page.id }, rich_text: rt('API 로 단 코멘트') })
    const byApp = await createDiscussion(me.ctx, { pageId: page.id, richText: [textRun('앱에서 단 코멘트')] })
    assert.equal(byApp.ok, true)
    if (!byApp.ok) return

    const commentsOf = async () => {
      const listed = await listDiscussions(me.ctx, page.id)
      assert.equal(listed.ok, true)
      if (!listed.ok) return new Map<string, boolean>()
      return new Map(listed.discussions.flatMap((d) => d.comments.map((c) => [c.id, c.viaApi] as const)))
    }
    const before = await commentsOf()
    assert.equal(before.get(String(byApi.id)), true)
    assert.equal(before.get(byApp.commentId), false)

    await call('patchComment', 'PATCH', `/v1/comments/${byApp.commentId}`, { comment_id: byApp.commentId }, { rich_text: rt('API 로 고친 글') })
    assert.equal((await commentsOf()).get(byApp.commentId), true, 'API 로 고친 글도 작성자 줄에 "API 로"')

    const activity = await listPageActivity(me.ctx, page.id)
    assert.equal(activity.ok, true)
    if (!activity.ok) return
    const created = activity.items.filter((i) => i.type === 'comment.created')
    assert.equal(created.length, 2, JSON.stringify(activity.items))
    assert.deepEqual(created.map((i) => activityActorLabel(i.actor)).sort(), [NAME, VIA].sort())
    assert.equal(created.every((i) => i.actor?.id === me.userId), true, '두 줄 모두 같은 사람')
  })
})

// ── ④ 감사 ────────────────────────────────────────────────────────────

describe('④ 감사 로그', () => {
  test('★ 토큰 범위의 감사 기록은 그 토큰 id · 화면 · CSV 의 행위자가 "API 로"', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const page = await createPage(me.ctx, { title: titleFromPlainText('감사') })
    // 지금 공개 API 에는 감사 기록을 남기는 명령이 없다 — 같은 기록 함수를 토큰 범위에서 부른다(웹훅 · 토큰 관리가 쓰는 함수)
    await asActorOf(me.tokenCtx, () =>
      withTransaction((tx) => recordForContextIn(tx, me.tokenCtx, 'page.publish_changed', { target: { type: 'page', id: page.id }, metadata: { via: 'token' } })),
    )
    await withTransaction((tx) => recordForContextIn(tx, me.ctx, 'page.publish_changed', { target: { type: 'page', id: page.id }, metadata: { via: 'app' } }))

    const stored = await query<{ via: string; actor_token_id: string | null }>(
      `SELECT metadata->>'via' AS via, actor_token_id FROM audit_event WHERE target_id = $1 ORDER BY metadata->>'via'`,
      [page.id],
    )
    assert.deepEqual(stored, [
      { via: 'app', actor_token_id: null },
      { via: 'token', actor_token_id: me.apiId },
    ])
    const listed = await listWorkspaceAudit(me.ctx, { type: 'page.publish_changed' })
    assert.equal(listed.ok, true)
    if (!listed.ok) return
    const rows = listed.value.filter((r) => r.target?.id === page.id)
    const label = (via: string) => auditActor(rows.find((r) => r.metadata.via === via)!)
    assert.equal(label('token'), withViaApi(`${NAME} (${me.email})`, true))
    assert.equal(label('app'), `${NAME} (${me.email})`)
  })
})

// ── ⑤ 데이터베이스의 칸 ───────────────────────────────────────────────

describe('⑤ 데이터베이스의 "만든 사람" · "마지막 편집 사람" 칸', () => {
  test('★ API 로 고친 행은 lastEditedViaApi · 행 JSON 에도 싣는다 · 앱의 행은 싣지 않는다', async (t) => {
    if (skipReason) return t.skip(skipReason)
    const db = await createDatabase(me.ctx, { name: 'API 로 고칠 표' })
    assert.equal(db.ok, true)
    if (!db.ok) return
    const schema = await getSchema(me.ctx, db.value.dataSourceId)
    assert.equal(schema.ok, true)
    if (!schema.ok) return
    const titleId = schema.value.properties.find((p) => p.type === 'title')!.id
    const cell = (text: string) => ({ propertyId: titleId, value: { type: 'title' as const, title: [textRun(text)] } })
    const byApp = await createRow(me.ctx, db.value.dataSourceId, { cells: [cell('앱의 행')] })
    const toEdit = await createRow(me.ctx, db.value.dataSourceId, { cells: [cell('API 로 고칠 행')] })
    assert.equal(byApp.ok && toEdit.ok, true)
    if (!byApp.ok || !toEdit.ok) return

    await call('patchPage', 'PATCH', `/v1/pages/${toEdit.value.id}`, { page_id: toEdit.value.id }, { properties: { [titleId]: title('API 로 고친 행') } })
    const queried = await queryRows(me.ctx, db.value.dataSourceId)
    assert.equal(queried.ok, true)
    if (!queried.ok) return
    const rowOf = (id: string) => queried.value.rows.find((r) => r.id === id)!
    assert.equal(rowOf(toEdit.value.id).lastEditedViaApi, true)
    assert.equal(rowOf(toEdit.value.id).lastEditedBy, me.userId)
    assert.equal(rowOf(toEdit.value.id).createdViaApi, undefined, '앱에서 만든 행')
    assert.equal(rowJson(rowOf(toEdit.value.id)).lastEditedViaApi, true)
    assert.equal('lastEditedViaApi' in rowJson(rowOf(byApp.value.id)), false, '거짓은 싣지 않는다')
  })
})
