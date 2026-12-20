/**
 * 접근 요청 — Teamspace · 게스트 · 그룹 7e-1조각 (F-06-15)
 *
 * 정본: 00-canonical-data-model.md §3.3 `access_request` · [보강] 접근 요청의 길 ①~⑧ · §3.8 [보강] 접근 요청의 알림
 *       06-permissions-sharing.md F-06-15 *"권한이 없거나 부족한 사용자가 스스로 요청을 보내고, 승인 권한자가 승인 · 거부하는
 *       비동기 권한 부여 경로"*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 요청 → 허락 · 무시
 * ──────────────────────────────────────────────────────────────────────
 *
 * 이 워크스페이스의 사람이 볼 수 없는 살아 있는 페이지의 주소를 열면 "권한이 없습니다"와 요청 버튼을 본다(제목은 보지 않는다).
 * 누르면 대기 중인 요청이 하나 생기고, **이름이 걸린 관리자**(`approversOf`)의 인박스로 알림이 간다. 그 페이지를 공유할 수 있는
 * 사람(`manage_perm`)은 누구든 공유 패널에서 요청을 보고 레벨을 골라 허락하거나 무시한다.
 *
 *   · **허락은 공유 설정의 부여를 거친다**(`grantAccessIn`) — 게이트 · 게스트의 레벨 상한 · 사용자 주체 규칙이 같은 한 곳에서.
 *     이미 그 사람에게 직접 준 행이 고른 레벨을 품으면 쓰지 않는다 — 허락이 권한을 낮추지 않는다
 *   · **무시는 알리지 않는다** — 무시된 뒤 하루 동안 요청한 사람에게는 "보냈습니다"로 보이고 새 요청을 받지 않는다(스팸 억제와
 *     같은 규칙이다). 하루가 지나면 다시 보낼 수 있다
 *   · 대기 중인 요청은 (페이지, 사람, 종류)마다 하나다(0033 의 부분 UNIQUE) — 다시 눌러도 새 알림이 가지 않는다
 *
 * **풀페이지 데이터베이스도 요청의 대상이다**(RQ-2) — 데이터베이스는 자기 ACL 을 갖고 따로 공유한다(정본 [보강] 데이터베이스의 레벨 ④).
 * 요청 · 알림 받는 사람 · 목록 · 허락(부여가 그 데이터베이스 노드에 쓰인다) · 무시가 페이지와 같은 문을 지난다. 인라인 데이터베이스는
 * 아니다(부모 페이지의 권한을 상속한다 — 그 주소는 404). **밖의 사람은 페이지뿐이다**(정본 [보강] ⑩ (b) — 데이터베이스 주소는 404).
 * 라우트의 `pageId` 는 노드 id 다 — 데이터베이스 id 도 그대로 받는다.
 *
 * 볼 수 없는 페이지에 요청을 받는다는 것은 **그 id 의 페이지가 있다**를 알려 준다는 뜻이다. 그 말은 이 워크스페이스의 사람에게만
 * (세션이 0단계를 지났다) · 주소를 가진 사람에게만 하고, 제목은 싣지 않는다(정본 [보강] ②). 휴지통 · 다른 워크스페이스 · 없는
 * id 는 여전히 없는 페이지다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 종류는 둘이다 — 무엇이 없어서 요청하는가 (7e-2)
 * ──────────────────────────────────────────────────────────────────────
 *
 *   `page_access` — 볼 수 없는 사람이 요청 화면에서(7e-1). 볼 수 있게 되면 필요 없다
 *   `edit_access` — **볼 수는 있지만 고칠 수 없는** 사람(읽기 · 댓글)이 공유 패널에서(7e-2 · F-06-15 *"Request edit access"*).
 *                   요청 레벨은 편집이다. 고칠 수 있게 되면 필요 없다. 볼 수 없는 사람은 이 종류로 요청하지 못한다(`not_found` —
 *                   요청 화면의 `page_access` 가 그 길이다)
 *
 * 둘은 같은 문을 지난다 — 열린 요청(종류마다) · 알림 받는 사람 · 목록 · 처리 · 쿨다운. 갈라지는 곳은 `SATISFIED_BY`(무엇을
 * 가졌으면 요청이 필요 없는가)와 `REQUESTED_LEVEL` 둘뿐이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 워크스페이스 밖의 사람 (7g-2)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 로그인했지만 이 워크스페이스에 멤버십이 없거나 떠난 사람도 페이지 주소에서 접근을 요청한다 — 정책
 * (`security_policy.allow_nonmember_page_access_request`)이 허락할 때만(정본 [보강] ⑩). 그 사람에게는 세션이 없으므로 요청은
 * 신원(`OutsiderContext`)으로 쓴다 — 판정이 아니다(볼 수 있는지는 물을 것도 없다 · 아무것도 못 본다). 종류는 `page_access` 하나.
 *
 *   · 목록 · 알림 · 쿨다운 · 처리의 문은 위와 같다. 목록은 그 줄에 "워크스페이스 밖"(`outsider`)을 싣는다
 *   · **허락하면 게스트로 들어온다** — 멤버십 → 부여를 한 트랜잭션에(`admitGuestIn` — 이메일로 게스트를 들이는 길과 같은 도우미).
 *     레벨은 편집까지 — 전체 권한은 `guest_level` 이고 멤버십도 남지 않는다
 *   · 정책을 끄면 새 요청을 받지 않고, 대기 중인 밖의 요청은 목록에서 빠지며 처리할 수 없다(`not_found`). 상태는 그대로다
 *   · 떠난 사람도 밖의 사람이다 — 멤버일 때 보낸 접근 요청은 이제 밖의 요청으로 선다. 떠난 사람의 편집 요청은 세우지 않는다
 */

