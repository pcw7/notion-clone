/**
 * 휴지통 — 삭제 · 조회 · 복원 · 영구 삭제 (F-11-05 / F-02-11)
 *
 * 정본: 00-canonical-data-model.md §3.4 상태 전이표, 불변식 B2·B3·B4·B5, 판결 X-3
 *
 * ──────────────────────────────────────────────────────────────────────
 * 3상태 + 물리 삭제
 * ──────────────────────────────────────────────────────────────────────
 *
 *   live → trashed → purged → (물리 삭제)
 *
 * F-02-11 이 정정한 대로 보존은 **2단계**다. 휴지통(기본 30일) 다음이 곧
 * 소멸이 아니라, "영구 삭제됨"(UI 에서 안 보이지만 소유자·지원 경로로 복구
 * 가능) 상태가 한 번 더 있다. 그래서 `purge_after`(휴지통 만료)와
 * `purged_at`(영구 삭제 시각)을 **따로** 저장한다 — 하나로 합치면 ②단계를
 * 표현할 수 없고, 첨부 스토리지를 언제 GC 해도 되는지도 알 수 없게 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 전파는 `type='page'` 에만 (B5 / X-3)
 * ──────────────────────────────────────────────────────────────────────
 *
 * `ck_lifecycle_page` CHECK 이 **비페이지 블록은 'live' 외의 값을 못 갖게**
 * 막는다. 본문 블록은 소속 페이지의 문서 안에 있으므로 페이지가 휴지통에 가면
 * 함께 안 보이면 된다 — 행을 건드릴 이유가 없다. 실제로 건드리려 하면 DB 가
 * 거부한다(테스트로 확인한다).
 *
 * 버리는 행 쓰기는 `trash-rows.ts` 에 있다 — 참여자가 본문에서 참조 노드를 지웠을 때 프로젝터가 같은 쓰기로 버린다(CRDT 5b).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 복원은 **삭제 루트 단위**로만
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-11-05: *"삭제 루트만 목록에 노출하고 복원도 루트 단위로 한다. 트리 중간
 * 노드만 개별 복원하는 경로는 제공하지 않는 편이 단순하고 안전하다."*
 * 정본 B3 의 "복원 범위 = 대상 + `trash_root_id` 가 대상 id 인 자손"과 정확히
 * 맞물린다. 중간 노드 복원을 허용하면 "부모는 휴지통인데 자식만 살아 있는"
 * 상태를 만들 방법이 생기고, 그건 트리에서 보이지 않는 고아가 된다.
 *
 * 그래서 `restorePage` 는 **`trash_root_id = 자기 id`** 인 페이지만 받는다.
 * 아니면 어느 묶음에 속하는지(`trashRootId`)를 알려주고 거부한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * B2 — 삭제해도 위치를 건드리지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `parent_id` · `order_key` 를 그대로 둔다. 그래서 복원이 공짜다 —
 * `lifecycle` 만 되돌리면 원래 자리에 다시 나타난다. 정본이 `trash_entry`
 * 테이블을 **존재하지 않는다**고 못박은 이유이기도 하다.
 * (`save-page-body.ts` 의 키 할당이 휴지통 형제의 `order_key` 를 비켜 가는 것도
 * 같은 규칙의 뒷면이다.)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 권한 — 볼 수 없으면 없는 것, 볼 수만 있으면 forbidden (HANDOFF §3.2-18)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 버리기 · 되살리기 · 영구 삭제는 대상 페이지의 `edit_content` 를 요구한다 — 본문 저장 · DB 행 삭제(`trashRow`)와 같은
 * capability 다(판정은 `trash-rows.ts` 의 `pageChangeAccess` 한 곳). 대상 행을 잠근 뒤, **무엇을 쓰거나 알려주기 전에**
 * 본다: 볼 수 없는 페이지에 "삭제 루트가 아니다"를 답하면 그 페이지가 있다는 것과 묶음의 루트 id 를 알려주게 된다.
 * 휴지통에 있는 페이지도 권한은 그대로다(ACL 을 지우지 않는다 — 06 F-06-01 "삭제된 페이지: 권한 유지, 복원 시 그대로 적용").
 */

