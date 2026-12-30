/**
 * 데이터베이스 복제 — 내용 없이(스키마 · 뷰) (29번 트랙 D-1 · 노션의 "Duplicate without content")
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 D-1]
 *
 * 원본의 **모양**을 새 id 로 다시 만든다 — 데이터베이스 · 소유한 소스 · 속성 · 상태 그룹 · 옵션 · 속성 의존 · 뷰 · 뷰의 열 · 폼(닫힌 채) · 행 페이지
 * 레이아웃(탭 · 모듈) · 행 규칙 · 버튼의 자동화(웹훅 액션은 빼고) · 붙인 소스의 부착. 행 · 행의 본문 · 템플릿은 D-2 · D-3 의 몫이다.
 *
 *   - **한 트랜잭션** — 반쯤 복제하고 멈추지 않는다.
 *   - **행을 JSON 으로 읽어 id 만 바꿔 그대로 넣는다**(`jsonb_populate_recordset`) — 표에 칸이 늘어도 사본이 조용히 빠뜨리지 않는다. 바꾸는
 *     것은 지도(옛 id → 새 id)로 훑어서다(`duplicate-database-remap.ts`) — 그 글자를 담은 모든 칸(키 · 설정 JSON · 수식 토큰)이 함께 바뀐다.
 *   - **바깥은 그대로** — 지도에 없는 id(다른 데이터베이스의 속성 · 소스)는 원본과 같은 바깥을 가리킨다. 바깥 표를 가리키는 양방향 relation 은
 *     한쪽으로 바꾼다(짝은 그 표의 것이다 · 남의 표에 짝을 만들지 않는다).
 *   - **자리** — 원본과 같은 자리(페이지 복제와 같다): 인라인이면 원본 참조 바로 뒤 · 최상위면 같은 부모(워크스페이스 · teamspace · 내 개인)의 끝.
 *   - **권한** — 원본을 볼 수 있어야 하고(`view` — 구조를 읽는다) 그 자리에 만들 수 있어야 한다(인라인 — 부모 페이지에 만들기 · teamspace —
 *     그 teamspace 에 만들기). 아니면 없는 것과 같은 답.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, type Tx } from '../db/tx.ts'
import { emitDataSourceEventIn, emitNodeEventIn } from '../api/webhook-emit.ts'
import { asBlockId, isUuid } from '../ids.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps, teamspaceCaps } from '../permissions/effective.ts'
import { enterPrivateRoot, inheritFromWorkspace } from '../permissions/acl.ts'
import { lockParentPage, nextSiblingKey, PageError, readTitle } from '../block/page.ts'
import { openPageBody, ownerPageOf } from '../block/body-write.ts'
import { insertPageRefAfter } from '../block/page-refs.ts'
import { duplicateTitle } from '../block/duplicate-remap.ts'
import { DuplicateError, duplicateSubtree, type SubtreeRow } from '../block/duplicate.ts'
import { readPageIcon } from '../block/page-icon.ts'
import { addFormatFileReferences, addIconFileReference } from '../file/icon-reference.ts'
import { indexPageTitle } from '../search/index-page.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { newPropertyId } from './property.ts'
import { remapIds, remapRelationConfig, type IdMap } from './duplicate-database-remap.ts'
import { sharedViewSql } from './view-owner.ts'
import { syncAutofillTrigger } from '../ai/autofill-route.ts'
import { readStoredAutofillSchedule, type AutofillSchedule } from '../ai/autofill-schedule.ts'

export type DuplicateDatabaseFailure = 'not_found' | 'too_deep' | 'too_large'

/** 내용과 함께 복제할 수 있는 행 수 — v1 은 동기 복제다(페이지 복제와 같은 까닭 · 08 *"동기 복제 + 상한 · 초과 시 비동기 큐"* — 큐는 아직 없다). */
export const MAX_DUPLICATE_DATABASE_ROWS = 1000

export type DuplicateDatabaseResult =
  | {
      readonly ok: true
      readonly value: {
        readonly id: string
        readonly name: string
        /** 사본이 처음 여는 뷰(탭 순서의 첫째). */
        readonly defaultViewId: string | null
        /** 바깥 표를 가리켜 한쪽으로 바꾼 relation 수 — 화면이 "일부 관계는 한쪽으로 복제했습니다" 를 말할 수 있게. */
        readonly oneWayRelations: number
        /** 함께 복제한 행 수(내용 없이면 0 · 템플릿은 세지 않는다). */
        readonly rows: number
        /** 볼 수 없어서 복제하지 않은 하위 페이지 수(행 · 템플릿의 본문 안 — 페이지 복제와 같은 규칙). */
        readonly skippedPages: number
      }
    }
  | { readonly ok: false; readonly reason: DuplicateDatabaseFailure }