import { randomUUID } from 'node:crypto'

import type { OutsiderContext } from '../auth/outsider-context.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import type { ActivityActor } from '../notification/activity.ts'
import { notifyAccessGranted, notifyAccessRequested } from '../notification/fanout.ts'
import { admitGuestIn } from '../workspace/guest.ts'
import { readSecurityPolicyIn } from '../workspace/security-policy.ts'
import { directGrantCovers, grantAccessIn, shareGateIn } from './acl.ts'
import { effectiveCaps, groupManagersOf, membersWith, namedManagersOf } from './effective.ts'
import { can, type Capability, type Level } from './levels.ts'
import { PENDING_REQUESTS_MAX, REQUESTS_PER_HOUR_MAX, parseRequestMessage } from './access-request-message.ts'

/** 무시된 요청 뒤 새 요청을 받지 않는 시간(정본 [보강] 접근 요청 ③). */
export const REREQUEST_AFTER_IGNORE_HOURS = 24

/** 이 조각들이 다루는 요청 종류(머리말). 정본의 나머지 셋(가입 · 멤버 추가 · 게스트 추가) 가운데 멤버 추가는 `workspace/member-request.ts`(RQ-3)가 따로 다룬다(페이지가 없다). */
export const ACCESS_REQUEST_KINDS = ['page_access', 'edit_access'] as const
export type AccessRequestKind = (typeof ACCESS_REQUEST_KINDS)[number]

/** 요청한 사람 하나의 수 제한이 세는 종류 — 페이지 접근 · 편집 권한 + 멤버 추가(RQ-3) + 게스트 추가(RQ-4) + 게스트의 멤버 요청(RQ-5). */
const RATE_LIMITED_KINDS: readonly string[] = [...ACCESS_REQUEST_KINDS, 'add_member', 'add_guest', 'join_workspace']

export function isAccessRequestKind(raw: unknown): raw is AccessRequestKind {
  return typeof raw === 'string' && (ACCESS_REQUEST_KINDS as readonly string[]).includes(raw)
}

/** 이것을 가졌으면 그 종류의 요청은 필요 없다 — 요청을 받을지 · 목록에 세울지를 이것으로 가른다. */
const SATISFIED_BY: Readonly<Record<AccessRequestKind, Capability>> = {
  page_access: 'view',
  edit_access: 'edit_content',
}

/**
 * 요청한 레벨 — 접근 요청은 고르지 않는다(허락하는 사람이 고른다), 편집 요청은 편집이다. 허락할 때의 기본값이 된다.
 * 데이터베이스의 편집 요청은 **내용 편집**(`edit_content` — 행 · 셀을 고친다 · 구조는 아니다)이다 — `SATISFIED_BY` 가 묻는 능력과 같은 레벨.
 */
function requestedLevelOf(kind: AccessRequestKind, node: RequestNodeKind): Level | null {
  if (kind === 'page_access') return null
  return node === 'database' ? 'edit_content' : 'edit'
}

/**
 * 허락할 때 고를 수 있는 레벨 — 페이지의 네 레벨 + 데이터베이스의 "내용 편집"(RQ-2). 노드에 줄 수 없는 레벨은 `grantAccessIn` 이
 * `invalid_level` 로 거부한다(페이지에 `edit_content` · 데이터베이스는 여섯 레벨). 게스트에게 전체 권한은 `guest_level`.
 * "만들기만"(`create`)은 고르지 않는다 — 접근 요청의 답이 아니다(표를 열되 자기 행만 본다 · 규칙과 함께 쓰는 레벨).
 */
export const APPROVE_LEVELS = ['view', 'comment', 'edit_content', 'edit', 'full_access'] as const
export type ApproveLevel = (typeof APPROVE_LEVELS)[number]

function isApproveLevel(raw: unknown): raw is ApproveLevel {
  return typeof raw === 'string' && (APPROVE_LEVELS as readonly string[]).includes(raw)
}

/** 요청의 대상이 되는 노드의 종류 — 페이지, 또는 **풀페이지 데이터베이스**(RQ-2). */
export type RequestNodeKind = 'page' | 'database'

