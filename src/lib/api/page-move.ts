/**
 * 공개 API 의 페이지 옮기기 — `POST /v1/pages/{page_id}/move` (API-10 · F-09-01)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ⑭ ① · §3.4 X-7 · [보강] 잠금이 막는 것 ③
 *
 * **앱의 옮기기 명령(`movePage`)을 토큰의 사람으로 부른다** — 사이드바 · 끌기 · "옮기기" 와 같은 함수 · 그 명령의 트랜잭션 하나 · 부모 본문의
 * 참조 쓰기는 출처 `api`. 앞의 읽기는 노션의 답(404 · 403 · 400)을 고르려는 것뿐이다 — 판정은 명령이 잠그고 다시 한다.
 *   · 부모는 `page_id` 만 — `data_source_id` · `database_id` 는 400(페이지를 행으로 바꾸는 명령이 없다 · C-3 — 행은 만들 때 `data_source_id`) ·
 *     `workspace` 는 400(노션도 받지 않는다 — SDK 의 타입에 없다 · 만들기 ⑥ 과 같다) · `block_id` 는 모양이 틀린 것
 *   · 데이터베이스 행은 옮기지 않는다(소스 밖으로 꺼내는 명령이 없다 — 앱의 화면도 행에 옮기기를 두지 않는다) · 휴지통의 페이지 · 부모는 400
 *   · 옮길 페이지는 `edit_content`, 새 부모는 `create_child` — 볼 수 없으면 404 · 볼 수만 있으면 403(만들기와 같은 갈래)
 *   · **잠금은 막지 않는다**(트리 연산 — [보강] 잠금 ③ · 앱과 같다) · 같은 부모면 아무것도 바꾸지 않는다 · 맨 뒤에 붙는다
 *   · 웹훅 `page.moved` 는 명령의 목이 낸다(⑬ ① — 부모가 바뀔 때만)
 *
 * **데이터베이스는 이 주소로 옮기지 않는다**(노션 — *"This must be a regular Notion page, and not a database"*). 명령은 데이터베이스도 옮기지만
 * (TI-2) 앞의 읽기(`loadPageIn`)가 페이지만 열어 404 다. 노션이 데이터베이스를 옮기는 길은 `PATCH /v1/databases/{id}` 의 `parent` 이고
 * (페이지 · 워크스페이스), 그 몸이 `moveDatabaseIn` 이다 — `schema-writes.ts` 가 이름 · 모양을 고치는 것과 한 트랜잭션에서 부른다.
 */

import { MoveError, movePage, movePageIn } from '../block/move-page.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { asBlockId } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { loadPageIn, readApiPage } from './page-object.ts'
import { apiLinks, bodyInvalid, conflict, invalid, isConflict, isObject, notFound, policyBlock, restricted, unexpectedKey } from './pages.ts'
import { v1Fail, v1Ok, type V1Handler, type V1Reply } from './v1.ts'
import { invalidPathIdMessage, parseApiId, shownValue } from './v1-protocol.ts'

const TRASHED_MESSAGE = "Can't move page that is in trash. Restore it first by setting in_trash to false."
const TARGET_TRASHED_MESSAGE = "Can't move a page into a page that is in trash."
const ROW_MESSAGE = 'Moving a database row is not supported — a row stays in its data source.'
const INTO_SOURCE_MESSAGE =
  'Moving a page into a data source is not supported — create rows with POST /v1/pages and parent.data_source_id.'
const TO_WORKSPACE_MESSAGE = 'Moving a page to the top of the workspace is not supported. Use parent.page_id.'
const CYCLE_MESSAGE = "Can't move a page into itself or one of its descendants."
const TOO_DEEP_MESSAGE = 'The page would be nested too deeply. Move it under a page closer to the top.'
const FULL_ACCESS_MESSAGE = 'Moving this page to another teamspace or out of a private section needs full access to the page.'
const DATABASE_PARENT_MESSAGE = 'Moving a database needs parent.page_id or parent.workspace: true.'
const DATABASE_CYCLE_MESSAGE = "Can't move a database into one of its own rows."
const DATABASE_TOO_DEEP_MESSAGE = 'The database would be nested too deeply. Move it under a page closer to the top.'
const DATABASE_FULL_ACCESS_MESSAGE = 'Moving this database to another teamspace, the workspace or out of a private section needs full access to the database.'
const LINKED_DATABASE_MESSAGE =
  'A linked database (it has no data source of its own) can only be placed in a page. Move the original database instead.'

