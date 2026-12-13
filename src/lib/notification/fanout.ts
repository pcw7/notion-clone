/**
 * 팬아웃 — 활동 이벤트 하나에서 받을 사람을 고른다 (F-11-08 · 코멘트 3조각)
 *
 * 정본: 00-canonical-data-model.md §3.8 배달 파이프라인(3단 필터 · 순서 고정) · 불변식 N1~N3
 *
 * ──────────────────────────────────────────────────────────────────────
 * 3단 중 여기서 하는 것은 ① 뿐이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본의 순서: ① 대상자 산출(`subscription.level` + 직접 트리거) → ② **배달 시점** 권한 재검사 → ③ presence 로 활성
 * 뷰어 억제.
 *
 *   · **②는 인박스를 읽을 때 한다**(`inbox.ts`). 인앱 인박스에는 "배달 시점"이 따로 없다 — 사용자가 보는 순간이
 *     배달이다. 게다가 팬아웃 시점에는 받는 사람의 **세션이 없어** `effective()` 를 부를 수도 없다(불변식 A9:
 *     "effective() 의 입력은 user_id 가 아니다"). 정본 §3.8 에 그 보강을 적었다
 *   · **③은 만들 때 한다**(AW-2 · 정본 §3.7 presence [보강 AW-2]) — 그 페이지를 **보이는 탭으로** 보고 있는 사람의 알림은 **읽음으로**
 *     만든다(`presence-registry.ts` 의 Valkey 기록 · 지우지 않는다 — 인박스에는 남는다). 다른 사람의 활동이 그 페이지에서 일으킨 것만
 *     (코멘트 · 멘션 · 담당) — 접근 요청 · 허락은 그 사람에게 온 일이고 리마인더는 시각이 일으킨다. 순서는 정본과 다르게 보이지만
 *     ②가 읽을 때라 ③이 먼저 정해질 뿐이다 — 읽을 때 볼 수 없으면 읽음이든 아니든 보이지 않는다
 *
 * ──────────────────────────────────────────────────────────────────────
 * 누가 받는가 (코멘트)
 * ──────────────────────────────────────────────────────────────────────
 *
 *   직접 트리거 — **그 스레드에 글을 쓴 사람들**(스레드를 연 사람 + 코멘트 작성자들). 구독 행이 없어도 받는다
 *   구독      — 그 페이지를 `all_comments` 로 따르는 사람들
 *   빼는 것    — 나 자신 · `none` 으로 뮤트한 사람(N1: 명시적 none 이 이긴다)
 *
 * 둘 다인 사람은 `comment_reply` 다 — 더 직접적인 쪽을 고른다.
 *
 * 알림은 **한 사람당 한 행**이다. 같은 스레드의 알림을 하나로 접는 것은 조회 시점이고(N2 · `group_key`), 저장은
 * 개별이다 — 인기 페이지의 팬아웃이 한 행의 잠금을 두고 줄 서지 않게 한다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'
import { activeViewersOf } from '../collab/presence-registry.ts'
import { recordActivity, type ActivityActor } from './activity.ts'
import { subscribersOf } from './subscription.ts'

/** 정본 §3.8 `notification.kind` 의 목록. 0020 · 0033 의 CHECK 과 같다(`notification.db.test.ts` 가 대조한다). */
export const NOTIFICATION_KINDS = [
  'mention',
  'comment',
  'comment_reply',
  'page_update',
  'invite',
  'reminder',
  'person_property_assigned',
  'suggestion',
  // 접근 요청(7e-1) — 관리자에게 온 요청 · 요청한 사람에게 온 허락.
  'access_requested',
  'access_granted',
  // 버튼 · DB automation 의 알림 보내기 액션(AN-1 · 0130) — 실행마다 따로 간다.
  'automation',
  // 검증 만료(VF-3 · 0134) — 소유자(비었으면 검증한 사람)에게 한 번.
  'verification_expired',
  // 반복 템플릿이 멈췄다(RP-3 · 0176) — 정한 사람(떠났으면 표의 구조를 고칠 수 있는 사람)에게 멈출 때마다 한 번.
  'template_repeat_paused',
  // 운영자가 이 페이지의 웹 공개를 내렸다 · 되살렸다(MN-1 · 0200) — 페이지를 공유할 수 있는 사람(접근 요청의 승인자)에게 조치마다 한 번.
  'page_taken_down',
  'page_reinstated',
  // 멤버가 게스트 초대를 요청했다(RQ-4 · 0202) — 그 페이지를 공유할 수 있는 owner · 멤버 관리자에게 요청마다 한 번.
  'guest_requested',
] as const
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number]