/**
 * 요청의 대상이 될 수 있는 노드인가 — 이 워크스페이스의 **살아 있는** 페이지 또는 풀페이지 데이터베이스(그 종류를 돌려준다 · 아니면
 * null). 휴지통의 노드는 없는 노드와 같다(정본 [보강] ⑧). **보관된 teamspace 의 노드도 아니다** — 아무도 못 보고 되살릴 사람만 그
 * 존재를 본다(정본 §3.3 [보강] `teamspace.archived_at` · 7c-6). 요청 화면이 그 존재를 알리면 안 되고, 허락할 사람도 없다.
 *
 * **인라인 데이터베이스는 아니다**(RQ-2 · 정본 [보강 I-1] ① — 부모 페이지의 권한을 상속하고 자기 ACL 행을 갖지 않는다). 공유할 곳이
 * 부모 페이지이므로 그 주소는 여전히 404 다. 링크 한 줄(TI-1 — 본문 안인데 `is_inline = false`)도 같다 — 판정은 열이 아니라 자리(`parent_type`)로 한다.
 */
export async function liveNode(tx: Tx, workspaceId: string, nodeId: string): Promise<RequestNodeKind | null> {
  const row = await tx.queryMaybe<{ type: RequestNodeKind }>(
    `SELECT b.type
       FROM block b
       JOIN block r ON r.id = COALESCE(b.ancestor_path[1], b.id)
       LEFT JOIN database d ON d.id = b.id
      WHERE b.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live'
        -- 풀페이지 데이터베이스 = 최상위(parent_type 이 block 이 아니다). 페이지 안의 링크 한 줄(TI-1 — is_inline 이 false 이지만 본문 안)도 부모 페이지의
        -- 권한을 상속하고 자기 ACL 행이 없다 — 펼친 표와 같다(공유할 곳이 부모 페이지)
        AND (b.type = 'page' OR (b.type = 'database' AND d.is_inline = false AND b.parent_type <> 'block'))
        -- 지운 워크스페이스의 페이지는 없는 페이지와 같다(AD-1 ③)
        AND NOT EXISTS (SELECT 1 FROM workspace dw WHERE dw.id = b.workspace_id AND dw.deleted_at IS NOT NULL)
        AND NOT EXISTS (SELECT 1 FROM teamspace t
                         WHERE r.parent_type = 'teamspace' AND t.id = r.parent_id AND t.archived_at IS NOT NULL)`,
    [nodeId, workspaceId],
  )
  return row === null ? null : row.type
}

/**
 * 이 사람의 이 페이지 요청(그 종류)이 열려 있는가 — 대기 중이거나, **하루 안에 무시됐거나**. 둘 다 요청한 사람에게는
 * "보냈습니다"다(무시를 드러내지 않는다 · 머리말).
 */
async function hasOpenRequest(tx: Tx, who: ActivityActor, pageId: string, kind: AccessRequestKind): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(
    `SELECT 1 AS one FROM access_request
      WHERE workspace_id = $1 AND node_id = $2 AND requester_id = $3 AND kind = $5
        AND (status = 'pending'
          OR (status = 'ignored' AND decided_at > now() - make_interval(hours => $4)))
      LIMIT 1`,
    [who.workspaceId, pageId, who.userId, REREQUEST_AFTER_IGNORE_HOURS, kind],
  )
  return row !== null
}

/**
 * 이 종류의 요청을 받을 수 있는 사람인가 — 요청할 것이 있으면 null, 아니면 거부 사유.
 *
 *   page_access — 볼 수 있으면 `has_access`
 *   edit_access — 볼 수 없으면 `not_found`(그 사람의 길은 요청 화면의 접근 요청이다 — 공유 패널의 요청 API 가 요청 화면과 다른
 *                 말을 하지 않는다), 고칠 수 있으면 `has_access`
 *
 * 데이터베이스(RQ-2)는 표를 여는 문이 "볼 수 있거나 만들기만"이다(`getDatabase` · `canOpenDatabase`) — 열 수 있으면 접근 요청은 필요 없다.
 */
async function requestGate(
  tx: Tx,
  ctx: SessionContext,
  pageId: string,
  kind: AccessRequestKind,
  node: RequestNodeKind,
): Promise<AccessRequestFailure | null> {
  const caps = await effectiveCaps(tx, ctx, pageId)
  if (kind === 'edit_access' && !can(caps, 'view')) return 'not_found'
  if (kind === 'page_access' && node === 'database' && can(caps, 'create_child')) return 'has_access'
  return can(caps, SATISFIED_BY[kind]) ? 'has_access' : null
}

export type NoAccessState = {
  /** 이미 요청했는가(대기 중 · 하루 안에 무시됨) — 화면은 버튼 대신 "보냈습니다"를 보인다. */
  readonly requested: boolean
}

/**
 * 볼 수 없는 페이지(또는 풀페이지 데이터베이스 — RQ-2)를 열었을 때의 화면 상태. **요청할 수 있는 노드가 아니면 null** — 없는 것 · 휴지통 ·
 * 다른 워크스페이스 · 인라인 데이터베이스(그 화면은 404 다), 그리고 이미 열 수 있는 것(부르는 쪽이 그린다).
 *
 * `node` — 그 화면이 여는 종류다. 페이지 주소(`/w/…/{id}`)는 `'page'`, 데이터베이스 주소(`/w/…/db/{id}`)는 `'database'` — 다른 종류의 id 는
 * 그 주소에서 없는 것과 같다(주소가 열 수 없는 노드의 존재를 알리지 않는다 · 허락한 뒤 그 주소가 열리지도 않는다).
 */