type Row = Record<string, unknown>

/**
 * 데이터베이스를 복제한다 — 내용 없이(정본 [보강 D-1]) · 내용과 함께(`content` — 행 · 칸 · relation 엣지 · 수동 순서 · 고유 ID 번호 ·
 * [보강 D-2]). 행의 본문 · 템플릿은 D-3 이 더한다.
 */
export async function duplicateDatabase(
  ctx: SessionContext,
  databaseId: string,
  options: { readonly content: boolean },
): Promise<DuplicateDatabaseResult> {
  if (!isUuid(databaseId)) return { ok: false, reason: 'not_found' }
  try {
    return await duplicateIn(ctx, databaseId, options)
  } catch (e) {
    // 행 · 템플릿의 본문 복제(엔진)가 크기 · 깊이로 거부하면 — 던진 것이라 트랜잭션은 이미 되돌아갔다
    if (e instanceof DuplicateError && (e.code === 'too_large' || e.code === 'too_deep')) return { ok: false, reason: e.code }
    throw e
  }
}

async function duplicateIn(ctx: SessionContext, databaseId: string, options: { readonly content: boolean }): Promise<DuplicateDatabaseResult> {
  return withCommandTransaction((tx) => duplicateCore(tx, ctx, databaseId, options, { kind: 'same' }))
}

/** 사본이 놓일 자리 — 원본과 같은 자리(화면의 복제) · 사본 페이지 밑(페이지 복제가 그 안의 인라인 데이터베이스를 함께 — 30번 트랙 E-1). */
type DuplicatePlacement = { readonly kind: 'same' } | { readonly kind: 'under'; readonly parentPageId: string }

/**
 * 페이지 복제(엔진)가 서브트리 안의 인라인 데이터베이스를 사본 페이지 밑에 복제한다(정본 [보강 D-1] ⑩ · 30번 트랙 E-1) — 같은 트랜잭션에서 ·
 * 내용과 함께 · 이름은 원본 그대로(하위 페이지처럼 꼬리표 없음) · 본문은 바꾸지 않는다(엔진이 사본 페이지의 본문을 쓸 때 참조가 사본을 가리킨다).
 * 볼 수 없으면 `not_found`(엔진이 빼고 센다) · 행이 상한을 넘으면 던진다(페이지 복제 전체가 되돌아간다 — 반쯤 복제하지 않는다).
 */
export async function duplicateDatabaseUnder(tx: Tx, ctx: SessionContext, databaseId: string, parentPageId: string): Promise<DuplicateDatabaseResult> {
  const copied = await duplicateCore(tx, ctx, databaseId, { content: true }, { kind: 'under', parentPageId })
  if (!copied.ok && copied.reason === 'too_large') throw new DuplicateError('too_large', '인라인 데이터베이스의 행이 너무 많아 한 번에 복제할 수 없습니다.')
  return copied
}

