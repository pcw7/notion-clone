/**
 * 편집 수 — 한 사람 · 한 페이지 · 1분 창 (61번 트랙 조회 분석 VA-3 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] ① · 노션 도움말 workspace-analytics *"A page edit is all of a user's changes to a
 *       page within a 1-minute window"*
 *
 *   · 남기는 자리 — 활동 기록이 "편집"(`block.updated` · `property.updated`)을 남기는 네 명령: 본문(협업 서버 `appendDocUpdate` · 공개 API
 *     의 블록) · 제목(`renamePageIn`) · 셀(`updateCellsIn`). 활동은 5분으로 접지만 편집 수는 60초로 접으므로 둘을 따로 남긴다(활동 행에서
 *     거꾸로 셀 수 없다). 그 쓰기의 트랜잭션 안에서 — 편집이 롤백되면 편집 수도 없다.
 *   · 접기 — 같은 사람 · 같은 페이지의 60초 안에 행이 있으면 남기지 않는다(조회의 겹침과 같은 단위 · 같은 문장 모양). 같은 페이지의 쓰기는
 *     페이지(행) 잠금으로 줄을 서므로 경합은 드물고, 나면 수가 하나 많을 뿐이다.
 *   · 개인 토큰(API)의 편집도 그 사람의 편집이다 — `via_api` 는 칸의 기본값이 행위자 설정을 읽는다(AC-4). 위임(자동화)은 남기지 않는다(사람이
 *     한 일이 아니다).
 *   · 조회 기록의 옵트아웃 · 워크스페이스의 수집 스위치는 편집 수를 막지 않는다 — 옵트아웃은 *조회* 기록이고, 편집은 이미 버전 기록 · 마지막
 *     편집 · 활동에 이름으로 남는다. 스위치가 꺼졌으면 읽기(`workspace-analytics.ts`)가 비운다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'

/** 같은 사람 · 같은 페이지의 이 시간 안 바꿈은 편집 하나(노션의 1분 창 · 조회의 겹침 `PAGE_VIEW_MERGE_SECONDS` 와 같다). */
export const PAGE_EDIT_MERGE_SECONDS = 60

/**
 * 편집 하나를 남긴다 — 부르는 쪽의 쓰기 트랜잭션 안에서. `type='page'` 블록(DB 행 페이지 포함)이고 같은 사람의 60초 안 행이 없을 때만.
 * 남겼으면 true. 위임 컨텍스트는 남기지 않는다.
 */
export async function recordPageEditIn(tx: Tx, ctx: SessionContext, pageId: string): Promise<boolean> {
  if (ctx.delegation !== undefined) return false
  const rows = await tx.query<{ id: string }>(
    `INSERT INTO page_edit (workspace_id, page_id, user_id)
     SELECT b.workspace_id, b.id, $3
       FROM block b
      WHERE b.id = $1 AND b.workspace_id = $2 AND b.type = 'page'
        AND NOT EXISTS (
          SELECT 1 FROM page_edit e
           WHERE e.page_id = $1 AND e.user_id = $3 AND e.edited_at > now() - make_interval(secs => $4))
     RETURNING id`,
    [pageId, ctx.workspaceId, ctx.userId, PAGE_EDIT_MERGE_SECONDS],
  )
  return rows.length > 0
}