export async function noAccessState(
  ctx: SessionContext,
  nodeId: string,
  node: RequestNodeKind = 'page',
): Promise<NoAccessState | null> {
  return requestState(ctx, nodeId, 'page_access', node)
}

/**
 * 공유 패널의 "편집 권한 요청"(7e-2) 상태 — 페이지 · 데이터베이스 패널이 같다. **요청할 수 없으면 null** — 볼 수 없거나(패널에 오지 않는다)
 * 이미 고칠 수 있다(관리자 포함) · 살아 있는 요청 대상이 아니다.
 */
export async function editRequestState(ctx: SessionContext, nodeId: string): Promise<NoAccessState | null> {
  return requestState(ctx, nodeId, 'edit_access', null)
}

async function requestState(
  ctx: SessionContext,
  nodeId: string,
  kind: AccessRequestKind,
  expect: RequestNodeKind | null,
): Promise<NoAccessState | null> {
  return withReadTransaction(async (tx) => {
    const node = await liveNode(tx, ctx.workspaceId, nodeId)
    if (node === null || (expect !== null && node !== expect)) return null
    if ((await requestGate(tx, ctx, nodeId, kind, node)) !== null) return null
    return { requested: await hasOpenRequest(tx, ctx, nodeId, kind) }
  })
}

export type AccessRequestFailure =
  /** 요청할 수 있는 페이지가 아니다 — 없거나 · 휴지통이거나 · 다른 워크스페이스 · (편집 요청인데) 볼 수 없다. */
  | 'not_found'
  /** 이미 가졌다 — 볼 수 있다(접근 요청) · 고칠 수 있다(편집 요청). 요청할 것이 없다. */
  | 'has_access'
  /** 메시지가 문자열이 아니거나 다듬은 뒤 500자를 넘는다(RQ-1). */
  | 'invalid_message'
  /** 이 사람이 이 워크스페이스에서 요청을 너무 많이 보냈다 — 지난 1시간에 새 요청 10개 · 열린 요청 30개(RQ-1). */
  | 'rate_limited'

export type AccessRequestResult =
  | {
      readonly ok: true
      /** `sent` — 이번에 새 요청을 만들었는가. 이미 열려 있으면 false 이고 알림도 다시 가지 않는다(화면은 둘 다 "보냈습니다"). */
      readonly value: { readonly sent: boolean }
    }
  | { readonly ok: false; readonly reason: AccessRequestFailure }

/** 이 페이지의 접근을 요청한다(`page_access` · 요청 화면). */
export async function requestPageAccess(ctx: SessionContext, pageId: string, message?: unknown): Promise<AccessRequestResult> {
  return requestAccess(ctx, pageId, 'page_access', message)
}

/** 이 페이지의 편집 권한을 요청한다(`edit_access` · 공유 패널 · 7e-2). */
export async function requestEditAccess(ctx: SessionContext, pageId: string, message?: unknown): Promise<AccessRequestResult> {
  return requestAccess(ctx, pageId, 'edit_access', message)
}

/**
 * 요청을 만든다. 알림은 요청과 같은 트랜잭션에서 관리자들에게 간다.
 *
 * 이미 열린 요청(같은 종류 · 대기 · 하루 안에 무시됨)이 있으면 새로 쓰지 않는다. 동시에 두 번 눌러도 부분 UNIQUE 가 하나만
 * 남긴다(`ON CONFLICT DO NOTHING` — 늦은 쪽은 `sent: false`).
 *
 * `message` — 선택(RQ-1). 다듬은 뒤 500자를 넘거나 문자열이 아니면 `invalid_message`(아무것도 쓰지 않는다 · 존재 여부도 말하지 않는다 —
 * 페이지를 보기 전에 거른다). 이미 열린 요청이 있어 새 줄을 만들지 않으면 메시지는 버려진다(덮어쓰지 않는다).
 */
export async function requestAccess(
  ctx: SessionContext,
  pageId: string,
  kind: AccessRequestKind,
  rawMessage?: unknown,
): Promise<AccessRequestResult> {
  const parsed = parseRequestMessage(rawMessage)
  if (!parsed.ok) return { ok: false, reason: 'invalid_message' }
  return withCommandTransaction(async (tx) => {
    const node = await liveNode(tx, ctx.workspaceId, pageId)
    if (node === null) return { ok: false, reason: 'not_found' } as const
    const refused = await requestGate(tx, ctx, pageId, kind, node)
    if (refused !== null) return { ok: false, reason: refused } as const
    return openRequest(tx, ctx, pageId, kind, node, parsed.message)
  })
}

/**
 * 새 요청을 세울 수 있는가 — 요청한 사람 하나(워크스페이스마다)의 수 제한(RQ-1). 페이지 접근 · 편집 권한 · 밖의 사람 요청에 **멤버 추가
 * 요청(RQ-3 · `workspace/member-request.ts` 가 부른다)을 더해** 함께 센다 — 같은 표 · 같은 상한이다.
 *
 *   · 지난 1시간에 **새로 만든** 요청 `REQUESTS_PER_HOUR_MAX`(10) 개 — 결정된 것도 센다(무시 · 허락한 뒤에도 만든 일은 만든 일이다)
 *   · 지금 열린(`pending`) 요청 `PENDING_REQUESTS_MAX`(30) 개
 *
 * 같은 사람의 요청 둘이 동시에 세고 둘 다 통과하지 않게 (워크스페이스, 사람)을 트랜잭션 잠금으로 줄 세운다 — 기본 격리(READ COMMITTED)라
 * 잠금을 얻은 **뒤의** 질의는 먼저 끝난 쪽의 새 행을 본다. 잠금은 트랜잭션이 끝나면 풀린다.
 */
