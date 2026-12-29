/**
 * 뷰 탭 — 삭제 · 복제 · 모두에게 내놓기 · 자리 (F-04-01 · OV-1 · 10n-18) — `view.ts` 에서 나눔 (HC-8)
 *
 * 정본: 00-canonical-data-model.md §3.6 ([보강 OV-1] · [보강] 뷰 탭 순서 바꾸기)
 *
 * 새 탭이 설 맨 뒤의 키(`reserveLastTab`)도 여기다 — 만들기(`view.ts`)가 부른다. 이 파일은 `view.ts` 를 부르지 않는다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { COPY_SUFFIX } from '../block/duplicate-remap.ts'
import { orderKeyBetween } from '../block/order-key.ts'
import { lockPersonalTabs, MAX_PERSONAL_VIEWS, sharedViewSql } from './view-owner.ts'
import { isGroup, type FilterNode } from './filter.ts'
import {
  MAX_VIEW_NAME_LENGTH,
  fail,
  isFailure,
  openDatabase,
  openView,
  readView,
  type ViewDetail,
  type ViewResult,
} from './view-read.ts'

/**
 * 새 탭이 설 맨 뒤의 키 — 공유 탭(`owner` 가 null)과 한 사람의 개인 탭은 저마다 따로 줄을 선다(OV-1). 같은 무리에 동시에 만들거나 옮기는 다른
 * 쓰기와 한 줄로 세운 **다음 문장**에서 읽는다(10n-18 — 그렇지 않으면 같은 키가 둘 생긴다). 개인 탭은 여기서 상한도 본다.
 */
export async function reserveLastTab(tx: Tx, databaseId: string, owner: string | null): Promise<string | ViewResult<never>> {
  if (owner === null) {
    await lockTabs(tx, databaseId)
  } else {
    await lockPersonalTabs(tx, databaseId, owner)
    const { n } = await tx.queryOne<{ n: number }>(`SELECT count(*)::int AS n FROM view WHERE owner_user_id = $1 AND database_id = $2`, [owner, databaseId])
    if (n >= MAX_PERSONAL_VIEWS) return fail('too_many_views')
  }
  const last = await tx.queryMaybe<{ order_idx: string }>(
    `SELECT order_idx FROM view
      WHERE database_id = $1 AND owner_kind = 'database_view' AND owner_user_id IS NOT DISTINCT FROM $2::uuid
      ORDER BY order_idx DESC LIMIT 1`,
    [databaseId, owner],
  )
  return orderKeyBetween(last?.order_idx ?? null, null)
}

// ── 삭제 ──────────────────────────────────────────────────────────────

/**
 * 뷰를 지운다. `view_property` 는 CASCADE 로 함께 사라진다.
 *
 * **data source 의 마지막 뷰는 지울 수 없다**(8e-1 — 그 전에는 데이터베이스의 마지막 뷰). 뷰가 없는 data source 는 어느 탭에서도 열 수
 * 없고, 그 행 · 속성 · 템플릿에 닿을 길이 사라진다. 데이터베이스의 마지막 뷰도 그 소스의 마지막 뷰이므로 함께 막힌다. 노션은 이때
 * "뷰만 지울지, data source 까지 지울지"를 묻는다 — data source 를 지우는 길이 생기면 그 물음이 이 거부를 대신한다(HANDOFF §7).
 *
 * 세는 것은 **공유 뷰만**이다(OV-1) — 개인 뷰는 남에게 없는 것이라 그것만 남으면 남들은 그 소스를 열 수 없다. 개인 뷰는 언제나 지운다.
 */
export async function deleteView(ctx: SessionContext, viewId: string): Promise<ViewResult<null>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    // 위젯은 대시보드의 일부다 — 지우는 길은 `removeDashboardWidget`(배치에서도 뺀다)
    if (gate.ownerKind !== 'database_view') return fail('not_found')

    // 그 소스의 행을 그리는 공유 뷰가 하나는 남아야 한다 — 대시보드는 행을 그리지 않으므로 세지 않는다(DB-1)
    if (!gate.personal && gate.type !== 'dashboard') {
      const count = await tx.queryOne<{ n: string }>(
        `SELECT count(*) AS n FROM view v
          WHERE v.database_id = $1 AND v.data_source_id = $2 AND v.owner_kind = 'database_view' AND v.type <> 'dashboard'
            AND ${sharedViewSql('v')}`,
        [gate.databaseId, gate.dataSourceId],
      )
      if (Number(count.n) <= 1) return fail('last_view')
    }

    await tx.query(`DELETE FROM view WHERE id = $1`, [viewId])
    return { ok: true, value: null } as const
  })
}

// ── 복제 · 모두에게 내놓기 (OV-1) ─────────────────────────────────────