type ParentRead = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reply: V1Reply }

/** `parent` — 노션의 모양(`type` 이 없으면 키로 고른다). */
function parseMoveParent(raw: unknown): ParentRead {
  if (!isObject(raw)) return { ok: false, reply: bodyInvalid(`body.parent should be an object, instead was ${shownValue(raw)}.`) }
  const kind = raw.type ?? ['page_id', 'data_source_id', 'database_id', 'workspace', 'block_id'].find((k) => k in raw)
  if (kind === 'data_source_id' || kind === 'database_id') return { ok: false, reply: invalid(INTO_SOURCE_MESSAGE) }
  if (kind === 'workspace') return { ok: false, reply: invalid(TO_WORKSPACE_MESSAGE) }
  if (kind !== 'page_id') {
    return { ok: false, reply: bodyInvalid(`body.parent.type should be "page_id" or "data_source_id", instead was ${shownValue(kind)}.`) }
  }
  const id = parseApiId(raw.page_id)
  if (id === null) return { ok: false, reply: bodyInvalid(`body.parent.page_id should be a valid uuid, instead was ${shownValue(raw.page_id)}.`) }
  return { ok: true, id }
}

/** 명령의 거부 → 노션의 답. 앞의 읽기를 지난 뒤라 대개는 그 사이의 변화다. */
function moveErrorReply(e: MoveError, pageId: string, targetId: string): V1Reply {
  switch (e.code) {
    case 'not_found':
      return notFound('page', pageId)
    case 'target_not_found':
      return notFound('page', targetId)
    case 'forbidden':
      return restricted()
    case 'needs_full_access':
      return v1Fail(403, 'restricted_resource', FULL_ACCESS_MESSAGE)
    case 'cycle':
      return invalid(CYCLE_MESSAGE)
    case 'too_deep':
      return invalid(TOO_DEEP_MESSAGE)
    case 'linked_only': // 데이터베이스만의 거부 — 이 주소에는 페이지만 온다
    case 'invalid_target':
    case 'invalid_position': // 공개 API 는 자리를 받지 않는다 — 올 수 없지만 닫는다
      return invalid('This page cannot be moved there.')
  }
}

/** 새 부모(페이지)의 거부 — 볼 수 없음 404 · 휴지통 400 · 둘 수 없음 403. 옮겨도 되면 null. */
async function targetRefusalIn(tx: Tx, ctx: SessionContext, parentId: string, trashedMessage: string): Promise<V1Reply | null> {
  const target = await loadPageIn(tx, ctx, parentId)
  if (target === null) return notFound('page', parentId)
  if (target.trashed) return invalid(trashedMessage)
  if (!can(await effectiveCaps(tx, ctx, parentId), 'create_child')) return restricted()
  return null
}

// ── 데이터베이스 (TI-2 · `PATCH /v1/databases/{database_id}` 의 `parent`) ──

/** 데이터베이스의 새 부모 — 페이지의 id, 워크스페이스 최상위면 null. 노션이 받는 둘만 받는다. */
export function parseDatabaseMoveParent(
  raw: unknown,
): { readonly ok: true; readonly pageId: string | null } | { readonly ok: false; readonly reply: V1Reply } {
  if (!isObject(raw)) return { ok: false, reply: bodyInvalid(`body.parent should be an object, instead was ${shownValue(raw)}.`) }
  const kind = raw.type ?? ['page_id', 'workspace'].find((k) => k in raw)
  if (kind === 'workspace') {
    if (raw.workspace === true) return { ok: true, pageId: null }
    return { ok: false, reply: bodyInvalid(`body.parent.workspace should be \`true\`, instead was ${shownValue(raw.workspace)}.`) }
  }
  if (kind !== 'page_id') return { ok: false, reply: bodyInvalid(DATABASE_PARENT_MESSAGE) }
  const pageId = parseApiId(raw.page_id)
  if (pageId === null) return { ok: false, reply: bodyInvalid(`body.parent.page_id should be a valid uuid, instead was ${shownValue(raw.page_id)}.`) }
  return { ok: true, pageId }
}

