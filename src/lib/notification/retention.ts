/**
 * 알림 · 활동 데이터 수명 — 쌓이기만 하는 표를 정리한다 (히스토리 · 활동 4d-1 · F-11-18)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강] 알림 · 활동 데이터 수명 ① ~ ⑤ · 마이그레이션 0074
 *       11-history-notifications.md F-11-18 *"정책 없이 3개월 운영하면 가장 큰 테이블 3개가 전부 이 도메인에서 나온다"*
 *
 * 공용 스케줄러가 부른다(`data_retention` — 세션 없는 시스템 주체). 한 판에 종류마다 `RETENTION_BATCH` 행:
 *
 *   ① 읽었거나 보관한 알림 — 그 뒤(늦은 쪽) `PROCESSED_NOTIFICATION_DAYS` 일이 지나면 지운다
 *   ② 안 읽은 알림 — **지우지 않는다**(사라지면 데이터 손실로 보인다). 단 사람마다(워크스페이스마다) `UNREAD_NOTIFICATION_CAP` 개를 넘으면
 *      오래된 것부터 지운다
 *   ③ 활동 이벤트 — `ACTIVITY_DAYS` 일이 지나면 지운다. 단 **남은 알림이 가리키는 이벤트는 남긴다**(인박스가 그 payload 를 읽는다 · N3).
 *      알림을 먼저 지우고(①②) 이벤트를 나중에 — 남은 알림 전체의 `event_ids` 로 본다(시각의 짝에 기대지 않는다)
 *   ④ 최근 방문 — 사람마다(워크스페이스마다) 최근 `RECENT_VISIT_CAP` 개만 남긴다
 *   ⑤ 파티션 — 활동 이벤트의 올해 · 다음 해 파티션을 미리 만든다(`ensure_activity_partition` — 마이그레이션의 함수 · 앱은 DDL 을 쓰지 않는다)
 *   ⑥ 끝난 웹훅 묶음 — 끝난 지(`finished_at`) `WEBHOOK_DELIVERY_DAYS` 일이 지나면 지운다(4e-2 · 정본 [보강] 페이지 웹훅 ⓖ)
 *   ⑦ 자동화 실행 기록 — automation 마다 최근 `AUTOMATION_RUN_CAP` 건만 남긴다(5a-1 · 정본 §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑧)
 *   ⑧ 끝난 자동화 배달 — 끝난 지 `WEBHOOK_DELIVERY_DAYS` 일이 지나면 지운다(5c-2 · 정본 ⑬ — 페이지 웹훅의 묶음과 같다)
 *   ⑨ 감사 로그 — `AUDIT_RETENTION_DAYS`(365)일이 지나면 지운다(6d-1 · 정본 [보강] 감사 로그 ④). 기준은 **잡의 시각과 DB 의 시각 중 이른
 *      쪽** — 0087 의 트리거가 DB 시각으로 365일이 지난 행만 지우게 두므로, 잡의 시각이 앞서 있으면(검사가 미래 시각을 넘긴다) 거부된다
 *   ⑩ 끝난 공개 API 웹훅 이벤트 — 끝난 지 `WEBHOOK_DELIVERY_DAYS` 일이 지나면 지운다(API-8 · 정본 [보강 API-1] ⑫ — 페이지 웹훅과 같은 날)
 *   ⑪ 멈춘 공개 API 웹훅 구독 — 토큰이 폐기 · 만료된 지 `API_WEBHOOK_STOPPED_DAYS` 일이 지나면 구독째 지운다(API-10 · 정본 ⑭ ③ — 남은
 *      이벤트는 FK CASCADE · 그때까지 화면은 "꺼짐 · 토큰 폐기" · "멈춤 · 토큰 만료" 를 보인다 · 토큰 행은 지우지 않는다)
 *   ⑫ 표의 변경 기록 — `CHANGE_LOG_WINDOW_MS`(24시간)가 지난 줄을 지우고 표마다 지운 자리(xid)를 남긴다(RT-1 · 정본 §3.7 [보강] X-5 의
 *      단계 — 1단계 · `change-log.ts` · 그 아래의 커서는 델타 대신 reset)
 *   ⑬ 지운 속성의 조건을 뺀 알림 — `VIEW_NOTICE_DAYS`(30)일이 지나면 지운다(본 사람 표는 FK CASCADE · RT-3 · 정본 §3.6 [보강 RT-3] ③ —
 *      화면은 그보다 오래된 것을 이미 띄우지 않는다)
 *   ⑭ 조회 분석의 원본 — 조회(`page_view`) · 편집 수(`page_edit`) · 검색(`search_query`)은 `ANALYTICS_RETENTION_DAYS`(365)일이 지나면 지운다
 *      (VA-5 · 정본 §3.8 [보강 VA-0] ⑨ · [VA-5] ⑤ — 워크스페이스 분석이 고를 수 있는 가장 긴 기간과 같다 · 표마다 한 판 `RETENTION_BATCH` 행)
 *   ⑮ MCP 도구 호출 기록 — `MCP_TOOL_CALL_DAYS`(90)일이 지나면 지운다(MC-1 · 정본 §3.1 [보강 MCP-1] ⑥)
 *   ⑯ 타입 바꾸기의 되돌리기 정보 — 기한(`expires_at` · 30일)이 지나면 지운다(UC-1 · 정본 §3.5 [보강 UC-1])
 *   ⑰ 공개 링크 암호의 틀린 시도 — 하루가 지난 줄을 지운다(UL-1 · 정본 §3.3 [보강 UL-1] — 세는 창은 15분이다)
 *
 * 감사 기록(`audit_event`)은 지우지 않는다(F-11-12). 기간은 코드 상수다 — 관리자 화면은 없다(노션에도 없다).
 */

