/**
 * 멤버 관리의 문구 — 10o-2 (F-06-02 · DOM · DB 없음)
 *
 * 설정의 사람 절 멤버 목록(`member-panel.tsx`)이 쓴다. 판정은 서버가 한다(`lib/workspace/member.ts`) — 여기서 정하는 것은 무엇을
 * 보여 주고, 누르기 전에 무엇을 말하고, 거부를 어떻게 말할지뿐이다(정본 §3.3 [보강] 멤버 내보내기 · 역할 바꾸기 ⑧).
 */

// 상대 경로 · `.ts` — 단위 검사(node)가 `@/` 별칭을 풀지 못한다(emoji-messages 와 같다)
import { roleLabel } from '../../../lib/settings/registry.ts'

export type MemberView = {
  readonly userId: string
  readonly name: string
  readonly email: string | null
  readonly role: string
  readonly status: string
  /** 프로필 사진(AC-5) — 없으면 글자 아바타. */
  readonly avatarUrl?: string | null
  /** 받은 관리 역할(AR-2) — 없으면 null · 생략. */
  readonly adminRoleId?: string | null
  readonly adminRoleName?: string | null
  /** 임시 멤버의 기한(TM-1 · ISO) — 임시가 아니면 null · 생략. */
  readonly expiresAt?: string | null
  /** 기한이 지났다(아직 내보내기 전). */
  readonly expired?: boolean
  /** 기한이 지났는데 teamspace 의 마지막 소유자라 내보내지 못한다. */
  readonly expiryBlocked?: boolean
}

/** 줄의 역할 글 — 이름으로, 들어와 있지 않으면 그 상태를 붙인다. */
export function memberRoleText(member: MemberView): string {
  const state = member.status === 'invited' ? ' · 초대 수락 전' : member.status === 'suspended' ? ' · 멈춤' : ''
  return `${roleLabel(member.role)}${state}`
}

/** 내보내기 전에 한 줄 — 들어오지 못하고, 30일 안에 다시 초대하면 돌아온다(정본 ④ · M1). */
export const REMOVE_MEMBER_NOTICE =
  '내보내면 이 워크스페이스에 들어오지 못합니다. 30일 안에 다시 초대하면 받은 페이지 · 그룹 · 팀스페이스가 그대로 돌아옵니다.'

export function removedMemberNotice(name: string): string {
  return `${name} 님을 내보냈습니다.`
}

export function roleChangedNotice(name: string, to: string, teamspaces: number): string {
  const base = `${name} 님의 역할을 ${roleLabel(to)}(으)로 바꿨습니다.`
  return teamspaces > 0 ? `${base} 기본 팀스페이스 ${teamspaces}곳에도 들어갔습니다.` : base
}

/** 나가기 전에 한 줄 — 무엇을 잃는지, 다시 초대받으면 돌아온다는 것(정본 ⑨ · M1). */
export const LEAVE_NOTICE =
  '나가면 이 워크스페이스의 페이지에 더는 들어올 수 없습니다. 30일 안에 다시 초대받으면 받은 페이지 · 그룹 · 팀스페이스가 그대로 돌아옵니다.'

/** 게스트의 나가기 전 한 줄(GL-1) — 멤버와 달리 받은 부여를 거두므로 돌아오지 않는다. */
export const GUEST_LEAVE_NOTICE = '공유받은 페이지를 모두 잃습니다. 다시 초대받아도 저절로 돌아오지 않습니다.'

/** 나가기의 거부 — 자기 이야기로 말한다(내보내기의 문구는 "이 사람"이다). */
export function leaveFailureMessage(reason: unknown, teamspaces?: readonly string[]): string {
  switch (reason) {
    case 'last_owner':
      return '마지막 소유자는 나갈 수 없습니다. 먼저 다른 사람을 소유자로 만드세요.'
    case 'teamspace_last_owner': {
      const names = (teamspaces ?? []).join(' · ')
      return `내가 마지막 소유자인 팀스페이스가 있습니다${names === '' ? '' : `: ${names}`}. 먼저 그 팀스페이스의 소유자를 넘기세요.`
    }
    case 'not_found':
      return '이미 이 워크스페이스에 없습니다.'
    case 'would_orphan':
      return '나가면 관리할 사람이 남지 않는 페이지가 있습니다. 먼저 다른 사람에게 전체 권한을 주세요.'
    default:
      return '나가지 못했습니다.'
  }
}

