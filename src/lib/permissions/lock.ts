/**
 * 잠금 — Teamspace · 게스트 · 그룹 7f-1 · 7f-2조각 (F-06-16)
 *
 * 정본: 00-canonical-data-model.md §3.3 `node_lock` · [보강] 잠금이 막는 것 ①~⑧ · 판결 X-9 · §3.11 "2단계: 잠금 게이트"
 *       06-permissions-sharing.md F-06-16 *"권한이 아니라 실수 방지 장치"*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 판정이 아니라 게이트다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `effective()` 는 잠금을 모른다 — 잠긴 페이지의 편집자도 `edit_content` 를 가진다. 쓰기 명령이 capability 를 확인한 **뒤에**
 * `isLocked` 를 묻는다. 잠금을 capability 에 섞으면 공유 패널 · 이동 · 잠금 풀기처럼 "고칠 수 있는 사람인가"를 묻는 다른 판단이
 * 함께 흔들린다(잠근 사람이 풀 수 없게 된다).
 *
 * 페이지 잠금이 막는 것은 **본문과 제목**이다 — 본문은 협업 접속 판정(`collab/doc-store.ts` `accessOf`)과 참여자 update
 * (`block/body-write.ts` `appendDocUpdate`)가, 제목은 `renamePage` 가 묻는다. 데이터베이스의 **행 페이지**면 그 행의 셀(행 제목
 * 포함)도 막는다(7f-2 — `updateCellsIn` · `linkRows`). 코멘트 · 트리 연산 · 공유 설정은 묻지 않는다(정본 [보강] ③).
 *
 * 데이터베이스 잠금이 막는 것은 **구조**다(7f-2) — 속성 · 뷰 · 템플릿 만들기 · 지우기 · 이름. 구조를 쓰는 문(`lockSchema` ·
 * `openDatabase` · `openDataSource(edit_structure)` · `renameDatabase`)이 묻는다. 행과 셀 값은 막지 않는다.
 *
 * 잠금은 상속되지 않는다(정본 §6.1-8) — 노드 자기 행만 본다. 잠긴 데이터베이스의 행 페이지도 잠기지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { effectiveCaps } from './effective.ts'
import { can, type Capability } from './levels.ts'
import { emitNodeEventIn } from '../api/webhook-emit.ts'
import { editorLabel, editorNames, formatEditStampRelative } from '../block/edit-info.ts'
import { canListMembers } from '../workspace/list.ts'

/** 잠그는 노드의 종류 — `node_lock.kind` 와 같다(블록의 type · 0034 트리거). */
export type LockKind = 'page' | 'database'

/**
 * 잠그고 풀 수 있는 사람 — 잠금이 막는 것을 고칠 수 있는 사람이다. 페이지는 본문을 고치는 사람(`edit_content` — 06 *"full or
 * edit access"*), 데이터베이스는 구조를 고치는 사람(`edit_structure` — 행만 고치는 사람이 구조의 잠금을 풀면 잠금이 뜻이 없다).
 */
const TOGGLE_CAPABILITY: Readonly<Record<LockKind, Capability>> = {
  page: 'edit_content',
  database: 'edit_structure',
}

/** 이 노드가 잠겼는가 — 자기 행만(상속되지 않는다). */
export async function isLocked(tx: Tx, nodeId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(`SELECT 1 AS one FROM node_lock WHERE node_id = $1`, [nodeId])
  return row !== null
}

export type LockState = {
  readonly locked: boolean
  /** 잠그고 풀 수 있는가 — 잠금이 막는 것을 고칠 수 있는 사람(`TOGGLE_CAPABILITY` · 잠금과 무관하게). */
  readonly canToggle: boolean
  /**
   * 누가 · 언제 잠갔나(LO-1 · 정본 [보강 LO-1] ①) — **잠겼고 잠금을 풀 수 있는 사람(`canToggle`)에게만** 있다. 볼 수만 있는 사람은 잠겼다는 것만
   * 본다(④) — 그 사람의 응답 · 서버 렌더에는 `locked_by` 도 이름도 실리지 않는다(`lockedBy` · `lockedAt` 모두 null).
   * `lockedBy` 는 **이름표**다(사용자 id 가 아니다) — 이름은 멤버 목록을 받을 수 있는 역할에게만(게스트는 "멤버"), 지운 계정 · 떠난 사람은
   * "알 수 없는 사람"(`editorLabel` — 편집 이력과 같은 규칙).
   */
  readonly lockedBy: string | null
  readonly lockedAt: Date | null
}

/** 7f-1 의 이름 — 페이지 화면이 쓴다. */
export type PageLockState = LockState

/** 페이지 화면의 잠금 상태. 볼 수 없거나 살아 있는 페이지가 아니면 null. */
export async function pageLockState(ctx: SessionContext, pageId: string): Promise<LockState | null> {
  return lockState(ctx, pageId, 'page')
}

/** 데이터베이스 화면의 잠금 상태(7f-2). 볼 수 없거나 살아 있는 데이터베이스가 아니면 null. */
export async function databaseLockState(ctx: SessionContext, databaseId: string): Promise<LockState | null> {
  return lockState(ctx, databaseId, 'database')
}

