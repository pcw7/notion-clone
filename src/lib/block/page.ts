/**
 * 페이지 — `block` 테이블의 `type='page'` 행 (F-02-01 / F-01-01)
 *
 * 정본: 00-canonical-data-model.md §3.4, 판결 C-3 · C-9 · C-10 · X-3 · X-7
 *
 * **페이지는 별도 엔티티가 아니다** (판결 C-3). `page` 테이블도 `row_page` 테이블도
 * 만들지 않는다. 페이지는 `type='page'` 인 블록이고, 그 블록의 자식이 본문이다.
 * 그래서 "페이지 안의 페이지"와 "문단 안의 문단"이 같은 코드 경로를 쓴다.
 *
 * 이 파일이 책임지는 것은 **트리 불변식 4개**다. 전부 조용히 깨지는 종류라
 * 각각에 대해 실패 경로 테스트가 있다.
 *
 *   1. `ancestor_path` 는 루트→parent 까지의 블록 id 순서 배열이다 [X-7]
 *   2. `perm_scope_id` 는 자신 또는 가장 가까운 "권한 경계" 조상의 id 다
 *   3. `order_key` 는 **같은 parent_id 를 가진 모든 행**에서 유일하다
 *      — 자식 페이지와 본문 문단이 같은 이름공간을 쓴다
 *   4. 깊이는 `MAX_TREE_DEPTH` 를 넘지 못한다
 *
 * **보안 축은 둘이다.** 모든 조회는 `workspace_id` 를 술어에 넣고(워크스페이스 경계), 그 안에서 **페이지 권한**을
 * 본다 — 하나를 읽으면 `view`, 제목을 담는 목록은 `perm_scope_id = ANY(readableScopes)`. 한때 이 머리말이
 * "워크스페이스 경계가 보안 축"이라고만 적었고, 그 전제로 남은 목록 둘이 볼 수 없는 페이지의 제목을 내줬다(#76).
 * 블록 id 는 uuid 라 추측할 수 없지만, 추측 불가능성은 권한이 아니다 — 링크가 유출되면 그대로 뚫린다.
 */

import { randomUUID } from 'node:crypto'