import { query } from '../db/pool.ts'
import { AUDIT_RETENTION_DAYS } from '../audit/audit.ts'
import { API_WEBHOOK_STOPPED_DAYS } from '../api/token-format.ts'
import { collectChangeLog } from '../database/change-log.ts'
import { VIEW_NOTICE_DAYS } from '../database/view-notice-text.ts'

/** 읽었거나 보관한 알림을 남기는 날(그 뒤). */
export const PROCESSED_NOTIFICATION_DAYS = 180
/** 사람마다(워크스페이스마다) 남기는 안 읽은 알림의 수 — 넘으면 오래된 것부터. */
export const UNREAD_NOTIFICATION_CAP = 1000
/** 활동 이벤트를 남기는 날 — 남은 알림이 가리키는 것은 더 남는다. */
export const ACTIVITY_DAYS = 90
/** 사람마다(워크스페이스마다) 남기는 최근 방문의 수. */
export const RECENT_VISIT_CAP = 200
/** 끝난(보냄 · 실패 · 버림) 웹훅 묶음을 남기는 날 — 화면이 "마지막 보낸 때 · 실패"를 읽는다. */
export const WEBHOOK_DELIVERY_DAYS = 7
/** automation 마다 남기는 실행 기록의 수(08 F-08-10 *"실행 로그는 최근 50건만"*). */
export const AUTOMATION_RUN_CAP = 50
/** 한 판에 종류마다 지우는 수 — 꽉 차면 스케줄러가 곧 다시 부른다. */
export const RETENTION_BATCH = 5000
/** 조회 · 편집 수 · 검색을 남기는 날(⑭) — 워크스페이스 분석의 가장 긴 기간(1년 · `ANALYTICS_MAX_DAYS`)과 같다. 그보다 하루라도 젊은 행은 남는다. */
export const ANALYTICS_RETENTION_DAYS = 365
/** MCP 도구 호출 기록을 남기는 날(⑮ · MC-1) — 에이전트가 한 일을 사후에 설명할 수 있는 기간. */
export const MCP_TOOL_CALL_DAYS = 90

const DAY = 86_400_000