/** 기한의 날 — "1월 31일"(올해가 아니면 해를 붙인다). 보는 사람의 시간대로(TM-1). */
export function expiryDayLabel(expiresAt: string, timeZone: string, now: Date): string {
  const parts = (at: Date) => {
    const all = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(at)
    const of = (type: string) => all.find((p) => p.type === type)?.value ?? ''
    return { year: of('year'), month: of('month'), day: of('day') }
  }
  const day = parts(new Date(expiresAt))
  return `${day.year === parts(now).year ? '' : `${day.year}년 `}${day.month}월 ${day.day}일`
}

/** 날짜 고르개의 범위(TM-1) — 오늘부터(오늘의 끝은 지금보다 뒤다) 1년에서 하루 앞까지(그날의 끝이 1년 안이게). `today` 는 `YYYY-MM-DD`. */
export function expiryDateRange(today: string): { readonly min: string; readonly max: string } {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number]
  return { min: today, max: new Date(Date.UTC(y + 1, m - 1, d - 1)).toISOString().slice(0, 10) }
}

/** 날짜를 고르면 말하는 한 줄 — 언제까지인지. 날짜가 비었으면 무엇을 고르는지. */
export function expiryChoiceNotice(expiresAt: string | null, timeZone: string, now: Date): string {
  return expiresAt === null
    ? '고른 날이 끝날 때까지 들어올 수 있고, 그 뒤 워크스페이스에서 내보냅니다.'
    : `${expiryDayLabel(expiresAt, timeZone, now)}이 끝날 때까지 들어올 수 있고, 그 뒤 워크스페이스에서 내보냅니다.`
}

export function expirySetNotice(name: string, expiresAt: string | null, timeZone: string, now: Date): string {
  return expiresAt === null
    ? `${name} 님의 기한을 없앴습니다.`
    : `${name} 님의 기한을 ${expiryDayLabel(expiresAt, timeZone, now)}까지로 정했습니다.`
}

export const EXPIRED_NOTICE = '기한이 지났습니다.'
export const EXPIRY_BLOCKED_NOTICE = '기한이 지났습니다 — 팀스페이스의 소유자를 넘겨야 정리됩니다.'

/** 거부를 말한다(서버의 이유 코드 · `member-http.ts`). 팀스페이스의 마지막 소유자면 그 이름들을. */
export function memberManageFailureMessage(reason: unknown, teamspaces?: readonly string[]): string {
  switch (reason) {
    case 'forbidden':
      return '이 일은 할 수 없습니다 — 소유자 · 멤버 관리자의 역할은 소유자만 바꿉니다.'
    case 'not_found':
      return '이미 이 워크스페이스에 없는 사람입니다.'
    case 'last_owner':
      return '소유자가 한 명은 있어야 합니다. 먼저 다른 사람을 소유자로 만드세요.'
    case 'self':
      return '자기 자신은 내보낼 수 없습니다.'
    case 'teamspace_last_owner': {
      const names = (teamspaces ?? []).join(' · ')
      return `이 사람이 마지막 소유자인 팀스페이스가 있습니다${names === '' ? '' : `: ${names}`}. 먼저 그 팀스페이스의 소유자를 넘기세요.`
    }
    case 'invalid_role':
      return '바꿀 수 없는 역할입니다.'
    case 'temporary':
      return '임시 멤버의 역할은 바꿀 수 없습니다. 먼저 기한을 없애세요.'
    case 'role_not_member':
      return '기한은 멤버 역할에만 정할 수 있습니다.'
    case 'invalid_expiry':
      return '기한은 지금보다 뒤이고 1년 안이어야 합니다.'
    default:
      return '바꾸지 못했습니다.'
  }
}