/**
 * 데이터베이스를 옮긴다 — 앱의 옮기기 명령(`movePageIn`)을 **부르는 쪽의 트랜잭션에서**. 거부면 답을 돌려준다(부르는 쪽이 되돌린다).
 * 본문의 참조를 쓰므로 이 트랜잭션의 **첫 일**이어야 한다 — 데이터베이스 행을 먼저 잡으면 "본문 페이지 → 그 아래" 의 차례(LK-1)가 뒤집힌다.
 */
export async function moveDatabaseIn(tx: Tx, ctx: SessionContext, databaseId: string, pageId: string | null): Promise<V1Reply | null> {
  // 옮길 것부터 — 볼 수 없는 사람에게 새 부모의 사정을 먼저 말하지 않는다(명령의 거부 차례와 같다)
  const caps = await effectiveCaps(tx, ctx, databaseId)
  if (!can(caps, 'view')) return notFound('database', databaseId)
  if (!can(caps, 'edit_content')) return restricted()
  if (pageId !== null) {
    const refused = await targetRefusalIn(tx, ctx, pageId, "Can't move a database into a page that is in trash.")
    if (refused !== null) return refused
  }
  try {
    await movePageIn(tx, ctx, asBlockId(databaseId), pageId === null ? null : asBlockId(pageId))
    return null
  } catch (e) {
    if (!(e instanceof MoveError)) throw e
    switch (e.code) {
      case 'not_found':
        return notFound('database', databaseId)
      case 'target_not_found':
        return notFound('page', pageId ?? databaseId)
      case 'forbidden':
        return restricted()
      case 'needs_full_access':
        return v1Fail(403, 'restricted_resource', DATABASE_FULL_ACCESS_MESSAGE)
      case 'cycle':
        return invalid(DATABASE_CYCLE_MESSAGE)
      case 'too_deep':
        return invalid(DATABASE_TOO_DEEP_MESSAGE)
      case 'linked_only':
        return invalid(LINKED_DATABASE_MESSAGE)
      case 'invalid_target':
      case 'invalid_position':
        return invalid('This database cannot be moved there.')
    }
  }
}

/** `POST /v1/pages/{page_id}/move` — `{ parent: { type: 'page_id', page_id } }`. 응답은 옮긴 뒤의 페이지 객체. */
export const moveApiPage: V1Handler = async ({ ctx, params, body, request }) => {
  const id = parseApiId(params.page_id)
  if (id === null) return invalid(invalidPathIdMessage('page_id', params.page_id))
  if (!isObject(body)) return bodyInvalid(`body should be an object, instead was ${shownValue(body)}.`)
  const extra = unexpectedKey(body, ['parent'])
  if (extra !== null) return extra
  // 응답이 페이지의 내용이다 — 읽기 · 쓰기와 같은 게이트(⑥)
  const blocked = await policyBlock(ctx)
  if (blocked !== null) return blocked
  const parent = parseMoveParent(body.parent)
  if (!parent.ok) return parent.reply

  // 답을 고른다 — 옮길 페이지(볼 수 없음 404 · 휴지통 · 행 400 · 고칠 수 없음 403) → 새 부모(볼 수 없음 404 · 휴지통 400 · 둘 수 없음 403)
  const refusal = await withReadTransaction(async (tx): Promise<V1Reply | null> => {
    const page = await loadPageIn(tx, ctx, id)
    if (page === null) return notFound('page', id)
    if (page.trashed) return invalid(TRASHED_MESSAGE)
    if (page.row !== null) return invalid(ROW_MESSAGE)
    if (!can(await effectiveCaps(tx, ctx, id), 'edit_content')) return restricted()
    return targetRefusalIn(tx, ctx, parent.id, TARGET_TRASHED_MESSAGE)
  })
  if (refusal !== null) return refusal

  try {
    await movePage(ctx, asBlockId(id), asBlockId(parent.id))
  } catch (e) {
    if (e instanceof MoveError) return moveErrorReply(e, id, parent.id)
    if (isConflict(e)) return conflict()
    throw e
  }
  const page = await readApiPage(ctx, id, apiLinks(ctx, request))
  return page === null ? notFound('page', id) : v1Ok(page)
}
