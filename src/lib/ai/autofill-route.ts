/**
 * AI 자동 채우기의 일 받기 — 쓰기와 같은 트랜잭션에서 (62번 트랙 AF-2 · F-10-05)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AF-0] ⑦ · [AF-2] ① ② · [보강] DB automation ⓑ(묶음 — 같은 표)
 *
 * 행 쓰기(`row.ts`) · 본문 쓰기(`body-write.ts` 협업 · `api/blocks.ts` 공개 API)가 부른다 — 이 파일은 무거운 모듈을 부르지 않는다(행 · 본문
 * 모듈과 순환한다 · `trigger-route.ts` 와 같은 까닭).
 *
 *   - `routeAutofillRowAdded` — 행이 생겼다. 그 표에서 자동 트리거(만들 때 · 고칠 때)가 켜진 속성마다 묶음을 쌓는다(`page_added`).
 *   - `routeAutofillEdited` — 행 페이지가 바뀐다(칸 · 본문). "고칠 때" 속성마다 묶음을 쌓거나 미루고, "만들 때" 속성은 **이미 있는** 묶음만
 *     미룬다(만든 직후 제목을 치는 동안 기다린다 — 새 묶음은 만들지 않는다).
 *
 * 묶음 = `automation_event`(속성의 `ai_autofill` automation · 행)마다 모으는 것 하나 — 디바운스: 창 끝은 **마지막 쓰기 + 60초**, 단 처음 쌓은 때
 * + 5분을 넘지 않는다(계속 고쳐도 5분마다 한 번은 돈다). 돌리는 쪽은 `autofill-dispatch.ts`.
 *
 * **받지 않는 것**(루프 차단): 자동화의 쓰기(`origin = 'automation'` — DB automation 의 액션 · 자동 채우기 자신의 쓰기) · AI 가 쓴 칸
 * (`filledBy = 'ai'` — 수동 채우기 포함) · 바뀐 칸이 그 속성 자신뿐인 쓰기 · 템플릿 행. 그 표에 켜진 트리거가 없으면 질의 하나로 끝난다(행
 * 페이지가 아니면 `page` 의 기본 키 하나).
 */

import type { Tx } from '../db/tx.ts'
import type { WriteOrigin } from '../automation/trigger-route.ts'

/** 마지막 쓰기 뒤 이만큼 조용하면 돈다 — 편집 수의 1분 창(VA-3)과 같다 · 고칠 때마다 응답 하나를 쓰지 않게. */
export const AUTOFILL_DEBOUNCE_SECONDS = 60
/** 계속 고쳐도 처음 쌓은 뒤 이만큼이면 돈다. */
export const AUTOFILL_MAX_WAIT_SECONDS = 300

/**
 * 자동 트리거의 닻(`automation` kind `ai_autofill` · 주인은 그 속성) 맞추기 — 설정 저장(`setAutofill`) · 데이터베이스 복제가 같은 트랜잭션에서
 * 부른다. 수동 · 끔이면 지운다(쌓인 묶음이 CASCADE 로 함께 — 실행 기록은 속성에 매달려 남는다). 만들 때 · 고칠 때면 넣거나 **켠 사람을 이
 * 사람으로 바꾸고 다시 켠다**(꺼진 까닭을 지운다 — 다시 저장하는 것이 "내 이름으로 다시 켜기" 다 · 정본 [AF-2] ③).
 */
export async function syncAutofillTrigger(
  tx: Tx,
  input: { readonly workspaceId: string; readonly propertyId: string; readonly userId: string; readonly trigger: string | null },
): Promise<void> {
  if (input.trigger !== 'create' && input.trigger !== 'edit') {
    await tx.query(`DELETE FROM automation WHERE kind = 'ai_autofill' AND host_property_id = $1`, [input.propertyId])
    return
  }
  await tx.query(
    `INSERT INTO automation (id, workspace_id, kind, host_property_id, created_by)
     VALUES (gen_random_uuid(), $1, 'ai_autofill', $2, $3)
     ON CONFLICT (host_property_id) WHERE kind = 'ai_autofill'
     DO UPDATE SET created_by = EXCLUDED.created_by, enabled = true, disabled_reason = NULL, updated_at = now()`,
    [input.workspaceId, input.propertyId, input.userId],
  )
}