async function duplicateCore(
  tx: Tx,
  ctx: SessionContext,
  databaseId: string,
  options: { readonly content: boolean },
  placement: DuplicatePlacement,
): Promise<DuplicateDatabaseResult> {
  {
    const source = await tx.queryMaybe<{
      id: string
      parent_type: string
      parent_id: string
      owner_user_id: string | null
      properties: { title?: unknown } | null
    }>(
      `SELECT id, parent_type, parent_id, owner_user_id, properties FROM block
        WHERE id = $1 AND workspace_id = $2 AND type = 'database' AND lifecycle = 'live'`,
      [databaseId, ctx.workspaceId],
    )
    // 구조를 읽는다 — "만들기만" 으로는 복제하지 않는다(모든 행 · 속성을 볼 수 있어야 한다)
    if (source === null || !can(await effectiveCaps(tx, ctx, databaseId), 'view')) return { ok: false, reason: 'not_found' } as const
    // 행 수의 상한 — **아무것도 쓰기 전에** 본다(반쯤 복제하고 멈추지 않는다)
    if (options.content) {
      const counted = await tx.queryOne<{ n: string }>(
        `SELECT count(*) AS n FROM block b JOIN page p ON p.id = b.id JOIN data_source ds ON ds.id = b.parent_id
          WHERE ds.owner_database_id = $1 AND ds.lifecycle = 'live' AND b.parent_type = 'data_source' AND b.lifecycle = 'live' AND NOT p.is_template`,
        [databaseId],
      )
      if (Number(counted.n) > MAX_DUPLICATE_DATABASE_ROWS) return { ok: false, reason: 'too_large' } as const
    }
    // 원본과 같은 자리면 "… (1)" · 사본 페이지 밑이면 원본 이름 그대로(하위 페이지와 같다)
    const title = placement.kind === 'under' ? [...readTitle(source.properties)] : duplicateTitle(readTitle(source.properties))
    const name = toPlainText(title)
    const id = randomUUID()

    // ── 자리 · 블록 ──
    let inlineBody: Awaited<ReturnType<typeof openPageBody>> | null = null
    if (placement.kind === 'under') {
      // 사본 페이지 밑 — 그 페이지는 이 트랜잭션에서 방금 만들었다(복제한 사람이 만들 수 있는 자리) · 참조는 엔진이 사본 페이지의 본문을 쓸 때 들어간다
      const parent = await tx.queryOne<{ ancestor_path: string[]; perm_scope_id: string }>(
        `SELECT ancestor_path, perm_scope_id FROM block WHERE id = $1`, [placement.parentPageId])
      await insertBlock(tx, ctx, { id, title, parentType: 'block', parentId: placement.parentPageId, orderKey: await nextSiblingKey(tx, placement.parentPageId),
        ancestorPath: [...parent.ancestor_path, placement.parentPageId], permScopeId: parent.perm_scope_id, ownerUserId: null })
    } else if (source.parent_type === 'block') {
      const host = await ownerPageOf(tx, ctx, source.parent_id)
      if (host === null) return { ok: false, reason: 'not_found' } as const
      let placement: Awaited<ReturnType<typeof lockParentPage>>
      try {
        placement = await lockParentPage(tx, ctx, asBlockId(host))
      } catch (e) {
        if (e instanceof PageError) return { ok: false, reason: e.code === 'too_deep' ? 'too_deep' : 'not_found' } as const
        throw e
      }
      // 하위 페이지 · 인라인 데이터베이스와 같다 — 행을 넣기 **전에** 부모 본문을 연다
      inlineBody = await openPageBody(tx, ctx, placement.parentId)
      await insertBlock(tx, ctx, { id, title, parentType: 'block', parentId: placement.parentId, orderKey: await nextSiblingKey(tx, placement.parentId),
        ancestorPath: placement.ancestorPath, permScopeId: placement.permScopeId, ownerUserId: null })
    } else {
      const teamspaceId = source.parent_type === 'teamspace' ? source.parent_id : null
      // 개인 최상위의 사본은 **복제한 사람의** 개인 최상위다(페이지 복제와 같다 — 7c-7)
      const privateTop = source.parent_type === 'workspace' && source.owner_user_id !== null
      if (teamspaceId !== null) {
        const teamspace = await tx.queryMaybe<{ id: string }>(
          `SELECT id FROM teamspace WHERE id = $1 AND workspace_id = $2 AND archived_at IS NULL FOR UPDATE`,
          [teamspaceId, ctx.workspaceId],
        )
        if (teamspace === null || !can(await teamspaceCaps(tx, ctx, teamspace.id), 'create_child')) return { ok: false, reason: 'not_found' } as const
      }
      if (privateTop && ctx.role === 'guest') return { ok: false, reason: 'not_found' } as const
      const parentId = teamspaceId ?? ctx.workspaceId
      await insertBlock(tx, ctx, { id, title, parentType: teamspaceId === null ? 'workspace' : 'teamspace', parentId, orderKey: await nextSiblingKey(tx, parentId),
        ancestorPath: [], permScopeId: teamspaceId ?? id, ownerUserId: privateTop ? ctx.userId : null })
      if (privateTop) await enterPrivateRoot(tx, ctx, id)
      else if (teamspaceId === null) await inheritFromWorkspace(tx, ctx, id)
    }
    await indexPageTitle(tx, id, name)

    // ── 원본의 모양을 읽는다 ──
    const database = await readOne(tx, `SELECT to_jsonb(d) AS row FROM database d WHERE d.id = $1`, [databaseId])
    const sources = await readRows(tx,
      `SELECT to_jsonb(ds) AS row FROM data_source ds
         JOIN database_data_source dds ON dds.data_source_id = ds.id AND dds.database_id = $1
        WHERE ds.owner_database_id = $1 AND ds.lifecycle = 'live' ORDER BY dds.order_idx, ds.id`, [databaseId])
    const sourceIds = sources.map((s) => String(s.id))
    const attachments = await readRows(tx,
      `SELECT to_jsonb(dds) AS row FROM database_data_source dds JOIN data_source ds ON ds.id = dds.data_source_id
        WHERE dds.database_id = $1 AND (ds.owner_database_id <> $1 OR ds.id = ANY($2::uuid[])) ORDER BY dds.order_idx`, [databaseId, sourceIds])
    const properties = await readRows(tx,
      `SELECT to_jsonb(p) AS row FROM property p WHERE p.data_source_id = ANY($1::uuid[]) AND p.deleted_at IS NULL ORDER BY p.order_idx, p.id`, [sourceIds])
    const propertyIds = properties.map((p) => String(p.id))
    const statusGroups = await readRows(tx, `SELECT to_jsonb(g) AS row FROM status_group g WHERE g.property_id = ANY($1::text[])`, [propertyIds])
    const selectOptions = await readRows(tx, `SELECT to_jsonb(o) AS row FROM select_option o WHERE o.property_id = ANY($1::text[]) ORDER BY o.order_idx, o.id`, [propertyIds])
    const dependencies = await readRows(tx,
      `SELECT to_jsonb(d) AS row FROM property_dependency d WHERE d.dependent_property_id = ANY($1::text[])`, [propertyIds])
    // 뷰 — 데이터베이스의 탭(살아 있는 소유 소스 · 붙인 소스의 것) · 행 페이지 레이아웃의 탭이 쓰는 뷰. 개인 뷰(OV-1)는 싣지 않는다 — 내 것도 ·
    // 남의 것도(아래에서 주인을 비우므로 남의 개인 뷰가 사본의 공유 탭이 된다)
    const linkedIds = attachments.map((a) => String(a.data_source_id)).filter((ds) => !sourceIds.includes(ds))
    const views = await readRows(tx,
      `SELECT to_jsonb(v) AS row FROM view v
        WHERE ((v.database_id = $1 AND v.owner_kind IN ('database_view', 'dashboard_widget') AND v.data_source_id = ANY($2::uuid[]) AND ${sharedViewSql('v')})
            -- 관련 탭(LT-1)의 뷰는 대상 표 T 를 본다 — 레이아웃의 소스가 아니다. 탭이 가리키는 뷰로 고른다
            OR v.id IN (SELECT t.view_id FROM layout_tab t WHERE t.data_source_id = ANY($3::uuid[]) AND t.view_id IS NOT NULL))
        ORDER BY v.order_idx, v.id`, [databaseId, [...sourceIds, ...linkedIds], sourceIds])
    const viewIds = views.map((v) => String(v.id))
    const viewProperties = await readRows(tx, `SELECT to_jsonb(vp) AS row FROM view_property vp WHERE vp.view_id = ANY($1::uuid[])`, [viewIds])
    const forms = await readRows(tx, `SELECT to_jsonb(f) AS row FROM form_view f WHERE f.view_id = ANY($1::uuid[])`, [viewIds])
    const questions = await readRows(tx, `SELECT to_jsonb(q) AS row FROM form_question q WHERE q.view_id = ANY($1::uuid[])`, [viewIds])
    const layouts = await readRows(tx, `SELECT to_jsonb(l) AS row FROM page_layout l WHERE l.data_source_id = ANY($1::uuid[])`, [sourceIds])
    const tabs = await readRows(tx, `SELECT to_jsonb(t) AS row FROM layout_tab t WHERE t.data_source_id = ANY($1::uuid[]) ORDER BY t.order_idx, t.id`, [sourceIds])
    const modules = await readRows(tx, `SELECT to_jsonb(m) AS row FROM layout_module m WHERE m.data_source_id = ANY($1::uuid[]) ORDER BY m.order_idx, m.id`, [sourceIds])
    const rules = await readRows(tx, `SELECT to_jsonb(r) AS row FROM page_access_rule r WHERE r.data_source_id = ANY($1::uuid[])`, [sourceIds])
    const buttons = await readRows(tx,
      `SELECT to_jsonb(a) AS row FROM automation a WHERE a.kind = 'button_property' AND a.host_property_id = ANY($1::text[])`, [propertyIds])
    const actions = await readRows(tx,
      `SELECT to_jsonb(x) AS row FROM automation_action x WHERE x.automation_id = ANY($1::uuid[]) AND x.type <> 'send_webhook'`,
      [buttons.map((b) => String(b.id))])

    // ── 지도 — 옛 id → 새 id ──
    const ids = new Map<string, string>([[databaseId, id]])
    for (const s of sources) ids.set(String(s.id), randomUUID())
    for (const p of properties) ids.set(String(p.id), newPropertyId())
    for (const rows of [statusGroups, selectOptions, views, tabs, modules, rules, buttons, actions]) for (const r of rows) ids.set(String(r.id ?? r.view_id), randomUUID())
    const now = new Date().toISOString()
    const fresh = (row: Row, extra: Row = {}): Row => ({ ...remapIds(row, ids), ...stamped(row, now), ...extra })

    // ── 쓴다 — 가리키는 쪽이 가리켜지는 쪽 뒤에 ──
    // 모양(TI-1 — 펼친 표 · 링크 한 줄)은 원본의 것을 물려받는다. 사본이 최상위에 서면 본문에 설 자리가 없으므로 false(`is_inline` 은 본문 안의 모양이다)
    const landsInPage = placement.kind === 'under' || source.parent_type === 'block'
    // 설명(DD-1)은 글 그대로 — id 지도를 지나지 않는다
    await insertRows(tx, 'database', [fresh(database, { title_rich: title, description: database.description, is_inline: landsInPage && database.is_inline === true })])
    await addIconFileReference(tx, ctx, readPageIcon(database.icon ?? null))
    // 소스 — 새 번호는 0부터(행이 없다) · 휴지통 칸은 비운다(살아 있는 것만 읽었다)
    await insertRows(tx, 'data_source', sources.map((s) => fresh(s, { unique_id_counter: 0, change_seq: 0 })))
    await insertRows(tx, 'database_data_source', attachments.map((a) => remapIds(a, ids)))
    let oneWay = 0
    // AI 자동 채우기의 설정 — 켠 사람을 복제한 사람으로 갈아 적는다(정본 [보강 AF-0] ③ · [AF-2] — 자동 실행은 사본을 만든 사람으로 돈다)
    // 에이전트(AF-4)의 대상 · 원본 칸은 지도가 사본의 속성으로 옮긴다 · 예약이면 사본의 일을 다음 예약 시각에 넣는다
    const autoTriggers: { readonly propertyId: string; readonly trigger: string; readonly schedule: AutofillSchedule | null }[] = []
    await insertRows(tx, 'property', properties.map((p) => {
      const config = typeof p.config === 'object' && p.config !== null ? (p.config as Row) : null
      const autofill = config !== null && typeof config.ai_autofill === 'object' && config.ai_autofill !== null ? (config.ai_autofill as Row) : null
      if (config !== null && autofill !== null) {
        const copied = ids.get(String(p.id))
        if (copied !== undefined && (autofill.trigger === 'create' || autofill.trigger === 'edit' || autofill.trigger === 'schedule')) {
          autoTriggers.push({ propertyId: copied, trigger: autofill.trigger, schedule: readStoredAutofillSchedule(autofill.schedule) })
        }
        // 지도로 바꾼 뒤에(번역의 원본 칸도 사본의 속성을 가리키게) 켠 사람 · 시각만 갈아 적는다
        const remapped = remapIds(config, ids)
        return fresh(p, { config: { ...remapped, ai_autofill: { ...(remapped.ai_autofill as Row), set_by: ctx.userId, set_at: now } } })
      }
      if (p.type !== 'relation' || config === null) return fresh(p)
      const relation = remapRelationConfig(config, ids)
      if ('synced_property_id' in config && !('synced_property_id' in relation)) oneWay += 1
      return fresh(p, { config: relation })
    }))
    for (const t of autoTriggers) {
      await syncAutofillTrigger(tx, { workspaceId: ctx.workspaceId, propertyId: t.propertyId, userId: ctx.userId, trigger: t.trigger, schedule: t.schedule })
    }
    await insertRows(tx, 'status_group', statusGroups.map((g) => remapIds(g, ids)))
    await insertRows(tx, 'select_option', selectOptions.map((o) => remapIds(o, ids)))
    await insertRows(tx, 'property_dependency', dependencies.map((d) => remapIds(d, ids)))
    // 뷰 — 템플릿은 아직 없다(행이 없다 — D-3). 대시보드(DB-1)의 `dashboard_layout` 은 `fresh` 의 지도가 칸의 view_id 를 새 위젯 id 로 옮긴다(⑥).
    // 위젯은 대시보드를 가리키므로(0143 의 CHECK · 트리거) 대시보드를 먼저 넣고 위젯을 따로 넣는다 — 위젯의 `dashboard_view_id` 도 지도가 옮긴다.
    const stripped = { default_template_page_id: null, owner_user_id: null }
    await insertRows(tx, 'view', views.filter((v) => v.owner_kind !== 'dashboard_widget').map((v) => fresh(v, stripped)))
    await insertRows(tx, 'view', views.filter((v) => v.owner_kind === 'dashboard_widget').map((v) => fresh(v, stripped)))
    await insertRows(tx, 'view_property', viewProperties.map((vp) => remapIds(vp, ids)))
    // 폼 — 닫힌 채(공개 주소는 사본의 것이 아니다 — 토큰은 하나다)
    await insertRows(tx, 'form_view', forms.map((f) => fresh(f, { access: 'closed', token: null, updated_by: ctx.userId })))
    await insertRows(tx, 'form_question', questions.map((q) => remapIds(q, ids)))
    await insertRows(tx, 'page_layout', layouts.map((l) => fresh(l, { updated_by: ctx.userId })))
    await insertRows(tx, 'layout_tab', tabs.map((t) => remapIds(t, ids)))
    // 모듈 — 부모 모듈이 먼저(자기 참조). 부모를 비워 두고 나중에 잇지 않는다 — 숨김 · 고정 행은 부모 없이는 자리 CHECK 를 지나지 못한다
    let waiting = modules
    const inserted = new Set<string>()
    while (waiting.length > 0) {
      const ready = waiting.filter((m) => m.parent_module_id == null || inserted.has(String(m.parent_module_id)))
      if (ready.length === 0) throw new Error('layout_module: 부모가 없는 모듈이 있다')
      await insertRows(tx, 'layout_module', ready.map((m) => ({
        ...remapIds(m, ids),
        parent_module_id: m.parent_module_id == null ? null : ids.get(String(m.parent_module_id)),
      })))
      for (const m of ready) inserted.add(String(m.id))
      waiting = waiting.filter((m) => !inserted.has(String(m.id)))
    }
    await insertRows(tx, 'page_access_rule', rules.map((r) => remapIds(r, ids)))
    // 행 · 템플릿 — 템플릿은 내용 없이도 함께(데이터베이스의 설정이다 · 뷰의 기본 템플릿이 가리킨다) · 행은 내용과 함께일 때만
    const copiedRows = await copyRows(tx, ctx, { databaseId, copyId: id, sources, properties, viewIds, ids, now, withRows: options.content })
    // 버튼은 행 뒤에 — 그래야 함께 복제된 행을 여는 버튼(BO-1)이 사본의 행을 가리킨다(`copyRows` 가 행의 id 를 지도에 넣는다)
    await insertRows(tx, 'automation', buttons.map((b) => fresh(b, { created_by: ctx.userId })))
    await insertRows(tx, 'automation_action', actions.map((x) => remapIds(x, ids)))
    for (const v of views) {
      const template = v.default_template_page_id == null ? undefined : ids.get(String(v.default_template_page_id))
      if (template !== undefined) await tx.query(`UPDATE view SET default_template_page_id = $2 WHERE id = $1`, [ids.get(String(v.id)), template])
    }

    if (inlineBody !== null) {
      inlineBody.change(insertPageRefAfter(id, null, databaseId, 'database'))
      const result = await inlineBody.finish()
      if (!result.ok && result.reason === 'page_ref_too_deep') return { ok: false, reason: 'too_deep' } as const
      if (!result.ok) throw new Error(`본문 투영이 데이터베이스 복제를 거부했다(${result.reason}): ${databaseId}`)
    }
    // 웹훅 — 사본 데이터베이스와 그 소스가 생겼다(API-9 · 복사한 행은 따로 내지 않는다 — 정본 ⑬)
    await emitNodeEventIn(tx, ctx, 'created', id, 'database')
    for (const s of sources) {
      const copied = ids.get(String(s.id))
      if (copied !== undefined) await emitDataSourceEventIn(tx, ctx, 'created', copied)
    }

    const first = views.find((v) => v.owner_kind === 'database_view')
    return {
      ok: true,
      value: {
        id,
        name,
        defaultViewId: first === undefined ? null : (ids.get(String(first.id)) ?? null),
        oneWayRelations: oneWay,
        rows: copiedRows.rows,
        skippedPages: copiedRows.skippedPages,
      },
    } as const
  }
}