/** 미리 만들 활동 이벤트 파티션의 해 — 올해 · 다음 해(UTC · 0020 의 경계와 같다). */
export const partitionYears = (now: Date): readonly number[] => [now.getUTCFullYear(), now.getUTCFullYear() + 1]

export type RetentionResult = {
  readonly processedNotifications: number
  readonly unreadOverCap: number
  readonly events: number
  readonly visits: number
  readonly deliveries: number
  readonly runs: number
  readonly automationDeliveries: number
  readonly auditEvents: number
  readonly apiWebhookEvents: number
  readonly apiWebhookSubscriptions: number
  /** 지운 표의 변경 기록 줄(⑫). */
  readonly changeLog: number
  /** 지운 뷰 알림(⑬). */
  readonly viewNotices: number
  /** 지운 조회 · 편집 수 · 검색(⑭). */
  readonly pageViews: number
  readonly pageEdits: number
  readonly searchQueries: number
  /** 지운 MCP 도구 호출 기록(⑮). */
  readonly mcpToolCalls: number
  /** 지운 타입 바꾸기의 되돌리기 정보(⑯ · UC-1). */
  readonly propertyConversions: number
  /** 지운 공개 링크 암호의 틀린 시도(⑰ · UL-1). */
  readonly unlockFailures: number
  /** 그 해마다 파티션이 어떻게 됐나 — `created` · `exists` · `blocked`. */
  readonly partitions: Readonly<Record<number, string>>
  /** 한 종류라도 한 판이 꽉 찼다 — 더 남았을 수 있다. */
  readonly more: boolean
}

/**
 * @param options.workspaces 이 워크스페이스들만 — 검사가 다른 검사의 데이터를 지우지 않게(워커는 주지 않는다)
 * @param options.unreadCap · visitCap · runCap 상한을 바꿔 끼운다 — 검사가 1,000개를 만들지 않게(워커는 주지 않는다)
 * @param options.partitions 거짓이면 파티션을 건드리지 않는다 — **DB 검사는 늘 끈다**: 파티션을 만드는 DDL 이 활동 이벤트의 부모 표를 잠가
 *   병렬로 도는 다른 검사와 교착한다(함수는 혼자 도는 verify-schema 의 프로브가 롤백 트랜잭션 안에서 본다)
 */