import type { SessionContext } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import type { BlockId } from '../ids.ts'
import { asBlockId } from '../ids.ts'
import { withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { readableScopes } from '../permissions/effective.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { readPageIcon, type PageIcon } from './page-icon.ts'
import { editorLabel, editorNames } from './edit-info.ts'
import { isMyTeamspaceIn } from '../workspace/teamspace.ts'
import { canListMembers } from '../workspace/list.ts'
import {
  NO_TRASH_FILTERS,
  TRASH_ME,
  TRASH_PAGE_SIZE,
  encodeTrashCursor,
  likePattern,
  trashPlace,
  type TrashCursor,
  type TrashFilters,
} from './trash-query.ts'
import { relocateSubtree, type MovingRow } from './move-page.ts'
import { finishOrThrow, openPageBody, ownerPageOf } from './body-write.ts'
import { insertPageRefAfter, removePageRef } from './page-refs.ts'
import { pageChangeAccess, trashSubtreeRows } from './trash-rows.ts'
import { emitNodeEventIn } from '../api/webhook-emit.ts'

export type TrashErrorCode =
  /** 페이지가 없거나 다른 워크스페이스거나 상태가 맞지 않거나 볼 수 없다. */
  | 'not_found'
  /** 볼 수는 있지만 바꿀 수 없다(`edit_content` 없음). */
  | 'forbidden'
  /** 삭제 루트가 아니다 — 복원/영구삭제는 루트 단위로만 한다. */
  | 'not_a_trash_root'
  /** 데이터베이스 행 · 템플릿인데 그 data source 가 휴지통에 있다 — 소스를 먼저 되살린다(8e-3a · 불변식 DSL1). */
  | 'source_trashed'
  /** 데이터베이스 행 · 템플릿인데 그 data source 가 영구 삭제됐다 — 돌아갈 곳이 없다(TR-1 · 되살릴 수 없고 영구 삭제만 된다). */
  | 'source_purged'

export class TrashError extends Error {
  readonly code: TrashErrorCode
  /** `not_a_trash_root` 일 때 이 페이지가 속한 삭제 묶음의 루트. */
  readonly trashRootId: BlockId | null

  constructor(code: TrashErrorCode, message: string, trashRootId: BlockId | null = null) {
    super(message)
    this.name = 'TrashError'
    this.code = code
    this.trashRootId = trashRootId
  }
}

/** 대상 페이지를 바꿀 수 있는가 — 머리말 "권한". 호출자가 대상 행을 잠갔다. */
async function assertCanChange(tx: Tx, ctx: SessionContext, pageId: string, notFoundMessage: string): Promise<void> {
  const access = await pageChangeAccess(tx, ctx, pageId)
  if (access === 'not_found') throw new TrashError('not_found', notFoundMessage)
  if (access === 'forbidden') throw new TrashError('forbidden', '이 페이지를 바꿀 권한이 없습니다.')
}

// ── 삭제 ──────────────────────────────────────────────────────────────

export type TrashResult = {
  readonly pageId: BlockId
  /** 함께 휴지통에 들어간 자손 페이지 수. */
  readonly trashedDescendants: number
  /** 이 시각이 지나면 GC 가 purged 로 옮긴다. */
  readonly purgeAfter: Date
}

/**
 * 페이지를 휴지통으로 (live → trashed).
 *
 * 자손 페이지 전체에 전파하되, **이미 따로 버려져 있던 자손은 건드리지 않는다**
 * (B3 — `trash-rows.ts`).
 */
export async function trashPage(ctx: SessionContext, pageId: BlockId): Promise<TrashResult> {
  return withTransaction(async (tx) => {
    // X-3: "부모 Y.Doc 에서는 참조 노드만 제거"(CRDT 4b). 참조가 사는 본문을 가진 페이지를 대상보다 **먼저** 잡는다 —
    // 잠금 순서는 본문 페이지 행 → 대상 행 → 스냅샷 한 방향이다(`body-write.ts`).
    const peek = await tx.queryMaybe<{ parent_type: string; parent_id: string }>(
      `SELECT parent_type, parent_id FROM block
        WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'live'`,
      [pageId, ctx.workspaceId],
    )
    if (!peek) throw new TrashError('not_found', '페이지를 찾을 수 없습니다.')
    const owner = peek.parent_type === 'block' ? await ownerPageOf(tx, ctx, peek.parent_id) : null
    if (owner !== null) await tx.query(`SELECT id FROM block WHERE id = $1 FOR UPDATE`, [owner])

    const target = await tx.queryMaybe<{ id: string; parent_id: string }>(
      `SELECT id, parent_id FROM block
        WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'live'
        FOR UPDATE`,
      [pageId, ctx.workspaceId],
    )
    if (!target) throw new TrashError('not_found', '페이지를 찾을 수 없습니다.')
    if (target.parent_id !== peek.parent_id) throw new Error(`버리는 사이 페이지의 자리가 바뀌었다: ${pageId}`)
    await assertCanChange(tx, ctx, target.id, '페이지를 찾을 수 없습니다.')
    const ownerBody = owner === null ? null : await openPageBody(tx, ctx, owner)

    const trashed = await trashSubtreeRows(tx, ctx, target.id)

    if (ownerBody !== null) {
      ownerBody.change(removePageRef(target.id))
      await finishOrThrow(ownerBody)
    }

    return {
      pageId: asBlockId(target.id),
      trashedDescendants: trashed.trashedDescendants,
      purgeAfter: trashed.purgeAfter,
    }
  })
}

// ── 복원 ──────────────────────────────────────────────────────────────

export type RestoreResult = {
  readonly pageId: BlockId
  readonly restoredDescendants: number
  /**
   * 원래 부모가 사라져 최상위로 올려놓았는가 (B4).
   * 화면은 이때 "원래 위치가 사라져 최상위로 복원했습니다"를 알려야 한다.
   */
  readonly reparented: boolean
}

/**
 * 휴지통에서 되살린다 (trashed → live).
 *
 * @throws TrashError('not_a_trash_root') 삭제 루트가 아닌 페이지를 지정하면.
 */
export async function restorePage(ctx: SessionContext, pageId: BlockId): Promise<RestoreResult> {
  return withTransaction((tx) => restorePageIn(tx, ctx, pageId))
}

/** `restorePage` 의 트랜잭션 안쪽 — 여러 행 되살리기(`database/row-bulk.ts` · MR-1)가 행마다 부른다. 거부는 `TrashError` 를 던진다(호출자가 되돌린다). */
export async function restorePageIn(tx: Tx, ctx: SessionContext, pageId: BlockId): Promise<RestoreResult> {
  // X-3: "휴지통 복원 → 부모 Y.Doc 에 참조 노드 재삽입"(CRDT 4b). 부모가 살아 있을 때만이다 — 없으면 아래 B4 로 최상위에
  // 올리고 어느 본문도 바꾸지 않는다. 본문 페이지 행을 대상보다 먼저 잡는다(`trashPage` 와 같은 순서).
  const peek = await tx.queryMaybe<{ parent_type: string; parent_id: string }>(
    `SELECT parent_type, parent_id FROM block
      WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'trashed'`,
    [pageId, ctx.workspaceId],
  )
  let owner: string | null = null
  if (peek?.parent_type === 'block') {
    const parentLive = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND lifecycle = 'live'`,
      [peek.parent_id, ctx.workspaceId],
    )
    if (parentLive !== null) owner = await ownerPageOf(tx, ctx, peek.parent_id)
    if (owner !== null) await tx.query(`SELECT id FROM block WHERE id = $1 FOR UPDATE`, [owner])
  }

  const target = await tx.queryMaybe<
    MovingRow & { trash_root_id: string | null; order_key: string; properties: { title?: unknown } | null }
  >(
    `SELECT id, type, parent_type, parent_id, ancestor_path, perm_scope_id, owner_user_id, trash_root_id, order_key, properties
       FROM block
      WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'trashed'
      FOR UPDATE`,
    [pageId, ctx.workspaceId],
  )
  if (!target) throw new TrashError('not_found', '휴지통에서 페이지를 찾을 수 없습니다.')
  if (peek !== null && target.parent_id !== peek.parent_id) {
    throw new Error(`되살리는 사이 페이지의 자리가 바뀌었다: ${pageId}`)
  }
  // 삭제 루트인지 알려주기 전에 본다(머리말 "권한").
  await assertCanChange(tx, ctx, target.id, '휴지통에서 페이지를 찾을 수 없습니다.')

  if (target.trash_root_id !== target.id) {
    throw new TrashError(
      'not_a_trash_root',
      '이 페이지는 상위 페이지와 함께 삭제됐습니다. 그 상위 페이지를 복원하세요.',
      target.trash_root_id === null ? null : asBlockId(target.trash_root_id),
    )
  }

  // 데이터베이스 행 · 템플릿은 그 data source 가 살아 있어야 돌아올 자리가 있다(8e-3a). 소스를 휴지통에 넣기 **전에** 따로 지운 행은
  // 제 루트를 가져 목록에 남는다 — 그것을 되살리면 휴지통의 소스에 살아 있는 행이 생긴다(DSL1 — 0043 의 지연 트리거가 커밋 때 막는다).
  // 예외가 되기 전에 무엇을 해야 하는지 말한다.
  if (target.parent_type === 'data_source') {
    const source = await tx.queryMaybe<{ lifecycle: string }>(
      `SELECT lifecycle::text AS lifecycle FROM data_source WHERE id = $1`,
      [target.parent_id],
    )
    // 영구 삭제된 소스는 되살릴 수 없다 — "먼저 복원하세요"가 갇힌 안내가 되지 않게 이유를 가른다(TR-1)
    if (source !== null && source.lifecycle === 'purged') {
      throw new TrashError('source_purged', '원본 데이터베이스가 영구 삭제되어 되살릴 수 없습니다.')
    }
    if (source !== null && source.lifecycle !== 'live') {
      throw new TrashError('source_trashed', '이 항목의 데이터 소스가 휴지통에 있습니다. 데이터 소스를 먼저 복원하세요.')
    }
  }

  // ── 부모가 아직 살아 있는가 (B4) ────────────────────────────────
  //
  // 부모가 purged 면 원위치가 없다. 정본 B4 는 "복원 실행자의 Private 루트로
  // 재부모화"라고 하지만 **MVP 에는 Private 루트가 없다**(teamspace·개인 영역이
  // W6 이후다). 그래서 워크스페이스 최상위로 올린다 — 사라지게 두는 것보다
  // 낫고, 사용자에게 `reparented` 로 알린다.
  //
  // 부모가 **trashed** 인 경우는 여기 오지 않는다: 그랬다면 이 페이지의
  // `trash_root_id` 가 자기 자신이 아니라 그 부모였을 것이고 위에서 걸린다.
  let reparented = false
  if (target.parent_type === 'block') {
    const parent = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block
        WHERE id = $1 AND workspace_id = $2 AND lifecycle = 'live'`,
      [target.parent_id, ctx.workspaceId],
    )
    reparented = parent === null
  }

  // 원래 부모의 본문을 행을 쓰기 전에 연다(`body-write.ts` 머리말). 부모가 사라졌으면 열 본문이 없다.
  const ownerBody = !reparented && owner !== null ? await openPageBody(tx, ctx, owner) : null

  // ── B3: 대상 + trash_root_id 가 대상인 자손만 ───────────────────
  //
  // 먼저 독립적으로 버려졌던 자손은 자기 `trash_root_id` 를 갖고 있으므로
  // 여기 걸리지 않는다 — 휴지통에 그대로 남는다. 그게 정본이 정한 동작이다.
  const restored = await tx.query<{ id: string }>(
    `UPDATE block
        SET lifecycle = 'live',
            trashed_at = NULL, trashed_by = NULL, trash_root_id = NULL, purge_after = NULL,
            version = version + 1
      WHERE workspace_id = $2 AND lifecycle = 'trashed'
        AND trash_root_id = $1 AND id <> $1
      RETURNING id`,
    [target.id, ctx.workspaceId],
  )

  await tx.query(
    `UPDATE block
        SET lifecycle = 'live',
            trashed_at = NULL, trashed_by = NULL, trash_root_id = NULL, purge_after = NULL,
            last_edited_by = $3, last_edited_at = now(), version = version + 1
      WHERE id = $1 AND workspace_id = $2`,
    [target.id, ctx.workspaceId, ctx.userId],
  )

  // 원위치가 사라졌으면 최상위로. 경로·권한 스코프 갱신은 이동과 **같은 코드**를
  // 쓴다 — 여기서 따로 쓰면 언젠가 이동 쪽과 어긋난다.
  //
  // 최상위에서는 되살린 사람만 본다(정본 B4 "복원 실행자의 Private 루트" · `grantToRestorer`). 한때 아무 행도 넣지 않아
  // 되살린 페이지를 아무도 못 봤다 — ACL 이 없는 최상위 노드다(HANDOFF §3.2-21).
  if (reparented) {
    await relocateSubtree(tx, ctx, target, null, { atTopLevel: 'restorer_only' })
    // 인라인 데이터베이스(I-1b)가 본문을 잃고 최상위로 올라가면 풀페이지 데이터베이스다 — 담을 본문이 없다
    if (target.type === 'database') await tx.query(`UPDATE database SET is_inline = false, updated_at = now() WHERE id = $1`, [target.id])
  }

  // 참조 노드를 원래 자리에 다시 넣는다. B2 가 `order_key` 를 보존했으므로 그 키보다 앞선 살아 있는 형제 중 가장 뒤의
  // 것 바로 뒤가 원래 자리다 — 형제의 키는 본문 위치의 투영이라 본문 순서와 같다. 앞 형제가 없으면 그 그룹의 맨 앞.
  if (ownerBody !== null) {
    const before = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block
        WHERE parent_id = $1 AND workspace_id = $2 AND id <> $3 AND lifecycle = 'live' AND order_key < $4
        ORDER BY order_key DESC, id DESC
        LIMIT 1`,
      [target.parent_id, ctx.workspaceId, target.id, target.order_key],
    )
    ownerBody.change(
      insertPageRefAfter(
        target.id,
        target.parent_id === owner ? null : target.parent_id,
        before?.id ?? null,
        // 인라인 데이터베이스면 데이터베이스 참조로(I-1b — 하위 페이지와 같은 자리 규칙)
        target.type === 'database' ? 'database' : 'page',
      ),
    )
    await finishOrThrow(ownerBody)
  }
  // 웹훅 — `page.undeleted` · `database.undeleted`(API-9 · 행이면 그 소스의 행도 바뀌었다). 최상위로 올린 것은 옮기기가 아니다
  await emitNodeEventIn(tx, ctx, 'undeleted', target.id, target.type === 'database' ? 'database' : 'page')

  return {
    pageId: asBlockId(target.id),
    restoredDescendants: restored.length,
    reparented,
  }
}

// ── 영구 삭제 ─────────────────────────────────────────────────────────

export type PurgeResult = {
  readonly pageId: BlockId
  readonly purgedDescendants: number
}

/**
 * 영구 삭제 (trashed → purged).
 *
 * **행을 지우지 않는다.** F-02-11 이 정정한 ②단계다 — UI 에서는 사라지지만
 * 일정 기간 소유자·지원 경로로 복구할 수 있어야 하고, 그동안 첨부 스토리지도
 * GC 하면 안 된다. 물리 삭제는 `purged_at` 이후 별도 GC 의 몫이다(Phase 1).
 */
export async function purgePage(ctx: SessionContext, pageId: BlockId): Promise<PurgeResult> {
  return withTransaction(async (tx) => {
    const target = await lockTrashedIn(tx, ctx.workspaceId, pageId)
    if (!target) throw new TrashError('not_found', '휴지통에서 페이지를 찾을 수 없습니다.')
    // 삭제 루트인지 알려주기 전에 본다(머리말 "권한").
    await assertCanChange(tx, ctx, target.id, '휴지통에서 페이지를 찾을 수 없습니다.')

    if (target.trash_root_id !== target.id) {
      throw new TrashError(
        'not_a_trash_root',
        '이 페이지는 상위 페이지와 함께 삭제됐습니다. 그 상위 페이지를 영구 삭제하세요.',
        target.trash_root_id === null ? null : asBlockId(target.trash_root_id),
      )
    }

    const purgedDescendants = await purgeTrashRootIn(tx, ctx.workspaceId, target, (metadata) =>
      // 감사 로그(F-11-12 — 6d-1) — 사람이 휴지통에서 지운 것만(GC 의 일괄 삭제는 사람의 행위가 아니다)
      recordForContextIn(tx, ctx, 'page.permanently_deleted', {
        // 인라인 데이터베이스(I-1b)도 블록 id 로 적는다 — 감사 대상의 종류에 데이터베이스가 없다. 무엇이었는지는 metadata 가 말한다
        target: { type: 'page', id: target.id },
        metadata,
      }),
    )

    return { pageId: asBlockId(target.id), purgedDescendants }
  })
}

/**
 * 영구 삭제의 몸 — 잠근 **삭제 루트**를 `purged` 로(자손 포함). **게이트는 부르는 쪽이 지났다**(일반 경로는 `edit_content` · 루트 확인,
 * 관리자 콘텐츠 검색의 동작은 소유자의 허가 · 루트 확인 — CS-3). 감사는 `audit` 가 쌓는다(부르는 쪽이 metadata 를 덧붙인다). 자손의 수를 돌려준다.
 */
export async function purgeTrashRootIn(
  tx: Tx,
  workspaceId: string,
  target: { readonly id: string; readonly type: string },
  audit: (metadata: Record<string, unknown>) => Promise<void>,
): Promise<number> {
  const descendants = await tx.query<{ id: string }>(
    `UPDATE block
        SET lifecycle = 'purged', purged_at = now()
      WHERE workspace_id = $2 AND lifecycle = 'trashed'
        AND trash_root_id = $1 AND id <> $1
      RETURNING id`,
    [target.id, workspaceId],
  )

  await tx.query(
    `UPDATE block SET lifecycle = 'purged', purged_at = now()
      WHERE id = $1 AND workspace_id = $2`,
    [target.id, workspaceId],
  )
  await audit({ descendants: descendants.length, kind: target.type })
  return descendants.length
}

/** 휴지통에 있는 페이지 · 데이터베이스 한 행을 잠가 읽는다(영구 삭제) — 없으면 null. */
export async function lockTrashedIn(
  tx: Tx,
  workspaceId: string,
  pageId: string,
): Promise<{ id: string; type: string; trash_root_id: string | null } | null> {
  return tx.queryMaybe<{ id: string; type: string; trash_root_id: string | null }>(
    `SELECT id, type, trash_root_id FROM block
      WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'trashed'
      FOR UPDATE`,
    [pageId, workspaceId],
  )
}

// ── 조회 ──────────────────────────────────────────────────────────────

export type TrashEntry = {
  /** 페이지(행 · 템플릿 포함)면 블록 id, data source 면 그 소스의 id(8e-3a). */
  readonly id: string
  /**
   * 무엇이 휴지통에 있는가 — 되살리기 · 영구 삭제가 가는 주소가 다르다(데이터베이스는 페이지와 같은 주소 · 화면이 표의 모양으로 그린다 —
   * 28번 트랙 T-2).
   */
  readonly kind: 'page' | 'database' | 'data_source'
  /** data source 면 그 주인 데이터베이스의 이름(목록이 "어느 데이터베이스의 소스인가"를 말한다). 페이지면 null. */
  readonly databaseName: string | null
  readonly title: string
  /** 그 페이지의 아이콘(8c-2) — 휴지통도 볼 수 있는 스코프로 거른 목록이다. */
  readonly icon: PageIcon | null
  readonly trashedAt: Date
  readonly purgeAfter: Date | null
  /** 함께 들어간 하위 페이지 수(소스면 함께 들어간 행 · 템플릿과 그 하위 페이지). "하위 3개 포함"을 보여주기 위한 값. */
  readonly descendantCount: number
}

/** 휴지통에 서는 블록(`block t` · $1 워크스페이스 · $2 볼 수 있는 스코프). 부분 색인 `ix_block_trash`(0213)가 이것과 같은 모양이다([보강 SL-1]). */
export const TRASH_LIST_WHERE = `t.workspace_id = $1 AND t.type IN ('page', 'database')
          AND t.lifecycle = 'trashed' AND t.trash_root_id = t.id
          AND t.perm_scope_id = ANY($2::uuid[])`

/** 휴지통에 서는 data source(`data_source ds JOIN block b` · $1 · $2 는 위와 같다) — 그 주인 데이터베이스를 볼 수 있는 사람에게만. */
const TRASH_SOURCE_WHERE = `b.workspace_id = $1 AND b.lifecycle = 'live' AND ds.lifecycle = 'trashed'
          AND b.perm_scope_id = ANY($2::uuid[])`

type TrashDbRow = {
  id: string
  kind: 'page' | 'database' | 'data_source'
  properties: { title?: unknown } | null
  source_name: string | null
  icon: unknown
  trashed_at: Date
  at_text: string
  purge_after: Date | null
  trashed_by: string | null
  ancestor_path: string[]
  database_id: string | null
  descendant_count: string
}

/** 화면이 거르는 제목 — `toPlainText` 와 같은 이어 붙이기 · 빈 제목은 화면의 말("제목 없음")로 찾힌다. */
const TITLE_SQL = `coalesce(nullif((SELECT string_agg(r.run ->> 'plain_text', '' ORDER BY r.ord)
           FROM jsonb_array_elements(CASE WHEN jsonb_typeof(t.properties -> 'title') = 'array' THEN t.properties -> 'title' ELSE '[]'::jsonb END)
                WITH ORDINALITY AS r(run, ord)), ''), '제목 없음')`

/**
 * 휴지통의 줄을 읽는다 — 페이지 · 데이터베이스(삭제 루트)와 data source 를 `(trashed_at 내림, id)` 한 차례로. **권한 스코프 · 거르기 · 커서가
 * 모두 SQL 안에 있다**(걸러 낸 뒤 자르면 빈 쪽이 나온다). `limit` 이 null 이면 전부.
 */
async function readTrashRows(
  tx: Tx,
  ctx: SessionContext,
  scopes: readonly string[],
  filters: TrashFilters,
  cursor: TrashCursor | null,
  limit: number | null,
): Promise<TrashDbRow[]> {
  const params: unknown[] = [ctx.workspaceId, scopes]
  const param = (value: unknown): string => `$${params.push(value)}`
  const pages: string[] = []
  const sources: string[] = []
  const person = (value: string): string => (value === TRASH_ME ? ctx.userId : value)

  if (cursor !== null) {
    const at = `${param(cursor.at)}::timestamptz`
    const id = `${param(cursor.id)}::uuid`
    // 앞의 `<=` 는 색인이 쓰는 범위다
    const after = (a: string) => `AND ${a}.trashed_at <= ${at} AND (${a}.trashed_at < ${at} OR ${a}.id > ${id})`
    pages.push(after('t'))
    sources.push(after('ds'))
  }
  if (filters.q !== '') {
    const pattern = param(likePattern(filters.q))
    pages.push(`AND ${TITLE_SQL} ILIKE ${pattern}`)
    sources.push(`AND coalesce(nullif(ds.name, ''), '제목 없음') ILIKE ${pattern}`)
  }
  if (filters.by !== null) {
    const by = `${param(person(filters.by))}::uuid`
    pages.push(`AND t.trashed_by = ${by}`)
    sources.push(`AND ds.trashed_by = ${by}`)
  }
  // 소스에는 마지막 편집자 칸이 없다 — 이 거르기가 켜지면 소스는 서지 않는다
  if (filters.editor !== null) pages.push(`AND t.last_edited_by = ${param(person(filters.editor))}::uuid`)

  // 위치 — 맨 위 블록(`ancestor_path[1]`, 없으면 자기)의 부모가 구역이다(0028)
  const rootIs = (a: string, condition: string) => `AND EXISTS (SELECT 1 FROM block r WHERE r.id = coalesce(${a}.ancestor_path[1], ${a}.id) AND ${condition})`
  const section = (condition: string) => {
    pages.push(rootIs('t', condition))
    sources.push(rootIs('b', condition))
  }
  if (filters.in === 'private') section(`r.parent_type = 'workspace' AND r.owner_user_id = ${param(ctx.userId)}::uuid`)
  else if (filters.in === 'workspace') section(`r.parent_type = 'workspace' AND r.owner_user_id IS NULL`)
  else if (filters.in !== null) {
    // 볼 수 없는 페이지 안은 묻지 못한다 — "그 아래에 있다"가 새지 않게
    const within = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND perm_scope_id = ANY($3::uuid[])`,
      [filters.in, ctx.workspaceId, scopes],
    )
    if (within === null) return []
    const id = `${param(filters.in)}::uuid`
    pages.push(`AND t.ancestor_path @> ARRAY[${id}]`)
    sources.push(`AND (b.id = ${id} OR b.ancestor_path @> ARRAY[${id}])`)
  }
  if (filters.teamspace !== null) {
    if (!(await isMyTeamspaceIn(tx, ctx, filters.teamspace))) return []
    section(`r.parent_type = 'teamspace' AND r.parent_id = ${param(filters.teamspace)}::uuid`)
  }

  const max = param(limit)
  // 데이터베이스(인라인 I-1b · 최상위 T-1)의 아이콘은 데이터베이스 표에 있다(페이지는 format 의 page_icon)
  const pageSql = `(SELECT t.id, t.type AS kind, t.properties, NULL::text AS source_name,
              coalesce(t.format -> 'page_icon', (SELECT d.icon FROM database d WHERE d.id = t.id)) AS icon,
              t.trashed_at, t.trashed_at::text AS at_text, t.purge_after, t.trashed_by, t.ancestor_path, NULL::uuid AS database_id,
              (SELECT count(*) FROM block d
                WHERE d.trash_root_id = t.id AND d.id <> t.id
                  AND d.workspace_id = t.workspace_id) AS descendant_count
         FROM block t
        WHERE ${TRASH_LIST_WHERE} ${pages.join(' ')}
        ORDER BY t.trashed_at DESC, t.id LIMIT ${max})`
  // 휴지통의 data source(8e-3a) — 함께 들어간 것은 소스 id 를 루트로 가진 블록이다
  const sourceSql = `(SELECT ds.id, 'data_source' AS kind, b.properties, ds.name AS source_name, d.icon,
              ds.trashed_at, ds.trashed_at::text AS at_text, ds.purge_after, ds.trashed_by, b.ancestor_path, b.id AS database_id,
              (SELECT count(*) FROM block r
                WHERE r.trash_root_id = ds.id AND r.workspace_id = b.workspace_id) AS descendant_count
         FROM data_source ds
         JOIN block b ON b.id = ds.owner_database_id
         JOIN database d ON d.id = b.id
        WHERE ${TRASH_SOURCE_WHERE} ${sources.join(' ')}
        ORDER BY ds.trashed_at DESC, ds.id LIMIT ${max})`
  const branches = filters.editor === null ? `${pageSql} UNION ALL ${sourceSql}` : pageSql
  return tx.query<TrashDbRow>(`SELECT * FROM (${branches}) x ORDER BY x.trashed_at DESC, x.id LIMIT ${max}`, params)
}

