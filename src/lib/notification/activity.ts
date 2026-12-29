/**
 * 활동 이벤트 — 알림 · 피드 · 웹훅의 **단일 소스** (C-13 · 코멘트 3조각)
 *
 * 정본: 00-canonical-data-model.md §3.8 `activity_event`
 *
 * 무슨 일이 있었는지는 여기 한 번만 적고, 그것을 **누구에게 알리는가**는 알림이 `event_ids[]` 로 가리킨다(불변식 N3).
 * 한 이벤트가 수신자 N명에게 복제되지 않아야 알림을 지워도 활동 피드가 남는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * payload 에 사람이 쓴 글을 복제하지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 코멘트를 지우면 내용을 행에서도 비운다(불변식 D3 · HANDOFF §3.3-126). payload 에 본문 사본을 넣으면 **인박스가 지운
 * 글을 되살린다** — 지우는 쪽이 여기까지 기억해야 하는 설계가 되고, 한 곳만 잊으면 유출이다.
 *
 * 그래서 payload 는 **가리키는 id 만** 담는다. 보여줄 글은 읽는 쪽이 지금 상태에서 읽는다(`inbox.ts`).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'
import { isPageActivityType } from './page-activity-types.ts'
import { routeToWebhooks } from './webhook-route.ts'

/** 정본 §3.8 의 목록 그대로. 0020 의 CHECK 과 같아야 한다 — 늘리려면 마이그레이션이 함께 온다. */
export const ACTIVITY_TYPES = [
  'block.updated',
  'property.updated',
  'comment.created',
  'user.mentioned',
  'page.created',
  'page.moved',
  'page.trashed',
  'suggestion.created',
  'suggestion.accepted',
  // 접근 요청(7e-1 · 0033) — payload 는 요청 id 만.
  'access.requested',
  'access.granted',
  // 리마인더가 울렸다(4c-2 · 0073) — payload 는 리마인더 id · (날짜 속성이면) 속성 id.
  'reminder.fired',
  // 사람 칸에 새로 든 사람이 있다(6h · 0092) — payload 는 속성 id 하나(받는 사람은 알림 행이 안다).
  'person.assigned',
  // 알림 보내기 액션이 알렸다(AN-1 · 0130) — payload 는 자동화 id · 실행 방식(automation | button) · 풀어 낸 메시지(자동화 설정의 글).
  'automation.notified',
  // 검증이 만료됐다(VF-3 · 0134) — payload 는 속성 id 하나.
  'verification.expired',
  // 반복 템플릿이 멈췄다(RP-3 · 0176) — payload 는 템플릿 id · 까닭 코드.
  'template_repeat.paused',
  // 페이지를 스킬로 만들었다 · 풀었다 · 설명을 고쳤다(SK-1 · 0179) — payload 는 `change`('enabled' | 'disabled' | 'described') 코드 하나.
  'page.skill_changed',
  // 운영자가 페이지의 웹 공개를 내렸다 · 되살렸다(MN-1 · 0200) — payload 는 까닭 코드(`reason`) 하나(되살리기는 비었다). 행위자는 없다(null).
  'moderation.taken_down',
  'moderation.reinstated',
  // 멤버가 게스트 초대를 요청했다(RQ-4 · 0202) — payload 는 요청 id 하나(들일 이메일 · 레벨 · 메시지는 읽을 때 요청 행에서).
  'access.guest_requested',
] as const
export type ActivityType = (typeof ACTIVITY_TYPES)[number]

export type ActivityInput = {
  readonly pageId: string
  /** 본문 블록. 행이 아직 없거나 이미 지워졌을 수 있다 — FK 를 걸지 않는 이유다(0020 머리말). */
  readonly blockId?: string | null
  readonly type: ActivityType
  /** **id 만 담는다**(머리말). 사람이 쓴 글을 넣지 마라. */
  readonly payload?: Readonly<Record<string, string>>
}

export type ActivityEvent = {
  readonly id: string
  readonly createdAt: Date
}

/**
 * 일을 한 사람 — 어느 워크스페이스의 누구. 보통은 `SessionContext` 이고, 워크스페이스 밖의 사람의 접근 요청(7g-2)은
 * `OutsiderContext` 다. 이벤트를 남기는 데는 이 둘만 필요하다 — 판정이 아니다. **사람이 없으면 `null`** — 공개 폼의 익명 응답(7a-2a ·
 * 정본 §3.6 끝 [보강] 폼 ⑥ — `activity_event.actor_id` 는 처음부터 "익명 · 시스템이면 NULL").
 */
export type ActivityActor = Pick<SessionContext, 'workspaceId'> & { readonly userId: string | null }