/**
 * 행을 복제한다(정본 [보강 D-2]) — 살아 있고 템플릿이 아닌 행을 새 id 로. 지도에 행 id 를 더해 칸 · 엣지 · 순서가 사본의 행을 가리키게 한다.
 *
 *   - **블록** — 사본 소스 밑 · 순서 키 그대로 · 경로와 권한 스코프는 사본 데이터베이스의 것(행에 따로 준 부여는 따라가지 않는다 — 스코프를
 *     행 자신으로 두면 ACL 이 없는 루트가 되어 아무도 못 본다) · 신고 처리 상태는 새 행의 기본값(사본은 신고된 적이 없다) · 만든 사람은 복제한 사람.
 *   - **칸**(EAV) — 값 안의 옵션 id 도 지도로. 캐시는 넣는 순간 트리거가 다시 쓴다(`tg_page_cache_rebuild`).
 *   - **엣지** — 이쪽 속성의 것만(바깥 표의 짝 속성 엣지는 그 표의 것이다). 같은 표 안이면 두 방향 다(짝 트리거가 거울상을 본다) · 대상 행이
 *     복제되지 않았으면(템플릿 · 휴지통) 뺀다. 바깥이면 대상은 그대로(한쪽 relation).
 *   - **수동 순서** · **고유 ID 번호**(행의 번호와 소스의 다음 번호) 그대로.
 */