const plainTitle = (properties: { title?: unknown } | null): string => {
  // 읽기는 관대하게 — 제목이 망가졌다고 휴지통 전체가 500 이 되면 복구 경로가 없다.
  const raw = properties?.title
  return Array.isArray(raw) ? toPlainText(raw as RichTextRun[]) : ''
}

function toEntry(row: TrashDbRow): TrashEntry {
  const source = row.kind === 'data_source'
  return {
    id: row.id,
    kind: row.kind,
    databaseName: source ? plainTitle(row.properties) : null,
    title: source ? (row.source_name ?? '') : plainTitle(row.properties),
    // 소스에는 아이콘이 없다 — 주인 데이터베이스의 것을 싣는다(목록에서 어느 표인지 알아보게).
    icon: readPageIcon(row.icon),
    trashedAt: row.trashed_at,
    purgeAfter: row.purge_after,
    descendantCount: Number(row.descendant_count),
  }
}

/**
 * 휴지통 목록 — **삭제 루트만**.
 *
 * F-11-05: *"휴지통 목록에는 삭제 루트만 노출되어야 한다(자식 수천 개가
 * 목록에 쏟아지면 안 됨)."* `trash_root_id = id` 가 곧 "이 삭제 조작의 루트"다.
 *
 * F-11-05 가 "권한 필터 누락 시 제목 유출"이라고 못박은 지점이라 볼 수 있는 스코프로 거른다(W6-b · §3.3-32).
 *
 * 전부를 읽는다 — 화면은 `listTrashPage`(쪽)와 `countTrash`(수)를 쓴다(TF-1). 술어는 셋이 같다.
 */