export async function underRateLimit(tx: Tx, who: ActivityActor): Promise<boolean> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('access-request-rate:' || $1 || ':' || $2, 0))`, [
    who.workspaceId,
    who.userId,
  ])
  const row = await tx.queryOne<{ recent: string; pending: string }>(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '1 hour') AS recent,
            count(*) FILTER (WHERE status = 'pending') AS pending
       FROM access_request
      WHERE workspace_id = $1 AND requester_id = $2 AND kind = ANY($3::text[])
        AND (created_at > now() - interval '1 hour' OR status = 'pending')`,
    [who.workspaceId, who.userId, RATE_LIMITED_KINDS],
  )
  return Number(row.recent) < REQUESTS_PER_HOUR_MAX && Number(row.pending) < PENDING_REQUESTS_MAX
}

/**
 * 요청 행과 알림을 쓴다 — 게이트는 부르는 쪽이 지났다. 이미 열린 요청이 있으면 쓰지 않는다(`sent: false` · 수 제한에 세지 않는다 · 메시지도
 * 덮어쓰지 않는다). 새 줄을 만들 때만 수 제한을 묻는다(`rate_limited`).
 */
async function openRequest(
  tx: Tx,
  who: ActivityActor,
  pageId: string,
  kind: AccessRequestKind,
  node: RequestNodeKind,
  message: string | null,
): Promise<AccessRequestResult> {
  // 잠금(수 제한) 다음에 열린 요청을 본다 — 같은 사람이 같은 페이지를 동시에 눌러도 늦은 쪽이 "이미 있다"로 읽고 제한에 걸리지 않는다.
  const withinLimit = await underRateLimit(tx, who)
  if (await hasOpenRequest(tx, who, pageId, kind)) return { ok: true, value: { sent: false } }
  if (!withinLimit) return { ok: false, reason: 'rate_limited' }

  const row = await tx.queryMaybe<{ id: string }>(
    `INSERT INTO access_request (id, workspace_id, kind, node_id, requester_id, requested_level, message, status, created_at)
     VALUES ($1, $2, $5, $3, $4, $6, $7, 'pending', now())
     ON CONFLICT (node_id, requester_id, kind) WHERE status = 'pending' AND kind <> 'add_guest' DO NOTHING
     RETURNING id`,
    [randomUUID(), who.workspaceId, pageId, who.userId, kind, requestedLevelOf(kind, node), message],
  )
  if (row === null) return { ok: true, value: { sent: false } }

  await notifyAccessRequested(tx, who, {
    pageId,
    requestId: row.id,
    recipients: await approversOf(tx, who.workspaceId, pageId),
  })
  return { ok: true, value: { sent: true } }
}

// ── 워크스페이스 밖의 사람 (7g-2) ─────────────────────────────────────

/** 이 워크스페이스가 밖의 사람의 요청을 받는가 — 정책(행이 없으면 받는다 · 정본 기본값). */
async function outsidersMayRequest(tx: Tx, workspaceId: string): Promise<boolean> {
  return (await readSecurityPolicyIn(tx, workspaceId)).allowNonmemberPageAccessRequest
}

/**
 * 밖의 사람이 페이지 주소를 열었을 때의 화면 상태 — **요청할 수 없으면 null**(그 화면은 404 다): 정책이 껐거나, 이 워크스페이스의
 * 살아 있는 페이지가 아니다(없는 워크스페이스도 여기서 null 이다 — 둘을 가르지 않는다 · `OutsiderContext` 머리말).
 */
export async function outsiderNoAccessState(outsider: OutsiderContext, pageId: string): Promise<NoAccessState | null> {
  return withReadTransaction(async (tx) => {
    if (!(await outsidersMayRequest(tx, outsider.workspaceId))) return null
    // 페이지만 — 데이터베이스 주소는 밖의 사람에게 여전히 404 다(정본 [보강] ⑩ (b) · RQ-2)
    if ((await liveNode(tx, outsider.workspaceId, pageId)) !== 'page') return null
    return { requested: await hasOpenRequest(tx, outsider, pageId, 'page_access') }
  })
}

/**
 * 밖의 사람이 이 페이지의 접근을 요청한다 — 요청 화면의 버튼. 요청할 수 없으면 `not_found`(화면이 404 인 것과 같은 말). 알림 받는
 * 사람 · 열린 요청 · 쿨다운은 멤버의 요청과 같다(`openRequest`).
 */
