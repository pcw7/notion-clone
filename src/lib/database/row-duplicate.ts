/**
 * 데이터베이스 행 복제 — DR-1 (F-04 · 노션의 행 "복제" · F-02-09 의 행판)
 *
 * 정본: 00-canonical-data-model.md [보강 DR-1] · 판결 C-2(셀은 EAV · relation 은 `relation_edge`) · C-3(행은 블록) · X-1(본문의 정본은 Y.Doc)
 *       §3.2-34(복제의 규칙 — 안쪽은 사본을, 바깥은 원본을) · 8f-1(행의 권한 · 자리는 데이터베이스가 정한다)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 행의 복제는 "템플릿으로 행 만들기"의 짝이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 템플릿은 표에서 숨긴 **행**이다(F-08-02). 그 행을 새 행으로 복사하는 몸체(`template.ts` `copyRowIn`)가 셀 · 본문 · 하위 페이지 · relation 엣지를 옮기는
 * 규칙을 이미 갖고 있고, 보통 행의 복제는 **원본이 템플릿이 아닌 행이라는 것뿐**이다. 몸체를 한 곳에 두고 여기서는 갈라지는 것만 한다.
 *
 *   · 권한 — 원본 **행**을 볼 수 있고(`view` · 행 단위 규칙까지 묻는다) 그 데이터베이스에 행을 만들 수 있다(`create_child` · 행 만들기와 같은 문).
 *     못 보면 없는 행과 같은 답이다(§3.3-31). 데이터베이스 잠금은 구조만 막고(7f-2) 행 잠금은 그 행의 셀 · 본문 **쓰기**만 막는다 — 복제는 원본을
 *     고치지 않고 새 행을 더하므로 잠겨 있어도 한다. 잠금 자체(`node_lock`)는 옮기지 않는다 — 사본은 잠기지 않은 새 행이다.
 *   · 자리 — 원본 **바로 뒤**. 행의 기본 순서(`block.order_key`)에서 원본 다음 형제 사이에 끼고, 원본이 어떤 뷰의 수동 순서(`row_position`)에
 *     있으면 그 (뷰 · 그룹) 안에서도 원본 바로 뒤에 둔다 — 안 그러면 사본은 "자리 있는 행 뒤"로 밀려 나간다(`row-order.ts`).
 *   · 제목 — **그대로 둔다**(꼬리표 없음). 행의 제목은 title 셀이라 다른 셀과 같이 옮겨지고(템플릿으로 만든 행과 같다), 노션도 행 복제에 " (1)" 을
 *     붙이지 않는다. 페이지 복제(`duplicatePage`)가 붙이는 꼬리표와 다르다 — 그쪽은 사이드바의 같은 이름 줄을 가르려는 것이다.
 *   · 옮기지 않는 것 — 시스템 · 계산 속성(새 행의 규칙대로 새로 정해진다: 만든 시각 · 만든 사람 = 복제한 사람 · 고유 ID = 다음 번호 · 수식 · 롤업은 읽을 때
 *     계산), 검증, 행 단위 규칙 · 행에 따로 준 부여(사본은 데이터베이스에서 상속한다), 댓글 · 활동 · 구독 · 잠금.
 *   · relation — 원본의 엣지를 사본 쪽으로 복사하고 거울상을 같은 트랜잭션에 쓴다(반대쪽에서도 보인다). 볼 수 없는 대상은 잇지 않고 센다(`skippedLinks`).
 *     거울 칸이 "하나만"인데 이미 찬 연결은 잇지 않는다 — 하위 항목의 "하위 항목" 칸이 그렇다(자식은 원본에 남는다 · 한 자식이 부모를 둘 갖지 않는다).
 *   · 자동화 — 행을 만드는 같은 길(`createRowIn`)을 타므로 "행이 생겼다" 트리거 · 활동 · 웹훅 · 담당 알림이 행 만들기와 같은 규칙으로 돈다(출처 `user`).
 *   · 한 트랜잭션 — 실패하면 아무것도 남지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import type { SubtreeRow } from '../block/duplicate.ts'
import { isRowFailure, openDataSource } from './row.ts'
import { copyRowIn, fromRowFailure, type TemplateResult, type TemplateRow } from './template.ts'

export type DuplicateRowResult = TemplateResult<TemplateRow>

/** 사본 행의 뿌리를 만들려다 막혔다 — 깊이 · 크기는 `copyRowIn` 이 템플릿의 말로 돌려준다. */
export async function duplicateRow(ctx: SessionContext, rowId: string): Promise<DuplicateRowResult> {
  if (!isUuid(rowId)) return { ok: false, reason: 'not_found' }

  return withCommandTransaction((tx) => duplicateRowIn(tx, ctx, rowId))
}