export async function listTrash(ctx: SessionContext): Promise<TrashEntry[]> {
  // ★ W6-b: 휴지통도 권한으로 거른다. F-11-05 가 "권한 필터 누락 시 제목 유출"을
  //    못박았고, 휴지통은 **지워진 페이지의 제목이 모이는 곳**이라 더 위험하다.
  const rows = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    return scopes.length === 0 ? [] : readTrashRows(tx, ctx, scopes, NO_TRASH_FILTERS, null, null)
  })
  return rows.map(toEntry)
}

/** 사이드바의 "휴지통 (n)" — `listTrash` 의 길이와 같은 값을 줄을 읽지 않고 센다(TF-1). */
export async function countTrash(ctx: SessionContext): Promise<number> {
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return 0
    const { n } = await tx.queryOne<{ n: string }>(
      `SELECT (SELECT count(*) FROM block t WHERE ${TRASH_LIST_WHERE})
            + (SELECT count(*) FROM data_source ds JOIN block b ON b.id = ds.owner_database_id WHERE ${TRASH_SOURCE_WHERE}) AS n`,
      [ctx.workspaceId, scopes],
    )
    return Number(n)
  })
}

export type TrashListItem = TrashEntry & {
  /** 지운 사람의 이름표 — 게스트에게는 "멤버"(ED-1 과 같은 규칙). */
  readonly deletedBy: string
  /** 원래 자리(`상위 › 부모` 또는 구역 이름). 부모를 볼 수 없으면 null(`trashPlace`). */
  readonly place: string | null
}