export async function requestAccessAsOutsider(
  outsider: OutsiderContext,
  pageId: string,
  rawMessage?: unknown,
): Promise<AccessRequestResult> {
  const parsed = parseRequestMessage(rawMessage)
  if (!parsed.ok) return { ok: false, reason: 'invalid_message' }
  return withCommandTransaction(async (tx) => {
    if (!(await outsidersMayRequest(tx, outsider.workspaceId))) return { ok: false, reason: 'not_found' } as const
    // 페이지만(위와 같다) — 데이터베이스 id 는 없는 페이지와 같은 답이다
    if ((await liveNode(tx, outsider.workspaceId, pageId)) !== 'page') return { ok: false, reason: 'not_found' } as const
    return openRequest(tx, outsider, pageId, 'page_access', 'page', parsed.message)
  })
}

/** `u`(요청한 사람)가 워크스페이스 `$1` 의 밖에 있다 — 목록과 처리가 같은 술어를 쓴다. 멈춘 · 초대만 받은 사람은 밖이 아니다. */
const OUTSIDER_SQL = `u.status = 'active' AND u.deleted_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM workspace_member om
                             WHERE om.workspace_id = $1 AND om.user_id = u.id AND om.status <> 'removed')`

/**
 * 요청한 사람이 지금 이 워크스페이스의 **밖**에 있는가 — 멤버십이 없거나 떠났고(`removed`) 계정이 살아 있다(`OUTSIDER_SQL` ·
 * `OutsiderContext` 와 같은 규칙).
 */
async function isOutsider(tx: Tx, workspaceId: string, userId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ one: number }>(`SELECT 1 AS one FROM "user" u WHERE u.id = $2 AND ${OUTSIDER_SQL}`, [
    workspaceId,
    userId,
  ])
  return row !== null
}

/**
 * 요청의 알림을 받을 관리자(정본 [보강] 접근 요청 ⑤) — **이름이 걸린** 사람 중 지금 그 페이지를 공유할 수 있는 사람.
 *
 *   후보 = 사슬에서 사람에게 직접 공유를 품은 레벨을 준 행의 그 사람들(`namedManagersOf`) + 페이지를 만든 사람
 *          + 그룹에 준 그런 행의 작은 그룹 멤버 · teamspace owner(`groupManagersOf` — RQ-6 · 상한을 넘는 그룹은 펼치지 않는다)
 *   없으면 워크스페이스 owner 중 공유할 수 있는 사람
 *
 * 공유 권한을 가진 사람 **전원**이 아니다 — 워크스페이스 최상위 페이지는 모두가 전체 권한이라 요청 하나가 멤버 전원의 인박스로
 * 간다(워크스페이스 주체 · teamspace 멤버 전원 · 큰 그룹은 펼치지 않는다). 알림을 받지 못한 공유 가능자도 공유 패널에서 요청을 본다.
 *
 * 운영 조치의 알림(MN-1 — 테이크다운 · 되살리기)도 같은 사람들에게 간다 — 공개 링크를 켜고 끌 수 있는 사람이 조치를 알아야 한다.
 */
export async function approversOf(
  tx: Tx,
  workspaceId: string,
  pageId: string,
  limits?: { readonly groupLimit?: number; readonly totalLimit?: number },
): Promise<string[]> {
  const page = await tx.queryOne<{ created_by: string | null }>(`SELECT created_by FROM block WHERE id = $1`, [pageId])
  const named = new Set([
    ...(await namedManagersOf(tx, workspaceId, pageId)),
    ...(await groupManagersOf(tx, workspaceId, pageId, limits)),
  ])
  if (page.created_by !== null) named.add(page.created_by)
  const holding = async (candidates: readonly string[]) =>
    [...((await membersWith(tx, workspaceId, [pageId], 'manage_perm', candidates)).get(pageId) ?? [])]

  const approvers = await holding([...named])
  if (approvers.length > 0) return approvers
  const owners = await tx.query<{ user_id: string }>(
    `SELECT user_id FROM workspace_member WHERE workspace_id = $1 AND role = 'owner' AND status = 'active'`,
    [workspaceId],
  )
  return holding(owners.map((o) => o.user_id))
}

/** 공유 패널에 서는 대기 중인 요청 한 줄. */
export type PendingAccessRequest = {
  readonly id: string
  readonly requesterId: string
  readonly name: string
  readonly email: string | null
  /** 요청한 사람이 게스트인가(게스트로 들어올 밖의 사람도) — 화면이 전체 권한을 고를 수 없게 한다(서버는 `grantAccessIn` 이 거부한다). */
  readonly guest: boolean
  /** 워크스페이스 밖의 사람인가(7g-2) — 허락하면 게스트로 들어온다. 화면이 "워크스페이스 밖"과 이메일을 싣는다. */
  readonly outsider: boolean
  readonly kind: AccessRequestKind
  /** 요청한 레벨 — 편집 요청은 `edit`, 접근 요청은 null. 화면이 허락할 레벨의 기본값으로 쓴다. */
  readonly requestedLevel: Level | null
  readonly createdAt: Date
  /**
   * 요청한 사람이 붙인 메시지(RQ-1) — 없으면 null. **허락할 수 있는 사람에게만** 내려간다(이 목록의 게이트 그대로). 알림 · 활동 이벤트
   * 에는 복제하지 않는다(N3) — 읽을 때 이 행에서 읽는다.
   */
  readonly message: string | null
}