/** 행 만들기 문을 지난 결과 — 여러 행을 복제하는 명령(MR-1)이 소스마다 한 번 열어 넘긴다. */
export type RowCreateGate = Exclude<Awaited<ReturnType<typeof openDataSource>>, { readonly ok: boolean }>

/** `duplicateRow` 의 트랜잭션 안쪽 — 여러 행 복제(`row-bulk.ts`)가 행마다 부른다. `opened` 는 이미 연 `create_child` 문(같은 소스일 때만 쓴다). */
export async function duplicateRowIn(tx: Tx, ctx: SessionContext, rowId: string, opened?: RowCreateGate): Promise<DuplicateRowResult> {
  // 원본 — 이 워크스페이스의 살아 있는 **보통 행**(템플릿 · 휴지통의 행 · 데이터베이스 밖의 페이지는 아니다)
  const source = await tx.queryMaybe<SubtreeRow & { data_source_id: string }>(
    `SELECT b.id, b.parent_id, b.ancestor_path, b.properties, b.format, p.data_source_id
       FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND b.parent_type = 'data_source' AND NOT p.is_template`,
    [rowId, ctx.workspaceId],
  )
  // 볼 수 없는 행은 없는 행과 같다 — 행 단위 규칙까지 그 행의 caps 가 안다
  if (source === null || !can(await effectiveCaps(tx, ctx, rowId), 'view')) return { ok: false, reason: 'not_found' }

  // 행을 만드는 문 — 행 만들기 · 템플릿으로 만들기와 같다(`create_child`)
  const gate = opened !== undefined && opened.dataSourceId === source.data_source_id ? opened : await openDataSource(tx, ctx, source.data_source_id, 'create_child')
  if (isRowFailure(gate)) return fromRowFailure(gate)

  // 크기 · 깊이 상한(too_large · too_deep)은 몸체가 값으로 돌려준다 — 거부하면 이 트랜잭션이 되돌려 아무것도 남지 않는다
  const copied = await copyRowIn(tx, ctx, source.data_source_id, gate, source, { placeAfterSource: true })
  if (!copied.ok) return copied

  await copyManualPositions(tx, rowId, copied.value.row.id)
  return copied
}

/**
 * 원본이 선 수동 순서의 자리(`row_position` — 뷰 · 그룹마다)마다 사본을 **바로 뒤**에 둔다. 자리가 없는 뷰에서는 아무것도 안 한다 —
 * 자리 없는 행은 정상이고(0022) 사본은 `order_key`(원본 바로 뒤)로 선다.
 *
 * 뷰를 id 순으로 잠근다 — `moveViewRow` · 보드의 이동이 같은 뷰 행을 `FOR NO KEY UPDATE` 로 잠그고 자리를 계산하므로, 같은 뷰에서 동시에 자리를 주어도 겹치지 않는다.
 */
async function copyManualPositions(tx: Tx, sourceId: string, copyId: string): Promise<void> {
  const own = await tx.query<{ view_id: string; group_key: string; order_idx: string }>(
    `SELECT view_id, group_key, order_idx FROM row_position WHERE row_id = $1 ORDER BY view_id, group_key`,
    [sourceId],
  )
  if (own.length === 0) return
  await tx.query(`SELECT id FROM view WHERE id = ANY($1::uuid[]) ORDER BY id FOR NO KEY UPDATE`, [[...new Set(own.map((p) => p.view_id))]])
  for (const position of own) {
    const next = await tx.queryOne<{ order_idx: string | null }>(
      `SELECT min(order_idx) AS order_idx FROM row_position WHERE view_id = $1 AND group_key = $2 AND order_idx > $3`,
      [position.view_id, position.group_key, position.order_idx],
    )
    await tx.query(
      `INSERT INTO row_position (view_id, group_key, row_id, order_idx) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [position.view_id, position.group_key, copyId, orderKeyBetween(position.order_idx, next.order_idx)],
    )
  }
}