/** 이벤트를 남긴다. 호출자의 트랜잭션 안에서 — 일어난 일과 그 기록이 함께 커밋돼야 한다. */
export async function recordActivity(tx: Tx, ctx: ActivityActor, input: ActivityInput): Promise<ActivityEvent> {
  const row = await tx.queryOne<{ id: string; created_at: Date }>(
    `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type, payload, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now())
     RETURNING id, created_at`,
    [
      randomUUID(),
      ctx.workspaceId,
      input.pageId,
      input.blockId ?? null,
      ctx.userId,
      input.type,
      JSON.stringify(input.payload ?? {}),
    ],
  )
  // 페이지 웹훅(4e-2) — 보내는 종류면 같은 트랜잭션에서 그 웹훅의 묶음에 더한다(정본 §3.8 [보강] 페이지 웹훅 ⓐ)
  if (isPageActivityType(input.type)) await routeToWebhooks(tx, { eventId: row.id, pageId: input.pageId })
  return { id: row.id, createdAt: row.created_at }
}

/**
 * 페이지 여럿을 만들었다(PS-5) — `recordActivity(…, { type: 'page.created' })` 를 차례로 부른 것과 같은 행 · 같은 차례의 웹훅 묶음. 웹훅이 걸린 페이지가
 * 이 페이지들 위에 하나도 없으면(보통) 나누는 질의도 하지 않는다.
 */
export async function recordPagesCreated(tx: Tx, ctx: ActivityActor, pageIds: readonly string[]): Promise<void> {
  const events = pageIds.map((pageId) => ({ eventId: randomUUID(), pageId }))
  await tx.query(
    `INSERT INTO activity_event (id, workspace_id, page_id, block_id, actor_id, type, payload, created_at)
     SELECT e.id, $3, e.page_id, NULL, $4, 'page.created', '{}'::jsonb, now()
       FROM unnest($1::uuid[], $2::uuid[]) AS e(id, page_id)`,
    [events.map((e) => e.eventId), pageIds, ctx.workspaceId, ctx.userId],
  )
  const hooked = await tx.query<{ one: number }>(
    `SELECT 1 AS one FROM page_webhook
      WHERE page_id IN (SELECT unnest(b.ancestor_path || b.id) FROM block b WHERE b.id = ANY($1::uuid[]))
      LIMIT 1`,
    [pageIds],
  )
  if (hooked.length === 0) return
  for (const event of events) await routeToWebhooks(tx, event)
}

/** 접는 창 — 같은 사람 · 같은 페이지 · 같은 종류가 이 안에 있으면 새로 남기지 않는다(정본 §3.8 [보강] 활동 기록 ②). */
export const ACTIVITY_COALESCE_MINUTES = 5

/**
 * 접어서 남긴다 — 본문 편집(`block.updated`) · 셀 쓰기(`property.updated`)처럼 잇달아 일어나는 것. 같은 사람 · 같은 페이지 · 같은 종류의
 * 이벤트가 `ACTIVITY_COALESCE_MINUTES` 분 안에 있으면 남기지 않고 null. 접기는 저장할 때 한다 — 조회 때 접으면 타자 하나마다 행이 쌓인다.
 */
export async function recordCoalescedActivity(tx: Tx, ctx: ActivityActor, input: ActivityInput): Promise<ActivityEvent | null> {
  if (await wouldCoalesce(tx, ctx, input)) return null
  return recordActivity(tx, ctx, input)
}

/** 지금 남기려 하면 접히는가 — 접히면 바뀐 블록을 알아내는 일(본문 읽기)을 건너뛸 수 있다(UP-2). 접는 조건은 `recordCoalescedActivity` 와 같다. */
export async function wouldCoalesce(tx: Tx, ctx: ActivityActor, input: Pick<ActivityInput, 'pageId' | 'type'>): Promise<boolean> {
  const recent = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM activity_event
      WHERE page_id = $1 AND actor_id = $2 AND type = $3 AND created_at > now() - make_interval(mins => $4)
      LIMIT 1`,
    [input.pageId, ctx.userId, input.type, ACTIVITY_COALESCE_MINUTES],
  )
  return recent !== null
}

export type StoredEvent = {
  readonly id: string
  readonly actorId: string | null
  readonly type: string
  readonly payload: Record<string, unknown>
  readonly createdAt: Date
}

/**
 * id 로 이벤트를 읽는다 — 인박스가 보여줄 것을 찾을 때.
 *
 * `created_at` 없이 id 로만 찾으므로 파티션을 전부 본다. 지금은 셋뿐이고(연 2개 + DEFAULT) 인박스 한 쪽이 묻는 id 도
 * 수십 개다. 파티션이 늘면 알림이 이벤트 시각을 함께 들고 다니게 바꾼다(§7).
 */
export async function readEvents(tx: Tx, ids: readonly string[]): Promise<Map<string, StoredEvent>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.query<{
    id: string
    actor_id: string | null
    type: string
    payload: Record<string, unknown>
    created_at: Date
  }>(
    `SELECT id, actor_id, type, payload, created_at FROM activity_event WHERE id = ANY($1::uuid[])`,
    [ids],
  )
  return new Map(
    rows.map((r) => [r.id, { id: r.id, actorId: r.actor_id, type: r.type, payload: r.payload, createdAt: r.created_at }]),
  )
}