async function lockState(ctx: SessionContext, nodeId: string, kind: LockKind): Promise<LockState | null> {
  const read = await withReadTransaction(async (tx) => {
    if (!(await liveNode(tx, ctx, nodeId, kind, false))) return null
    const caps = await effectiveCaps(tx, ctx, nodeId)
    if (!can(caps, 'view')) return null
    const canToggle = can(caps, TOGGLE_CAPABILITY[kind])
    // 누가 · 언제는 풀 수 있는 사람에게만 읽는다 — 볼 수만 있는 사람의 응답에는 `locked_by` 가 닿지도 않게(④)
    const row = await tx.queryMaybe<{ locked_by: string | null; locked_at: Date }>(
      `SELECT ${canToggle ? 'locked_by, locked_at' : 'NULL::uuid AS locked_by, locked_at'} FROM node_lock WHERE node_id = $1`,
      [nodeId],
    )
    return { locked: row !== null, canToggle, row }
  })
  if (read === null) return null
  const { locked, canToggle, row } = read
  if (!locked || !canToggle || row === null) return { locked, canToggle, lockedBy: null, lockedAt: null }
  const names = await editorNames(ctx, [row.locked_by])
  return { locked, canToggle, lockedBy: editorLabel(row.locked_by, names, canListMembers(ctx.role)), lockedAt: row.locked_at }
}

/** "OOO 님이 잠금 · 5분 전" — 풀 수 있는 사람에게 보이는 한 줄(LO-1). 누가 · 언제가 없으면(볼 수만 있는 사람 · 잠기지 않음) null. */
export function lockNote(state: LockState | null, now: Date, timeZone: string): string | null {
  if (state === null || !state.locked || state.lockedBy === null || state.lockedAt === null) return null
  return `${state.lockedBy} 님이 잠금 · ${formatEditStampRelative(state.lockedAt, now, timeZone)}`
}

export type LockFailure =
  /** 볼 수 없거나 없는 페이지다(없는 것과 같다). */
  | 'not_found'
  /** 볼 수는 있지만 고칠 수 없다 — 잠그고 푸는 것은 잠금이 막는 것을 고칠 수 있는 사람이다. */
  | 'forbidden'

export type LockResult =
  | { readonly ok: true; readonly value: { readonly changed: boolean } }
  | { readonly ok: false; readonly reason: LockFailure }

/**
 * 페이지를 잠그거나 푼다. 이미 그 상태면 쓰지 않는다(`changed: false` — 신호도 없다).
 *
 * 누가: 그 페이지를 고칠 수 있는 사람(`edit_content` — 06 *"full or edit access"*). 잠금은 capability 를 바꾸지 않으므로 잠근
 * 사람이 잠긴 채로 풀 수 있다. 행이 생기고 지워지는 것이 협업 신호다(0034 — 열린 편집 연결이 곧바로 읽기 전용이 된다).
 */
export async function setPageLock(ctx: SessionContext, pageId: string, locked: boolean): Promise<LockResult> {
  return setLock(ctx, pageId, 'page', locked)
}

/** 데이터베이스의 구조를 잠그거나 푼다(7f-2). 누가: 구조를 고칠 수 있는 사람(`edit_structure`). */
export async function setDatabaseLock(ctx: SessionContext, databaseId: string, locked: boolean): Promise<LockResult> {
  return setLock(ctx, databaseId, 'database', locked)
}

/**
 * 같은 일을 주어진 트랜잭션 안에서 — 공개 API 의 데이터베이스 고치기(API-4b · `api/schema-writes.ts`)가 푸는 것 · 고치는 것 · 잠그는 것을
 * 한 트랜잭션에 묶는다(풀고 고친 뒤 잠근다 — 하나라도 거부되면 아무것도 바뀌지 않는다).
 */
export async function setDatabaseLockIn(tx: Tx, ctx: SessionContext, databaseId: string, locked: boolean): Promise<LockResult> {
  return setLockIn(tx, ctx, databaseId, 'database', locked)
}

async function setLock(ctx: SessionContext, nodeId: string, kind: LockKind, locked: boolean): Promise<LockResult> {
  return withCommandTransaction((tx) => setLockIn(tx, ctx, nodeId, kind, locked))
}

async function setLockIn(tx: Tx, ctx: SessionContext, nodeId: string, kind: LockKind, locked: boolean): Promise<LockResult> {
  if (!(await liveNode(tx, ctx, nodeId, kind, true))) return { ok: false, reason: 'not_found' } as const
  const caps = await effectiveCaps(tx, ctx, nodeId)
  if (!can(caps, 'view')) return { ok: false, reason: 'not_found' } as const
  if (!can(caps, TOGGLE_CAPABILITY[kind])) return { ok: false, reason: 'forbidden' } as const

  const rows = locked
    ? await tx.query<{ node_id: string }>(
        `INSERT INTO node_lock (node_id, kind, locked_by, locked_at) VALUES ($1, $3, $2, now())
         ON CONFLICT (node_id) DO NOTHING
         RETURNING node_id`,
        [nodeId, ctx.userId, kind],
      )
    : await tx.query<{ node_id: string }>(`DELETE FROM node_lock WHERE node_id = $1 RETURNING node_id`, [nodeId])
  // 웹훅 — `page.locked` · `page.unlocked`(API-9 · 데이터베이스의 구조 잠금에는 노션의 이벤트가 없다)
  if (rows.length > 0 && kind === 'page') await emitNodeEventIn(tx, ctx, locked ? 'locked' : 'unlocked', nodeId, 'page')
  return { ok: true, value: { changed: rows.length > 0 } } as const
}

/** 이 워크스페이스의 살아 있는 그 종류의 노드인가 — 잠그는 명령은 행을 잠가 같은 노드의 다른 쓰기와 줄을 세운다. */
async function liveNode(tx: Tx, ctx: SessionContext, nodeId: string, kind: LockKind, forUpdate: boolean): Promise<boolean> {
  const row = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = $3 AND lifecycle = 'live'${forUpdate ? ' FOR UPDATE' : ''}`,
    [nodeId, ctx.workspaceId, kind],
  )
  return row !== null
}
