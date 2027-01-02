/**
 * 페이지 이동 (Move to) — F-02-08
 *
 * 정본: 00-canonical-data-model.md §3.4 (X-7 `ancestor_path`), §3.11 (perm_scope 재계산 트리거 ④)
 *       02-page-workspace.md F-02-08, 불변식 I5
 *
 * ──────────────────────────────────────────────────────────────────────
 * 도메인 문서의 SQL 을 그대로 쓰지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-02-08 의 데이터 모델 함의는 `space_id` 전파와 `position` 갱신을 적어 두었지만,
 * 정본이 그 둘을 **폐기**했다:
 *   - B8: `block.space_id` 컬럼은 존재하지 않는다. teamspace 소속은 `ancestor_path` 로 해석
 *   - B10: `position` 컬럼은 존재하지 않는다. 형제 순서는 `order_key`
 *   - X-7: 서브트리 일괄 갱신의 술어는 `ancestor_path @> ARRAY[:id]`
 * CLAUDE.md 문서 계층대로 정본이 이긴다(01~17 문서에는 폐기된 스키마가 남아 있다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 이동이 건드리는 것은 정확히 넷이다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   ① 이동한 페이지의 `parent_type` · `parent_id` · `order_key`
 *   ② **서브트리 전체**의 `ancestor_path` — 앞부분을 새 경로로 갈아 끼운다 [X-7]
 *   ③ `perm_scope_id` [§3.11 트리거 ④] — 옮긴 페이지가 **경계(자기 ACL · 상속 끊기)면 그대로**, 아니면 그것과 옛 스코프를 따르던
 *      자손이 새 부모의 스코프를 받는다. 최상위로 오면 먼저 상속 원천을 ACL 행으로 둔다(아래 "최상위")
 *   ④ `version` — 구조 변경도 페이지 변경이다 [X-6]. 경로가 바뀌면 breadcrumb 과
 *      검색 문서가 바뀌므로 **자손 페이지들의 version 도** 올라야 인덱스가 낡지 않는다
 *
 * 본문 블록도 `ancestor_path` 와 `perm_scope_id` 를 갖는다. ②③의 술어가
 * `ancestor_path @> ARRAY[:id]` 이므로 본문 블록까지 한 번에 갱신된다 — 따로
 * 다루지 않는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 권한 — 옮길 페이지는 바꿀 수 있어야, 옮길 곳은 하위 페이지를 둘 수 있어야 (HANDOFF §3.2-18)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 06 F-06-20: *"이동자가 대상 위치에 대한 권한이 없음 → 이동 거부. 원본 권한 + 대상 부모의 create 권한 둘 다 필요."*
 *
 *   - 옮길 페이지: `edit_content` — 휴지통과 같은 규칙. 볼 수 없으면 `not_found`, 볼 수만 있으면 `forbidden`
 *   - 옮길 곳: `create_child` — 하위 페이지 생성(`createPage`)과 같은 capability 이고 같은 매핑이다. 볼 수 없는 곳도, 볼 수만
 *     있는 곳도 `target_not_found`. 최상위로 옮기는 것은 막지 않는다(최상위 페이지 생성도 막지 않는다)
 *   - 이동 대상 목록은 같은 규칙으로 거른다 — 화면이 서버가 거부할 곳을 보여주지 않는다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 최상위 — 상속 원천이 부모 페이지가 아니다 (HANDOFF §3.2-21)
 * ──────────────────────────────────────────────────────────────────────
 *
 * ACL 이 없는 노드는 아무도 못 본다(`effective()` 는 허용의 합집합뿐이다). 페이지 밑에서는 부모에게서 상속하지만 최상위에는 부모
 * 페이지가 없다 — 그래서 최상위로 올 때 상속 원천을 행으로 둔다.
 *
 *   - 옮기기: 워크스페이스에서 상속한다(`inheritFromWorkspace` — 최상위에 만들 때와 같은 행). 06 F-06-20 "이동 즉시 새 부모의
 *     권한이 상속된다". 상속을 끊은 페이지는 받지 않는다
 *   - 부모가 사라져 되살리기(B4): 되살린 사람만(`grantToRestorer`) — 정본 "복원 실행자의 Private 루트"
 *   - **떠날 때는 그 행을 거둔다**(`leaveWorkspaceRoot` — 7c-3). 06 F-06-20 *"이전 부모 기반 접근은 소멸"*. 상속을 끊은 페이지와
 *     다른 주체의 명시 부여는 그대로다
 *
 * ──────────────────────────────────────────────────────────────────────
 * teamspace — 세 번째 자리 (7c-3 · F-06-20)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 옮길 곳은 페이지(블록) · 워크스페이스 최상위 · **teamspace 최상위**다(`MoveDestination`). teamspace 최상위는 행을 넣지 않는다 —
 * teamspace 노드의 부여를 물려받는다(`createPage` 의 teamspace 자리와 같다 · 스코프는 경계가 아니면 teamspace id).
 *
 * **뿌리가 바뀌는 이동은 페이지의 전체 권한(`manage_perm`)이 있어야 한다** — 워크스페이스 ↔ teamspace, teamspace A ↔ B. 페이지를
 * 볼 수 있는 사람들이 통째로 바뀌므로 공유를 바꾸는 것과 같다(`edit` 은 공유를 바꾸지 못한다). 같은 뿌리 안의 이동은 전과 같이
 * `edit_content` 다. 뿌리는 루트 블록의 부모로 읽는다(teamspace 는 `ancestor_path` 에 없다 — HANDOFF §3.3-189).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 데이터베이스 — 같은 명령 · 같은 판정 (7c-8 · TI-2 · F-04-14)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 데이터베이스도 이 명령으로 최상위 ↔ 페이지 밑 · 페이지 ↔ 페이지를 오간다(정본 §3.5 [보강 TI-2]). 권한 · 잠금 차례 · 거부의 순서 · 깊이
 * 상한은 페이지와 **같은 줄**을 지난다. 행은 그릇의 서브트리(`ancestor_path` 에 그 데이터베이스가 있다)라 경로 · 스코프가 함께 간다.
 * 데이터베이스에만 있는 것은 셋이다: 본문의 참조가 데이터베이스 참조다(`refKindOf`) · 자리가 모양을 정한다(`reshapeMovedDatabase`) ·
 * 연결된 데이터베이스(소유한 소스가 없는 그릇)는 최상위로 꺼내지 못한다(`linked_only`).
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { BlockId } from '../ids.ts'
import { asBlockId } from '../ids.ts'
import { withReadTransaction, withRolledBackTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { enterPrivateRoot, grantToRestorer, inheritFromWorkspace, isScopeBoundary, leavePrivateRoot, leaveWorkspaceRoot } from '../permissions/acl.ts'
import { accessRuleEntries, effectiveCaps, readableScopes, scopesWith, teamspaceCaps, viewersOf } from '../permissions/effective.ts'
import { notTemplateRow } from '../search/template-rows.ts'
import { webExposureIn } from '../publish/public-access.ts'
import { can, grantCapabilities, NO_CAPABILITIES, type CapSet } from '../permissions/levels.ts'
import { listMyTeamspaces } from '../workspace/teamspace.ts'
import { acceptsChildren, isKnownBlockType, MAX_TREE_DEPTH } from './types.ts'
import { nextSiblingKey } from './page.ts'
import { finishOrThrow, openPageBody, ownerPageOf, type PageBodyWrite } from './body-write.ts'
import { appendPageRef, insertPageRefAfter, insertPageRefBefore, removePageRef, type RefKind } from './page-refs.ts'
import { orderKeyBetween } from './order-key.ts'
import { findContainerById } from '../editor/pm-blocks.ts'
import type { EditorChange } from '../collab/body-edit.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { readPageIcon, type PageIcon } from './page-icon.ts'
import { recordActivity } from '../notification/activity.ts'
import { emitNodeEventIn } from '../api/webhook-emit.ts'

export type MoveErrorCode =
  /** 옮길 페이지가 없거나 다른 워크스페이스거나 휴지통에 있거나 볼 수 없다. */
  | 'not_found'
  /** 옮길 페이지를 볼 수는 있지만 바꿀 수 없다(`edit_content` 없음). */
  | 'forbidden'
  /** 대상 부모가 없거나 다른 워크스페이스거나 자식을 가질 수 없는 타입이거나, 거기에 하위 페이지를 둘 수 없다. */
  | 'target_not_found'
  /** 자기 자신 또는 자기 자손으로 옮기려 했다 (I5). */
  | 'cycle'
  /** 옮기면 서브트리가 더 깊어져 어딘가가 MAX_TREE_DEPTH 를 넘는다. */
  | 'too_deep'
  /** 뿌리가 바뀌는 이동(워크스페이스 ↔ teamspace · teamspace 사이)인데 페이지의 전체 권한이 없다(머리말 "teamspace"). */
  | 'needs_full_access'
  /** 자리 지정을 둘 이상 함께 주었다 — 몸체의 모양이 틀리다(`move-http.ts`). 명령은 내지 않는다. */
  | 'invalid_target'
  /** 연결된 데이터베이스(소유한 소스가 없는 그릇 · 정본 [보강 L-1])를 최상위로 꺼내려 했다(TI-2) — 풀페이지가 될 원본이 그릇에 없다. */
  | 'linked_only'
  /**
   * 자리 지정(`position`)의 형제가 맞지 않는다(SD-1) — 없는 것 · 남의 워크스페이스 · 휴지통 · 다른 부모의 것 · 최상위 묶음이 다른 것이
   * **같은 답**이다(있는지를 알려 주지 않는다).
   */
  | 'invalid_position'