async function copyRows(
  tx: Tx,
  ctx: SessionContext,
  input: {
    readonly databaseId: string
    readonly copyId: string
    readonly sources: readonly Row[]
    readonly properties: readonly Row[]
    readonly viewIds: readonly string[]
    readonly ids: Map<string, string>
    readonly now: string
    /** 템플릿이 아닌 행까지(내용과 함께). 아니면 템플릿만. */
    readonly withRows: boolean
  },
): Promise<{ readonly rows: number; readonly skippedPages: number }> {
  const { ids, now } = input
  const sourceIds = input.sources.map((s) => String(s.id))
  const propertyIds = input.properties.map((p) => String(p.id))
  const blocks = await readRows(tx,
    `SELECT to_jsonb(b) AS row FROM block b JOIN page p ON p.id = b.id
      WHERE b.parent_type = 'data_source' AND b.parent_id = ANY($1::uuid[]) AND b.type = 'page' AND b.lifecycle = 'live' AND (p.is_template OR $2)
      ORDER BY b.order_key, b.id`, [sourceIds, input.withRows])
  if (blocks.length === 0) return { rows: 0, skippedPages: 0 }
  const rowIds = blocks.map((b) => String(b.id))
  for (const rowId of rowIds) ids.set(rowId, randomUUID())
  const pages = await readRows(tx, `SELECT to_jsonb(p) AS row FROM page p WHERE p.id = ANY($1::uuid[])`, [rowIds])
  const templateIds = new Set(pages.filter((p) => p.is_template === true).map((p) => String(p.id)))
  const cells = await readRows(tx,
    `SELECT to_jsonb(v) AS row FROM page_property_value v JOIN property pr ON pr.id = v.property_id
      WHERE v.page_id = ANY($1::uuid[]) AND v.property_id = ANY($2::text[])
        AND pr.type <> 'verification'`, [rowIds, propertyIds]) // 검증 칸은 옮기지 않는다 — 그 페이지를 본 사람이 한 확인이다(VF-1 ⑨)
  const edges = await readRows(tx,
    `SELECT to_jsonb(e) AS row FROM relation_edge e WHERE e.property_id = ANY($1::text[]) AND e.from_page_id = ANY($2::uuid[])`, [propertyIds, rowIds])
  const positions = await readRows(tx,
    `SELECT to_jsonb(r) AS row FROM row_position r WHERE r.view_id = ANY($1::uuid[]) AND r.row_id = ANY($2::uuid[])`, [input.viewIds, rowIds])
  // 본문이 있는 행 · 템플릿 — 문서 기록이 있는 것(본문의 정본은 Y.Doc 이다 · X-1). 그 본문 · 하위 페이지는 페이지 복제 엔진이 옮긴다
  const withBody = new Set((await tx.query<{ page_id: string }>(
    `SELECT page_id FROM doc_snapshot WHERE page_id = ANY($1::uuid[])
     UNION SELECT DISTINCT page_id FROM doc_update WHERE page_id = ANY($1::uuid[])`, [rowIds])).map((r) => r.page_id))
  const place = await tx.queryOne<{ perm_scope_id: string; ancestor_path: string[] }>(
    `SELECT perm_scope_id, ancestor_path FROM block WHERE id = $1`, [input.copyId])
  // 같은 표 안을 가리키는 relation 속성 — 그 엣지는 대상 행도 복제됐을 때만
  const internal = new Set(input.properties
    .filter((p) => p.type === 'relation' && typeof p.config === 'object' && p.config !== null
      && sourceIds.includes(String((p.config as Row).target_data_source_id)))
    .map((p) => String(p.id)))

  await insertRows(tx, 'block', blocks.map((b) => ({
    ...remapIds(b, ids),
    ancestor_path: [...place.ancestor_path, input.copyId],
    perm_scope_id: place.perm_scope_id,
    owner_user_id: null,
    moderation_state: 'none',
    public_exposure: false,
    created_by: ctx.userId,
    created_at: now,
    last_edited_by: ctx.userId,
    last_edited_at: now,
    version: 0,
  })))
  for (const b of blocks) {
    // 아이콘 · 커버 파일의 참조(PC-2) — 본문을 엔진이 옮기는 행은 엔진이 올린다(두 번 세지 않는다)
    if (!withBody.has(String(b.id))) await addFormatFileReferences(tx, ctx, b.format)
    await indexPageTitle(tx, String(ids.get(String(b.id))), toPlainText(readTitle(b.properties as { title?: unknown } | null)))
  }
  await insertRows(tx, 'page', pages.map((p) => remapIds(p, ids)))
  await insertRows(tx, 'page_property_value', cells.map((c) => ({ ...remapIds(c, ids), updated_at: now })))
  await insertRows(tx, 'relation_edge', edges
    .filter((e) => !internal.has(String(e.property_id)) || ids.has(String(e.to_page_id)))
    .map((e) => remapIds(e, ids)))
  await insertRows(tx, 'row_position', positions.map((r) => remapIds(r, ids)))
  // 고유 ID 의 다음 번호 — 행의 번호를 그대로 가져왔으니 소스의 번호도 원본의 것
  if (input.withRows) {
    for (const s of input.sources) {
      await tx.query(`UPDATE data_source SET unique_id_counter = $2 WHERE id = $1`, [ids.get(String(s.id)), Number(s.unique_id_counter ?? 0)])
    }
  }

  // 본문 · 하위 페이지 — 페이지 복제 엔진(`duplicateSubtree`). 뿌리(행)는 이미 넣었으니 그 id 를 돌려줄 뿐이다 · 제목은 원본 그대로(꼬리표 없음 ·
  // 템플릿으로 행을 만드는 길과 같다). 엔진이 그 행의 본문을 다시 매겨 쓰고(하위 페이지 참조 · 안쪽 멘션은 사본을) 하위 페이지를 그 밑에 만든다.
  // id 순으로 — 잠금의 한 방향.
  let skippedPages = 0
  for (const b of [...blocks].filter((x) => withBody.has(String(x.id))).sort((x, y) => (String(x.id) < String(y.id) ? -1 : 1))) {
    const source: SubtreeRow = {
      id: String(b.id),
      parent_id: String(b.parent_id),
      ancestor_path: b.ancestor_path as string[],
      properties: b.properties as SubtreeRow['properties'],
      format: b.format as SubtreeRow['format'],
    }
    const copyId = String(ids.get(source.id))
    const copied = await duplicateSubtree(tx, ctx, source, {
      depth: place.ancestor_path.length + 1,
      title: readTitle(source.properties),
      create: async () => copyId,
    })
    skippedPages += copied.skipped
  }
  return { rows: blocks.filter((b) => !templateIds.has(String(b.id))).length, skippedPages }
}

