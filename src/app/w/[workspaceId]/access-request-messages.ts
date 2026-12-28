/**
 * 접근 요청의 문구 — 7e-1 · 7e-2조각 (F-06-15 · DOM · DB 없음)
 *
 * 세 화면이 쓴다: 볼 수 없는 페이지의 화면(`[pageId]/no-access.tsx`) · 공유 패널의 "접근 요청" 절과 편집 권한 요청 줄
 * (`[pageId]/share-panel.tsx`) · 인박스 줄(`inbox/inbox-list.tsx`). 판정은 서버가 한다(`lib/permissions/access-request.ts`) — 여기서 정하는 것은 무엇을 보여 주고
 * 무엇을 말할지뿐이다.
 */

import { commentLinkPath } from '../../../lib/comment/link.ts'

export const NO_ACCESS_TITLE = '이 페이지를 볼 권한이 없습니다'
export const NO_ACCESS_HINT = '이 페이지를 공유할 수 있는 사람에게 접근을 요청할 수 있습니다.'
/** 풀페이지 데이터베이스(RQ-2) — 멤버만(밖의 사람의 데이터베이스 주소는 404). */
export const DATABASE_NO_ACCESS_TITLE = '이 데이터베이스를 볼 권한이 없습니다'
export const DATABASE_NO_ACCESS_HINT = '이 데이터베이스를 공유할 수 있는 사람에게 접근을 요청할 수 있습니다.'
/** 요청을 보낸 뒤 — 무시된 요청도 요청한 사람에게는 이렇게 보인다(무시를 알리지 않는다 · 정본 [보강] 접근 요청 ③). */
export const REQUEST_SENT = '접근을 요청했습니다. 허락되면 인박스로 알려 드립니다.'

/**
 * 워크스페이스 밖의 사람에게(7g-2) — 허락되면 게스트로 들어온다는 것을 먼저 말한다. 그 사람에게는 아직 이 워크스페이스의 인박스가
 * 없으므로 "허락되면 이 주소에서 열린다"고 말한다.
 */
export const OUTSIDER_NO_ACCESS_HINT = '이 워크스페이스의 멤버가 아닙니다. 접근을 요청하면, 허락될 때 게스트로 이 페이지를 봅니다.'
export const OUTSIDER_REQUEST_SENT = '접근을 요청했습니다. 허락되면 이 주소에서 페이지가 열립니다.'

/** 요청에 붙이는 글(RQ-1) — 권한 없음 화면의 접힌 입력. */
export const REQUEST_MESSAGE_TOGGLE = '메시지 붙이기'
export const REQUEST_MESSAGE_LABEL = '요청에 붙일 메시지'
export const REQUEST_MESSAGE_PLACEHOLDER = '왜 필요한지 짧게 적어 주세요 (선택)'

/** 글자 수 표시 — 다듬은 뒤 코드 포인트. */
export function requestMessageCounter(length: number, max: number): string {
  return `${length} / ${max}`
}

/** 공유 패널 — 볼 수는 있지만 고칠 수 없는 사람에게(7e-2). */
export const EDIT_REQUEST_HINT = '이 페이지를 고칠 수 없습니다.'
/** 편집 권한을 요청한 뒤 — 무시된 요청도 하루 동안은 이렇게 보인다(접근 요청과 같은 규칙). */
export const EDIT_REQUEST_SENT = '편집 권한을 요청했습니다. 허락되면 인박스로 알려 드립니다.'

/** 요청 줄의 종류 표시 — 무엇을 달라는 요청인가. */
export function requestKindLabel(kind: string): string {
  if (kind === 'add_guest') return '게스트 초대 요청'
  return kind === 'edit_access' ? '편집 요청' : '접근 요청'
}

/** 게스트 추가 요청(RQ-4)을 허락한 뒤 — 계정이 있으면 곧바로 게스트로, 없으면 초대 메일이 갔다. */
export function guestRequestApprovedNotice(email: string, level: string, as: unknown): string {
  const label = LEVEL_LABEL[level] ?? level
  if (as === 'pending') return `${email} 에게 초대 메일을 보냈습니다 — 가입해 받아들이면 ${label} 권한으로 이 페이지와 그 아래를 봅니다.`
  if (as === 'member') return `${email} 은(는) 이미 이 워크스페이스의 멤버라 멤버로 공유했습니다.`
  return `${email} 을(를) 게스트로 초대했습니다 — ${label} 권한으로 이 페이지와 그 아래만 봅니다.`
}