export class MoveError extends Error {
  readonly code: MoveErrorCode

  constructor(code: MoveErrorCode, message: string) {
    super(message)
    this.name = 'MoveError'
    this.code = code
  }
}

/** teamspace 의 최상위 — 옮길 곳의 세 번째 종류(7c-3). */
export type TeamspaceTarget = { readonly teamspaceId: string }

/** **내 개인 최상위** — 옮길 곳의 네 번째 종류(7c-7). 정본 §3.11 `move_to_private`: 나만 보게 된다. */
export type PrivateTarget = { readonly privateTop: true }

/**
 * 형제 사이의 자리(SD-1) — 새 부모의 **바로 아래 페이지 · 데이터베이스** 하나의 앞 또는 뒤. 없으면 맨 끝(지금까지처럼).
 * 형제가 부모 본문의 토글 · 컬럼 안에 있으면 그 컨테이너 안 같은 자리다(사이드바는 둘을 같은 줄에 그린다).
 */
export type MovePosition = { readonly before: BlockId } | { readonly after: BlockId }

const INVALID_POSITION_MESSAGE = '그 자리로 옮길 수 없습니다.'

/** 옮길 곳 — 블록(페이지 · 본문 블록) · `null`(워크스페이스 최상위) · teamspace 최상위 · 내 개인 최상위. */
export type MoveDestination = BlockId | null | TeamspaceTarget | PrivateTarget

const isTeamspaceTarget = (value: unknown): value is TeamspaceTarget =>
  typeof value === 'object' && value !== null && 'teamspaceId' in value

const isPrivateTarget = (value: unknown): value is PrivateTarget =>
  typeof value === 'object' && value !== null && 'privateTop' in value

export type MoveResult = {
  readonly pageId: BlockId
  /** 새 부모 블록. 워크스페이스 · teamspace 최상위로 갔으면 null. */
  readonly parentBlockId: BlockId | null
  /** teamspace 최상위로 갔으면 그 teamspace. */
  readonly teamspaceId: string | null
  /** 내 개인 최상위로 갔는가(7c-7). */
  readonly privateTop: boolean
  readonly ancestors: readonly BlockId[]
  readonly permScopeId: string
  readonly orderKey: string
  readonly version: string
  /** 경로가 다시 쓰인 자손 블록 수(본문 블록 포함). 이동 자체는 제외. */
  readonly movedDescendants: number
  /** 아무것도 바뀌지 않았다 — 이미 그 자리에 있었다. */
  readonly noop: boolean
}

export type MovingRow = {
  id: string
  /** 'page' 또는 'database'(7c-8 · TI-2). */
  type: string
  parent_type: string
  parent_id: string
  ancestor_path: string[]
  perm_scope_id: string
  /** 개인 최상위(Private 루트 페이지)면 그 주인. `parent_type='workspace'` 를 공용 최상위로 읽기 전에 이것을 본다(7c-7). */
  owner_user_id: string | null
}

export type TargetRow = {
  id: string
  type: string
  ancestor_path: string[]
  perm_scope_id: string
  /** 대상 확정(`lockTarget`)만 읽는다 — 토글 제목인가(TH-1). */
  properties?: Record<string, unknown> | null
}

/**
 * 대상 부모를 확정하고 잠근다.
 *
 * `null` 이면 워크스페이스 루트다. teamspace 면 그 최상위다 — 이 워크스페이스의 보관되지 않은 teamspace 이고 거기에 페이지를
 * 둘 수 있어야 한다(`teamspaceCaps` 의 `create_child` — `createPage` 의 teamspace 자리와 같은 규칙 · 아니면 `target_not_found`).
 * 그 외에는 **같은 워크스페이스의 살아 있는 블록**이어야 한다 — 페이지가 아니어도 된다(토글 안의 하위 페이지처럼). 다만 자식을
 * 가질 수 없는 블록(heading·divider·image — 토글 제목은 받는다 · TH-1)은 거부한다.
 */