export type AccessRequestListResult =
  | { readonly ok: true; readonly value: PendingAccessRequest[] }
  | { readonly ok: false; readonly reason: 'not_found' | 'forbidden' }

/**
 * 이 페이지의 대기 중인 요청 — 그 페이지를 공유할 수 있는 사람에게만(공유 설정의 게이트 그대로). 오래된 것부터.
 *
 * **세우지 않는 것**(정본 [보강] ⑦): 이미 가진 사람의 요청 — 볼 수 있게 된 사람의 접근 요청 · 고칠 수 있게 된 사람의 편집 요청
 * (판정과 같은 규칙으로 센다 — `membersWith`). 상태를 바꾸지 않고 읽을 때 거른다 — 다시 잃으면 그 요청이 다시 선다.
 *
 * **밖의 사람의 요청**(7g-2 — 멤버십이 없거나 떠난 사람)은 접근 요청만, 정책이 허락할 때만 선다. 초대만 받은 · 계정이 죽은
 * 사람의 요청은 세우지 않는다.
 */
export async function listAccessRequests(ctx: SessionContext, pageId: string): Promise<AccessRequestListResult> {
  return withReadTransaction(async (tx) => {
    if ((await liveNode(tx, ctx.workspaceId, pageId)) === null) return { ok: false, reason: 'not_found' } as const
    const denied = await shareGateIn(tx, ctx, pageId)
    if (denied !== null) return { ok: false, reason: denied } as const

    const rows = await tx.query<{
      id: string
      requester_id: string
      name: string
      email: string | null
      role: string | null
      kind: AccessRequestKind
      requested_level: Level | null
      created_at: Date
      message: string | null
    }>(
      `SELECT r.id, r.requester_id, u.name, ue.email::text AS email, m.role, r.kind, r.requested_level, r.created_at, r.message
         FROM access_request r
         JOIN "user" u ON u.id = r.requester_id
         LEFT JOIN workspace_member m
           ON m.workspace_id = r.workspace_id AND m.user_id = r.requester_id AND m.status IN ('active', 'suspended')
         LEFT JOIN user_email ue ON ue.id = u.primary_email_id
        WHERE r.workspace_id = $1 AND r.node_id = $2 AND r.kind = ANY($3::text[]) AND r.status = 'pending'
          AND (m.user_id IS NOT NULL
            OR ($4::boolean AND r.kind = 'page_access' AND ${OUTSIDER_SQL}))
        ORDER BY r.created_at, r.id`,
      [ctx.workspaceId, pageId, ACCESS_REQUEST_KINDS, await outsidersMayRequest(tx, ctx.workspaceId)],
    )
    if (rows.length === 0) return { ok: true, value: [] } as const

    // 종류마다 "이미 가진 사람" — 그 종류로 요청한 사람들만 센다.
    const satisfied = new Map<AccessRequestKind, Set<string>>()
    for (const kind of ACCESS_REQUEST_KINDS) {
      const askers = rows.filter((r) => r.kind === kind).map((r) => r.requester_id)
      const holders =
        askers.length === 0 ? undefined : (await membersWith(tx, ctx.workspaceId, [pageId], SATISFIED_BY[kind], askers)).get(pageId)
      satisfied.set(kind, holders ?? new Set())
    }
    return {
      ok: true,
      value: rows
        .filter((r) => !satisfied.get(r.kind)?.has(r.requester_id))
        .map((r) => ({
          id: r.id,
          requesterId: r.requester_id,
          name: r.name,
          email: r.email,
          guest: r.role === null || r.role === 'guest',
          outsider: r.role === null,
          kind: r.kind,
          requestedLevel: r.requested_level,
          createdAt: r.created_at,
          message: r.message,
        })),
    } as const
  })
}

export type AccessDecisionFailure =
  /**
   * 그런 요청이 없다 — 또는 그 페이지를 볼 수 없다(없는 요청과 같다) · 휴지통이다 · 목록에 서지 않는 밖의 요청이다(정책이 껐다 ·
   * 떠난 사람의 편집 요청 — 7g-2).
   */
  | 'not_found'
  /** 그 페이지를 볼 수는 있지만 공유할 수 없다. */
  | 'forbidden'
  /** 이미 누군가 처리했다(허락 · 무시). */
  | 'decided'
  /** 페이지의 네 레벨이 아니다. */
  | 'invalid_level'
  /** 게스트에게 전체 권한을 주려 했다(`grantAccessIn`). */
  | 'guest_level'
  /** 요청한 사람이 이제 이 워크스페이스에 없다(`grantAccessIn` — 떠난 사람에게 주지 않는다). */
  | 'invalid_principal'
  /** 밖의 사람을 게스트로 들여야 하는데 요금제의 게스트 한도에 닿았다(`admitGuestIn` · 8k-2) — 요청은 대기 중으로 남는다. */
  | 'guest_limit'
  /** 워크스페이스 정책이 멤버의 게스트 공유를 막았다(`grantAccessIn` · 6e-1) — 요청은 대기 중으로 남는다. */
  | 'policy_disabled'

export type AccessDecisionResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: AccessDecisionFailure }

