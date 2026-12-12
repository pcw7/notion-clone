/**
 * DB automation 의 일 받기 — 쓰기와 같은 트랜잭션에서 (자동화 5b-2 · F-08-09)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] DB automation — 받기 · 실행 ⓐ ⓑ ⓒ · 마이그레이션 0080
 *
 * 행 쓰기(`row.ts`)가 부른다 — 이 파일은 무거운 모듈을 부르지 않는다(행 · 템플릿 모듈과 순환한다).
 *
 *   - `routeRowAdded` — 행이 생겼다. 그 표의 켜진 DB automation 중 `page_added` 를 보는 것마다 묶음에 쌓는다.
 *   - `routeCellsEdited` — 셀이 바뀐다(**쓰기 전에** 부른다). 그 속성을 보는 automation 마다 묶음에 쌓고 **창 전 값**을 붙든다 — 창 안의
 *     다음 일은 그것을 덮지 않는다(가장 이른 값이 남는다 · `EXCLUDED.before || automation_event.before`).
 *   - `routeRelationEdited` — relation 칸의 연결이 바뀐다(DA-2 · 쓰기 전에). 창 전 값은 정렬한 대상 id 의 JSON 배열.
 *
 * 자동화가 쓴 것(`origin = 'automation'`)은 받지 않는다 — 자동화는 자동화를 깨우지 않는다. 버튼이 쓴 것(`button`)은 받는다(08 F-08-10).
 * 반복 템플릿이 만든 행(`repeat`)도 받지 않는다 — 노션 *"A recurring template automation will not trigger a database automation"*(정본
 * [보강 RP-0] ⑥). 템플릿 행은 받지 않는다. 그 표에 보는 automation 이 없으면 질의 하나로 끝난다.
 */

import type { Tx } from '../db/tx.ts'

/** 3초 창(08 *"three second window"*). */
export const AUTOMATION_WINDOW_SECONDS = 3

/** 쓰기의 출처 — 사람 · 버튼 · 자동화(정본 ⓒ) · 반복 템플릿의 회차(RP-1 · [보강 RP-0] ⑥ — 행을 만들 때만 쓴다). */
export type WriteOrigin = 'user' | 'button' | 'automation' | 'repeat'

/** DB automation 이 받지 않는 출처 — 자동화 자신 · 반복 템플릿. */
const SILENT: ReadonlySet<WriteOrigin> = new Set(['automation', 'repeat'])

/** 행이 생겼다. 쌓은 묶음의 수. */
export async function routeRowAdded(
  tx: Tx,
  input: { readonly dataSourceId: string; readonly pageId: string; readonly origin: WriteOrigin; readonly actorUserId?: string | null },
): Promise<number> {
  if (SILENT.has(input.origin)) return 0
  const routed = await tx.query<{ id: string }>(
    `INSERT INTO automation_event (id, automation_id, page_id, page_added, window_end, status, actor_user_id)
     SELECT gen_random_uuid(), a.id, $2, true, now() + make_interval(secs => $3), 'collecting', $4::uuid
       FROM automation a
      WHERE a.host_data_source_id = $1 AND a.kind = 'db_automation' AND a.enabled
        AND EXISTS (SELECT 1 FROM automation_trigger t WHERE t.automation_id = a.id AND t.type = 'page_added')
        AND NOT EXISTS (SELECT 1 FROM page WHERE id = $2 AND is_template)
     ON CONFLICT (automation_id, page_id) WHERE status = 'collecting'
     DO UPDATE SET page_added = true, actor_user_id = COALESCE(EXCLUDED.actor_user_id, automation_event.actor_user_id)
     RETURNING id`,
    [input.dataSourceId, input.pageId, AUTOMATION_WINDOW_SECONDS, input.actorUserId ?? null],
  )
  return routed.length
}

