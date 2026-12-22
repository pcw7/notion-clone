/**
 * 사이드바 항목 메뉴가 묻는 것 — `readSidebarMenu` (SM-1 · F-02-03 · F-07-16)
 *
 * 정본: [보강 SM-1]
 *
 * 줄의 `···` · 오른쪽 클릭이 **메뉴를 열 때** 한 번 묻는다 — 트리의 모든 줄에 권한을 더 싣지 않는다(MT-1 이 걷어 낸 병). 답은 "이 사람이 이
 * 항목으로 무엇을 할 수 있는가" 한 벌이고, 판정은 각 명령이 쓰는 **같은 함수 · 같은 능력**을 부른다 — 규칙을 두 벌 만들지 않는다.
 *
 *   즐겨찾기   볼 수 있는가(라우트의 문 `canViewPage`) · 페이지만 — 즐겨찾기 목록이 `type = 'page'` 만 읽어(`listFavorites`) 데이터베이스는 받아도 어디에도 안 선다
 *   복제       볼 수 있고(데이터베이스는 `canViewAllRows`) **사본을 같은 자리에 둘 수 있으면**(`canPlaceCopy` — 복제 명령의 자리 규칙)
 *   이름       페이지는 `edit_content` + 잠기지 않음(`renamePageIn`) · 데이터베이스는 `edit_structure` + 잠기지 않음(`renameDatabaseIn`)
 *   옮기기     `edit_content`(`searchMoveTargets`) — 잠금은 막지 않는다
 *   휴지통     `edit_content`(`pageChangeAccess`) — 잠금은 막지 않는다
 *
 * 볼 수 없으면(없는 것과 같다) `null` — 라우트가 404. 데이터베이스의 행(`parent_type = 'data_source'`)은 이름 · 복제 · 옮기기 · 휴지통의 길이 페이지와
 * 다르다(셀 · 행 복제 · 표로 돌아가기) — 즐겨찾기에 든 행 줄의 메뉴는 즐겨찾기 · 링크 · 새 탭 · 마지막 편집만 낸다.
 */

import { withViaApi } from '../api/via-api.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { editorLabel, editorNames, formatEditStamp, formatEditStampRelative } from '../block/edit-info.ts'
import { getPage, listChildPages } from '../block/page.ts'
import { listTeamspaceDestinations } from '../block/move-page.ts'
import type { PageIcon } from '../block/page-icon.ts'
import { canOpenDatabase } from '../database/row-access.ts'
import { getDatabase, listDatabaseAncestors } from '../database/database.ts'
import { ownerPageOf } from '../block/body-write.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { effectiveCaps, teamspaceCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { canListMembers } from '../workspace/list.ts'
import { asBlockId } from '../ids.ts'

export type SidebarMenuView = {
  readonly kind: 'page' | 'database'
  /** 지금 이름(평문) — 이름 상자의 처음 값 · 메뉴 이름표. */
  readonly title: string
  readonly icon: PageIcon | null
  /** 즐겨찾기인가 — null 이면 이 항목은 즐겨찾기에 넣을 수 없다(데이터베이스 · 항목을 못 봄). */
  readonly favorite: boolean | null
  readonly canDuplicate: boolean
  readonly canRename: boolean
  readonly canMove: boolean
  readonly canTrash: boolean
  /** 휴지통에서 함께 가는 직접 하위 페이지 수 — 페이지 화면의 삭제와 같은 확인에 쓴다. 지울 수 없으면 0. */
  readonly childCount: number
  /** 지운 뒤 열려 있던 화면이 갈 곳 — 부모 페이지 id · 없으면 워크스페이스 홈(페이지 화면의 삭제와 같다). */
  readonly returnTo: string | null
  /** 옮기기 고르개가 받는 "지금 자리" — 옮길 수 없으면 null. */
  readonly move: {
    readonly currentParentId: string | null
    readonly currentTeamspaceId: string | null
    readonly currentPrivate: boolean
    readonly teamspaces: { id: string; name: string; icon: string | null }[]
  } | null
  /** "마지막 편집 이름 · 3분 전" — 페이지 메뉴의 편집 이력(ED-1)과 같은 글. */
  readonly lastEdit: { readonly text: string; readonly title: string }
}

/**
 * 사본을 **원본과 같은 자리**에 둘 수 있는가 — 복제 명령(`duplicatePage` · `duplicateDatabase`)의 자리 규칙 그대로다: 본문 안(하위 페이지 · 인라인)이면 그 본문을 가진
 * 페이지의 `create_child` · teamspace 최상위면 그 teamspace 의 `create_child` · 개인 최상위면 게스트가 아닐 것 · 워크스페이스 최상위는 묻지 않는다.
 * 깊이 상한(`too_deep`)은 보지 않는다 — 서버가 거절하고 사이드바가 그 말을 한다. 같음은 `sidebar-menu.db.test.ts` 가 지킨다(실제 복제와 맞대 본다).
 */