type LockedRequest = { id: string; node_id: string; requester_id: string; kind: AccessRequestKind; status: string }

/**
 * 처리할 요청을 잠그고 게이트를 묻는다 — 순서는 **요청 → 페이지가 살아 있나 → 공유 게이트 → 목록에 서는 요청인가 → 상태**.
 * 게이트가 상태보다 먼저다: 공유할 수 없는 사람에게 "이미 처리됨"을 말하면 그 요청의 사정을 알려 준다. 잠금은 두 사람이 동시에
 * 처리할 때 줄을 세운다.
 *
 * 밖의 사람의 요청(7g-2)은 목록과 같은 규칙으로 가린다 — 접근 요청이고 정책이 허락할 때만 처리한다. `outsider` 면 허락이 그
 * 사람을 게스트로 들인다.
 */
async function openDecision(
  tx: Tx,
  ctx: SessionContext,
  requestId: string,
): Promise<{ ok: true; request: LockedRequest; outsider: boolean } | { ok: false; reason: AccessDecisionFailure }> {
  const request = await tx.queryMaybe<LockedRequest>(
    `SELECT id, node_id, requester_id, kind, status FROM access_request
      WHERE id = $1 AND workspace_id = $2 AND kind = ANY($3::text[])
      FOR UPDATE`,
    [requestId, ctx.workspaceId, ACCESS_REQUEST_KINDS],
  )
  if (request === null || (await liveNode(tx, ctx.workspaceId, request.node_id)) === null) return { ok: false, reason: 'not_found' }
  const denied = await shareGateIn(tx, ctx, request.node_id)
  if (denied !== null) return { ok: false, reason: denied }
  const outsider = await isOutsider(tx, ctx.workspaceId, request.requester_id)
  if (outsider && !(request.kind === 'page_access' && (await outsidersMayRequest(tx, ctx.workspaceId)))) {
    return { ok: false, reason: 'not_found' }
  }
  if (request.status !== 'pending') return { ok: false, reason: 'decided' }
  return { ok: true, request, outsider }
}

async function decide(tx: Tx, ctx: SessionContext, requestId: string, status: 'approved' | 'ignored'): Promise<void> {
  await tx.query(`UPDATE access_request SET status = $2, decided_by = $3, decided_at = now() WHERE id = $1`, [
    requestId,
    status,
    ctx.userId,
  ])
}

/**
 * 요청을 허락한다 — 고른 레벨을 그 사람에게 준다(공유 설정의 부여를 거친다). 요청한 사람의 인박스로 알림이 간다.
 *
 * **허락은 권한을 낮추지 않는다**(정본 [보강] ⑥): 그 사람에게 이 페이지에 직접 준 행이 이미 고른 레벨을 품으면(capability
 * 부분집합 — 레벨을 정수로 비교하지 않는다 · A2) 쓰지 않는다. 부여가 거부되면(게스트의 전체 권한 · 초대만 받은 사람) 아무것도
 * 바뀌지 않는다 — 요청은 대기 중으로 남는다.
 *
 * **밖의 사람의 요청**(7g-2)이면 그 사람을 먼저 게스트로 들인다(`admitGuestIn` — 멤버십 → 부여 · 정본 [보강] ⑩ (e)). 전체 권한을
 * 고르면 부여가 `guest_level` 로 거부되고 멤버십도 함께 되돌아간다.
 *
 * @returns `granted` — 이번에 부여를 썼는가(이미 품고 있었으면 false).
 */
export async function approveAccessRequest(
  ctx: SessionContext,
  requestId: string,
  rawLevel: unknown,
): Promise<AccessDecisionResult<{ readonly granted: boolean }>> {
  if (!isApproveLevel(rawLevel)) return { ok: false, reason: 'invalid_level' }
  const level: Level = rawLevel

  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, requestId)
    if (!opened.ok) return opened
    const { request } = opened

    if (opened.outsider) {
      const admitted = await admitGuestIn(tx, ctx, request.requester_id, 'access_request')
      if (admitted !== null) return { ok: false, reason: admitted } as const
    }
    const covered = await directGrantCovers(tx, request.node_id, request.requester_id, level)

    if (!covered) {
      const granted = await grantAccessIn(tx, ctx, request.node_id, { type: 'user', id: request.requester_id }, level)
      if (!granted.ok) return { ok: false, reason: granted.reason as AccessDecisionFailure } as const
    }
    await decide(tx, ctx, request.id, 'approved')
    await notifyAccessGranted(tx, ctx, { pageId: request.node_id, requestId: request.id, requesterId: request.requester_id })
    return { ok: true, value: { granted: !covered } } as const
  })
}

/** 요청을 무시한다 — 아무것도 주지 않고, 요청한 사람에게 알리지 않는다(머리말). */
export async function ignoreAccessRequest(ctx: SessionContext, requestId: string): Promise<AccessDecisionResult<null>> {
  return withCommandTransaction(async (tx) => {
    const opened = await openDecision(tx, ctx, requestId)
    if (!opened.ok) return opened
    await decide(tx, ctx, opened.request.id, 'ignored')
    return { ok: true, value: null } as const
  })
}