import { recordPageEditIn } from '../analytics/page-edit.ts'
import type { SessionContext } from '../auth/session-context.ts'
import type { BlockId } from '../ids.ts'
import { asBlockId } from '../ids.ts'
import { withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { query } from '../db/pool.ts'
import { orderKeyBetween } from './order-key.ts'
import { can } from '../permissions/levels.ts'
import { enterPrivateRoot, inheritFromWorkspace } from '../permissions/acl.ts'
import { canViewPage, effectiveCaps, readableScopes, teamspaceCaps } from '../permissions/effective.ts'
import { isLocked } from '../permissions/lock.ts'
import { MAX_TREE_DEPTH } from './types.ts'
import { indexPageTitle } from '../search/index-page.ts'
import { autoSubscribe } from '../notification/subscription.ts'
import { recordActivity, recordCoalescedActivity } from '../notification/activity.ts'
import { emitNodeEventIn, emitPropertiesChangedIn } from '../api/webhook-emit.ts'
import { openPageBody } from './body-write.ts'
import { appendPageRef, placePageRefAt } from './page-refs.ts'
import { PAGE_ICON_KEY, pageIconJson, pageIconOfFormat, parsePageIconInput, samePageIcon, type PageIcon } from './page-icon.ts'
import {
  PAGE_COVER_KEY,
  PAGE_COVER_POSITION_KEY,
  coverFileId,
  coverPositionOfFormat,
  isRepositionable,
  pageCoverJson,
  pageCoverOfFormat,
  parseCoverPosition,
  parsePageCoverInput,
  samePageCover,
  type PageCover,
} from './page-cover.ts'
import {
  PAGE_APPEARANCE_KEYS,
  appearanceFormatEntries,
  pageAppearanceOfFormat,
  samePageAppearance,
  type PageAppearance,
} from './page-appearance.ts'
import { isUsableIcon, isWorkspaceImage, moveFileReference, moveIconFileReference } from '../file/icon-reference.ts'
import {
  normalizeRichText,
  toPlainText,
  textRun,
  validateRichText,
  type RichTextRun,
} from '../contracts/rich-text.ts'

// 트리 깊이 상한은 레지스트리(`types.ts`)가 소유한다 — 페이지 트리와 본문
// 문서가 같은 값을 써야 하기 때문이다. 여기서 다시 내보내는 것은 호출자가
// "페이지 관련 상수"를 찾는 자리가 이 파일이기 때문.
export { MAX_TREE_DEPTH }

/** 제목 평문 상한. rich text 런 하나의 상한(2000)과 같은 축으로 둔다. */
export const MAX_TITLE_LENGTH = 2000

// ── 오류 ──────────────────────────────────────────────────────────────

export type PageErrorCode =
  | 'parent_not_found' // 부모가 없거나 다른 워크스페이스거나 페이지가 아님
  | 'too_deep' // MAX_TREE_DEPTH 초과
  | 'invalid_title' // RichText[] 계약 위반
  | 'not_found' // 대상 페이지 없음 / 다른 워크스페이스 / 볼 수 없음
  | 'forbidden' // 볼 수는 있지만 고칠 수 없음(`edit_content` 없음)
  | 'locked' // 고칠 수 있지만 페이지가 잠겼다(7f-1)
  | 'invalid_icon' // 아이콘이 이모지 한 글자가 아니다(8c-1)
  | 'invalid_cover' // 커버가 내장 커버 · 이미지 주소 · 이 워크스페이스에 올린 이미지가 아니다(PC-1 · PC-2)
  | 'invalid_cover_position' // 위치가 0~1 의 수가 아니거나 그림 커버가 없다(PC-3)
  | 'invalid_appearance' // 모습의 값이 틀렸거나 데이터베이스 행이다(PL-1)
  | 'invalid_skill' // 스킬 설명이 1~300자가 아니다 · 스킬이 아닌 페이지에 설명만 주었다(SK-1)

export class PageError extends Error {
  // 파라미터 프로퍼티(`constructor(readonly code: ...)`)를 쓰지 않는다 —
  // node 의 strip-only TypeScript 모드가 지원하지 않아 `node --test` 가 죽는다.
  readonly code: PageErrorCode

  constructor(code: PageErrorCode, message: string) {
    super(message)
    this.name = 'PageError'
    this.code = code
  }
}

// ── 타입 ──────────────────────────────────────────────────────────────

export type PageSummary = {
  readonly id: BlockId
  readonly title: RichTextRun[]
  /** 사이드바·탭 제목용 평문. 빈 제목이면 빈 문자열이다(호출자가 대체 문구를 고른다). */
  readonly plainTitle: string
  /** 페이지 아이콘(8c-1 · `format.page_icon`). 없거나 모양이 아니면 null — 화면이 기본 표시를 고른다. */
  readonly icon: PageIcon | null
  /** 루트 페이지면 null. */
  readonly parentPageId: BlockId | null
  /** teamspace 의 **최상위** 페이지면 그 teamspace(7c-1). 하위 페이지 · 워크스페이스 직속 페이지는 null 이다. */
  readonly teamspaceId: string | null
  /**
   * 개인 최상위(Private 루트 페이지)면 그 주인(7c-7). 서버 렌더가 "내 개인 페이지인가"를 판별하는 용도다 —
   * **라우트의 JSON 에 싣지 않는다**(주인의 id 는 화면 계약이 아니다).
   */
  readonly ownerUserId: string | null
  readonly orderKey: string
  readonly createdAt: Date
  readonly lastEditedAt: Date
}

export type PageDetail = PageSummary & {
  /** 페이지 커버(PC-1 · `format.page_cover`) — 페이지 하나를 열 때만 읽는다(사이드바 · 목록은 싣지 않는다 — 02 F-02-06). 없으면 null. */
  readonly cover: PageCover | null
  /** 커버의 세로 위치(PC-3 · `format.page_cover_position`) — 0~1 · 없으면 가운데(0.5). */
  readonly coverPosition: number
  /** 페이지의 모습(PL-1 · `format.page_font` · `page_small_text` · `page_full_width`) — 데이터베이스 행은 늘 기본(레이아웃이 정한다 · R5). */
  readonly appearance: PageAppearance
  /** 만든 사람 · 마지막으로 고친 사람의 id(ED-1 · F-11-15) — 이름은 보여 줄 수 있는 사람에게만 따로 찾는다(`edit-info.ts`). 없으면 null. */
  readonly createdBy: string | null
  readonly lastEditedBy: string | null
  /** 만든 · 마지막 편집이 공개 API 의 개인 토큰으로 왔는가(AC-4 · 0159 — DB 가 채운다). 사람은 위의 id 그대로다. */
  readonly createdViaApi: boolean
  readonly lastEditedViaApi: boolean
  /** 루트→부모까지의 조상 페이지. breadcrumb 용. 루트 페이지면 빈 배열. */
  readonly ancestors: readonly BlockId[]
  readonly permScopeId: string
  readonly version: string
}

/**
 * 모든 페이지 조회가 같은 열 집합을 읽는다. 어긋나면 toSummary 가 조용히 undefined 를 본다. `format` 은 아이콘(8c-1)을 읽으려고
 * 싣는다 — 페이지 행의 `format` 에는 모습(아이콘)만 있다(본문은 행이 아니라 Y.Doc 이다).
 */
const PAGE_COLUMNS = `id, properties, format, parent_type, parent_id, order_key,
                      ancestor_path, perm_scope_id, owner_user_id, created_at, last_edited_at, version,
                      created_by, last_edited_by, created_via_api, last_edited_via_api`

type PageRow = {
  id: string
  properties: { title?: unknown } | null
  format: Record<string, unknown> | null
  parent_type: string
  parent_id: string
  order_key: string
  ancestor_path: string[]
  perm_scope_id: string
  owner_user_id: string | null
  created_at: Date
  last_edited_at: Date
  version: string
  created_by: string | null
  last_edited_by: string | null
  created_via_api: boolean
  last_edited_via_api: boolean
}

/** 페이지 하나의 상세 — 요약 + 커버 · 조상 · 스코프 · 버전. */
function toDetail(row: PageRow): PageDetail {
  return {
    ...toSummary(row),
    cover: pageCoverOfFormat(row.format),
    coverPosition: coverPositionOfFormat(row.format),
    appearance: pageAppearanceOfFormat(row.format),
    createdBy: row.created_by,
    lastEditedBy: row.last_edited_by,
    createdViaApi: row.created_via_api === true,
    lastEditedViaApi: row.last_edited_via_api === true,
    ancestors: row.ancestor_path.map(asBlockId),
    permScopeId: row.perm_scope_id,
    version: row.version,
  }
}

function toSummary(row: PageRow): PageSummary {
  const title = readTitle(row.properties)
  return {
    id: asBlockId(row.id),
    title,
    plainTitle: toPlainText(title),
    icon: pageIconOfFormat(row.format),
    parentPageId: row.parent_type === 'block' ? asBlockId(row.parent_id) : null,
    teamspaceId: row.parent_type === 'teamspace' ? row.parent_id : null,
    ownerUserId: row.parent_type === 'workspace' ? row.owner_user_id : null,
    orderKey: row.order_key,
    createdAt: row.created_at,
    lastEditedAt: row.last_edited_at,
  }
}

/**
 * `properties.title` 을 읽는다.
 *
 * 계약을 어긴 값이 DB 에 있어도 **던지지 않는다.** 제목 하나가 망가졌다고
 * 페이지 목록 전체가 500 이 되면 복구할 방법이 없어진다. 읽기는 관대하게,
 * 쓰기는 엄격하게.
 *
 * 익스포트 스냅샷(`export/snapshot.ts`)도 이 함수로 읽는다 — 화면과 백업의 제목이
 * 다른 규칙으로 읽히면 안 된다.
 */
export function readTitle(properties: { title?: unknown } | null): RichTextRun[] {
  const raw = properties?.title
  if (!Array.isArray(raw)) return []
  if (validateRichText(raw).length > 0) {
    // 손상된 제목 — 평문만이라도 살린다.
    const salvaged = raw
      .map((r) => (typeof r === 'object' && r !== null ? String((r as { plain_text?: unknown }).plain_text ?? '') : ''))
      .join('')
    return salvaged === '' ? [] : [textRun(salvaged)]
  }
  return normalizeRichText(raw as RichTextRun[])
}

/**
 * 페이지 블록의 제목을 평문으로 읽는다.
 *
 * `readTitle` 의 관대한 규칙(손상된 제목에서 평문만 살린다)을 밖에서도 쓸 수 있게
 * 내보낸다. 검색 색인(W7)이 `block.properties` 를 직접 들고 있을 때 쓴다 —
 * 규칙을 두 벌로 만들면 색인과 화면의 제목이 달라지는 날이 온다.
 */
export function plainTitleOf(properties: { title?: unknown } | null): string {
  return toPlainText(readTitle(properties))
}

// ── 제목 정규화 ───────────────────────────────────────────────────────

/**
 * 폼에서 온 평문 제목을 RichText[] 로 만든다.
 *
 * 제목에는 개행이 없다 — 노션에서 페이지 제목에 Enter 를 치면 본문 첫 블록으로
 * 이동하지 저장되지 않는다. 개행을 공백으로 접어 저장 시점에 없앤다.
 */
export function titleFromPlainText(raw: unknown): RichTextRun[] {
  if (typeof raw !== 'string') return []
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text === '') return []
  return [textRun(text.slice(0, MAX_TITLE_LENGTH))]
}