/** 셀이 바뀐다 — **쓰기 전에** 부른다(창 전 값을 읽는다). 쌓은 묶음의 수. */
export async function routeCellsEdited(
  tx: Tx,
  input: {
    readonly dataSourceId: string
    readonly pageId: string
    readonly propertyIds: readonly string[]
    readonly origin: WriteOrigin
    /** 바꾼 사람 — 창이 겹치면 마지막으로 바꾼 사람이 이긴다(VS-1). */
    readonly actorUserId?: string | null
  },
): Promise<number> {
  if (SILENT.has(input.origin) || input.propertyIds.length === 0) return 0
  const routed = await tx.query<{ id: string }>(
    `WITH watching AS (
       SELECT a.id AS automation_id, array_agg(DISTINCT t.property_id) AS props
         FROM automation a
         JOIN automation_trigger t ON t.automation_id = a.id
        WHERE a.host_data_source_id = $1 AND a.kind = 'db_automation' AND a.enabled
          AND t.type = 'property_edited' AND t.property_id = ANY($3::text[])
          AND NOT EXISTS (SELECT 1 FROM page WHERE id = $2 AND is_template)
        GROUP BY a.id
     ),
     snap AS (
       -- 그 automation 이 보는(그리고 이번에 바뀌는) 속성의 지금 값 — 셀이 없으면 null(비어 있었다)
       SELECT w.automation_id, jsonb_object_agg(prop.id, v.value) AS before
         FROM watching w
         CROSS JOIN LATERAL unnest(w.props) AS prop(id)
         LEFT JOIN page_property_value v ON v.page_id = $2 AND v.property_id = prop.id
        GROUP BY w.automation_id
     )
     INSERT INTO automation_event (id, automation_id, page_id, before, window_end, status, actor_user_id)
     SELECT gen_random_uuid(), s.automation_id, $2, s.before, now() + make_interval(secs => $4), 'collecting', $5::uuid
       FROM snap s
     ON CONFLICT (automation_id, page_id) WHERE status = 'collecting'
     DO UPDATE SET before = EXCLUDED.before || automation_event.before,
                   actor_user_id = COALESCE(EXCLUDED.actor_user_id, automation_event.actor_user_id)
     RETURNING id`,
    [input.dataSourceId, input.pageId, input.propertyIds, AUTOMATION_WINDOW_SECONDS, input.actorUserId ?? null],
  )
  return routed.length
}

/**
 * relation 칸의 연결이 바뀐다 — **쓰기 전에** 부른다(DA-2). 연결은 셀이 아니라 `relation_edge` 라 셀 쓰기 길을 지나지 않는다.
 * 창 전 값은 그때 연결된 대상 id 들을 **정렬한 JSON 배열**(없으면 `[]`) — 판정(`dispatch.ts`)이 같은 모양으로 지금 값을 읽어 견준다.
 * 겹치면 처음 값이 이긴다(`routeCellsEdited` 와 같다). 양방향의 반대쪽 칸은 부르지 않는다 — 사람이 직접 고친 칸만(연쇄를 막는다).
 */
export async function routeRelationEdited(
  tx: Tx,
  input: {
    readonly dataSourceId: string
    readonly pageId: string
    readonly propertyId: string
    readonly origin: WriteOrigin
    readonly actorUserId?: string | null
  },
): Promise<number> {
  if (SILENT.has(input.origin)) return 0
  const routed = await tx.query<{ id: string }>(
    `WITH watching AS (
       SELECT DISTINCT a.id AS automation_id
         FROM automation a
         JOIN automation_trigger t ON t.automation_id = a.id
        WHERE a.host_data_source_id = $1 AND a.kind = 'db_automation' AND a.enabled
          AND t.type = 'property_edited' AND t.property_id = $3
          AND NOT EXISTS (SELECT 1 FROM page WHERE id = $2 AND is_template)
     ),
     snap AS (
       SELECT jsonb_build_object($3::text, (
                SELECT COALESCE(jsonb_agg(e.to_page_id::text ORDER BY e.to_page_id::text), '[]'::jsonb)
                  FROM relation_edge e WHERE e.property_id = $3 AND e.from_page_id = $2)) AS before
     )
     INSERT INTO automation_event (id, automation_id, page_id, before, window_end, status, actor_user_id)
     SELECT gen_random_uuid(), w.automation_id, $2, s.before, now() + make_interval(secs => $4), 'collecting', $5::uuid
       FROM watching w CROSS JOIN snap s
     ON CONFLICT (automation_id, page_id) WHERE status = 'collecting'
     DO UPDATE SET before = EXCLUDED.before || automation_event.before,
                   actor_user_id = COALESCE(EXCLUDED.actor_user_id, automation_event.actor_user_id)
     RETURNING id`,
    [input.dataSourceId, input.pageId, input.propertyId, AUTOMATION_WINDOW_SECONDS, input.actorUserId ?? null],
  )
  return routed.length
}