/** 행이 생겼다(템플릿이 아닌 행 — 부르는 쪽이 가른다). 쌓은 묶음의 수. */
export async function routeAutofillRowAdded(
  tx: Tx,
  input: { readonly dataSourceId: string; readonly pageId: string; readonly origin: WriteOrigin },
): Promise<number> {
  if (input.origin === 'automation') return 0
  const routed = await tx.query<{ id: string }>(
    `INSERT INTO automation_event (id, automation_id, page_id, page_added, window_end, status)
     SELECT gen_random_uuid(), a.id, $2, true, now() + make_interval(secs => $3), 'collecting'
       FROM property pr
       JOIN automation a ON a.host_property_id = pr.id AND a.kind = 'ai_autofill' AND a.enabled
      WHERE pr.data_source_id = $1 AND pr.deleted_at IS NULL
        AND pr.config -> 'ai_autofill' ->> 'trigger' IN ('create', 'edit')
        AND NOT EXISTS (SELECT 1 FROM page WHERE id = $2 AND is_template)
     ON CONFLICT (automation_id, page_id) WHERE status = 'collecting'
     DO UPDATE SET page_added = true,
                   window_end = LEAST(now() + make_interval(secs => $3), automation_event.created_at + make_interval(secs => $4))
     RETURNING id`,
    [input.dataSourceId, input.pageId, AUTOFILL_DEBOUNCE_SECONDS, AUTOFILL_MAX_WAIT_SECONDS],
  )
  return routed.length
}

/**
 * 행 페이지가 바뀐다 — 칸(`propertyIds` · 쓰기 전이든 뒤든 같다) 또는 본문(`propertyIds: null`). 행 페이지가 아니면 아무것도 하지 않는다.
 * 쌓거나 미룬 묶음의 수.
 */
export async function routeAutofillEdited(
  tx: Tx,
  input: {
    readonly pageId: string
    readonly origin: WriteOrigin
    /** 칸을 쓴 이 — AI 가 쓴 것(`ai`)은 트리거가 아니다. */
    readonly filledBy?: string | null
    /** 바뀐 칸 — null 이면 본문. */
    readonly propertyIds: readonly string[] | null
  },
): Promise<number> {
  // 자기 쓰기 막기 — 자동화(자동 채우기 자신 · DB automation)의 쓰기 · AI 가 쓴 칸은 받지 않는다
  if (input.origin === 'automation' || input.filledBy === 'ai') return 0
  if (input.propertyIds !== null && input.propertyIds.length === 0) return 0
  const [row] = await tx.query<{ n: number }>(
    `WITH targets AS (
       SELECT a.id AS automation_id, pr.config -> 'ai_autofill' ->> 'trigger' AS trig
         FROM page p
         JOIN property pr ON pr.data_source_id = p.data_source_id AND pr.deleted_at IS NULL
         JOIN automation a ON a.host_property_id = pr.id AND a.kind = 'ai_autofill' AND a.enabled
        WHERE p.id = $1 AND NOT p.is_template
          AND pr.config -> 'ai_autofill' ->> 'trigger' IN ('create', 'edit')
          -- 그 속성 자신만 바뀐 쓰기는 트리거가 아니다(사람이 AI 칸을 고친 것 — 덮어쓰지 않는다)
          AND ($2::text[] IS NULL OR EXISTS (SELECT 1 FROM unnest($2::text[]) AS c(id) WHERE c.id <> pr.id))
     ),
     pushed AS (
       UPDATE automation_event e
          SET window_end = LEAST(now() + make_interval(secs => $3), e.created_at + make_interval(secs => $4))
         FROM targets t
        WHERE t.trig = 'create' AND e.automation_id = t.automation_id AND e.page_id = $1 AND e.status = 'collecting'
       RETURNING e.id
     ),
     added AS (
       INSERT INTO automation_event (id, automation_id, page_id, window_end, status)
       SELECT gen_random_uuid(), t.automation_id, $1, now() + make_interval(secs => $3), 'collecting'
         FROM targets t
        WHERE t.trig = 'edit'
       ON CONFLICT (automation_id, page_id) WHERE status = 'collecting'
       DO UPDATE SET window_end = LEAST(now() + make_interval(secs => $3), automation_event.created_at + make_interval(secs => $4))
       RETURNING id
     )
     SELECT ((SELECT count(*) FROM pushed) + (SELECT count(*) FROM added))::int AS n`,
    [input.pageId, input.propertyIds === null ? null : [...input.propertyIds], AUTOFILL_DEBOUNCE_SECONDS, AUTOFILL_MAX_WAIT_SECONDS],
  )
  return row?.n ?? 0
}