/** 쓰기 경로의 제목 검증. 읽기(readTitle)와 달리 엄격하다. */
export function assertValidTitle(title: readonly RichTextRun[]): RichTextRun[] {
  const issues = validateRichText(title, 'title')
  if (issues.length > 0) {
    throw new PageError(
      'invalid_title',
      `제목이 RichText[] 계약을 위반했습니다: ${issues.map((i) => `${i.path} ${i.message}`).join(', ')}`,
    )
  }
  const normalized = normalizeRichText(title)
  if (toPlainText(normalized).length > MAX_TITLE_LENGTH) {
    throw new PageError('invalid_title', `제목이 ${MAX_TITLE_LENGTH}자를 넘습니다.`)
  }
  return normalized
}

// ── 생성 ──────────────────────────────────────────────────────────────

export type CreatePageInput = {
  /** 자식 페이지로 만들 부모. 생략하면 워크스페이스 루트 페이지가 된다(`teamspaceId` 가 있으면 그 teamspace 의 최상위). */
  readonly parentPageId?: BlockId | null
  /**
   * teamspace 의 **최상위**에 만든다(7c-1 · `parent_type='teamspace'`). `parentPageId` 와 함께 주지 않는다 — 하위 페이지의
   * teamspace 는 부모가 정한다(루트 블록의 부모 · 판결문 C-9).
   */
  readonly teamspaceId?: string | null
  /**
   * **내 개인 최상위**(Private 루트 페이지 · 판결문 C-9 — `parent_type='workspace'` + `owner_user_id`)에 만든다(7c-7).
   * 나만 본다 — 행은 내 full_access 하나다. `parentPageId` · `teamspaceId` 와 함께 주지 않는다. 게스트는 못 만든다
   * (개인 섹션이 없다 — 게스트는 받은 페이지로만 산다 · F-06-09).
   */
  readonly privateTop?: boolean
  readonly title?: readonly RichTextRun[]
  /**
   * 부모 본문에서 참조를 넣을 자리 — 편집기의 캐럿이 있던 블록(`page-refs.ts` `placePageRefAt`: 비었으면 대체 · 아니면 바로 뒤 ·
   * 본문에 없으면 맨 뒤). 생략하면 본문 맨 뒤다. 최상위 페이지는 넣을 본문이 없어 보지 않는다.
   */
  readonly at?: BlockId | null
  /**
   * 미리 정한 id — 가져오기(8m-2b)가 페이지를 만들기 **전에** 본문의 링크 · 하위 참조를 그 id 로 옮긴다(파일마다 한 번만 읽는다).
   * 생략하면 여기서 만든다. 요청의 입력에서 받지 않는다(라우트는 필드를 골라 넘긴다).
   */
  readonly id?: BlockId
}

type ParentPlacement = {
  /** 개인 최상위면 그 주인(= 만드는 사람). 그 외에는 없다 — `ck_private_root` 가 워크스페이스 부모에서만 허락한다. */
  readonly ownerUserId?: string

  parentType: 'workspace' | 'teamspace' | 'block'
  parentId: string
  ancestorPath: string[]
  permScopeId: string | null // null = 자기 자신이 스코프 루트가 된다
}

/**
 * 부모를 확정하고 **잠근다.**
 *
 * `SELECT ... FOR UPDATE` 가 필요한 이유: 다음 줄에서 형제의 max(order_key) 를
 * 읽어 그 뒤에 새 키를 만드는데, 두 요청이 같은 max 를 읽으면 같은 키를 만들어
 * `ux_block_sibling_order` 에 충돌한다. 부모 행을 잠가 형제 삽입을 직렬화한다.
 * (재시도 루프로도 되지만, 충돌이 흔한 연산에서 재시도는 지연을 튀게 한다.)
 */