export type TrashPage = {
  readonly entries: TrashListItem[]
  readonly nextCursor: string | null
}

/** 거른 휴지통의 한 쪽과 각 줄의 원래 자리 · 지운 사람(TF-1 · F-11-05 · 정본 §3.4 [보강 TF-1]). */
export async function listTrashPage(
  ctx: SessionContext,
  filters: TrashFilters = NO_TRASH_FILTERS,
  cursor: TrashCursor | null = null,
  size: number = TRASH_PAGE_SIZE,
): Promise<TrashPage> {
  const read = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return { rows: [], more: false, places: [] }
    const found = await readTrashRows(tx, ctx, scopes, filters, cursor, size + 1)
    const rows = found.slice(0, size)
    return { rows, more: found.length > size, places: await readPlaces(tx, ctx, new Set(scopes), rows) }
  })
  const names = await editorNames(ctx, read.rows.map((row) => row.trashed_by))
  const last = read.rows.at(-1)
  return {
    entries: read.rows.map((row, i) => ({
      ...toEntry(row),
      deletedBy: editorLabel(row.trashed_by, names, canListMembers(ctx.role)),
      place: read.places[i] ?? null,
    })),
    nextCursor: read.more && last !== undefined ? encodeTrashCursor({ at: last.at_text, id: last.id }) : null,
  }
}