/** 한 스레드의 알림을 조회 시점에 묶는 열쇠(N2). */
export const discussionGroupKey = (discussionId: string): string => `discussion:${discussionId}`

export type CommentEvent = {
  readonly pageId: string
  readonly discussionId: string
  readonly commentId: string
  /** 스레드를 연 사람. 첫 코멘트면 글쓴이와 같다. */
  readonly threadStarterId: string
  /** 앵커가 가리키는 본문 블록(페이지 스레드면 페이지 id). */
  readonly blockId: string
  /** 이 코멘트에 멘션된 사람들 — 멘션 알림(`notifyMentions`) 하나만 받는다(같은 코멘트로 알림 둘을 보내지 않는다 · 노션과 같다). */
  readonly mentioned?: readonly string[]
}

/**
 * 코멘트 하나가 만드는 알림. 호출자의 트랜잭션 안에서 — 코멘트와 알림이 함께 커밋된다.
 *
 * @returns 만든 알림 수. 아무도 받지 않으면 0 이고, 이벤트는 그래도 남는다(활동 피드의 소스다).
 */
export async function notifyComment(tx: Tx, ctx: SessionContext, event: CommentEvent): Promise<number> {
  const activity = await recordActivity(tx, ctx, {
    pageId: event.pageId,
    blockId: event.blockId,
    type: 'comment.created',
    // id 만 담는다 — 글을 복제하면 지운 코멘트가 인박스에서 되살아난다(`activity.ts` 머리말).
    payload: { discussion_id: event.discussionId, comment_id: event.commentId },
  })

  const participants = new Set<string>([event.threadStarterId])
  for (const row of await tx.query<{ created_by: string }>(
    `SELECT DISTINCT created_by FROM comment WHERE discussion_id = $1 AND deleted_at IS NULL`,
    [event.discussionId],
  )) {
    participants.add(row.created_by)
  }

  const levels = await subscribersOf(tx, event.pageId)
  const recipients = new Map<string, NotificationKind>()
  for (const userId of participants) {
    if (levels.get(userId) === 'none') continue
    recipients.set(userId, 'comment_reply')
  }
  for (const [userId, level] of levels) {
    if (level !== 'all_comments' || recipients.has(userId)) continue
    recipients.set(userId, 'comment')
  }
  // 내가 쓴 글을 나에게 알리지 않는다.
  recipients.delete(ctx.userId)
  // 멘션된 사람은 멘션 알림으로 받는다
  for (const userId of event.mentioned ?? []) recipients.delete(userId)
  if (recipients.size === 0) return 0

  const groupKey = discussionGroupKey(event.discussionId)
  const viewing = await activeViewersOf(event.pageId, [...recipients.keys()])
  for (const [userId, kind] of recipients) {
    await tx.query(
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], $6, $7, now(), CASE WHEN $8::boolean THEN now() END)`,
      [randomUUID(), userId, ctx.workspaceId, event.pageId, activity.id, kind, groupKey, viewing.has(userId)],
    )
  }
  return recipients.size
}

// ── 멘션 ──────────────────────────────────────────────────────────────

export type MentionEvent = {
  readonly pageId: string
  /** 멘션이 든 블록 중 하나 — 인박스가 미리보기로 그 블록의 글을 읽는다(복제하지 않는다). */
  readonly blockId: string | null
  /** 이 투영에서 이 페이지에 처음 멘션된 사람들(`block/link-edges.ts` 가 차분으로 냈다). 코멘트면 그 코멘트에 새로 든 사람들. */
  readonly userIds: readonly string[]
  /** 이 투영에서 새로 멘션된 그룹들(GM-1) — 그 그룹의 살아 있는 멤버가 받는다. 게스트가 넣은 것은 알리지 않는다. */
  readonly groupIds?: readonly string[]
  /**
   * 코멘트 안의 멘션(API-5 — `comment/discussion.ts`)이면 그 코멘트 · 스레드. 인박스가 미리보기로 그 코멘트의 글을 읽고 그 스레드를 연다
   * (코멘트 알림과 같은 칸 — 글을 복제하지 않는다).
   */
  readonly comment?: { readonly discussionId: string; readonly commentId: string }
}

/** 한 페이지의 멘션 알림을 조회 시점에 묶는 열쇠 — 스레드가 아니라 페이지 단위다. */
export const mentionGroupKey = (pageId: string): string => `mention:${pageId}`

/**
 * 그룹 멘션을 받을 사람들(GM-1) — 이 워크스페이스의 살아 있는 그룹(`deleted_at IS NULL`)의 살아 있는 멤버(`removed_at IS NULL`) 중 이 워크스페이스의
 * 활동 중인 사람 · 나 자신은 뺀다. 문장 하나(그룹이 커도 왕복 하나). 게스트가 넣은 멘션이면 빈 목록이다(게스트는 그룹 목록을 보지 못한다).
 */
export async function groupMemberIds(tx: Tx, ctx: SessionContext, groupIds: readonly string[]): Promise<string[]> {
  if (groupIds.length === 0 || ctx.role === 'guest') return []
  const rows = await tx.query<{ user_id: string }>(
    `SELECT DISTINCT gm.user_id
       FROM group_member gm
       JOIN "group" g ON g.id = gm.group_id AND g.workspace_id = $1 AND g.deleted_at IS NULL
       JOIN workspace_member wm ON wm.user_id = gm.user_id AND wm.workspace_id = $1 AND wm.status = 'active'
      WHERE gm.group_id = ANY($2::uuid[]) AND gm.removed_at IS NULL AND gm.user_id <> $3`,
    [ctx.workspaceId, [...groupIds], ctx.userId],
  )
  return rows.map((r) => r.user_id)
}

/**
 * 본문에 사람 멘션이 새로 생겼을 때의 알림. 투영과 같은 트랜잭션에서(`save-page-body.ts`). 코멘트 안의 멘션도 같다 — 코멘트를 쓰는 명령의
 * 트랜잭션에서(`comment/discussion.ts` · API-5 — 앱 화면과 공개 API 가 같은 명령을 지난다).
 *
 * 받는 사람은 **이 워크스페이스의 살아 있는 멤버**뿐이다 — 편집기가 보낸 id 를 그대로 믿지 않는다. 나간 사람 · 다른
 * 워크스페이스의 uuid 는 edge 에는 남되(노드가 남으니까) 알림은 없다. 뮤트(`none`)는 여기서도 이긴다(N1). 그 페이지를
 * 볼 수 있는지는 인박스가 읽을 때 본다(§3.3-131 — 05 F-05-09: "접근 못 하는 사람은 알림을 받지 않는다").
 *
 * 행위자는 `ctx` 다 — 멘션을 넣은 update 는 미루지 않으므로(`body-write.ts`) 그 참여자의 세션이 여기까지 온다.
 */
export async function notifyMentions(tx: Tx, ctx: SessionContext, event: MentionEvent): Promise<number> {
  const candidates = event.userIds.filter((id) => id !== ctx.userId)
  // 그룹 멘션(GM-1 · 정본 [보강 GM-1]) — 게스트가 넣은 것은 알리지 않는다(게스트는 그룹 목록을 보지 못한다 · 후보에도 없다)
  const groupIds = ctx.role === 'guest' ? [] : [...new Set(event.groupIds ?? [])]
  if (candidates.length === 0 && groupIds.length === 0) return 0

  const people = new Set<string>()
  if (candidates.length > 0) {
    const members = await tx.query<{ user_id: string }>(
      `SELECT user_id FROM workspace_member
        WHERE workspace_id = $1 AND status = 'active' AND user_id = ANY($2::uuid[])`,
      [ctx.workspaceId, candidates],
    )
    for (const m of members) people.add(m.user_id)
  }
  // 그룹이 둘이어도 한 사람은 한 번(DISTINCT), 직접 멘션과도 한 번(Set)
  for (const id of await groupMemberIds(tx, ctx, groupIds)) people.add(id)
  const levels = await subscribersOf(tx, event.pageId)
  const recipients = [...people].filter((id) => levels.get(id) !== 'none')
  if (recipients.length === 0) return 0

  const activity = await recordActivity(tx, ctx, {
    pageId: event.pageId,
    blockId: event.blockId,
    type: 'user.mentioned',
    payload: {
      ...(event.blockId === null ? {} : { block_id: event.blockId }),
      ...(event.comment === undefined ? {} : { discussion_id: event.comment.discussionId, comment_id: event.comment.commentId }),
    },
  })
  const groupKey = mentionGroupKey(event.pageId)
  const viewing = await activeViewersOf(event.pageId, recipients)
  // 받는 사람이 몇이든 문장 하나(그룹이 커도 행마다 왕복하지 않는다 · GM-1)
  await tx.query(
    `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
     SELECT gen_random_uuid(), r.user_id, $2, $3, ARRAY[$4::uuid], 'mention', $5, now(), CASE WHEN r.user_id = ANY($6::uuid[]) THEN now() END
       FROM unnest($1::uuid[]) AS r(user_id)`,
    [recipients, ctx.workspaceId, event.pageId, activity.id, groupKey, [...viewing]],
  )
  return recipients.length
}

// ── 접근 요청 (7e-1 · F-06-15) ─────────────────────────────────────────

/** 한 페이지에 온 접근 요청들을 조회 시점에 한 줄로 접는 열쇠 — 관리자의 인박스. */
export const accessRequestGroupKey = (pageId: string): string => `access_request:${pageId}`
/** 요청한 사람에게 온 허락의 열쇠. */
export const accessGrantedGroupKey = (pageId: string): string => `access_granted:${pageId}`

export type AccessRequestEvent = {
  readonly pageId: string
  readonly requestId: string
  /** 알림을 받을 관리자들 — 고르는 곳은 `permissions/access-request.ts` 다(정본 §3.3 [보강] 접근 요청 ⑤). */
  readonly recipients: readonly string[]
}

/**
 * 접근 요청이 왔다 — 관리자들의 인박스로. 요청과 같은 트랜잭션에서.
 *
 * **구독과 무관하다**(정본 §3.8 [보강] 접근 요청의 알림 ①) — 요청은 페이지의 변경이 아니라 그 사람들에게 온 일이다. 뮤트한
 * 페이지의 요청도 간다. 요청한 사람 자신은 받지 않는다(관리자가 스스로 요청할 일은 없지만 명령이 막는 것과 별개로 빼 둔다).
 * 요청한 사람은 워크스페이스 밖의 사람일 수 있다(7g-2) — 그래서 세션이 아니라 행위자(`ActivityActor`)를 받는다.
 *
 * @returns 만든 알림 수. 받을 사람이 없어도 이벤트는 남는다.
 */
export async function notifyAccessRequested(tx: Tx, ctx: ActivityActor, event: AccessRequestEvent): Promise<number> {
  const activity = await recordActivity(tx, ctx, {
    pageId: event.pageId,
    type: 'access.requested',
    payload: { request_id: event.requestId },
  })
  const recipients = [...new Set(event.recipients)].filter((id) => id !== ctx.userId)
  await insertNotifications(tx, ctx, event.pageId, activity.id, 'access_requested', accessRequestGroupKey(event.pageId), recipients)
  return recipients.length
}

/** 게스트 초대 요청의 알림 열쇠 — 요청마다 따로 선다(요청마다 들일 이메일이 다르다 · 접근 요청처럼 페이지 하나로 접지 않는다). */
export const guestRequestGroupKey = (requestId: string): string => `guest_request:${requestId}`

/**
 * 멤버가 게스트 초대를 요청했다(RQ-4) — 허락할 수 있는 관리자들의 인박스로. 요청과 같은 트랜잭션에서. 구독과 무관하다(접근 요청과 같다).
 * 요청한 사람 자신은 받지 않는다. payload 는 요청 id 하나 — 이메일 · 레벨 · 메시지는 읽을 때 요청 행에서(N3).
 *
 * @returns 만든 알림 수. 받을 사람이 없어도 이벤트는 남는다.
 */
export async function notifyGuestRequested(tx: Tx, ctx: ActivityActor, event: AccessRequestEvent): Promise<number> {
  const activity = await recordActivity(tx, ctx, {
    pageId: event.pageId,
    type: 'access.guest_requested',
    payload: { request_id: event.requestId },
  })
  const recipients = [...new Set(event.recipients)].filter((id) => id !== ctx.userId)
  await insertNotifications(tx, ctx, event.pageId, activity.id, 'guest_requested', guestRequestGroupKey(event.requestId), recipients)
  return recipients.length
}

/** 요청이 허락됐다 — 요청한 사람의 인박스로. 허락과 같은 트랜잭션에서. 무시에는 알림이 없다(요청한 사람에게 알리지 않는다). */
export async function notifyAccessGranted(
  tx: Tx,
  ctx: SessionContext,
  event: { readonly pageId: string; readonly requestId: string; readonly requesterId: string },
): Promise<void> {
  const activity = await recordActivity(tx, ctx, {
    pageId: event.pageId,
    type: 'access.granted',
    payload: { request_id: event.requestId },
  })
  await insertNotifications(tx, ctx, event.pageId, activity.id, 'access_granted', accessGrantedGroupKey(event.pageId), [event.requesterId])
}

// ── 운영 조치 (MN-1 · F-17-09) ───────────────────────────────────────────

/** 한 페이지의 운영 조치 알림을 조회 시점에 한 줄로 접는 열쇠. 내림과 되살림은 따로 선다(다른 일이다). */
export const moderationGroupKey = (action: 'taken_down' | 'reinstated', pageId: string): string => `moderation:${action}:${pageId}`

/**
 * 운영자가 페이지의 웹 공개를 내렸다 · 되살렸다 — 그 페이지를 공유할 수 있는 사람들의 인박스로(정본 §3.3 [보강 MN-1]). 조치와 같은 트랜잭션에서.
 *
 * **행위자는 없다**(`userId: null`) — 운영자는 워크스페이스의 주체가 아니다. 활동 이벤트의 payload 는 까닭 코드 하나뿐이다: 운영자 이름 · 메모 ·
 * 신고 내용 · 신고자는 어디에도 싣지 않는다. 구독 · 뮤트와 무관하다(접근 요청과 같다 — 그 사람들에게 온 일이다).
 *
 * @returns 만든 알림 수. 받을 사람이 없어도 이벤트는 남는다.
 */
export async function notifyModerationAction(
  tx: Tx,
  ctx: ActivityActor,
  event: { readonly pageId: string; readonly action: 'taken_down' | 'reinstated'; readonly reason: string | null; readonly recipients: readonly string[] },
): Promise<number> {
  const activity = await recordActivity(tx, ctx, {
    pageId: event.pageId,
    type: event.action === 'taken_down' ? 'moderation.taken_down' : 'moderation.reinstated',
    payload: event.reason === null ? {} : { reason: event.reason },
  })
  const recipients = [...new Set(event.recipients)]
  await insertNotifications(
    tx,
    ctx,
    event.pageId,
    activity.id,
    event.action === 'taken_down' ? 'page_taken_down' : 'page_reinstated',
    moderationGroupKey(event.action, event.pageId),
    recipients,
  )
  return recipients.length
}

// ── 공유 초대 (SN-1 · F-11-07) ──────────────────────────────────────────

/** 한 페이지에 받은 초대를 조회 시점에 한 줄로 접는 열쇠 — 받은 사람의 인박스. */
export const inviteGroupKey = (pageId: string): string => `invite:${pageId}`

/**
 * 누가 이 페이지를 나에게 공유했다 — 받은 사람의 인박스로(정본 §3.8 [보강 SN-1]). 부여와 같은 트랜잭션에서(`permissions/acl.ts`).
 *
 * 이벤트 종류는 `access.granted` 를 쓴다(접근 요청의 허락과 같은 "권한이 주어졌다" — 알림의 `kind` 만 `invite` 다 · 마이그레이션이 없다). payload 는
 * 준 레벨 하나(코드 — 글이 아니다). 구독과 무관하다 — 그 사람에게 온 일이다. 받는 사람이 보고 있는 페이지여도 읽음으로 만들지 않는다.
 */
export async function notifyInvited(
  tx: Tx,
  ctx: SessionContext,
  event: { readonly pageId: string; readonly recipientId: string; readonly level: string },
): Promise<void> {
  const activity = await recordActivity(tx, ctx, {
    pageId: event.pageId,
    type: 'access.granted',
    payload: { level: event.level },
  })
  await insertNotifications(tx, ctx, event.pageId, activity.id, 'invite', inviteGroupKey(event.pageId), [event.recipientId])
}

// ── 담당 (6h · F-11-08) ─────────────────────────────────────────────────

/** 한 행 · 한 사람 칸의 담당 알림을 조회 시점에 접는 열쇠. */
export const assignGroupKey = (rowId: string, propertyId: string): string => `assign:${rowId}:${propertyId}`

export type AssignEvent = {
  readonly rowId: string
  readonly propertyId: string
  /** 그 칸에 새로 든 사람(쓰기 전에 없던 사람). 쓴 사람 자신은 여기서 뺀다. */
  readonly userIds: readonly string[]
}

/**
 * 사람 칸에 새로 든 사람에게 — 셀 쓰기와 같은 트랜잭션에서(`row.ts`). 정본 §3.8 [보강] 담당 알림.
 *
 * **구독과 무관하다**(③) — 11 *"개별 사용자가 이 알림을 끌 수 없다"*. 뮤트한 행의 담당도 간다. 받는 사람이 이 워크스페이스의 활동 중인
 * 사람인지는 칸을 쓰는 트랜잭션이 이미 봤다(`peopleIssuesIn`). 그 행을 볼 수 있는지는 인박스가 읽을 때 본다(④).
 *
 * @returns 만든 알림 수. 받을 사람이 없으면 이벤트도 남기지 않는다(알림의 근거일 뿐이다 · ②).
 */
export async function notifyAssigned(tx: Tx, ctx: ActivityActor, event: AssignEvent): Promise<number> {
  const recipients = [...new Set(event.userIds)].filter((id) => id !== ctx.userId)
  if (recipients.length === 0) return 0
  const activity = await recordActivity(tx, ctx, {
    pageId: event.rowId,
    type: 'person.assigned',
    payload: { property_id: event.propertyId },
  })
  await insertNotifications(
    tx,
    ctx,
    event.rowId,
    activity.id,
    'person_property_assigned',
    assignGroupKey(event.rowId, event.propertyId),
    recipients,
    await activeViewersOf(event.rowId, recipients),
  )
  return recipients.length
}

// ── 제안 (SG-4 · F-11-16) ───────────────────────────────────────────────

/** 한 사람이 한 페이지에 낸 제안들의 알림을 조회 시점에 접는 열쇠. */
export const suggestionGroupKey = (pageId: string, authorId: string): string => `suggestion:${pageId}:${authorId}`
/** 한 페이지에서 수락된 제안들의 열쇠 — 만든 쪽(created)과 섞이지 않게 따로. */
export const suggestionAcceptedGroupKey = (pageId: string): string => `suggestion_accepted:${pageId}`

export type SuggestionCreatedEvent = {
  readonly pageId: string
  /** 이 투영에서 처음 본 제안들 — 제안한 사람마다 묶어 알린다. */
  readonly suggestions: readonly { readonly id: string; readonly authorId: string }[]
}

/**
 * 새 제안이 생겼다 — 페이지를 `all_comments` 로 따르는 멤버에게(코멘트와 같은 수준). 투영과 같은 트랜잭션에서.
 * 이벤트는 sid 마다 하나, 알림은 (제안한 사람 · 받는 사람)마다 하나다 — 한 번에 여러 sid 가 생겨도 한 줄이다.
 * 제안한 사람 자신은 받지 않고, 나간 사람도 받지 않는다. 뮤트(`none`) · `replies_and_mentions` 는 받지 않는다.
 *
 * @returns 만든 알림 수.
 */
export async function notifySuggestionsCreated(tx: Tx, ctx: SessionContext, event: SuggestionCreatedEvent): Promise<number> {
  if (event.suggestions.length === 0) return 0
  const levels = await subscribersOf(tx, event.pageId)
  const subscribers = [...levels].filter(([, level]) => level === 'all_comments').map(([userId]) => userId)
  const members =
    subscribers.length === 0
      ? []
      : (
          await tx.query<{ user_id: string }>(
            `SELECT user_id FROM workspace_member WHERE workspace_id = $1 AND status = 'active' AND user_id = ANY($2::uuid[])`,
            [ctx.workspaceId, subscribers],
          )
        ).map((m) => m.user_id)

  const byAuthor = new Map<string, string[]>()
  for (const s of event.suggestions) byAuthor.set(s.authorId, [...(byAuthor.get(s.authorId) ?? []), s.id])

  let made = 0
  for (const [authorId, ids] of byAuthor) {
    const eventIds: string[] = []
    for (const id of ids) {
      const activity = await recordActivity(tx, { workspaceId: ctx.workspaceId, userId: authorId }, {
        pageId: event.pageId,
        type: 'suggestion.created',
        payload: { suggestion_id: id },
      })
      eventIds.push(activity.id)
    }
    const recipients = members.filter((id) => id !== authorId)
    if (recipients.length === 0) continue
    const viewing = await activeViewersOf(event.pageId, recipients)
    for (const userId of recipients) {
      await tx.query(
        `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
         VALUES ($1, $2, $3, $4, $5::uuid[], 'suggestion', $6, now(), CASE WHEN $7::boolean THEN now() END)`,
        [randomUUID(), userId, ctx.workspaceId, event.pageId, eventIds, suggestionGroupKey(event.pageId, authorId), viewing.has(userId)],
      )
      made++
    }
  }
  return made
}

export type SuggestionAcceptedEvent = {
  readonly pageId: string
  /** 이번 수락 호출이 `accepted` 로 적은 제안들. */
  readonly suggestions: readonly { readonly id: string; readonly authorId: string }[]
}

/**
 * 제안이 수락됐다 — 제안한 사람에게(수락한 사람 자신은 빼고 · 나간 사람도 뺀다). 수락 명령과 같은 트랜잭션에서.
 * 제안한 사람마다 알림 하나 · 이벤트 하나(그 사람의 첫 제안을 가리킨다). 구독 수준과 무관하다 — 내 제안의 결과다.
 *
 * @returns 만든 알림 수.
 */
export async function notifySuggestionsAccepted(tx: Tx, ctx: SessionContext, event: SuggestionAcceptedEvent): Promise<number> {
  const byAuthor = new Map<string, string[]>()
  for (const s of event.suggestions) {
    if (s.authorId === ctx.userId) continue
    byAuthor.set(s.authorId, [...(byAuthor.get(s.authorId) ?? []), s.id])
  }
  if (byAuthor.size === 0) return 0
  const members = new Set(
    (
      await tx.query<{ user_id: string }>(
        `SELECT user_id FROM workspace_member WHERE workspace_id = $1 AND status = 'active' AND user_id = ANY($2::uuid[])`,
        [ctx.workspaceId, [...byAuthor.keys()]],
      )
    ).map((m) => m.user_id),
  )
  const viewing = await activeViewersOf(event.pageId, [...members])
  let made = 0
  for (const [authorId, ids] of byAuthor) {
    if (!members.has(authorId)) continue
    const activity = await recordActivity(tx, ctx, {
      pageId: event.pageId,
      type: 'suggestion.accepted',
      payload: { suggestion_id: ids[0] as string },
    })
    await insertNotifications(tx, ctx, event.pageId, activity.id, 'suggestion', suggestionAcceptedGroupKey(event.pageId), [authorId], viewing)
    made++
  }
  return made
}

async function insertNotifications(
  tx: Tx,
  ctx: ActivityActor,
  pageId: string,
  eventId: string,
  kind: NotificationKind,
  groupKey: string,
  recipients: readonly string[],
  /** 지금 그 페이지를 보는 사람(배달 3단 ③) — 이들의 알림은 읽음으로 만든다. */
  viewing: ReadonlySet<string> = new Set(),
): Promise<void> {
  for (const userId of recipients) {
    await tx.query(
      `INSERT INTO notification (id, recipient_id, workspace_id, page_id, event_ids, kind, group_key, created_at, read_at)
       VALUES ($1, $2, $3, $4, ARRAY[$5::uuid], $6, $7, now(), CASE WHEN $8::boolean THEN now() END)`,
      [randomUUID(), userId, ctx.workspaceId, pageId, eventId, kind, groupKey, viewing.has(userId)],
    )
  }
}