export function guestRequestIgnoredNotice(email: string): string {
  return `${email} 의 게스트 초대 요청을 무시했습니다 — 요청한 사람에게는 알리지 않습니다.`
}

const LEVEL_LABEL: Readonly<Record<string, string>> = {
  view: '읽기',
  comment: '댓글',
  edit_content: '내용 편집',
  edit: '편집',
  full_access: '전체 권한',
}

export type ApproveLevelOption = { readonly value: string; readonly label: string }

/**
 * 허락할 때 고를 레벨 — 좁은 것부터(첫째가 기본이다 · 요청한 사람은 레벨을 고르지 않았다). **게스트에게는 전체 권한이 없다** —
 * 서버도 거부하지만(`guest_level`) 고를 수 없는 것을 보여 주지 않는다. **데이터베이스**(RQ-2)에는 "내용 편집"이 더 선다(페이지에는 없는 레벨).
 */
export function approveLevelOptions(guest: boolean, database = false): ApproveLevelOption[] {
  const values = ['view', 'comment', ...(database ? ['edit_content'] : []), 'edit', ...(guest ? [] : ['full_access'])]
  return values.map((value) => ({ value, label: LEVEL_LABEL[value] as string }))
}

/**
 * 허락할 레벨의 기본값 — 요청한 레벨이 고를 수 있는 것이면 그것(편집 요청 → 편집), 아니면 가장 좁은 것(접근 요청 → 읽기).
 */
export function defaultApproveLevel(options: readonly ApproveLevelOption[], requestedLevel: string | null): string {
  const requested = options.find((o) => o.value === requestedLevel)
  return requested?.value ?? options[0]?.value ?? 'view'
}

/** 요청 줄의 사람 — 이름 · 이메일 · 게스트면 그렇게 · 워크스페이스 밖의 사람이면 그렇게(7g-2 — 허락하면 게스트로 들어온다). */
export function requesterLabel(r: {
  readonly name: string
  readonly email: string | null
  readonly guest: boolean
  readonly outsider?: boolean
}): string {
  const who = r.email ? `${r.name} (${r.email})` : r.name
  if (r.outsider) return `${who} · 워크스페이스 밖`
  return r.guest ? `${who} · 게스트` : who
}

/** 허락한 뒤 — 밖의 사람이면 게스트로 들어왔다는 것까지(7g-2). */
export function approvedNotice(name: string, level: string, outsider = false): string {
  const label = LEVEL_LABEL[level] ?? level
  return outsider ? `${name} 님이 게스트로 들어와 ${label} 권한을 받았습니다.` : `${name} 님에게 ${label} 권한을 줬습니다.`
}

export function ignoredNotice(name: string): string {
  return `${name} 님의 요청을 무시했습니다 — 요청한 사람에게는 알리지 않습니다.`
}

/** 서버의 거부 코드 → 문구. 모르는 코드면 일반 문구. */
export function accessRequestFailureMessage(error: unknown): string {
  switch (error) {
    case 'not_found':
      return '요청을 찾을 수 없습니다. 페이지가 지워졌거나 권한이 바뀌었을 수 있습니다.'
    case 'forbidden':
      return '이 페이지를 공유할 수 있는 사람만 요청을 처리합니다.'
    case 'decided':
      return '이미 처리된 요청입니다.'
    case 'invalid_level':
      return '줄 권한을 고르세요.'
    case 'guest_level':
      return '게스트에게는 전체 권한을 줄 수 없습니다 — 편집까지 줄 수 있습니다.'
    case 'invalid_principal':
      return '요청한 사람이 이제 이 워크스페이스에 없습니다.'
    case 'has_access':
      return '이미 이 페이지를 볼 수 있습니다.'
    case 'invalid_message':
      return '메시지가 너무 깁니다 — 500자까지 붙일 수 있습니다.'
    case 'rate_limited':
      return '요청을 너무 많이 보냈습니다 — 잠시 뒤 다시 보내 주세요.'
    case 'policy_disabled':
      return '워크스페이스 정책이 멤버의 게스트 초대를 막았습니다 — 소유자나 멤버 관리자에게 부탁하세요.'
    case 'already_in_workspace':
      return '그 사람은 이미 이 워크스페이스에 있습니다 — 공유 패널에서 바로 공유하세요.'
    case 'already_requested':
      return '같은 주소로 보낸 요청이 이미 기다리고 있습니다.'
    case 'not_needed':
      return '이제 바로 초대할 수 있습니다 — 초대 단추를 누르세요.'
    case 'unavailable':
      return '그 사람은 지금 이 워크스페이스에 들어올 수 없습니다.'
    case 'invalid_email':
      return '이메일 주소를 다시 확인하세요.'
    case 'guest_limit':
      // 이메일 초대(`[pageId]/share-principals.ts` 의 GUEST_LIMIT_MESSAGE)와 같은 말 — 문구 모듈은 서로 불러오지 않는다(노드 검사).
      return '이 요금제의 게스트 한도에 닿았습니다. 게스트를 정리하거나 요금제를 올리면 더 들일 수 있습니다.'
    default:
      return '처리하지 못했습니다.'
  }
}