/** 줄마다의 원래 자리 — 조상 블록을 한 번에 읽는다. data source 의 자리는 그 주인 데이터베이스까지다. */
async function readPlaces(tx: Tx, ctx: SessionContext, scopes: ReadonlySet<string>, rows: readonly TrashDbRow[]): Promise<(string | null)[]> {
  if (rows.length === 0) return []
  const pathOf = (row: TrashDbRow): string[] => (row.database_id === null ? row.ancestor_path : [...row.ancestor_path, row.database_id])
  const ids = [...new Set(rows.flatMap((row) => [...pathOf(row), row.id]))]
  const blocks = await tx.query<{
    id: string
    type: string
    lifecycle: string
    perm_scope_id: string
    properties: { title?: unknown } | null
    parent_type: string
    parent_id: string
    owner_user_id: string | null
  }>(
    `SELECT id, type, lifecycle, perm_scope_id, properties, parent_type, parent_id, owner_user_id
       FROM block WHERE id = ANY($1::uuid[]) AND workspace_id = $2`,
    [ids, ctx.workspaceId],
  )
  const byId = new Map(blocks.map((b) => [b.id, b]))
  // teamspace 이름은 멤버에게만(`getTeamspace` 와 같다) — 차례로 낸다(TX-1)
  const teamspaces = new Map<string, string>()
  const wanted = new Set(
    rows.flatMap((row) => {
      const root = byId.get(pathOf(row)[0] ?? row.id)
      return pathOf(row).length === 0 && root?.parent_type === 'teamspace' ? [root.parent_id] : []
    }),
  )
  for (const id of wanted) {
    if (!(await isMyTeamspaceIn(tx, ctx, id))) continue
    const found = await tx.queryMaybe<{ name: string }>(`SELECT name FROM teamspace WHERE id = $1 AND workspace_id = $2`, [id, ctx.workspaceId])
    if (found !== null) teamspaces.set(id, found.name)
  }
  return rows.map((row) => {
    const path = pathOf(row)
    const ancestors = path.flatMap((id) => {
      const b = byId.get(id)
      return b === undefined ? [] : [{ id, type: b.type, title: plainTitle(b.properties), lifecycle: b.lifecycle, visible: scopes.has(b.perm_scope_id) }]
    })
    // 조상 가운데 사라진 행이 있으면 자리를 말하지 않는다
    if (ancestors.length !== path.length) return null
    const root = byId.get(row.id)
    return trashPlace(
      ancestors,
      root === undefined
        ? null
        : {
            parentType: root.parent_type,
            teamspaceName: teamspaces.get(root.parent_id) ?? null,
            owner: root.owner_user_id === null ? 'none' : root.owner_user_id === ctx.userId ? 'me' : 'other',
          },
    )
  })
}