async function insertBlock(
  tx: Tx,
  ctx: SessionContext,
  input: {
    readonly id: string
    readonly title: readonly RichTextRun[]
    readonly parentType: 'block' | 'workspace' | 'teamspace'
    readonly parentId: string
    readonly orderKey: string
    readonly ancestorPath: readonly string[]
    readonly permScopeId: string
    readonly ownerUserId: string | null
  },
): Promise<void> {
  await tx.query(
    `INSERT INTO block (
       id, workspace_id, type, parent_type, parent_id, order_key, ancestor_path, perm_scope_id, owner_user_id,
       properties, format, created_by, created_at, last_edited_by, last_edited_at
     ) VALUES ($1, $2, 'database', $3, $4, $5, $6, $7, $8, $9::jsonb, '{}'::jsonb, $10, now(), $10, now())`,
    [input.id, ctx.workspaceId, input.parentType, input.parentId, input.orderKey, input.ancestorPath, input.permScopeId, input.ownerUserId,
      JSON.stringify({ title: input.title }), ctx.userId],
  )
}

async function readRows(tx: Tx, sql: string, params: readonly unknown[]): Promise<Row[]> {
  return (await tx.query<{ row: Row }>(sql, params)).map((r) => r.row)
}

async function readOne(tx: Tx, sql: string, params: readonly unknown[]): Promise<Row> {
  const rows = await readRows(tx, sql, params)
  if (rows[0] === undefined) throw new Error(`복제할 원본의 행이 없다: ${sql}`)
  return rows[0]
}

/** 행을 그대로 넣는다 — 칸 이름 · 순서는 표의 것(`jsonb_populate_recordset`). */
async function insertRows(tx: Tx, table: string, rows: readonly Row[]): Promise<void> {
  if (rows.length === 0) return
  await tx.query(`INSERT INTO ${table} SELECT * FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)`, [JSON.stringify(rows)])
}

/** 만든 · 고친 시각 칸이 있으면 지금으로. */
function stamped(row: Row, now: string): Row {
  const out: Row = {}
  for (const key of ['created_at', 'updated_at']) if (key in row) out[key] = now
  return out
}

/** 지도 타입을 바깥에서 쓰지 않는다 — 검사용으로만 내보낸다. */
export type { IdMap }