/**
 * 인박스 줄의 글 — 요청은 누가 요청했고 지금 어떤지(알림은 요청을 복제하지 않는다 — 서버가 지금 행을 읽어 준다), 허락은 한 줄.
 * 접근 요청이 아닌 알림이면 null(부르는 쪽이 원래 미리보기를 쓴다).
 */
export function accessInboxLine(
  kind: string,
  access: {
    readonly requesterName: string | null
    readonly status: string
    readonly kind?: string
    /** 게스트 추가 요청(RQ-4)의 들일 이메일 · 레벨 — 다른 요청은 없다. */
    readonly inviteeEmail?: string | null
    readonly level?: string | null
  } | null,
): string | null {
  if (kind === 'access_granted') return '요청한 권한을 받았습니다.'
  if (kind === 'guest_requested') {
    const what = access?.inviteeEmail
      ? `${access.inviteeEmail} 을(를) 게스트(${LEVEL_LABEL[access.level ?? ''] ?? access.level ?? ''})로 초대해 달라고`
      : '게스트 초대를'
    const asker = access?.requesterName ? `${access.requesterName} 님이 ${what} 요청했습니다` : `게스트 초대 요청이 왔습니다`
    switch (access?.status) {
      case 'approved':
        return `${asker} — 허락됨`
      case 'ignored':
        return `${asker} — 무시함`
      default:
        return `${asker} — 공유에서 처리하세요`
    }
  }
  if (kind !== 'access_requested') return null
  const edit = access?.kind === 'edit_access'
  const who = access?.requesterName
    ? `${access.requesterName} 님이 ${edit ? '편집 권한' : '접근'}을 요청했습니다`
    : `${edit ? '편집 권한' : '접근'} 요청이 왔습니다`
  switch (access?.status) {
    case 'approved':
      return `${who} — 허락됨`
    case 'ignored':
      return `${who} — 무시함`
    default:
      return `${who} — 공유에서 처리하세요`
  }
}

/**
 * 인박스에서 그 줄을 누르면 갈 곳 — 요청은 공유 패널을 연 채로(`?share=1`), 나머지는 페이지. 줄의 노드가 데이터베이스면(`database` · RQ-2 —
 * 접근 요청 · 허락) 데이터베이스 주소(`/db/…`)다 — 페이지 주소는 데이터베이스 id 를 열지 않는다.
 */
export function inboxHref(workspaceId: string, pageId: string, kind: string, database = false, discussionId: string | null = null): string {
  // 댓글 · 답글 · 댓글 안 멘션(CL-1) — 그 스레드의 링크. 댓글 패널은 페이지에만 있다
  if (discussionId !== null && !database) return commentLinkPath(workspaceId, pageId, discussionId)
  if (kind === 'template_repeat_paused') return `/w/${workspaceId}/db/${pageId}` // 반복 멈춤(RP-3) — 줄의 페이지는 표다
  const base = database ? `/w/${workspaceId}/db/${pageId}` : `/w/${workspaceId}/${pageId}`
  // 접근 요청 · 운영 조치(MN-1 — 내림 · 되살림) — 공유 패널을 연 채로(웹 게시 상태가 거기 있다)
  return kind === 'access_requested' || kind === 'guest_requested' || kind === 'page_taken_down' || kind === 'page_reinstated' ? `${base}?share=1` : base
}