async function canPlaceCopy(tx: Tx, ctx: SessionContext, row: { parent_type: string; parent_id: string; owner_user_id: string | null }): Promise<boolean> {
  switch (row.parent_type) {
    case 'block': {
      const host = await ownerPageOf(tx, ctx, row.parent_id)
      return host !== null && can(await effectiveCaps(tx, ctx, host), 'create_child')
    }
    case 'teamspace':
      return can(await teamspaceCaps(tx, ctx, row.parent_id), 'create_child')
    case 'workspace':
      return row.owner_user_id === null || ctx.role !== 'guest'
    default:
      return false
  }
}

/** `timeZone` 은 열람자의 시간대다(쿠키 — 부르는 라우트가 읽어 준다 · 이 모듈은 `next/headers` 를 모른다). */
export async function readSidebarMenu(ctx: SessionContext, rawId: string, timeZone: string): Promise<SidebarMenuView | null> {
  if (!isUuid(rawId)) return null
  const id = rawId

  // 한 번의 읽기 — 종류 · 능력 · 잠금 · 즐겨찾기 · 마지막 편집(명령이 묻는 것과 같은 `effectiveCaps` · `isLocked`)
  const base = await withReadTransaction(async (tx) => {
    const row = await tx.queryMaybe<{
      type: 'page' | 'database'
      parent_type: string
      parent_id: string
      owner_user_id: string | null
      last_edited_by: string | null
      last_edited_at: Date
      last_edited_via_api: boolean
    }>(
      `SELECT type, parent_type, parent_id, owner_user_id, last_edited_by, last_edited_at, last_edited_via_api
         FROM live_block
        WHERE id = $1 AND workspace_id = $2 AND type IN ('page', 'database')`,
      [id, ctx.workspaceId],
    )
    if (row === null) return null
    const caps = await effectiveCaps(tx, ctx, id)
    // 페이지는 볼 수 있어야 · 데이터베이스는 표를 열 수 있어야(`getDatabase` 의 문) — 아니면 없는 것과 같다
    if (!(row.type === 'database' ? canOpenDatabase(caps) : can(caps, 'view'))) return null
    const favorite = await tx.queryMaybe<{ one: number }>(`SELECT 1 AS one FROM favorite WHERE user_id = $1 AND block_id = $2`, [ctx.userId, id])
    return { row, caps, locked: await isLocked(tx, id), favorite: favorite !== null, placeable: await canPlaceCopy(tx, ctx, row) }
  })
  if (base === null) return null
  const { row, caps, locked } = base
  const isRow = row.parent_type === 'data_source'

  const editNames = await editorNames(ctx, [row.last_edited_by])
  const lastEdit = {
    text: `마지막 편집 ${withViaApi(editorLabel(row.last_edited_by, editNames, canListMembers(ctx.role)), row.last_edited_via_api)} · ${formatEditStampRelative(row.last_edited_at, new Date(), timeZone)}`,
    title: formatEditStamp(row.last_edited_at, timeZone),
  }

  if (row.type === 'database') {
    const database = await getDatabase(ctx, id)
    if (!database.ok) return null
    const d = database.value
    const canTrash = d.access.canEditContent
    const canMove = d.access.canEditContent
    return {
      kind: 'database',
      title: d.name,
      icon: d.icon,
      favorite: null,
      canDuplicate: d.access.canViewAllRows && base.placeable,
      canRename: d.access.canEditStructure && !locked,
      canMove,
      canTrash,
      childCount: 0,
      returnTo: canTrash ? ((await listDatabaseAncestors(ctx, id)).at(-1)?.id ?? null) : null,
      move: canMove
        ? {
            currentParentId: d.parentBlockId,
            currentTeamspaceId: d.teamspaceId,
            currentPrivate: d.ownerUserId !== null && d.ownerUserId === ctx.userId,
            teamspaces: await listTeamspaceDestinations(ctx),
          }
        : null,
      lastEdit,
    }
  }

  const page = await getPage(ctx, asBlockId(id))
  if (page === null) return null
  if (isRow) {
    return { kind: 'page', title: page.plainTitle, icon: page.icon, favorite: base.favorite, canDuplicate: false, canRename: false, canMove: false, canTrash: false, childCount: 0, returnTo: null, move: null, lastEdit }
  }
  const editable = can(caps, 'edit_content')
  return {
    kind: 'page',
    title: page.plainTitle,
    icon: page.icon,
    favorite: base.favorite,
    canDuplicate: base.placeable,
    canRename: editable && !locked,
    canMove: editable,
    canTrash: editable,
    childCount: editable ? (await listChildPages(ctx, page.id)).length : 0,
    returnTo: page.parentPageId,
    move: editable
      ? {
          currentParentId: page.parentPageId,
          currentTeamspaceId: page.teamspaceId,
          currentPrivate: page.ownerUserId !== null && page.ownerUserId === ctx.userId,
          teamspaces: await listTeamspaceDestinations(ctx),
        }
      : null,
    lastEdit,
  }
}