/**
 * 뷰를 복제한다 — 설정 전부 · 열의 설정(`view_property`) · 손으로 둔 차례(`row_position`)를 새 뷰로 베낀다. 자기 무리(공유 탭 · 내 개인 탭)의
 * 맨 뒤에 선다. 이름은 데이터베이스 복제와 같은 꼬리(`COPY_SUFFIX`)를 붙인다.
 *
 *   · `personal: true`  — 내 개인 뷰로. 볼 수 있으면 된다. 내 개인 필터 · 정렬을 **합친** 값(내가 보던 그대로)이 새 뷰의 것이 된다. 기본
 *                         템플릿은 싣지 않는다(개인 뷰에 걸지 않는다).
 *   · `personal: false` — 공유 뷰로. `edit_structure`(잠기면 거부) · 공유 층만 베낀다(내 개인 필터는 나의 것이다).
 *
 * 폼 · 대시보드 · 위젯은 복제하지 않는다(폼의 질문 · 공개 토큰, 대시보드의 위젯이 따로 산다). 줄은 문장 하나(`INSERT … SELECT`)로 베낀다 —
 * 손 순서가 행마다 하나라 많은 표에서도 왕복이 늘지 않는다. 뷰의 칸은 이름을 적지 않고 **행째** 베낀다 — 칸이 늘어도 빠지지 않는다.
 */
export async function duplicateView(ctx: SessionContext, viewId: string, options: { readonly personal: boolean }): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    if (!options.personal) {
      const open = await openDatabase(tx, ctx, gate.databaseId, 'edit_structure')
      if (isFailure(open)) return open
    }
    if (gate.ownerKind !== 'database_view' || gate.type === 'form' || gate.type === 'dashboard') return fail('unsupported_type')

    const source = await readView(tx, viewId, ctx.userId)
    if (source === null) return fail('not_found')
    const orderKey = await reserveLastTab(tx, gate.databaseId, options.personal ? ctx.userId : null)
    if (isFailure(orderKey)) return orderKey

    const copyId = randomUUID()
    // 글자(코드 포인트)를 자르지 않게 — 상한은 `normalizeName` 과 같은 UTF-16 길이다
    let name = source.name
    while (name.length + COPY_SUFFIX.length > MAX_VIEW_NAME_LENGTH) name = [...name].slice(0, -1).join('')
    const changed: Record<string, unknown> = {
      id: copyId,
      name: `${name}${COPY_SUFFIX}`,
      order_idx: orderKey,
      owner_user_id: options.personal ? ctx.userId : null,
      ...(options.personal ? { filter: copiedFilter(source.effectiveFilter), sorts: source.effectiveSorts, default_template_page_id: null } : {}),
    }
    await tx.query(
      `INSERT INTO view
       SELECT r.* FROM view v, jsonb_populate_record(v, $2::jsonb || jsonb_build_object('created_at', now(), 'updated_at', now())) r
        WHERE v.id = $1`,
      [viewId, JSON.stringify(changed)],
    )
    await tx.query(
      `INSERT INTO view_property
       SELECT r.* FROM view_property vp, jsonb_populate_record(vp, jsonb_build_object('view_id', $2::uuid)) r WHERE vp.view_id = $1`,
      [viewId, copyId],
    )
    await tx.query(
      `INSERT INTO row_position (view_id, group_key, row_id, order_idx)
       SELECT $2, rp.group_key, rp.row_id, rp.order_idx FROM row_position rp WHERE rp.view_id = $1`,
      [viewId, copyId],
    )

    const view = await readView(tx, copyId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

/** 개인 층의 "필터 없음"(빈 묶음 — `NO_FILTER`)은 뷰 자신의 필터로는 없음(null)이다. */
function copiedFilter(filter: FilterNode | null): FilterNode | null {
  return filter !== null && isGroup(filter) && filter.children.length === 0 ? null : filter
}

/**
 * 내 개인 뷰를 **모두에게** 내놓는다 — 공유 탭의 맨 뒤에 선다. 모두가 보는 표의 모양이 하나 느는 일이라 공유 뷰를 만들 때와 같은 것을 묻는다
 * (`edit_structure` · 잠기면 거부). 거꾸로(공유 → 개인)는 없다 — 남이 쓰던 탭이 사라진다. 이미 공유 뷰면 그대로 둔다(자리도).
 */
export async function shareView(ctx: SessionContext, viewId: string): Promise<ViewResult<ViewDetail>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'view')
    if (isFailure(gate)) return gate
    const open = await openDatabase(tx, ctx, gate.databaseId, 'edit_structure')
    if (isFailure(open)) return open
    if (gate.personal) {
      const orderKey = await reserveLastTab(tx, gate.databaseId, null)
      if (isFailure(orderKey)) return orderKey
      await tx.query(`UPDATE view SET owner_user_id = NULL, order_idx = $2, updated_at = now() WHERE id = $1`, [viewId, orderKey])
    }
    const view = await readView(tx, viewId, ctx.userId)
    return view === null ? fail('not_found') : ({ ok: true, value: view } as const)
  })
}

// ── 탭의 자리 ─────────────────────────────────────────────────────────