async function lockParent(
  tx: Tx,
  ctx: SessionContext,
  parentPageId: BlockId | null | undefined,
  teamspaceId: string | null | undefined,
  privateTop = false,
): Promise<ParentPlacement> {
  if ((parentPageId && teamspaceId) || (privateTop && (parentPageId || teamspaceId))) {
    throw new PageError('parent_not_found', '부모 페이지 · teamspace · 개인 최상위는 함께 줄 수 없습니다.')
  }

  if (privateTop) {
    // 내 개인 최상위(7c-7). 자리는 워크스페이스 부모 그대로이고 `owner_user_id` 가 나다 — 판결문 C-9 가 Private 를
    // `parent_type` + `owner_user_id` 로 정의했다. 행은 enterPrivateRoot 가 내 full_access 하나를 둔다(아래 ★).
    if (ctx.role === 'guest') {
      throw new PageError('parent_not_found', '게스트는 개인 페이지를 만들 수 없습니다.')
    }
    await tx.query(`SELECT id FROM workspace WHERE id = $1 FOR UPDATE`, [ctx.workspaceId])
    return {
      parentType: 'workspace',
      parentId: ctx.workspaceId,
      ancestorPath: [],
      permScopeId: null,
      ownerUserId: ctx.userId,
    }
  }

  if (teamspaceId) {
    // teamspace 의 최상위(7c-1). 그 teamspace 행을 잠가 형제 삽입을 직렬화한다(아래 워크스페이스 루트와 같은 이유).
    // 스코프는 teamspace 다 — 정본 §3.11 *"없으면 teamspace 루트 id"*. 행을 넣지 않는다: 권한은 teamspace 노드의 부여를
    // 물려받는다(`effective.ts` 가 사슬 끝에 붙인다).
    const teamspace = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM teamspace WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL FOR UPDATE`,
      [teamspaceId, ctx.workspaceId],
    )
    // 없음 · 보관됨 · 다른 워크스페이스 · 둘 수 없음 — 전부 같은 오류다(부모 페이지와 같은 규칙).
    if (teamspace === null || !can(await teamspaceCaps(tx, ctx, teamspace.id), 'create_child')) {
      throw new PageError('parent_not_found', 'teamspace 를 찾을 수 없습니다.')
    }
    return { parentType: 'teamspace', parentId: teamspace.id, ancestorPath: [], permScopeId: teamspace.id }
  }

  if (!parentPageId) {
    // 워크스페이스 직속 페이지(판결문 C-9 — `workspace` 부모는 Private 루트와 워크스페이스 직속 페이지). 경계가 되어
    // 자기가 스코프 루트다 — `inheritFromWorkspace` 가 모든 멤버의 행을 넣는다(W6-b).
    await tx.query(`SELECT id FROM workspace WHERE id = $1 FOR UPDATE`, [ctx.workspaceId])
    return {
      parentType: 'workspace',
      parentId: ctx.workspaceId,
      ancestorPath: [],
      permScopeId: null,
    }
  }

  const parent = await tx.queryMaybe<{
    id: string
    ancestor_path: string[]
    perm_scope_id: string
  }>(
    `SELECT id, ancestor_path, perm_scope_id
       FROM block
      WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
      FOR UPDATE`,
    [parentPageId, ctx.workspaceId],
  )

  // 다른 워크스페이스의 페이지 / 휴지통 / 페이지가 아닌 블록 — 전부 같은 오류다.
  // 구분해서 알려주면 "그 id 는 존재한다"를 유출한다.
  if (!parent) {
    throw new PageError('parent_not_found', '부모 페이지를 찾을 수 없습니다.')
  }

  // W6-b: 남의 페이지 밑에 마음대로 하위 페이지를 만들 수 없다.
  if (!can(await effectiveCaps(tx, ctx, parent.id), 'create_child')) {
    throw new PageError('parent_not_found', '부모 페이지를 찾을 수 없습니다.')
  }

  const ancestorPath = [...parent.ancestor_path, parent.id]
  if (ancestorPath.length >= MAX_TREE_DEPTH) {
    throw new PageError(
      'too_deep',
      `페이지 깊이가 상한(${MAX_TREE_DEPTH})에 도달했습니다. 더 깊은 하위 페이지를 만들 수 없습니다.`,
    )
  }

  return {
    parentType: 'block',
    parentId: parent.id,
    ancestorPath,
    permScopeId: parent.perm_scope_id,
  }
}

/**
 * 부모 **페이지**를 확정하고 잠근다 — `lockParent` 의 페이지 갈래만(권한 `create_child` · 깊이 · 휴지통 · 다른 워크스페이스는 모두
 * `parent_not_found`). 인라인 데이터베이스(I-1 · `database.ts` `createInlineDatabase`)가 하위 페이지와 같은 규칙으로 자리를 얻는다.
 */
export async function lockParentPage(
  tx: Tx,
  ctx: SessionContext,
  parentPageId: BlockId,
): Promise<{ readonly parentId: string; readonly ancestorPath: string[]; readonly permScopeId: string }> {
  const placement = await lockParent(tx, ctx, parentPageId, null, false)
  return { parentId: placement.parentId, ancestorPath: placement.ancestorPath, permScopeId: placement.permScopeId ?? placement.parentId }
}

/**
 * 형제 맨 뒤의 order_key 를 만든다.
 *
 * ⚠ **형제는 페이지만이 아니다.** `ux_block_sibling_order` 는
 * `(parent_id, order_key)` 전체에 걸린 UNIQUE 이고 lifecycle 조건이 없다.
 * 즉 같은 부모의 본문 문단, 그리고 **휴지통에 있는 블록**(B2 가 parent_id·order_key
 * 를 보존한다)까지 같은 이름공간을 쓴다. `type='page'` 로 걸러서 max 를 구하면
 * 언젠가 반드시 충돌한다.
 */
export async function nextSiblingKey(tx: Tx, parentId: string): Promise<string> {
  const row = await tx.queryOne<{ max_key: string | null }>(
    `SELECT max(order_key) AS max_key FROM block WHERE parent_id = $1`,
    [parentId],
  )
  return orderKeyBetween(row.max_key, null)
}

/**
 * 페이지를 만든다.
 *
 * 본문 블록은 만들지 않는다. 빈 페이지는 자식이 0개인 페이지이고, 에디터가
 * 빈 문단 하나를 화면에서 합성한다 — 서버가 미리 넣어두면 "한 번도 열지 않은
 * 페이지"와 "열어서 빈 문단만 남긴 페이지"가 구분되지 않는다.
 */
export async function createPage(
  ctx: SessionContext,
  input: CreatePageInput = {},
): Promise<PageDetail> {
  return withTransaction((tx) => createPageIn(tx, ctx, input))
}

/**
 * 같은 일을 **주어진 트랜잭션 안에서** 한다 — 페이지를 여럿 만드는 명령(복제 6a `duplicate.ts`)이 쓴다.
 *
 * `withTransaction` 은 풀에서 커넥션을 새로 잡는다. 그래서 트랜잭션 안에서 `createPage` 를 부르면 **다른 트랜잭션**이
 * 시작되고, 그쪽이 바깥 트랜잭션이 이미 `FOR UPDATE` 로 잡은 부모 행을 기다리다 교착한다. 나누는 이유가 그것이다
 * (`property.ts` `insertPropertyIn` 과 같은 모양).
 */
export async function createPageIn(
  tx: Tx,
  ctx: SessionContext,
  input: CreatePageInput = {},
): Promise<PageDetail> {
  const title = assertValidTitle(input.title ?? [])

  {
    const placement = await lockParent(tx, ctx, input.parentPageId, input.teamspaceId, input.privateTop === true)
    // 하위 페이지의 자리는 부모 본문의 참조 노드다(CRDT 4b · 판결 X-1). 행을 넣기 **전에** 부모 본문을 연다 —
    // 명령이 자기가 바꾼 것을 자기가 쓰는 순서다(`body-write.ts` 머리말).
    const parentBody = placement.parentType === 'block' ? await openPageBody(tx, ctx, placement.parentId) : null
    const orderKey = await nextSiblingKey(tx, placement.parentId)

    // id 는 앱이 만든다 — 정본 §3.4 가 `block.id` 에 "v4, 클라이언트 생성"이라고
    // 적은 그대로다. 루트 페이지의 `perm_scope_id` 가 자기 자신이어야 하는데,
    // INSERT 문 안에서는 생성될 id 를 참조할 수 없다. 미리 만들면 자리표시자를
    // 넣었다가 UPDATE 로 고치는 과도 상태가 사라진다.
    const id = input.id ?? randomUUID()

    const row = await tx.queryOne<PageRow>(
      `INSERT INTO block (
         id, workspace_id, type,
         parent_type, parent_id, order_key, ancestor_path, perm_scope_id, owner_user_id,
         properties, format,
         created_by, created_at, last_edited_by, last_edited_at
       ) VALUES (
         $1, $2, 'page',
         $3, $4, $5, $6, $7, $10,
         $8::jsonb, '{}'::jsonb,
         $9, now(), $9, now()
       )
       RETURNING ${PAGE_COLUMNS}`,
      [
        id,
        ctx.workspaceId,
        placement.parentType,
        placement.parentId,
        orderKey,
        placement.ancestorPath,
        placement.permScopeId ?? id,
        JSON.stringify({ title }),
        ctx.userId,
        placement.ownerUserId ?? null,
      ],
    )

    // ★ 루트 페이지는 ACL 을 갖고 태어난다 — W6-b.
    //
    // `effective()` 가 켜진 뒤로 **ACL 이 없는 노드는 아무도 못 보는 노드**다.
    // 지금까지 "워크스페이스 멤버면 다 본다"는 코드에 없는 규칙이었고(아무 검사도
    // 하지 않았다), 그것을 데이터로 옮긴 것이 이 한 행이다. 마이그레이션 0010 이
    // 기존 루트 페이지에 같은 행을 백필했다.
    //
    // 하위 페이지에는 넣지 않는다 — 부모에게서 상속받는 것이 맞고, 넣으면
    // 부모의 공유 설정을 바꿔도 자식이 안 따라온다.
    //
    // 최상위로 **옮길 때**도 같은 행이 필요해 한 함수로 모았다(`inheritFromWorkspace`, HANDOFF §3.2-21).
    if (placement.parentType === 'workspace') {
      // ★ 개인 최상위는 내 행 하나(나만 본다 · 7c-7), 공용 최상위는 모두의 행(W6-b).
      if (placement.ownerUserId !== undefined) await enterPrivateRoot(tx, ctx, id)
      else await inheritFromWorkspace(tx, ctx, id)
    }

    // 검색 색인 — W7 (F-07-06). 행 자체는 위 INSERT 가 트리거를 돌려 이미
    // 만들어졌고(마이그레이션 0012), 여기서 쓰는 것은 제목 텍스트뿐이다.
    // 본문은 비어 있으므로 `indexPageText` 가 아니라 제목 전용 경로를 쓴다.
    await indexPageTitle(tx, id, toSummary(row).plainTitle)

    // 만든 사람은 이 페이지의 코멘트를 받는다(F-11-09 `auto_created`). 행이 없을 때만 넣으므로 나중에 뮤트하면
    // 그 값이 이긴다(불변식 N1 · `notification/subscription.ts`).
    await autoSubscribe(tx, ctx.userId, id, 'auto_created', 'all_comments')
    // 활동 — 만들었다(4d-2 · 정본 §3.8 [보강] 활동 기록 ①)
    await recordActivity(tx, ctx, { pageId: id, type: 'page.created' })

    let current = row
    if (parentBody !== null) {
      parentBody.change(input.at ? placePageRefAt(id, input.at) : appendPageRef(null, id))
      const result = await parentBody.finish()
      if (!result.ok && result.reason === 'page_ref_too_deep') {
        // 자리가 본문 안 깊은 곳(토글 안)이면 부모 페이지의 깊이만 본 위 검사를 지나 투영이 거부한다.
        throw new PageError('too_deep', `페이지 깊이가 상한(${MAX_TREE_DEPTH})에 도달했습니다. 더 깊은 하위 페이지를 만들 수 없습니다.`)
      }
      if (!result.ok) throw new Error(`본문 투영이 하위 페이지 생성을 거부했다(${result.reason}): ${placement.parentId}`)
      // 투영이 자리(부모 · 순서 키 · 경로)를 문서 위치로 매긴다 — 돌려줄 것은 다시 읽는다. 토글 안이면 부모가 그 토글이다.
      current = await tx.queryOne<PageRow>(`SELECT ${PAGE_COLUMNS} FROM block WHERE id = $1`, [id])
    }
    // 웹훅 — 만들었다(API-9 · 복제 · 가져오기 · AI · 공개 API 가 모두 이 길이다)
    await emitNodeEventIn(tx, ctx, 'created', id, 'page')

    return toDetail(current)
  }
}

// ── 조회 ──────────────────────────────────────────────────────────────

/**
 * 페이지 하나를 읽는다 — **볼 수 있는 페이지만.**
 *
 * `workspace_id` 술어는 워크스페이스 경계일 뿐이다. `SessionContext` 는 "이 워크스페이스에 들어올 수 있다"의 증명이지
 * "이 페이지를 볼 수 있다"의 증명이 아니다(W6-b 부터 페이지 단위 ACL 이 있다). 그래서 `view` 를 따로 묻는다.
 */
export async function getPage(ctx: SessionContext, pageId: BlockId): Promise<PageDetail | null> {
  const rows = await query<PageRow>(
    `SELECT ${PAGE_COLUMNS}
       FROM live_block
      WHERE id = $1 AND workspace_id = $2 AND type = 'page'`,
    [pageId, ctx.workspaceId],
  )
  const row = rows[0]
  if (!row) return null

  // 볼 수 없는 페이지는 **없는 페이지와 같다**(F-02-03: "접근 권한 없는 페이지는
  // 존재도 노출 금지"). 403 과 404 를 구분해 주면 id 를 찍어 존재를 알아낼 수 있다.
  if (!(await canViewPage(ctx, pageId))) return null

  return toDetail(row)
}

/**
 * 자식 페이지 목록 — **볼 수 있는 페이지만.**
 *
 * `parentPageId` 가 null 이면 워크스페이스 루트 페이지들.
 * 정렬은 B7 이 정한 `ORDER BY order_key, id` 다 — `order_key` 만으로 정렬하면
 * 결정적이지 않다(다른 부모의 자식을 섞어 볼 때 같은 키가 나온다).
 *
 * 권한은 사이드바 · 휴지통과 같은 규칙으로 SQL 안에서 거른다(`perm_scope_id = ANY(readableScopes)` — HANDOFF §3.3-32).
 * 부모를 볼 수 없으면 비어 있다 — 따로 공유받은 하위 페이지가 있어도 그 부모 id 로 관계를 알려주지 않는다. 없는 부모와
 * 같은 답이다.
 */
export async function listChildPages(
  ctx: SessionContext,
  parentPageId: BlockId | null,
): Promise<PageSummary[]> {
  const rows = await withReadTransaction(async (tx) => {
    if (parentPageId !== null && !can(await effectiveCaps(tx, ctx, parentPageId), 'view')) return []
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return []
    return parentPageId
      ? tx.query<PageRow>(
          `SELECT ${PAGE_COLUMNS}
             FROM live_block
            WHERE parent_type = 'block' AND parent_id = $1
              AND workspace_id = $2 AND type = 'page'
              AND perm_scope_id = ANY($3::uuid[])
            ORDER BY order_key, id`,
          [parentPageId, ctx.workspaceId, scopes],
        )
      : tx.query<PageRow>(
          `SELECT ${PAGE_COLUMNS}
             FROM live_block
            WHERE parent_type = 'workspace' AND parent_id = $1
              AND workspace_id = $1 AND type = 'page'
              AND perm_scope_id = ANY($2::uuid[])
            ORDER BY order_key, id`,
          [ctx.workspaceId, scopes],
        )
  })

  return rows.map(toSummary)
}

/**
 * teamspace 의 최상위 페이지 — 볼 수 있는 것만(`listChildPages` 와 같은 규칙 · 스코프로 거른다). teamspace 를 볼 수 없으면
 * 비어 있다 — 없는 teamspace 와 같은 답이다.
 */
export async function listTeamspacePages(ctx: SessionContext, teamspaceId: string): Promise<PageSummary[]> {
  const rows = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return []
    return tx.query<PageRow>(
      `SELECT ${PAGE_COLUMNS}
         FROM live_block
        WHERE parent_type = 'teamspace' AND parent_id = $1
          AND workspace_id = $2 AND type = 'page'
          AND perm_scope_id = ANY($3::uuid[])
        ORDER BY order_key, id`,
      [teamspaceId, ctx.workspaceId, scopes],
    )
  })
  return rows.map(toSummary)
}

/**
 * breadcrumb 용 조상 체인 — **볼 수 있는 조상만.** 루트→부모 순서 그대로 돌려준다.
 *
 * 비공개 조상 밑에서 따로 공유받은 페이지를 열면 그 조상은 빠진다 — 사이드바가 그 페이지를 가장 가까운 볼 수 있는 조상
 * 밑에 두는 것과 같다(`page-tree.ts`).
 */
export async function listAncestors(
  ctx: SessionContext,
  page: Pick<PageDetail, 'ancestors'>,
): Promise<PageSummary[]> {
  if (page.ancestors.length === 0) return []

  const rows = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return []
    return tx.query<PageRow>(
      `SELECT ${PAGE_COLUMNS}
         FROM live_block
        WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page'
          AND perm_scope_id = ANY($3::uuid[])`,
      [page.ancestors, ctx.workspaceId, scopes],
    )
  })

  // ancestor_path 의 순서가 정본이다. IN 조회 결과 순서에 의존하면 안 된다.
  const byId = new Map(rows.map((r) => [r.id, toSummary(r)]))
  return page.ancestors.map((id) => byId.get(id)).filter((p): p is PageSummary => p !== undefined)
}

// ── 제목 수정 ─────────────────────────────────────────────────────────

/**
 * 제목만 갱신한다.
 *
 * **고칠 수 있는 사람만**(`edit_content`) — 볼 수 없으면 `not_found`, 볼 수만 있으면 `forbidden`, 잠겼으면 `locked`(7f-1). 7f-1
 * 전에는 워크스페이스 경계만 보고 **페이지 권한을 묻지 않았다** — 읽기만 받은 사람도, 볼 수 없는 페이지도 id 만 알면 이름을
 * 바꿀 수 있었다(잠금이 제목을 막으려고 이 명령을 보다 찾았다).
 *
 * `version` 을 올린다 [X-6]. 이 컬럼은 프로젝터 배치·셀 쓰기·구조 변경이 함께
 * 올리는 페이지 단위 변경 카운터이고, 검색 인덱스의 external version 이 된다.
 * 제목 변경은 검색 결과에 직접 보이므로 여기서 올리지 않으면 인덱스가 낡는다.
 */
export async function renamePage(
  ctx: SessionContext,
  pageId: BlockId,
  title: readonly RichTextRun[],
): Promise<PageDetail> {
  // 트랜잭션으로 감싼 이유는 검색 색인이다(F-07-06). 제목을 고치고 색인을 별도
  // 커넥션으로 쓰면 "제목은 바뀌었는데 검색은 옛 제목으로만 찾히는" 상태가
  // 남는다. 같은 트랜잭션이면 그 틈이 없다.
  return withTransaction((tx) => renamePageIn(tx, ctx, pageId, title))
}

/**
 * 같은 일을 **주어진 트랜잭션 안에서** 한다 — 공개 API 의 쓰기(API-2 · `api/pages.ts`)가 제목 · 아이콘 · 커버를 한 트랜잭션에 묶는다
 * (`createPageIn` 과 같은 까닭).
 */
export async function renamePageIn(
  tx: Tx,
  ctx: SessionContext,
  pageId: BlockId,
  title: readonly RichTextRun[],
): Promise<PageDetail> {
  const normalized = assertValidTitle(title)
  {
    // 대상 행을 먼저 잠그고 권한 · 잠금을 묻는다 — 잠그는 명령(`setPageLock`)과 같은 행에 줄을 선다.
    const target = await tx.queryMaybe<{ id: string }>(
      `SELECT id FROM block
        WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live' AND parent_type <> 'data_source'
        FOR UPDATE`,
      [pageId, ctx.workspaceId],
    )
    if (target === null) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    const caps = await effectiveCaps(tx, ctx, pageId)
    if (!can(caps, 'view')) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    if (!can(caps, 'edit_content')) throw new PageError('forbidden', '이 페이지를 고칠 권한이 없습니다.')
    if (await isLocked(tx, pageId)) throw new PageError('locked', '잠긴 페이지입니다. 잠금을 풀어야 제목을 바꿀 수 있습니다.')

    const rows = await tx.query<PageRow>(
      `UPDATE block
          SET properties = jsonb_set(properties, '{title}', $3::jsonb, true),
              last_edited_by = $4,
              last_edited_at = now(),
              version = version + 1
        WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
          -- ★ DB 행은 제외한다 (W8-a). 행의 제목은 title 타입 프로퍼티의
          --   **셀 값**이 정본이고 block.properties.title 은 거기서 온 투영이다
          --   (database/row.ts 의 projectTitle). 여기서 덮으면 투영이 어긋나
          --   "표에는 옛 제목, 페이지 머리에는 새 제목"이 된다.
          --   행 제목은 셀을 고쳐서 바꾼다 — updateCells.
          AND parent_type <> 'data_source'
        RETURNING ${PAGE_COLUMNS}`,
      [pageId, ctx.workspaceId, JSON.stringify(normalized), ctx.userId],
    )

    const row = rows[0]
    if (!row) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')

    const detail = toDetail(row)
    await indexPageTitle(tx, pageId, detail.plainTitle)
    // 활동 — 제목도 사람이 친 글이다(4d-2 · 본문 편집과 같은 종류 · 같은 접기) · 편집 수(VA-3 — 60초 창)
    await recordCoalescedActivity(tx, ctx, { pageId, type: 'block.updated' })
    await recordPageEditIn(tx, ctx, pageId)
    // 웹훅 — 제목은 페이지의 속성이다(API-9 · 노션의 `title`)
    await emitPropertiesChangedIn(tx, ctx, pageId, ['title'])

    return detail
  }
}

// ── 아이콘 ────────────────────────────────────────────────────────────

/**
 * 페이지 아이콘을 바꾼다 — `null` 이면 지운다(8c-1 · F-02-05). 돌려주는 것은 저장된 아이콘이다.
 *
 * 권한 · 잠금은 제목과 같다 — 볼 수 없으면 `not_found`, 볼 수만 있으면 `forbidden`, 잠겼으면 `locked`. 제목과 다른 점 하나: **DB 행도
 * 받는다.** 행의 제목은 셀이 정본이라(`renamePage` 머리말) 여기로 고칠 수 없지만, 아이콘은 셀이 아니라 그 페이지의 모습이다(노션의 행
 * 페이지도 아이콘을 갖는다). 행의 권한은 셀과 같은 축이다 — 행 페이지의 `edit_content`(데이터베이스에서 상속) · 행 페이지 잠금(7f-2).
 *
 * 받은 값은 다시 검사한다(`parsePageIconInput` — 라우트만 믿지 않는다). 같은 아이콘이면 쓰지 않는다(`version` 을 올리지 않는다).
 * 바뀌면 `last_edited_*` 와 `version` 을 올린다 — 페이지가 바뀐 것이다(X-6 의 페이지 단위 변경 카운터). 검색 색인은 다시 쓰지 않는다
 * (아이콘은 찾는 글자가 아니다).
 *
 * 이미지 아이콘(8c-4): 올린 파일이면 **이 워크스페이스의 이미지**여야 하고(아니면 `invalid_icon`), 그 파일의 참조 수를 같은 트랜잭션에서
 * 옮긴다(`icon-reference.ts` — 옛 파일은 하나 내리고 새 파일은 하나 올린다). 커스텀 이모지(7c-2a)는 이 워크스페이스의 살아 있는
 * 이모지여야 한다(`invalid_icon`) — 파일 참조는 이모지가 쥐므로 옮기지 않는다.
 */
export async function setPageIcon(ctx: SessionContext, pageId: BlockId, icon: PageIcon | null): Promise<PageIcon | null> {
  return withTransaction((tx) => setPageIconIn(tx, ctx, pageId, icon))
}

/** 같은 일을 주어진 트랜잭션 안에서(`renamePageIn` 과 같은 까닭 — 공개 API 의 쓰기). */
export async function setPageIconIn(tx: Tx, ctx: SessionContext, pageId: BlockId, icon: PageIcon | null): Promise<PageIcon | null> {
  const parsed = parsePageIconInput(icon)
  if (parsed === undefined) {
    throw new PageError('invalid_icon', '아이콘은 이모지 한 글자 · 올린 이미지 · http(s) 이미지 주소 · 커스텀 이모지여야 합니다.')
  }

  {
    // 대상 행을 먼저 잠그고 권한 · 잠금을 묻는다 — 잠그는 명령(`setPageLock`)과 같은 행에 줄을 선다.
    const target = await tx.queryMaybe<{ format: Record<string, unknown> | null }>(
      `SELECT format FROM block
        WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
        FOR UPDATE`,
      [pageId, ctx.workspaceId],
    )
    if (target === null) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    const caps = await effectiveCaps(tx, ctx, pageId)
    if (!can(caps, 'view')) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    if (!can(caps, 'edit_content')) throw new PageError('forbidden', '이 페이지를 고칠 권한이 없습니다.')
    if (await isLocked(tx, pageId)) throw new PageError('locked', '잠긴 페이지입니다. 잠금을 풀어야 아이콘을 바꿀 수 있습니다.')

    const current = pageIconOfFormat(target.format)
    if (samePageIcon(current, parsed)) return parsed
    if (parsed !== null && !(await isUsableIcon(tx, ctx, parsed))) {
      throw new PageError(
        'invalid_icon',
        parsed.type === 'custom_emoji' ? '이 워크스페이스의 커스텀 이모지가 아니거나 지운 이모지입니다.' : '이 워크스페이스에 올린 이미지가 아닙니다.',
      )
    }
    await tx.query(
      `UPDATE block
          SET format = CASE WHEN $3::jsonb IS NULL THEN format - '${PAGE_ICON_KEY}'
                            ELSE jsonb_set(format, '{${PAGE_ICON_KEY}}', $3::jsonb, true) END,
              last_edited_by = $4,
              last_edited_at = now(),
              version = version + 1
        WHERE id = $1 AND workspace_id = $2`,
      [pageId, ctx.workspaceId, parsed === null ? null : JSON.stringify(pageIconJson(parsed)), ctx.userId],
    )
    await moveIconFileReference(tx, ctx, current, parsed)
    return parsed
  }
}

// ── 커버 ────────────────────────────────────────────────────────────

/**
 * 페이지 커버를 바꾼다 — `null` 이면 지운다(34번 트랙 PC-1 · F-02-06 · 정본 §3.4 [보강 PC-1] ④). 돌려주는 것은 저장된 커버다.
 *
 * 권한 · 잠금 · DB 행 · 같으면 쓰지 않음 · `last_edited_*` · `version` 은 아이콘(`setPageIcon`)과 같다. 검색 색인은 다시 쓰지 않는다.
 * 받는 것은 내장 커버(지금 표에 있는 id) · http(s) 이미지 주소 · **이 워크스페이스에 올린 이미지**(PC-2 — 아니면 `invalid_cover`)다.
 * 올린 이미지는 그 파일의 참조다 — 같은 트랜잭션에서 옛 파일은 하나 내리고 새 파일은 하나 올린다(아이콘과 같은 장부 · FS1).
 * 커버가 바뀌면 위치(PC-3)는 지운다 — 다른 그림의 위치는 뜻이 없다(새 커버는 가운데부터).
 */
export async function setPageCover(ctx: SessionContext, pageId: BlockId, cover: PageCover | null): Promise<PageCover | null> {
  return withTransaction((tx) => setPageCoverIn(tx, ctx, pageId, cover))
}

/** 같은 일을 주어진 트랜잭션 안에서(`renamePageIn` 과 같은 까닭 — 공개 API 의 쓰기). */
export async function setPageCoverIn(tx: Tx, ctx: SessionContext, pageId: BlockId, cover: PageCover | null): Promise<PageCover | null> {
  const parsed = parsePageCoverInput(cover)
  if (parsed === undefined) {
    throw new PageError('invalid_cover', '커버는 내장 커버 · http(s) 이미지 주소 · 올린 이미지여야 합니다.')
  }

  {
    const target = await tx.queryMaybe<{ format: Record<string, unknown> | null }>(
      `SELECT format FROM block
        WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
        FOR UPDATE`,
      [pageId, ctx.workspaceId],
    )
    if (target === null) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    const caps = await effectiveCaps(tx, ctx, pageId)
    if (!can(caps, 'view')) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    if (!can(caps, 'edit_content')) throw new PageError('forbidden', '이 페이지를 고칠 권한이 없습니다.')
    if (await isLocked(tx, pageId)) throw new PageError('locked', '잠긴 페이지입니다. 잠금을 풀어야 커버를 바꿀 수 있습니다.')

    const current = pageCoverOfFormat(target.format)
    if (samePageCover(current, parsed)) return parsed
    if (parsed?.type === 'file' && !(await isWorkspaceImage(tx, ctx, parsed.file_id))) {
      throw new PageError('invalid_cover', '이 워크스페이스에 올린 이미지가 아닙니다.')
    }
    await tx.query(
      `UPDATE block
          SET format = CASE WHEN $3::jsonb IS NULL THEN format - '${PAGE_COVER_KEY}' - '${PAGE_COVER_POSITION_KEY}'
                            ELSE jsonb_set(format - '${PAGE_COVER_POSITION_KEY}', '{${PAGE_COVER_KEY}}', $3::jsonb, true) END,
              last_edited_by = $4,
              last_edited_at = now(),
              version = version + 1
        WHERE id = $1 AND workspace_id = $2`,
      [pageId, ctx.workspaceId, parsed === null ? null : JSON.stringify(pageCoverJson(parsed)), ctx.userId],
    )
    await moveFileReference(tx, ctx, coverFileId(current), coverFileId(parsed))
    return parsed
  }
}

/**
 * 커버의 세로 위치를 바꾼다(34번 트랙 PC-3 · F-02-06 · 정본 §3.4 [보강 PC-3]) — 0(그림의 위 끝)~1(아래 끝). 돌려주는 것은 저장된 위치다.
 *
 * 권한 · 잠금 · DB 행 · 같으면 쓰지 않음 · version 은 커버와 같다. 커버가 **그림**(올린 이미지 · 주소)일 때만 — 커버가 없거나 내장 커버면
 * `invalid_cover_position`(단색 · 그라디언트에는 위치가 뜻이 없다). 가운데(0.5)도 키로 적는다(사람이 정한 값이다).
 */
export async function setPageCoverPosition(ctx: SessionContext, pageId: BlockId, position: number): Promise<number> {
  const parsed = parseCoverPosition(position)
  if (parsed === undefined) throw new PageError('invalid_cover_position', '위치는 0 에서 1 사이의 수여야 합니다.')

  return withTransaction(async (tx) => {
    const target = await tx.queryMaybe<{ format: Record<string, unknown> | null }>(
      `SELECT format FROM block
        WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
        FOR UPDATE`,
      [pageId, ctx.workspaceId],
    )
    if (target === null) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    const caps = await effectiveCaps(tx, ctx, pageId)
    if (!can(caps, 'view')) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    if (!can(caps, 'edit_content')) throw new PageError('forbidden', '이 페이지를 고칠 권한이 없습니다.')
    if (await isLocked(tx, pageId)) throw new PageError('locked', '잠긴 페이지입니다. 잠금을 풀어야 커버를 바꿀 수 있습니다.')
    if (!isRepositionable(pageCoverOfFormat(target.format))) {
      throw new PageError('invalid_cover_position', '위치는 그림 커버(올린 이미지 · 이미지 주소)에만 정할 수 있습니다.')
    }

    const format = target.format ?? {}
    if (Object.hasOwn(format, PAGE_COVER_POSITION_KEY) && coverPositionOfFormat(format) === parsed) return parsed
    await tx.query(
      `UPDATE block
          SET format = jsonb_set(format, '{${PAGE_COVER_POSITION_KEY}}', to_jsonb($3::numeric), true),
              last_edited_by = $4,
              last_edited_at = now(),
              version = version + 1
        WHERE id = $1 AND workspace_id = $2`,
      [pageId, ctx.workspaceId, parsed, ctx.userId],
    )
    return parsed
  })
}

// ── 모습 ────────────────────────────────────────────────────────────

/**
 * 페이지의 모습을 바꾼다 — 서체 · 작은 글씨 · 전체 폭(36번 트랙 PL-1 · F-02-07 · 정본 §3.4 [보강 PL-1] ④). 준 칸만 바꾸고 합친 모습을 돌려준다.
 *
 * 권한 · 잠금 · 같으면 쓰지 않음 · `last_edited_*` · `version` 은 커버와 같다. **데이터베이스 행은 받지 않는다**(`invalid_appearance` — 행 페이지의
 * 폭은 레이아웃이 정한다 · 정본 §3.6 R5). 기본값인 칸은 키를 지운다(0126 이 그 모양만 받는다).
 */
export async function setPageAppearance(ctx: SessionContext, pageId: BlockId, patch: Partial<PageAppearance>): Promise<PageAppearance> {
  return withTransaction(async (tx) => {
    const target = await tx.queryMaybe<{ format: Record<string, unknown> | null; parent_type: string }>(
      `SELECT format, parent_type FROM block
        WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
        FOR UPDATE`,
      [pageId, ctx.workspaceId],
    )
    if (target === null) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    const caps = await effectiveCaps(tx, ctx, pageId)
    if (!can(caps, 'view')) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
    if (!can(caps, 'edit_content')) throw new PageError('forbidden', '이 페이지를 고칠 권한이 없습니다.')
    if (target.parent_type === 'data_source') throw new PageError('invalid_appearance', '데이터베이스 행의 모습은 레이아웃이 정합니다.')
    if (await isLocked(tx, pageId)) throw new PageError('locked', '잠긴 페이지입니다. 잠금을 풀어야 모습을 바꿀 수 있습니다.')

    const current = pageAppearanceOfFormat(target.format)
    const next: PageAppearance = { ...current, ...patch }
    if (samePageAppearance(current, next)) return current
    const entries = appearanceFormatEntries(next)
    const set = Object.fromEntries(Object.entries(entries).filter(([, value]) => value !== null))
    await tx.query(
      `UPDATE block
          SET format = (format - $3::text[]) || $4::jsonb,
              last_edited_by = $5,
              last_edited_at = now(),
              version = version + 1
        WHERE id = $1 AND workspace_id = $2`,
      [pageId, ctx.workspaceId, [...PAGE_APPEARANCE_KEYS], JSON.stringify(set), ctx.userId],
    )
    return next
  })
}