async function lockTarget(
  tx: Tx,
  ctx: SessionContext,
  destination: MoveDestination,
): Promise<TargetRow | TeamspaceTarget | PrivateTarget | null> {
  if (destination === null) {
    // 형제 삽입 직렬화. `page.ts` 의 lockParent 와 같은 이유다.
    await tx.query(`SELECT id FROM workspace WHERE id = $1 FOR UPDATE`, [ctx.workspaceId])
    return null
  }

  if (isPrivateTarget(destination)) {
    // 내 개인 최상위(7c-7). 게스트에게는 개인 섹션이 없다(`createPage` 의 개인 자리와 같은 규칙).
    if (ctx.role === 'guest') throw new MoveError('target_not_found', '옮길 위치를 찾을 수 없습니다.')
    await tx.query(`SELECT id FROM workspace WHERE id = $1 FOR UPDATE`, [ctx.workspaceId])
    return destination
  }

  if (isTeamspaceTarget(destination)) {
    const teamspace = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM teamspace WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL FOR UPDATE`,
      [destination.teamspaceId, ctx.workspaceId],
    )
    if (teamspace === null || !can(await teamspaceCaps(tx, ctx, teamspace.id), 'create_child')) {
      throw new MoveError('target_not_found', '옮길 위치를 찾을 수 없습니다.')
    }
    return { teamspaceId: teamspace.id }
  }
  const targetId = destination

  const target = await tx.queryMaybe<TargetRow>(
    `SELECT id, type, ancestor_path, perm_scope_id, properties
       FROM block
      WHERE id = $1 AND workspace_id = $2 AND lifecycle = 'live'
      FOR UPDATE`,
    [targetId, ctx.workspaceId],
  )

  // 없음 / 다른 워크스페이스 / 휴지통 — 전부 같은 오류다. 구분하면 존재를 유출한다.
  if (!target) throw new MoveError('target_not_found', '옮길 위치를 찾을 수 없습니다.')

  // 거기에 하위 페이지를 둘 수 있어야 한다(머리말 "권한"). 타입을 알려주는 아래 거부보다 먼저 본다 — 볼 수 없는 블록의
  // 타입을 알려주지 않는다.
  if (!can(await effectiveCaps(tx, ctx, target.id), 'create_child')) {
    throw new MoveError('target_not_found', '옮길 위치를 찾을 수 없습니다.')
  }

  // 제목은 토글 제목일 때만 자식을 갖는다(TH-1 — 속성으로 묻는다)
  if (isKnownBlockType(target.type) && !acceptsChildren(target.type, target.properties)) {
    throw new MoveError(
      'target_not_found',
      `${target.type} 은 하위 페이지를 가질 수 없습니다.`,
    )
  }

  return target
}

/**
 * 이 루트 블록의 **뿌리 열쇠** — 누가 보는지를 정하는 원천이다(7c-3 · 7c-7). teamspace 면 `ts:{id}`, 개인 최상위면
 * `private:{주인}`, 공용 최상위면 `'workspace'`. 판정(`effective.ts` 의 `ChainRow`)과 같은 규칙으로 루트 블록
 * (`ancestor_path[1]`, 없으면 자기)의 부모와 주인을 읽는다.
 *
 * `parent_type='workspace'` 만 보고 공용 최상위로 읽으면 안 된다 — 개인 최상위도 워크스페이스 부모다(판결문 C-9 —
 * Private 는 `parent_type` + `owner_user_id`).
 */
async function rootKeyOf(tx: Tx, rootBlockId: string): Promise<string> {
  const root = await tx.queryOne<{ parent_type: string; parent_id: string; owner_user_id: string | null }>(
    `SELECT parent_type, parent_id, owner_user_id FROM block WHERE id = $1`,
    [rootBlockId],
  )
  if (root.parent_type === 'teamspace') return `ts:${root.parent_id}`
  if (root.owner_user_id !== null) return `private:${root.owner_user_id}`
  return 'workspace'
}

/**
 * 옮기기의 **검사와 잠금** — 쓰기 전의 모든 것. `movePage`(옮기기)와 `previewMove`(미리보기 · 7c-13)가 같이 쓴다: 미리보기가
 * 거부하는 곳은 옮기기도 거부하고, 그 까닭(`MoveError`)도 같다.
 */
type MovePlan =
  | { readonly noop: true; readonly result: MoveResult }
  | {
      readonly noop: false
      readonly moving: MovingRow
      readonly target: TargetRow | TeamspaceTarget | PrivateTarget | null
      readonly blockTarget: TargetRow | null
      /** 참조를 빼고 넣을 두 본문 페이지(id 순 · 잠갔다). */
      readonly owners: readonly string[]
      readonly oldOwner: string | null
      readonly newOwner: string | null
      /** 옮기는 사람이 옮길 페이지에 가진 권한. */
      readonly caps: CapSet
      /** 자리 지정(SD-1) — 없으면 끝. */
      readonly place: { readonly siblingId: string; readonly before: boolean } | null
      /** 같은 부모 안에서 순서만 바꾼다(SD-1) — 옮기기가 아니다(활동 · 웹훅 · 서브트리 경로 없음). */
      readonly reorder: boolean
    }

/**
 * `position` 의 형제를 읽고 맞는지 본다(SD-1). 맞지 않으면 어떤 까닭이든 **같은** `invalid_position` 이다.
 *
 * 형제는 새 부모의 바로 아래 살아 있는 페이지 · 데이터베이스(같은 워크스페이스)여야 한다 — 새 부모가
 *   · 워크스페이스 직속이면 공용 최상위(주인 없음) · 개인이면 내 개인 최상위 · teamspace 면 그 teamspace 의 최상위
 *     (사이드바가 한 줄로 그리는 묶음과 같다 — 다른 묶음의 것을 형제로 주면 거부)
 *   · 페이지면 그 본문의 참조 — 그 페이지 바로 아래거나 본문의 토글 · 컬럼 같은 컨테이너 안(가장 가까운 페이지 조상이 그 페이지)
 *   · 본문 블록(토글 등)이면 그 블록 바로 아래
 * 형제가 컨테이너 안이면 그 컨테이너가 실제 부모다(`container`). 형제가 옮기는 페이지 자신이면 `self`(자리 그대로).
 */
async function resolveSibling(
  tx: Tx,
  ctx: SessionContext,
  movingId: string,
  target: TargetRow | TeamspaceTarget | PrivateTarget | null,
  position: MovePosition,
): Promise<{ readonly siblingId: string; readonly before: boolean; readonly self: boolean; readonly container: TargetRow | null }> {
  const siblingId = 'before' in position ? position.before : position.after
  const fail = () => new MoveError('invalid_position', INVALID_POSITION_MESSAGE)
  const row = await tx.queryMaybe<{ id: string; parent_type: string; parent_id: string; owner_user_id: string | null }>(
    `SELECT id, parent_type, parent_id, owner_user_id FROM block
      WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'live'`,
    [siblingId, ctx.workspaceId],
  )
  if (row === null) throw fail()

  let container: TargetRow | null = null
  let ok: boolean
  if (target === null) ok = row.parent_type === 'workspace' && row.owner_user_id === null
  else if (isPrivateTarget(target)) ok = row.parent_type === 'workspace' && row.owner_user_id === ctx.userId
  else if (isTeamspaceTarget(target)) ok = row.parent_type === 'teamspace' && row.parent_id === target.teamspaceId
  else {
    ok =
      row.parent_type === 'block' &&
      (row.parent_id === target.id || (target.type === 'page' && (await ownerPageOf(tx, ctx, row.parent_id)) === target.id))
    if (ok && row.parent_id !== target.id) {
      container = await tx.queryMaybe<TargetRow>(
        `SELECT id, type, ancestor_path, perm_scope_id FROM block WHERE id = $1 AND workspace_id = $2 AND lifecycle = 'live'`,
        [row.parent_id, ctx.workspaceId],
      )
      if (container === null) ok = false
    }
  }
  if (!ok) throw fail()
  return { siblingId, before: 'before' in position, self: siblingId === movingId, container }
}

/**
 * 최상위 자리의 `order_key` — 형제 바로 앞 · 뒤(SD-1). 이웃은 **같은 `parent_id` 의 모든 행**에서 고른다(묶음 · 소유자 · 휴지통을 가리지
 * 않는다): `ux_block_sibling_order` 가 `(parent_id, order_key)` 전체에 걸린 UNIQUE 라, 사이드바 묶음의 이웃만 보면 보이지 않는 행과
 * 같은 키가 나올 수 있다. 숨은 행까지 보면 새 키는 형제와 가장 가까운 이웃 사이에 있어 묶음 안의 순서도 맞는다. 옮기는 행은 뺀다 — 제 자리를
 * 이웃으로 삼으면 틈이 생긴다. 호출자가 최상위 행(workspace · teamspace)을 이미 잠갔으므로 같은 키가 둘 나오지 않는다.
 */
async function topLevelKeyAt(
  tx: Tx,
  parentId: string,
  movingId: string,
  place: { readonly siblingId: string; readonly before: boolean },
): Promise<string> {
  const sibling = await tx.queryOne<{ order_key: string }>(`SELECT order_key FROM block WHERE id = $1`, [place.siblingId])
  if (place.before) {
    const prev = await tx.queryOne<{ k: string | null }>(
      `SELECT max(order_key) AS k FROM block WHERE parent_id = $1 AND order_key < $2 AND id <> $3`,
      [parentId, sibling.order_key, movingId],
    )
    return orderKeyBetween(prev.k, sibling.order_key)
  }
  const next = await tx.queryOne<{ k: string | null }>(
    `SELECT min(order_key) AS k FROM block WHERE parent_id = $1 AND order_key > $2 AND id <> $3`,
    [parentId, sibling.order_key, movingId],
  )
  return orderKeyBetween(sibling.order_key, next.k)
}

/** 본문에 넣을 참조의 종류 — 행의 타입 그대로다. 틀리면 행과 Y.Doc 이 다른 본문이 된다(정본 §3.5 [보강 I-1] ④). */
const refKindOf = (type: string): RefKind => (type === 'database' ? 'database' : 'page')

/** 소유한 소스가 있는가 — 없으면 붙인 소스만 가진 연결된 데이터베이스다(정본 [보강 L-1] ① · `setDatabaseInlineIn` 과 같은 물음). */
async function ownsDataSource(tx: Tx, databaseId: string): Promise<boolean> {
  const row = await tx.queryOne<{ owns: boolean }>(`SELECT EXISTS (SELECT 1 FROM data_source WHERE owner_database_id = $1) AS owns`, [databaseId])
  return row.owns
}

/**
 * 옮긴 데이터베이스의 **모양**(`database.is_inline`)을 새 자리에 맞춘다(TI-2 · 정본 §3.5 [보강 TI-2] ②).
 *   · 최상위 → 페이지 밑 — 링크 한 줄(false). 연결된 데이터베이스는 링크 한 줄로 서지 않으므로([보강 TI-1] ①) 펼친 표(true)다 — 부모가
 *     사라져 되살린 것(B4)만 최상위에 있을 수 있다
 *   · 페이지 → 다른 페이지 — 모양 그대로
 *   · 페이지 → 최상위 — 본문이 없다(false)
 * 신호는 따로 보내지 않는다 — 부모가 바뀌었으므로 0204 의 블록 트리거가 같은 트랜잭션에서 이미 보낸다.
 */
async function reshapeMovedDatabase(tx: Tx, moving: MovingRow, toPage: boolean): Promise<void> {
  if (moving.type !== 'database' || (toPage && moving.parent_type === 'block')) return
  const inline = toPage && !(await ownsDataSource(tx, moving.id))
  await tx.query(`UPDATE database SET is_inline = $2, updated_at = now() WHERE id = $1 AND is_inline <> $2`, [moving.id, inline])
}

/** 본문에 형제 참조 앞 · 뒤로 넣는다 — 형제 참조가 본문에 없으면(행과 Y.Doc 이 어긋났다) `invalid_position`. */
function placeRefNextTo(pageId: string, parentBlockId: string | null, siblingId: string, before: boolean, kind: RefKind): EditorChange {
  const insert = before ? insertPageRefBefore(pageId, siblingId, kind) : insertPageRefAfter(pageId, parentBlockId, siblingId, kind)
  return (tr, doc) => {
    if (findContainerById(tr.doc, siblingId) === null) throw new MoveError('invalid_position', INVALID_POSITION_MESSAGE)
    insert(tr, doc)
  }
}

/**
 * 행들을 **깊이 순(같은 깊이는 id 순)** 으로 `FOR UPDATE` 한다 — 여러 행을 잡는 모든 명령의 공통 순서다(LK-1). 조상이 자손보다 늘 앞이라
 * "본문 페이지 → 그 아래 대상" 으로 잡는 명령(`trashPage` · `restorePage` · `appendDocUpdate`)과 같은 줄에 선다. 없는 행 · 다른 워크스페이스의
 * 행은 건너뛴다(검사는 뒤의 몫이다). 이미 쥔 행은 그대로다(같은 트랜잭션의 재잠금).
 */
async function lockRowsInOrder(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<void> {
  await tx.query(
    `SELECT id FROM block
      WHERE id = ANY($1::uuid[]) AND workspace_id = $2
      ORDER BY cardinality(ancestor_path), id
      FOR UPDATE`,
    [[...new Set(ids)], ctx.workspaceId],
  )
}

async function planMove(
  tx: Tx,
  ctx: SessionContext,
  pageId: BlockId,
  destination: MoveDestination,
  position?: MovePosition,
): Promise<MovePlan> {
  const targetParentId = isTeamspaceTarget(destination) || isPrivateTarget(destination) ? null : destination
  {
    const peek = await tx.queryMaybe<{ type: string; parent_type: string; parent_id: string; properties: { title?: unknown } | null }>(
      `SELECT type, parent_type, parent_id, properties FROM block
        WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'live'`,
      [pageId, ctx.workspaceId],
    )
    if (!peek) throw new MoveError('not_found', '페이지를 찾을 수 없습니다.')

    // ── I5: 자기 자신 / 자손으로는 못 간다 ──────────────────────────
    //
    // 통과시키면 부모 체인이 순환한다. `ancestor_path` 는 배열이라 순환이
    // "무한 루프"가 아니라 **조용히 잘못된 경로**로 나타난다 — 그 서브트리가
    // 트리에서 통째로 사라진 것처럼 보이고, 권한 스코프도 함께 틀어진다.
    if (targetParentId === pageId) {
      throw new MoveError('cycle', '페이지를 자기 자신 안으로 옮길 수 없습니다.')
    }

    // ── 두 본문 (CRDT 4b · 판결 X-1) ────────────────────────────────
    //
    // 페이지의 자리는 부모 본문의 참조 노드다. 옮기면 옛 자리의 본문에서 빼고 새 자리의 본문에 넣는다. 대상이 어느
    // 페이지 본문에도 속하지 않으면(워크스페이스 직속 데이터베이스 같은 것) 참조를 둘 곳이 없다 — 옮길 위치가 아니다.
    // 두 본문 페이지 · 옮길 행 · 대상을 깊이 순으로 잡는다(아래 LK-1 — 잠금 순서: 본문 페이지 행 → 옮길 행 · 대상 → 스냅샷).
    // 워크스페이스 · teamspace 최상위에는 본문이 없다 — 새 자리의 본문은 블록 대상일 때만이다.
    // 데이터베이스도 같다(TI-2) — 페이지 밑의 것은 본문에 참조가 있고 최상위의 것은 없다.
    const oldOwner = peek.parent_type === 'block' ? await ownerPageOf(tx, ctx, peek.parent_id) : null
    const newOwner = targetParentId === null ? null : await ownerPageOf(tx, ctx, targetParentId)
    if (targetParentId !== null && newOwner === null) {
      throw new MoveError('target_not_found', '옮길 위치를 찾을 수 없습니다.')
    }
    // LK-1 — 두 본문 페이지 · 옮길 행 · 대상 블록을 **깊이 순(같으면 id 순)** 으로 한 번에 잡는다. 예전에는 두 본문 페이지를 id 순으로만 잡아,
    // 새 자리가 옛 자리의 자손이고 id 가 더 작으면 "자손 → 부모" 가 되어 `trashPage(새 자리)`(부모 본문 → 자손)와 교착했다. 또 서로의
    // 자리로 가는 두 이동(X→Y · Y→X)은 "본문(대상) → 옮길 행" 이 서로 어긋나 교착했다. 깊이 순은 조상이 늘 자손보다 앞서므로
    // "본문 페이지 → 그 아래 행" 으로 잡는 다른 모든 명령과 한 줄에 선다.
    const owners = [...new Set([oldOwner, newOwner].filter((id): id is string => id !== null))].sort()
    await lockRowsInOrder(tx, ctx, [...owners, pageId, ...(targetParentId === null ? [] : [targetParentId])])

    const moving = await tx.queryMaybe<MovingRow>(
      `SELECT id, type, parent_type, parent_id, ancestor_path, perm_scope_id, owner_user_id
         FROM block
        WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'live'
        FOR UPDATE`,
      [pageId, ctx.workspaceId],
    )
    if (!moving) throw new MoveError('not_found', '페이지를 찾을 수 없습니다.')
    if (moving.parent_id !== peek.parent_id) throw new Error(`옮기는 사이 페이지의 자리가 바뀌었다: ${pageId}`)

    // 옮길 페이지를 바꿀 수 있어야 한다(머리말 "권한"). 볼 수 없으면 없는 것과 같다 — 이미 그 자리인지도 알려주지 않는다.
    const caps = await effectiveCaps(tx, ctx, moving.id)
    if (!can(caps, 'view')) throw new MoveError('not_found', '페이지를 찾을 수 없습니다.')
    if (!can(caps, 'edit_content')) throw new MoveError('forbidden', '이 페이지를 옮길 권한이 없습니다.')
    // 연결된 데이터베이스(소유한 소스가 없는 그릇)는 페이지끼리만 옮긴다(TI-2) — 최상위에 설 원본이 없다. 종류를 말하는 거부라 옮길 수 있는
    // 사람에게만 한다(위 두 줄 뒤). 이미 최상위에 있는 것(B4 로 되살린 것)이 최상위 사이를 오가는 것은 전과 같다 — 꺼내는 일이 아니다.
    if (moving.type === 'database' && targetParentId === null && moving.parent_type === 'block' && !(await ownsDataSource(tx, moving.id))) {
      throw new MoveError('linked_only', '연결된 데이터베이스는 페이지 안에만 둘 수 있습니다. 최상위에 두려면 원본 데이터베이스를 옮기세요.')
    }

    // 새 부모를 잡고 권한(`create_child`)을 본 **뒤에** 형제를 본다 — 부모를 못 고치는 사람은 순서만 바꾸는 것도 같은 거부를 받는다(SD-1).
    let target = await lockTarget(tx, ctx, destination)
    let blockTarget = target === null || isTeamspaceTarget(target) || isPrivateTarget(target) ? null : target

    let sibling: Awaited<ReturnType<typeof resolveSibling>> | null = null
    if (position !== undefined) {
      sibling = await resolveSibling(tx, ctx, moving.id, target, position)
      // 형제가 본문의 컨테이너(토글 · 컬럼) 안이면 그 컨테이너가 부모다. 같은 본문이라 본문 소유 페이지 · 권한 스코프는 그대로다.
      if (sibling.container !== null) {
        target = sibling.container
        blockTarget = sibling.container
      }
    }

    if (blockTarget !== null && blockTarget.ancestor_path.includes(moving.id)) {
      throw new MoveError('cycle', '페이지를 자기 하위 페이지 안으로 옮길 수 없습니다.')
    }

    // ── 뿌리가 바뀌는가 (머리말 "teamspace" · 7c-7 의 개인 최상위) ──
    const fromRoot = await rootKeyOf(tx, moving.ancestor_path[0] ?? moving.id)
    const toRoot =
      target === null
        ? 'workspace'
        : isTeamspaceTarget(target)
          ? `ts:${target.teamspaceId}`
          : isPrivateTarget(target)
            ? `private:${ctx.userId}`
            : await rootKeyOf(tx, target.ancestor_path[0] ?? target.id)
    if (fromRoot !== toRoot && !can(caps, 'manage_perm')) {
      throw new MoveError(
        'needs_full_access',
        '다른 teamspace · 개인 페이지 · 워크스페이스 최상위로 옮기려면 이 페이지의 전체 권한이 필요합니다.',
      )
    }

    // ── 이미 그 자리인가 ────────────────────────────────────────────
    //
    // ⚠ 워크스페이스 부모라고 공용 최상위가 아니다(7c-7) — 개인 최상위도 `parent_type='workspace'` 다. 주인까지
    // 봐야 "개인 페이지 → 워크스페이스 최상위"가 noop 으로 잘못 통과하지 않는다(그 이동은 모두에게 여는 것이다).
    const alreadyThere =
      target === null
        ? moving.parent_type === 'workspace' && moving.owner_user_id === null
        : isTeamspaceTarget(target)
          ? moving.parent_type === 'teamspace' && moving.parent_id === target.teamspaceId
          : isPrivateTarget(target)
            ? moving.parent_type === 'workspace' && moving.owner_user_id === ctx.userId
            : moving.parent_type === 'block' && moving.parent_id === target.id
    // 자리를 지정했으면 같은 부모여도 순서를 바꾼다. 형제가 자기 자신이면 그 자리 그대로다.
    if (alreadyThere && (sibling === null || sibling.self)) {
      return {
        noop: true,
        result: {
          pageId: asBlockId(moving.id),
          parentBlockId: blockTarget === null ? null : asBlockId(blockTarget.id),
          teamspaceId: isTeamspaceTarget(target) ? target.teamspaceId : null,
          privateTop: isPrivateTarget(target),
          ancestors: moving.ancestor_path.map(asBlockId),
          permScopeId: moving.perm_scope_id,
          orderKey: '',
          version: '',
          movedDescendants: 0,
          noop: true,
        } satisfies MoveResult,
      }
    }
    return {
      noop: false,
      moving,
      target,
      blockTarget,
      owners,
      oldOwner,
      newOwner,
      caps,
      place: sibling === null ? null : { siblingId: sibling.siblingId, before: sibling.before },
      reorder: alreadyThere,
    }
  }
}

/**
 * 페이지 · 데이터베이스를 서브트리째 옮긴다.
 *
 * @param destination 새 부모 블록 · `null`(워크스페이스 최상위) · `{ teamspaceId }`(그 teamspace 의 최상위).
 *
 * 순서는 **맨 뒤**에 붙는다 — 노션의 "Move to" 도 맨 뒤에 붙인다. `position`(SD-1 · 사이드바 끌기)이 있으면 그 형제의 앞 · 뒤다:
 * 새 부모가 페이지면 부모 본문의 참조 노드를 형제 참조 바로 앞 · 뒤에 넣고(순서의 정본은 Y.Doc · X-1), 최상위면 이웃 사이의 `order_key` 다.
 * **같은 부모 안**에서도 `position` 이 있으면 순서만 바꾼다 — 그것은 옮기기가 아니어서 활동 · 웹훅이 없고 서브트리 경로 · 권한 스코프를 건드리지
 * 않는다(본문이면 한 본문 쓰기 · 최상위면 `order_key` 한 행). 권한은 그 부모로 옮길 때와 같은 판정이다.
 */
export async function movePage(
  ctx: SessionContext,
  pageId: BlockId,
  destination: MoveDestination,
  position?: MovePosition,
): Promise<MoveResult> {
  return withTransaction((tx) => movePageIn(tx, ctx, pageId, destination, position))
}

/**
 * 같은 일을 주어진 트랜잭션 안에서 — 공개 API 의 `PATCH /v1/databases/{id}` 가 이름 · 모양을 고치는 것과 **한 트랜잭션**으로 옮긴다(TI-2).
 * 거부는 던진다(`MoveError`) — 부르는 쪽이 트랜잭션을 되돌린다.
 */
export async function movePageIn(
  tx: Tx,
  ctx: SessionContext,
  pageId: BlockId,
  destination: MoveDestination,
  position?: MovePosition,
): Promise<MoveResult> {
  const plan = await planMove(tx, ctx, pageId, destination, position)
  if (plan.noop) return plan.result
  const { moving, target, blockTarget, owners, oldOwner, newOwner, place, reorder } = plan

  // 본문을 행을 쓰기 전에 연다(`body-write.ts` 머리말).
  const bodies = new Map<string, PageBodyWrite>()
  for (const owner of owners) bodies.set(owner, await openPageBody(tx, ctx, owner))

  // 최상위 자리 — 형제 곁의 `order_key`(본문 부모의 순서는 아래 본문 쓰기가 정한다).
  const topParentId = blockTarget !== null ? null : isTeamspaceTarget(target) ? target.teamspaceId : ctx.workspaceId
  const topKey = place !== null && topParentId !== null ? await topLevelKeyAt(tx, topParentId, moving.id, place) : undefined

  let placed: RelocateResult
  if (reorder) {
    // 순서만 — 부모 · 경로 · 스코프는 그대로다(`relocateSubtree` 를 부르지 않는다). 본문 부모면 순서는 본문이 정하므로 행은 건드리지 않는다.
    if (topKey !== undefined) {
      await tx.query(`UPDATE block SET order_key = $2, version = version + 1 WHERE id = $1`, [moving.id, topKey])
    }
    placed = { ancestors: moving.ancestor_path, permScopeId: moving.perm_scope_id, orderKey: '', version: '', movedDescendants: 0 }
  } else {
    placed = await relocateSubtree(tx, ctx, moving, target, topKey === undefined ? {} : { orderKey: topKey })
    await reshapeMovedDatabase(tx, moving, blockTarget !== null)
  }

  if (oldOwner !== null) bodies.get(oldOwner)?.change(removePageRef(moving.id))
  if (newOwner !== null && blockTarget !== null) {
    // 대상이 그 본문을 가진 페이지 자신이면 본문 최상위, 본문 안의 블록이면 그 블록의 자식 끝이다.
    const parentBlockId = blockTarget.id === newOwner ? null : blockTarget.id
    const kind = refKindOf(moving.type)
    bodies
      .get(newOwner)
      ?.change(
        place === null ? appendPageRef(parentBlockId, moving.id, kind) : placeRefNextTo(moving.id, parentBlockId, place.siblingId, place.before, kind),
      )
  }
  for (const owner of owners) {
    const body = bodies.get(owner)
    if (body !== undefined) await finishOrThrow(body)
  }

  // 투영이 순서 키를 본문 위치로 다시 매겼을 수 있다 — 돌려줄 키 · 버전은 다시 읽는다.
  const final = await tx.queryOne<{ order_key: string; version: string; parent_id: string }>(
    `SELECT order_key, version, parent_id FROM block WHERE id = $1`,
    [moving.id],
  )
  // 활동 — 옮겼다(4d-2 · 어디서 어디로 — id 만). 같은 부모 안에서 순서만 바꾼 것은 옮기기가 아니다 — 남기지 않는다(SD-1).
  if (!reorder) {
    await recordActivity(tx, ctx, { pageId: moving.id, type: 'page.moved', payload: { from: moving.parent_id, to: final.parent_id } })
  }
  // 웹훅 — `page.moved` · `database.moved`(API-9 · 부모가 바뀌었을 때만 — 같은 부모 안의 순서는 옮기기가 아니다)
  if (final.parent_id !== moving.parent_id) await emitNodeEventIn(tx, ctx, 'moved', moving.id, moving.type === 'database' ? 'database' : 'page')

  return {
    pageId: asBlockId(moving.id),
    parentBlockId: blockTarget === null ? null : asBlockId(blockTarget.id),
    teamspaceId: isTeamspaceTarget(target) ? target.teamspaceId : null,
    privateTop: isPrivateTarget(target),
    ancestors: placed.ancestors.map(asBlockId),
    permScopeId: placed.permScopeId,
    orderKey: final.order_key,
    version: final.version,
    movedDescendants: placed.movedDescendants,
    noop: false,
  } satisfies MoveResult
}

// ── 미리보기 (7c-13 · F-06-20) ──────────────────────────────────────

/** 미리보기의 한쪽 — 몇 명이고, 볼 수 있으면 앞의 몇 명의 이름. `names` 가 null 이면 이름을 보여 줄 수 없는 사람이다. */
export type MovePreviewSide = { readonly count: number; readonly names: readonly string[] | null }

export type MovePreview = {
  /** 이미 그 자리다 — 아무것도 바뀌지 않는다. */
  readonly noop: boolean
  /** 이 페이지를 **잃는** 사람. */
  readonly lose: MovePreviewSide
  /** 이 페이지를 **새로 보는** 사람. */
  readonly gain: MovePreviewSide
  /** 옮긴 뒤에도 그대로 보는 사람 수. */
  readonly keep: number
  /**
   * 옮긴 뒤 **이 페이지는 못 보는데 하위 페이지는 보는** 사람 — 하위에 따로 준 공유는 이동을 넘는다(F-06-20 *"하위 N개 페이지는
   * 여전히 M명이 접근 가능"*). 개인으로 옮길 때 가장 중요하다: 이 페이지는 나만 보게 돼도 하위는 그대로 열려 있다.
   */
  readonly keptBelow: { readonly pages: number; readonly people: number }
  /**
   * 웹 공개(6a-4 — 06 엣지 *"이동으로 상속 원천이 바뀌어도 public_link 는 노드 로컬이라 살아남는다 → 이동 시 공개 상태 경고 필수"*) —
   * 옮기기 전과 뒤에 이 페이지가 웹에서 열리는가 · 자기 게시인가(자기 게시는 옮겨도 남는다).
   */
  readonly web: { readonly own: boolean; readonly before: boolean; readonly after: boolean }
}

/** 미리보기가 싣는 이름의 수(쪽마다). 나머지는 수로만 말한다. */
export const MOVE_PREVIEW_NAMES = 5

const NOOP_PREVIEW: MovePreview = {
  noop: true,
  lose: { count: 0, names: [] },
  gain: { count: 0, names: [] },
  keep: 0,
  keptBelow: { pages: 0, people: 0 },
  web: { own: false, before: false, after: false },
}

/**
 * 이 노드 아래에서 **행 단위 접근 규칙으로만** 보는 사람과 그 사람이 보는 페이지의 수(TI-2 · 정본 §3.3 [보강] 행 단위 접근 규칙).
 *
 * 규칙의 부여는 ACL 행이 아니라 판정 때 그 행에 합성하므로 `perm_scope_id` 로는 드러나지 않는다 — 스코프로 세는 미리보기가 빠뜨린다.
 * 규칙을 펼치는 일은 판정과 같은 함수(`accessRuleEntries`)가 하고, 세는 사람은 `viewersOf` 와 같이 활성 멤버다.
 * 규칙은 그 행의 하위 페이지에도 상속된다 — 그 사이에 스코프가 갈리지 않은 것(`perm_scope_id` 가 그 행과 같은 것)만 여기서 센다.
 * 갈린 것은 스코프로 센 쪽의 몫이고, 이미 센 스코프(`counted`)의 페이지는 두 번 세지 않는다.
 *
 * @param already 옮긴 뒤 이 노드를 보는 사람 — 그 사람은 하위도 본다
 */
async function ruleReadersBelow(
  tx: Tx,
  workspaceId: string,
  nodeId: string,
  already: ReadonlySet<string>,
  counted: readonly string[],
): Promise<{ readonly pages: number; readonly people: readonly string[] }> {
  const rows = await tx.query<{ id: string; scope: string }>(
    `SELECT b.id, b.perm_scope_id AS scope
       FROM block b
       JOIN page p ON p.id = b.id
      WHERE b.ancestor_path @> ARRAY[$1::uuid] AND b.workspace_id = $2 AND b.lifecycle = 'live' AND NOT p.is_template
        AND p.data_source_id IN (SELECT data_source_id FROM page_access_rule)`,
    [nodeId, workspaceId],
  )
  if (rows.length === 0) return { pages: 0, people: [] }
  const granted = (await accessRuleEntries(tx, rows.map((row) => row.id))).filter(
    (entry) => entry.principal_id !== null && !already.has(entry.principal_id) && can(grantCapabilities(entry.level) ?? NO_CAPABILITIES, 'view'),
  )
  if (granted.length === 0) return { pages: 0, people: [] }
  const members = new Set(
    (
      await tx.query<{ user_id: string }>(
        `SELECT user_id FROM workspace_member WHERE workspace_id = $1 AND status = 'active' AND user_id = ANY($2::uuid[])`,
        [workspaceId, [...new Set(granted.map((entry) => entry.principal_id))]],
      )
    ).map((row) => row.user_id),
  )
  const hits = new Set(granted.filter((entry) => members.has(entry.principal_id as string)).map((entry) => entry.node_id))
  if (hits.size === 0) return { pages: 0, people: [] }
  const hitRows = rows.filter((row) => hits.has(row.id))
  const { pages } = await tx.queryOne<{ pages: number }>(
    `SELECT count(DISTINCT b.id)::int AS pages
       FROM block b
       CROSS JOIN LATERAL unnest(b.ancestor_path || b.id) AS up(id)
       JOIN unnest($3::uuid[], $4::uuid[]) AS hit(id, scope) ON hit.id = up.id AND hit.scope = b.perm_scope_id
      WHERE b.ancestor_path @> ARRAY[$1::uuid] AND b.workspace_id = $2 AND b.type IN ('page', 'database') AND b.lifecycle = 'live'
        AND NOT (b.perm_scope_id = ANY($5::uuid[]))`,
    [nodeId, workspaceId, hitRows.map((row) => row.id), hitRows.map((row) => row.scope), counted],
  )
  return { pages, people: [...members] }
}

/**
 * 옮기면 **누가 잃고 누가 얻는가** — 06 F-06-20 *"이동 전 영향 프리뷰(접근 얻는 사람 / 잃는 사람 / 여전히 접근 가능한 하위)"*.
 *
 * **실제로 옮겨 보고 되돌린다**(`withRolledBackTransaction`). 검사 · 잠금은 `planMove`, 자리 옮기기는 `relocateSubtree` —
 * `movePage` 와 같은 코드다. 그래서 미리보기가 거부하는 곳은 옮기기도 거부하고(같은 `MoveError`), 미리보기가 말하는 결과는
 * 옮긴 뒤의 결과다(최상위의 상속 행 · 개인으로 갈 때 걷히는 공유까지). 본문의 참조는 옮기지 않는다 — 누가 보는지와 무관하다.
 *
 * 누가 보는지는 `viewersOf` 가 판정을 멤버마다 돌려 센다. **이름은 이 페이지를 공유할 수 있는 사람**(`share`)에게만 싣는다 —
 * 공유 패널을 볼 수 있는 사람이다. 그 밖의 사람에게는 수만 준다(그룹 · teamspace 의 사람 이름이 새지 않게).
 *
 * 옮기는 나는 잃지 않는다 — 옮길 곳에 `create_child` 가 있어야 하고 page 매트릭스에서 그것은 늘 `view` 를 품는다(teamspace
 * 노드도 넷뿐이다 · 0031). 그래서 "나도 잃는다"는 경고를 두지 않는다.
 */
export async function previewMove(ctx: SessionContext, pageId: BlockId, destination: MoveDestination): Promise<MovePreview> {
  return withRolledBackTransaction(async (tx) => {
    const plan = await planMove(tx, ctx, pageId, destination)
    if (plan.noop) return NOOP_PREVIEW
    const pageKey = plan.moving.id

    const before = (await viewersOf(tx, ctx.workspaceId, [pageKey])).get(pageKey) ?? new Set<string>()
    // 암호가 걸린 게시도 웹에 나가 있는 것이다 — 'any'
    const webBefore = await webExposureIn(tx, ctx.workspaceId, pageKey, 'any')
    const placed = await relocateSubtree(tx, ctx, plan.moving, plan.target)
    const webAfter = await webExposureIn(tx, ctx.workspaceId, pageKey, 'any')

    // 하위의 **다른 스코프** — 따로 공유했거나 상속을 끊은 하위 페이지. 같은 스코프는 정의상 이 페이지와 권한이 같다.
    const below = await tx.query<{ scope: string; pages: number }>(
      `SELECT perm_scope_id AS scope, count(*)::int AS pages
         FROM block
        WHERE ancestor_path @> ARRAY[$1::uuid] AND workspace_id = $2
          AND type IN ('page', 'database') AND lifecycle = 'live' AND perm_scope_id <> $3
        GROUP BY perm_scope_id`,
      [pageKey, ctx.workspaceId, placed.permScopeId],
    )
    const after = await viewersOf(tx, ctx.workspaceId, [pageKey, ...below.map((b) => b.scope)])
    const now = after.get(pageKey) ?? new Set<string>()

    const lose = [...before].filter((u) => !now.has(u))
    const gain = [...now].filter((u) => !before.has(u))
    let pagesBelow = 0
    const peopleBelow = new Set<string>()
    const countedScopes: string[] = []
    for (const b of below) {
      const extra = [...(after.get(b.scope) ?? [])].filter((u) => !now.has(u))
      if (extra.length === 0) continue
      pagesBelow += b.pages
      countedScopes.push(b.scope)
      for (const u of extra) peopleBelow.add(u)
    }
    // 행 단위 접근 규칙은 스코프를 만들지 않는다(판정이 그 행에 합성한다) — 위의 셈에 들지 않으므로 따로 센다(TI-2)
    const byRule = await ruleReadersBelow(tx, ctx.workspaceId, pageKey, now, countedScopes)
    pagesBelow += byRule.pages
    for (const u of byRule.people) peopleBelow.add(u)

    const showNames = can(plan.caps, 'share')
    const side = async (ids: string[]): Promise<MovePreviewSide> => {
      if (!showNames) return { count: ids.length, names: null }
      if (ids.length === 0) return { count: 0, names: [] }
      const rows = await tx.query<{ name: string }>(
        `SELECT name FROM "user" WHERE id = ANY($1::uuid[]) ORDER BY lower(name), id LIMIT $2`,
        [ids, MOVE_PREVIEW_NAMES],
      )
      return { count: ids.length, names: rows.map((r) => r.name) }
    }

    return {
      noop: false,
      lose: await side(lose),
      gain: await side(gain),
      keep: [...now].filter((u) => before.has(u)).length,
      keptBelow: { pages: pagesBelow, people: peopleBelow.size },
      web: { own: webAfter.own, before: webBefore.open, after: webAfter.open },
    } satisfies MovePreview
  })
}

export type RelocateResult = {
  readonly ancestors: readonly string[]
  readonly permScopeId: string
  readonly orderKey: string
  readonly version: string
  readonly movedDescendants: number
}

export type RelocateOptions = {
  /**
   * 새 형제 그룹에서 쓸 `order_key`. 생략하면 **맨 뒤**에 붙인다.
   *
   * 프로젝터(`save-page-body.ts`)는 문서 위치가 순서를 정하므로 자기가 계산한
   * 키를 넘긴다. 맨 뒤에 붙여 놓고 나중에 고치면 그 사이에 키가 두 번 쓰이고,
   * 지연 불가 UNIQUE 인덱스에서 중간 상태 충돌이 난다.
   */
  readonly orderKey?: string
  /**
   * 최상위로 갈 때 누가 보는가(머리말 "최상위"). 기본은 옮기기 — 워크스페이스에서 상속한다. 부모가 사라져 되살리는
   * `restorePage` 만 `'restorer_only'` 를 넘긴다.
   */
  readonly atTopLevel?: 'inherit_workspace' | 'restorer_only'
}

/**
 * 서브트리를 새 자리에 앉힌다 — **쓰기 부분만.**
 *
 * `movePage`(이동)와 `restorePage`(부모가 사라진 페이지를 되살릴 때)가 정확히
 * 같은 일을 해야 해서 뽑았다. 두 곳에 복사해 두면 한쪽만 고쳐지고, 그러면
 * `ancestor_path` 나 `perm_scope_id` 가 어긋난 채 **조용히** 굴러간다.
 *
 * 호출자가 `moving` 행을 이미 잠갔다고 가정한다. 사이클 검사는 호출자의 몫이지만
 * (복원 경로에는 사이클이 있을 수 없다) **깊이 검사는 여기서 한다** — 호출자에게
 * 맡기면 새 호출자가 빠뜨린다.
 */
export async function relocateSubtree(
  tx: Tx,
  ctx: SessionContext,
  moving: MovingRow,
  target: TargetRow | TeamspaceTarget | PrivateTarget | null,
  options: RelocateOptions = {},
): Promise<RelocateResult> {
  {
    // 새 자리 — 부모의 종류 · id, 경로, 경계가 아닐 때 받을 스코프(워크스페이스 최상위는 없다 — 늘 자기가 경계다),
    // 그리고 개인 최상위의 주인(7c-7). B4 복원(restorer_only)도 개인 최상위다 — 정본 B4 "복원 실행자의 Private 루트".
    const owner = isPrivateTarget(target) || options.atTopLevel === 'restorer_only' ? ctx.userId : null
    const place =
      target === null || isPrivateTarget(target)
        ? { type: 'workspace', id: ctx.workspaceId, path: [] as string[], scope: null, owner }
        : isTeamspaceTarget(target)
          ? // 정본 §3.11 "없으면 teamspace 루트 id"
            { type: 'teamspace', id: target.teamspaceId, path: [] as string[], scope: target.teamspaceId, owner: null }
          : { type: 'block', id: target.id, path: [...target.ancestor_path, target.id], scope: target.perm_scope_id, owner: null }

    // 최상위로 가는 경우 형제 삽입을 직렬화한다. `movePage` 는 `lockTarget` 에서
    // 이미 잡았지만 같은 트랜잭션 안이라 재진입이 무해하고, `restorePage` 처럼
    // `lockTarget` 을 거치지 않는 호출자도 안전해진다. teamspace 최상위는 그 teamspace 행이다(`createPage` 와 같다).
    if (place.type === 'workspace') {
      await tx.query(`SELECT id FROM workspace WHERE id = $1 FOR UPDATE`, [ctx.workspaceId])
    } else if (place.type === 'teamspace') {
      await tx.query(`SELECT id FROM teamspace WHERE id = $1 FOR UPDATE`, [place.id])
    }

    const oldPath = moving.ancestor_path
    const newPath = place.path

    // ── 깊이 ────────────────────────────────────────────────────────
    //
    // 페이지 하나가 아니라 **서브트리에서 가장 깊은 노드**로 판정해야 한다.
    // 페이지만 보고 통과시키면 자손이 상한을 넘은 채 저장된다.
    //
    // **더 깊어지지 않는 이동은 거부하지 않는다.** 본문은 페이지에서 센 깊이만 막으므로(`validateDoc` · 정규화) 상한을 이미
    // 넘은 서브트리가 생긴다 — 깊이 1 인 페이지의 본문이 경로 길이 101 까지 간다(검사 · 진단). 그런 페이지를 같은 깊이 ·
    // 더 얕은 곳으로도 못 옮기면 되돌릴 길이 없다. 참여자 경로가 참조를 올릴 때 끝이 있는 것도 이 규칙이다(`pageRefDepthLimits`).
    const deepest = await tx.queryOne<{ max_depth: number | null }>(
      `SELECT max(coalesce(array_length(ancestor_path, 1), 0)) AS max_depth
         FROM block
        WHERE ancestor_path @> ARRAY[$1::uuid] AND workspace_id = $2`,
      [moving.id, ctx.workspaceId],
    )
    const deepestRelative = (deepest.max_depth ?? oldPath.length) - oldPath.length
    const newDeepest = newPath.length + deepestRelative
    if (newDeepest >= MAX_TREE_DEPTH && newPath.length > oldPath.length) {
      throw new MoveError(
        'too_deep',
        `옮기면 깊이가 상한(${MAX_TREE_DEPTH})을 넘습니다. 더 얕은 위치를 고르세요.`,
      )
    }

    // ── perm_scope_id ───────────────────────────────────────────────
    //
    // 정본 §3.11: 스코프는 "자신 또는 가장 가까운 조상 중 ACL 을 갖거나 상속을 끊은 노드"다. 그래서 옮긴 페이지가 **경계면 자기
    // 스코프를 지키고**, 경계가 아닐 때만 새 부모의 스코프를 받는다. 자손은 옮긴 페이지의 옛 스코프를 따르던 것만 따라간다(아래 ③).
    //
    // 한때 여기는 "지금은 acl_entry 가 없으므로 경계는 워크스페이스 최상위뿐"(W5-a)이라며 늘 대상의 스코프를 썼고 W6-b 뒤에도 그대로
    // 남았다. 상속을 끊은 비공개 페이지를 공개 페이지 밑으로 옮기면 목록 · 사이드바 · 검색이 그 제목을 내줬다(HANDOFF §3.2-21).
    //
    // 최상위로 오면 먼저 상속 원천을 행으로 둔다(머리말 "최상위") — 그 뒤로는 늘 경계다. 최상위를 **떠나면** 그 행을 거둔다 —
    // 경계인지는 거둔 뒤에 묻는다(다른 명시 부여가 없으면 경계가 풀려 새 자리의 스코프를 받는다).
    if (place.type === 'workspace') {
      if (options.atTopLevel === 'restorer_only') await grantToRestorer(tx, ctx, moving.id)
      else if (place.owner !== null) await enterPrivateRoot(tx, ctx, moving.id) // 나만 — 따로 준 공유도 걷는다(정본 move_to_private)
      else await inheritFromWorkspace(tx, ctx, moving.id)
    }
    // 옛 자리가 최상위(공용 · 개인)였고 그 자리를 떠나면, 그 자리의 상속분을 거둔다(§3.2-43 · 7c-7).
    // 공용 ↔ 개인도 "떠나기"다 — 개인으로 갈 때는 enterPrivateRoot 가 이미 모두 걷었고, 개인에서 나올 때는 주인의
    // 행을 거둬야 상속분이 명시 부여로 둔갑하지 않는다.
    if (moving.parent_type === 'workspace') {
      const wasPrivate = moving.owner_user_id !== null
      const staysSame =
        place.type === 'workspace' && (place.owner !== null) === wasPrivate && (!wasPrivate || place.owner === moving.owner_user_id)
      if (!staysSame) {
        if (wasPrivate) await leavePrivateRoot(tx, moving.id, moving.owner_user_id as string)
        else await leaveWorkspaceRoot(tx, moving.id)
      }
    }
    const oldScope = moving.perm_scope_id
    const newScope = place.scope === null || (await isScopeBoundary(tx, moving.id)) ? moving.id : place.scope

    const orderKey = options.orderKey ?? (await nextSiblingKey(tx, place.id))

    // ── ① 이동한 페이지 ────────────────────────────────────────────
    const updated = await tx.queryOne<{ order_key: string; version: string }>(
      `UPDATE block
          SET parent_type = $3, parent_id = $4, order_key = $5,
              ancestor_path = $6::uuid[], perm_scope_id = $7, owner_user_id = $9,
              last_edited_by = $8, last_edited_at = now(), version = version + 1
        WHERE id = $1 AND workspace_id = $2
        RETURNING order_key, version`,
      [
        moving.id,
        ctx.workspaceId,
        place.type,
        place.id,
        orderKey,
        newPath,
        newScope,
        ctx.userId,
        place.owner,
      ],
    )

    // ── ② 서브트리 경로 갈아 끼우기 [X-7] ──────────────────────────
    //
    // 자손 D 의 경로는 `oldPath ++ [pageId] ++ (pageId 아래 구간)` 이다.
    // 앞의 `oldPath.length + 1` 개를 `newPath ++ [pageId]` 로 바꾸면 된다.
    // Postgres 배열은 1-based 라 남길 구간의 시작은 `oldPath.length + 2`.
    //
    // ③ perm_scope 는 **옮긴 페이지의 옛 스코프를 따르던 노드만** 고친다. 서브트리 안에
    //    자기 스코프 경계가 있는 노드는 그대로다. 옮긴 페이지가 경계였으면 옛 스코프 = 새
    //    스코프 = 자기라 아무것도 바뀌지 않는다.
    // ④ version 은 `type='page'` 인 자손만 올린다 — 경로가 바뀌면 breadcrumb 과
    //    검색 문서가 달라지므로 인덱서가 다시 읽어야 한다.
    // LK-1 — 서브트리의 행을 깊이 순으로 먼저 잡는다. 아래 UPDATE 가 물리 순서로 잡으면 "자식 → 부모" 가 되어, 서브트리 안 페이지를 잡고 그 아래를
    // 잡는 명령(`trashPage` · `appendDocUpdate`)과 서로를 기다린다.
    await tx.query(
      `SELECT id FROM block
        WHERE ancestor_path @> ARRAY[$1::uuid] AND workspace_id = $2
        ORDER BY cardinality(ancestor_path), id
        FOR UPDATE`,
      [moving.id, ctx.workspaceId],
    )
    const descendants = await tx.query<{ id: string }>(
      `UPDATE block
          SET ancestor_path = $3::uuid[] || ancestor_path[$4:],
              perm_scope_id = CASE WHEN perm_scope_id = $5 THEN $6 ELSE perm_scope_id END,
              version = CASE WHEN type = 'page' THEN version + 1 ELSE version END
        WHERE ancestor_path @> ARRAY[$1::uuid] AND workspace_id = $2
        RETURNING id`,
      [moving.id, ctx.workspaceId, [...newPath, moving.id], oldPath.length + 2, oldScope, newScope],
    )

    return {
      ancestors: newPath,
      permScopeId: newScope,
      orderKey: updated.order_key,
      version: updated.version,
      movedDescendants: descendants.length,
    } satisfies RelocateResult
  }
}

// ── 이동 대상 목록 ────────────────────────────────────────────────────

export type MoveTarget = {
  readonly id: BlockId
  readonly title: string
  /** 후보 페이지의 아이콘(8c-2) — 후보는 이미 볼 수 있는 페이지다. 경로(조상)에는 싣지 않는다(글자 속의 경로). */
  readonly icon: PageIcon | null
  /**
   * 루트→부모 순서의 조상 페이지 제목 — **볼 수 있는 조상만.** 화면이 경로 라벨을 그린다. 볼 수 없는 조상은 제목도
   * id 도 싣지 않는다(F-02-03 "존재도 노출 금지").
   */
  readonly path: readonly string[]
}

/** 옮기기 창이 한 번에 받는 목적지 수(MT-1). 더 있으면 `more` 가 선다 — 이름으로 찾게 한다. */
export const MOVE_TARGET_LIMIT = 50
/** 검색어의 최대 길이 — 라우트가 자르고 여기서도 자른다. */
export const MOVE_TARGET_QUERY_MAX = 100

/**
 * 이 페이지를 옮길 수 있는 대상들(`searchMoveTargets`).
 *
 * F-02-08 엣지 케이스: *"자기 자신/자손으로 이동 → 차단(I5).
 * **대상 선택 목록에서 자손 제외**."* 목록을 서버에서 거르는 이유는 두 가지다.
 *   - 화면이 고를 수 없는 선택지를 보여주지 않는다
 *   - 거르는 규칙이 `movePage` 의 거부 규칙과 **같은 곳에서** 나온다.
 *     클라이언트가 따로 거르면 두 규칙이 언젠가 어긋난다
 *
 * 권한도 같다 — 하위 페이지를 둘 수 있는 곳(`create_child`)만 담는다(머리말 "권한"). 노드마다 판정하지 않고 스코프로
 * 거른다(`scopesWith` — 같은 스코프의 노드는 정의상 권한이 같다). 그래서 **후보의 조상이 후보 안에 있다는 보장은 없다**
 * — 볼 수만 있는 조상 · 볼 수 없는 조상이 빠진다. 경로 라벨은 볼 수 있는 조상 페이지의 제목으로 서버가 만든다.
 *
 * MT-1 — 창을 **열 때** 묻는다(전에는 `listMovableTargets` 가 화면을 열 때마다 워크스페이스의 모든 페이지를 싣고 왔다).
 * 규칙은 위와 같고, **자손 거르기 · 권한 · 템플릿 행 · 상한이 질의 안에서** 일어난다 — 50개를 뽑은 뒤에 거르면 빈 목록이 된다.
 * 차례: 검색어가 비면 ① 지금 놓인 부모 ② 내가 최근 연 페이지 ③ 얕은 것부터. 있으면 ① 제목이 그 글자로 시작하는 것 ② 최근 연 차례
 * ③ 얕은 것부터. **경로로는 찾지 않는다**(제목 색인 `search_document.title_text` 만 본다 — 경로는 조상 제목이라 색인이 없고,
 * 있어도 상위 페이지 이름 하나가 그 밑 전부를 걸리게 해 상한 50 을 채운다).
 * 옮길 것을 볼 수 없으면 `not_found`, 볼 수만 있으면 `forbidden` — `movePage` 와 같은 답이다.
 */
export async function searchMoveTargets(
  ctx: SessionContext,
  pageId: BlockId,
  rawQuery: string,
): Promise<{ targets: MoveTarget[]; more: boolean }> {
  const query = rawQuery.trim().slice(0, MOVE_TARGET_QUERY_MAX)
  const escaped = query.replace(/[\\%_]/g, (c) => `\\${c}`)
  return withReadTransaction(async (tx) => {
    const moving = await tx.queryMaybe<{ parent_id: string }>(
      `SELECT parent_id FROM block
        WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database') AND lifecycle = 'live'`,
      [pageId, ctx.workspaceId],
    )
    if (!moving) throw new MoveError('not_found', '페이지를 찾을 수 없습니다.')
    const caps = await effectiveCaps(tx, ctx, pageId)
    if (!can(caps, 'view')) throw new MoveError('not_found', '페이지를 찾을 수 없습니다.')
    if (!can(caps, 'edit_content')) throw new MoveError('forbidden', '이 페이지를 옮길 권한이 없습니다.')

    const creatable = await scopesWith(tx, ctx, ['view', 'create_child'])
    if (creatable.length === 0) return { targets: [], more: false }

    const rows = await tx.query<{ id: string; title_text: string | null; page_icon: unknown; ancestor_path: string[] }>(
      // 색인 표(search_document — 메타 ancestor_ids · perm_scope_id · in_trash 는 트리거가 block 에서 따라간다)에서 먼저 51개를
      // 고르고 그 51개에만 block(아이콘)을 붙인다 — 행마다 block 을 붙이는 모양은 두 배 가까이 느렸다(10,000행 · 정본 [보강 MT-1]).
      `WITH hits AS (
         SELECT s.doc_id, s.title_text, s.ancestor_ids, s.created_at,
                ($4 = '' AND s.doc_id = $6::uuid) AS k_here,           -- 빈 검색어 — 지금 놓인 곳이 맨 위
                ($4 <> '' AND s.title_text ILIKE $4 || '%') AS k_prefix, -- 검색어 — 그 글자로 시작하는 제목 먼저
                rv.last_visited_at AS k_visit,                         -- 내가 최근 연 순서
                array_length(s.ancestor_ids, 1) AS k_depth
           FROM search_document s
           LEFT JOIN recent_visit rv ON rv.user_id = $5 AND rv.workspace_id = s.workspace_id AND rv.block_id = s.doc_id
          WHERE s.workspace_id = $1 AND s.type = 'page' AND s.in_trash = false
            AND s.doc_id <> $2
            AND NOT (s.ancestor_ids @> ARRAY[$2::uuid])   -- 자기와 자손(자기 항목의 페이지 포함) — 질의 안에서
            AND s.perm_scope_id = ANY($3::uuid[])         -- 권한 — 질의 안에서
            AND ${notTemplateRow('s.doc_id')}
            AND ($4 = '' OR s.title_text ILIKE '%' || $4 || '%')
          ORDER BY k_here DESC, k_prefix DESC, k_visit DESC NULLS LAST, k_depth NULLS FIRST, s.created_at, s.doc_id
          LIMIT ${MOVE_TARGET_LIMIT + 1})
       SELECT h.doc_id AS id, h.title_text, b.format -> 'page_icon' AS page_icon, h.ancestor_ids AS ancestor_path
         FROM hits h JOIN live_block b ON b.id = h.doc_id
        ORDER BY h.k_here DESC, h.k_prefix DESC, h.k_visit DESC NULLS LAST, h.k_depth NULLS FIRST, h.created_at, h.doc_id`,
      [ctx.workspaceId, pageId, creatable, escaped, ctx.userId, moving.parent_id],
    )
    const more = rows.length > MOVE_TARGET_LIMIT
    if (more) rows.length = MOVE_TARGET_LIMIT

    // 경로 라벨 — 조상 중 볼 수 있는 페이지의 제목만 읽는다. 본문 블록(토글 같은) 조상은 라벨에 넣지 않는다.
    const ancestorIds = [...new Set(rows.flatMap((row) => row.ancestor_path))]
    const readable = ancestorIds.length === 0 ? [] : await readableScopes(tx, ctx)
    const ancestors =
      readable.length === 0
        ? []
        : await tx.query<{ id: string; properties: { title?: unknown } | null }>(
            `SELECT id, properties FROM live_block
              WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page'
                AND perm_scope_id = ANY($3::uuid[])`,
            [ancestorIds, ctx.workspaceId, readable],
          )
    const titleOf = new Map(ancestors.map((a) => [a.id, titleText(a.properties)]))

    const targets = rows.map((row) => ({
      id: asBlockId(row.id),
      title: row.title_text ?? '',
      icon: readPageIcon(row.page_icon),
      path: row.ancestor_path.flatMap((id) => {
        const title = titleOf.get(id)
        return title === undefined ? [] : [title]
      }),
    }))
    return { targets, more }
  })
}