export async function runDataRetention(
  now: Date,
  options: {
    readonly batch?: number
    readonly workspaces?: readonly string[]
    readonly unreadCap?: number
    readonly visitCap?: number
    readonly runCap?: number
    readonly partitions?: boolean
  } = {},
): Promise<RetentionResult> {
  const batch = options.batch ?? RETENTION_BATCH
  const ws = options.workspaces ?? null

  // ① 읽었거나 보관한 알림
  const processed = await query<{ id: string }>(
    `DELETE FROM notification WHERE id IN (
       SELECT id FROM notification
        WHERE (read_at IS NOT NULL OR archived_at IS NOT NULL) AND GREATEST(read_at, archived_at) < $1
          AND ($3::uuid[] IS NULL OR workspace_id = ANY($3::uuid[]))
        LIMIT $2)
     RETURNING id`,
    [new Date(now.getTime() - PROCESSED_NOTIFICATION_DAYS * DAY), batch, ws],
  )

  // ② 넘친 안 읽은 알림 — 넘친 사람만 골라 그 안에서 오래된 것부터
  const unreadCap = options.unreadCap ?? UNREAD_NOTIFICATION_CAP
  const overCap = await query<{ id: string }>(
    `DELETE FROM notification WHERE id IN (
       SELECT id FROM (
         SELECT n.id, row_number() OVER (PARTITION BY n.recipient_id, n.workspace_id ORDER BY n.created_at DESC, n.id DESC) AS rank
           FROM notification n
           JOIN (SELECT recipient_id, workspace_id FROM notification
                  WHERE read_at IS NULL AND archived_at IS NULL AND ($3::uuid[] IS NULL OR workspace_id = ANY($3::uuid[]))
                  GROUP BY recipient_id, workspace_id HAVING count(*) > $1) heavy
             ON heavy.recipient_id = n.recipient_id AND heavy.workspace_id = n.workspace_id
          WHERE n.read_at IS NULL AND n.archived_at IS NULL
       ) ranked
        WHERE rank > $1
        LIMIT $2)
     RETURNING id`,
    [unreadCap, batch, ws],
  )

  // ③ 활동 이벤트 — 남은 알림이 가리키는 것은 남긴다(알림을 먼저 지운 뒤라 남은 것만 본다)
  const events = await query<{ id: string }>(
    `DELETE FROM activity_event a USING (
       SELECT e.id, e.created_at FROM activity_event e
        WHERE e.created_at < $1
          AND ($3::uuid[] IS NULL OR e.workspace_id = ANY($3::uuid[]))
          AND e.id NOT IN (SELECT ref FROM notification n, unnest(n.event_ids) AS ref WHERE ref IS NOT NULL)
        LIMIT $2) old
     WHERE a.id = old.id AND a.created_at = old.created_at
     RETURNING a.id`,
    [new Date(now.getTime() - ACTIVITY_DAYS * DAY), batch, ws],
  )

  // ④ 넘친 최근 방문
  const visitCap = options.visitCap ?? RECENT_VISIT_CAP
  const visits = await query<{ block_id: string }>(
    `DELETE FROM recent_visit r USING (
       SELECT user_id, block_id FROM (
         SELECT v.user_id, v.block_id, row_number() OVER (PARTITION BY v.user_id, v.workspace_id ORDER BY v.last_visited_at DESC, v.block_id) AS rank
           FROM recent_visit v
           JOIN (SELECT user_id, workspace_id FROM recent_visit
                  WHERE $3::uuid[] IS NULL OR workspace_id = ANY($3::uuid[])
                  GROUP BY user_id, workspace_id HAVING count(*) > $1) heavy
             ON heavy.user_id = v.user_id AND heavy.workspace_id = v.workspace_id
       ) ranked
        WHERE rank > $1
        LIMIT $2) extra
     WHERE r.user_id = extra.user_id AND r.block_id = extra.block_id
     RETURNING r.block_id`,
    [visitCap, batch, ws],
  )

  // ⑥ 끝난 웹훅 묶음
  const deliveries = await query<{ id: string }>(
    `DELETE FROM webhook_delivery d USING (
       SELECT d2.id FROM webhook_delivery d2
         JOIN page_webhook w ON w.id = d2.webhook_id
        WHERE d2.finished_at < $1
          AND ($3::uuid[] IS NULL OR w.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE d.id = old.id
     RETURNING d.id`,
    [new Date(now.getTime() - WEBHOOK_DELIVERY_DAYS * DAY), batch, ws],
  )

  // ⑦ 넘친 자동화 실행 기록 — 끝난 것만 센다(돌고 있는 것은 지우지 않는다)
  const runCap = options.runCap ?? AUTOMATION_RUN_CAP
  const runs = await query<{ id: string }>(
    `DELETE FROM automation_run r USING (
       SELECT id FROM (
         SELECT x.id, row_number() OVER (PARTITION BY x.automation_id ORDER BY x.started_at DESC, x.id DESC) AS rank
           FROM automation_run x
          WHERE x.automation_id IS NOT NULL AND x.finished_at IS NOT NULL
            AND ($3::uuid[] IS NULL OR x.workspace_id = ANY($3::uuid[]))
       ) ranked
        WHERE rank > $1
        LIMIT $2) extra
     WHERE r.id = extra.id
     RETURNING r.id`,
    [runCap, batch, ws],
  )

  // ⑧ 끝난 자동화 배달
  const automationDeliveries = await query<{ id: string }>(
    `DELETE FROM automation_delivery d USING (
       SELECT d2.id FROM automation_delivery d2
        WHERE d2.finished_at < $1
          AND ($3::uuid[] IS NULL OR d2.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE d.id = old.id
     RETURNING d.id`,
    [new Date(now.getTime() - WEBHOOK_DELIVERY_DAYS * DAY), batch, ws],
  )

  // ⑨ 감사 로그 — 잡의 시각과 DB 시각 중 이른 쪽으로(트리거가 DB 시각으로 판정한다)
  const auditEvents = await query<{ id: string }>(
    `DELETE FROM audit_event a USING (
       SELECT a2.id FROM audit_event a2
        WHERE a2.occurred_at < LEAST($1::timestamptz, now() - make_interval(days => $4))
          AND ($3::uuid[] IS NULL OR a2.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE a.id = old.id
     RETURNING a.id`,
    [new Date(now.getTime() - AUDIT_RETENTION_DAYS * DAY), batch, ws, AUDIT_RETENTION_DAYS],
  )

  // ⑩ 끝난 공개 API 웹훅 이벤트
  const apiWebhookEvents = await query<{ id: string }>(
    `DELETE FROM api_webhook_event e USING (
       SELECT e2.id FROM api_webhook_event e2
        WHERE e2.finished_at < $1
          AND ($3::uuid[] IS NULL OR e2.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE e.id = old.id
     RETURNING e.id`,
    [new Date(now.getTime() - WEBHOOK_DELIVERY_DAYS * DAY), batch, ws],
  )

  // ⑪ 멈춘 공개 API 웹훅 구독 — 토큰의 폐기 · 만료 중 이른 쪽(LEAST 는 NULL 을 건너뛴다)이 30일 전보다 앞서면. 이벤트는 FK CASCADE
  const apiWebhookSubscriptions = await query<{ id: string }>(
    `DELETE FROM api_webhook_subscription s USING (
       SELECT s2.id FROM api_webhook_subscription s2 JOIN api_token t ON t.id = s2.api_token_id
        WHERE LEAST(t.revoked_at, t.expires_at) < $1
          AND ($3::uuid[] IS NULL OR s2.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE s.id = old.id
     RETURNING s.id`,
    [new Date(now.getTime() - API_WEBHOOK_STOPPED_DAYS * DAY), batch, ws],
  )

  // ⑫ 표의 변경 기록 — 워크스페이스를 주면 그 워크스페이스가 가진 표의 것만
  const changeSources =
    ws === null
      ? null
      : (
          await query<{ id: string }>(
            `SELECT ds.id FROM data_source ds JOIN block b ON b.id = ds.owner_database_id WHERE b.workspace_id = ANY($1::uuid[])`,
            [ws],
          )
        ).map((r) => r.id)
  const changeLog = await collectChangeLog(now, { batch, dataSources: changeSources })

  // ⑬ 지운 속성의 조건을 뺀 알림 — 워크스페이스를 주면 그 워크스페이스의 뷰 것만
  const viewNotices = await query<{ id: string }>(
    `DELETE FROM view_filter_notice n USING (
       SELECT n2.id FROM view_filter_notice n2 JOIN view v ON v.id = n2.view_id JOIN block b ON b.id = v.database_id
        WHERE n2.created_at < $1
          AND ($3::uuid[] IS NULL OR b.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE n.id = old.id
     RETURNING n.id`,
    [new Date(now.getTime() - VIEW_NOTICE_DAYS * DAY), batch, ws],
  )

  // ⑭ 조회 분석의 원본 — 365일이 지난 조회 · 편집 수 · 검색. 표마다 한 판(시각의 칸 · 워크스페이스 범위만 다르다)
  const analyticsCutoff = new Date(now.getTime() - ANALYTICS_RETENTION_DAYS * DAY)
  const expire = (table: 'page_view' | 'page_edit' | 'search_query', column: 'viewed_at' | 'edited_at' | 'searched_at') =>
    query<{ id: string }>(
      `DELETE FROM ${table} t USING (
         SELECT id FROM ${table}
          WHERE ${column} < $1
            AND ($3::uuid[] IS NULL OR workspace_id = ANY($3::uuid[]))
          LIMIT $2) old
       WHERE t.id = old.id
       RETURNING t.id`,
      [analyticsCutoff, batch, ws],
    )
  const pageViews = await expire('page_view', 'viewed_at')
  const pageEdits = await expire('page_edit', 'edited_at')
  const searchQueries = await expire('search_query', 'searched_at')

  // ⑮ MCP 도구 호출 기록 — 90일이 지나면 지운다(MC-1 · 정본 §3.1 [보강 MCP-1] ⑥)
  const mcpToolCalls = await query<{ id: string }>(
    `DELETE FROM mcp_tool_call t USING (
       SELECT id FROM mcp_tool_call
        WHERE created_at < $1
          AND ($3::uuid[] IS NULL OR workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE t.id = old.id
     RETURNING t.id`,
    [new Date(now.getTime() - MCP_TOOL_CALL_DAYS * DAY), batch, ws],
  )

  // ⑯ 타입 바꾸기의 되돌리기 정보 — 기한(30일)이 지나면 지운다. 칸은 FK CASCADE(UC-1 · 정본 §3.5 [보강 UC-1])
  const propertyConversions = await query<{ id: string }>(
    `DELETE FROM property_conversion c USING (
       SELECT c2.id FROM property_conversion c2
         JOIN property p ON p.id = c2.property_id
         JOIN data_source ds ON ds.id = p.data_source_id
         JOIN block b ON b.id = ds.owner_database_id
        WHERE c2.expires_at < $1
          AND ($3::uuid[] IS NULL OR b.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE c.id = old.id
     RETURNING c.id`,
    [now, batch, ws],
  )

  // ⑰ 공개 링크 암호의 틀린 시도 — 하루가 지난 줄(UL-1 · 세는 창은 15분이다)
  const unlockFailures = await query<{ node_id: string }>(
    `DELETE FROM public_unlock_failure f USING (
       SELECT f2.ctid FROM public_unlock_failure f2
         JOIN public_link l ON l.node_id = f2.node_id
        WHERE f2.at < $1
          AND ($3::uuid[] IS NULL OR l.workspace_id = ANY($3::uuid[]))
        LIMIT $2) old
     WHERE f.ctid = old.ctid
     RETURNING f.node_id`,
    [new Date(now.getTime() - DAY), batch, ws],
  )

  // ⑤ 파티션 — 올해 · 다음 해(UTC). 검사는 끈다(위 `options.partitions`)
  const partitions: Record<number, string> = {}
  if (options.partitions !== false) {
    for (const y of partitionYears(now)) {
      partitions[y] = (await query<{ state: string }>(`SELECT ensure_activity_partition($1) AS state`, [y]))[0]?.state ?? 'unknown'
    }
  }

  const counts = [
    processed.length,
    overCap.length,
    events.length,
    visits.length,
    deliveries.length,
    runs.length,
    automationDeliveries.length,
    auditEvents.length,
    apiWebhookEvents.length,
    apiWebhookSubscriptions.length,
    changeLog,
    viewNotices.length,
    pageViews.length,
    pageEdits.length,
    searchQueries.length,
    mcpToolCalls.length,
    propertyConversions.length,
    unlockFailures.length,
  ]
  return {
    processedNotifications: processed.length,
    unreadOverCap: overCap.length,
    events: events.length,
    visits: visits.length,
    deliveries: deliveries.length,
    runs: runs.length,
    automationDeliveries: automationDeliveries.length,
    auditEvents: auditEvents.length,
    apiWebhookEvents: apiWebhookEvents.length,
    apiWebhookSubscriptions: apiWebhookSubscriptions.length,
    changeLog,
    viewNotices: viewNotices.length,
    pageViews: pageViews.length,
    pageEdits: pageEdits.length,
    searchQueries: searchQueries.length,
    mcpToolCalls: mcpToolCalls.length,
    propertyConversions: propertyConversions.length,
    unlockFailures: unlockFailures.length,
    partitions,
    more: counts.some((n) => n === batch),
  }
}