/**
 * 그 데이터베이스의 **공유** 탭 순서를 바꾸는 쓰기를 한 줄로 세운다 — 데이터베이스 행의 잠금(10n-18). 탭을 옮기기 · 새 탭(맨 뒤 키)이 쓴다. 잠근
 * 뒤 탭을 읽는 것은 **다음 문장**이어야 한다(그 문장의 스냅샷이 앞선 쓰기를 본다).
 *
 * `FOR NO KEY UPDATE` — 저희끼리는 줄을 서되, 그 행을 가리키는 새 줄의 FK 검사(`FOR KEY SHARE`)와는 서로 기다리지 않는다. 개인 뷰를 넣는
 * 명령도 그 검사를 하므로(OV-1) `FOR UPDATE` 면 보기만 하는 사람의 만들기 · 복제가 끝날 때까지 모두의 탭 명령이 선다.
 */
async function lockTabs(tx: Tx, databaseId: string): Promise<void> {
  await tx.query(`SELECT id FROM database WHERE id = $1 FOR NO KEY UPDATE`, [databaseId])
}

/**
 * 뷰 탭을 옮긴다 — "이 뷰를 `before` 앞에"(null 이면 맨 뒤) · §7 정리 10n-18 (F-04-01 *"탭 드래그 재정렬"*).
 *
 * 정본: §3.6 [보강] 뷰 탭 순서 바꾸기 — 그 데이터베이스의 탭(폼 포함) 사이의 키를 새로 낸다. 권한은 `edit_structure`(잠기면 막는다).
 * 그 데이터베이스의 뷰 행을 잠근 뒤 이웃을 읽는다 — 두 사람이 같은 자리로 옮겨도 키가 겹치지 않는다. 이미 그 자리면 쓰지 않는다.
 *
 * 공유 탭과 내 개인 탭은 저마다의 무리다(OV-1) — 옮기기는 같은 무리 안에서만이고, `before` 가 다른 무리의 탭이면 거부한다(`invalid_position` ·
 * 남의 개인 탭을 주어도 같은 답이라 있는지 알 수 없다). 개인 탭은 내 것만 움직이므로 구조 권한 · 잠금을 묻지 않는다.
 * 답은 옮긴 뒤의 **그 무리**의 탭 순서(id 들)다.
 */
export async function moveView(
  ctx: SessionContext,
  viewId: string,
  before: string | null,
): Promise<ViewResult<readonly string[]>> {
  return withCommandTransaction(async (tx) => {
    const gate = await openView(tx, ctx, viewId, 'edit_structure')
    if (isFailure(gate)) return gate
    if (gate.ownerKind !== 'database_view') return fail('not_found') // 위젯은 탭이 아니다

    // 그 데이터베이스의 탭 바꾸기를 한 줄로 세운다 — 잠근 **다음 문장**의 스냅샷이 앞선 옮기기를 모두 본다(READ COMMITTED 는 문장마다 새
    // 스냅샷). 뷰 행을 `FOR UPDATE` 로 잠그는 것으로는 모자랐다 — 기다린 뒤 값은 새것이 오지만 정렬은 옛 값으로 이미 끝나, 여럿이 같은
    // 이웃을 보고 같은 키를 냈다(탭 여덟을 한꺼번에 옮긴 검사 · HANDOFF §3.3)
    const owner = gate.personal ? ctx.userId : null
    if (owner === null) await lockTabs(tx, gate.databaseId)
    else await lockPersonalTabs(tx, gate.databaseId, owner)
    // 자기 자신을 `before` 로 주면 아래의 이웃(자기를 뺀 탭)에서 찾지 못해 거부된다
    const tabs = await tx.query<{ id: string; order_idx: string }>(
      `SELECT id, order_idx FROM view
        WHERE database_id = $1 AND owner_kind = 'database_view' AND owner_user_id IS NOT DISTINCT FROM $2::uuid
        ORDER BY order_idx, id`,
      [gate.databaseId, owner],
    )
    const others = tabs.filter((t) => t.id !== viewId)
    const at = before === null ? others.length : others.findIndex((t) => t.id === before)
    if (at < 0) return fail('invalid_position')

    // 이미 그 자리 — 옮긴 뒤의 차례가 지금과 같다
    const order = [...others.slice(0, at).map((t) => t.id), viewId, ...others.slice(at).map((t) => t.id)]
    if (order.every((id, i) => tabs[i]?.id === id)) return { ok: true, value: order } as const

    const prev = others[at - 1]?.order_idx ?? null
    const next = others[at]?.order_idx ?? null
    // 같은 키가 둘이면(옛 자료 · 동시 쓰기의 흔적) 그 사이에 낼 수 없다 — 뒤의 키를 기준으로만 낸다
    const key = prev !== null && next !== null && prev >= next ? orderKeyBetween(prev, null) : orderKeyBetween(prev, next)
    await tx.query(`UPDATE view SET order_idx = $2, updated_at = now() WHERE id = $1`, [viewId, key])
    return { ok: true, value: order } as const
  })
}