/**
 * 옮길 수 있는 teamspace 최상위 — 내가 멤버이고 거기에 페이지를 둘 수 있는 것(`lockTarget` 의 teamspace 규칙과 같다 · 7c-3).
 * "둘 수 있는가"는 `listMyTeamspaces` 가 `teamspaceCaps` 로 이미 물었다(`canCreatePages` · 7c-12 — 사이드바의 `+` 와 같은 답).
 * 이름순도 그것을 따른다. 페이지의 전체 권한은 여기서 묻지 않는다 — 없으면 `movePage` 가 `needs_full_access` 로 거부하고
 * 화면이 그 말을 한다(자리마다 다르지 않다).
 */
export async function listTeamspaceDestinations(
  ctx: SessionContext,
): Promise<{ id: string; name: string; icon: string | null }[]> {
  return (await listMyTeamspaces(ctx))
    .filter((t) => t.canCreatePages)
    .map((t) => ({ id: t.id, name: t.name, icon: t.icon }))
}

/** 읽기는 관대하게 — 제목 하나가 망가졌다고 이동 자체를 막지 않는다. */
function titleText(properties: { title?: unknown } | null): string {
  const raw = properties?.title
  return Array.isArray(raw) ? toPlainText(raw as RichTextRun[]) : ''
}
