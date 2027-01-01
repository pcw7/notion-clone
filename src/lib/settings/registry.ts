/**
 * 설정 레지스트리 — 설정 정보구조 8g-1조각 (F-17-12, DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강] 설정 정보구조 ① ~ ⑥
 *       17-ops-governance.md F-17-12 *"모든 설정 항목이 어느 계층에 속하고 누가 바꿀 수 있으며 … 코드가 아닌 데이터로 선언하고, 설정
 *       화면·권한 검사·감사 이벤트를 그 선언에서 생성한다"* · 클론 대안 *"TS 상수 객체 1개로 시작해도 좋다"*
 *
 * **설정 항목의 선언은 여기 하나다.** 설정 화면의 내비 · 항목 · 컨트롤, 누가 보고 누가 고치는가, 값의 검사가 전부 이 표에서 나온다.
 * 값을 읽고 쓰는 자리는 키마다 `settings.ts` 가 하나씩 갖는다(값은 그 설정이 이미 사는 칸에 — 정본 ②). 새 설정은 여기에 한 줄,
 * `settings.ts` 에 자리 하나 — 타입이 짝을 본다(`SettingKey`).
 *
 *   · 범위 — 정본의 넷(device · account · workspace · organization) 중 지금 쓰는 것은 account · workspace 둘이다(③)
 *   · 묶음 · 절 — 설정 화면의 왼쪽 내비. 범위마다 묶음 하나, 그 안에 절
 *   · 누가 — 워크스페이스 **역할 이름**으로 묻는다(④ — 설정은 노드가 아니라 권한 레벨이 아니다). 보이지 않으면 화면에 없고 쓰기는
 *     거부된다. 보이지만 고칠 수 없으면 읽기 전용으로 선다. 고치는 사람은 늘 보는 사람 안에 있다(검사가 본다)
 *
 * 플랜 게이트(F-13-18)는 정의의 `requires` — boolean 엔타이틀먼트 키다(⑦ · 4b-3). 그 키가 거짓인 워크스페이스에서 항목은 보이되 읽기
 * 전용이고, 쓰기는 `plan_required` 다(판정은 `settings.ts` — 이 모듈은 DB 를 보지 않는다). 감사 이벤트(F-11-12) · 조직 잠금(F-17-13)은
 * 그 표가 생길 때 정의의 칸으로 더한다(⑥).
 *
 * 값 하나로 그릴 수 없는 관리 화면(사람 · 내보내기)은 이 표의 항목이 아니라 절 안의 **패널**이다(`panels.ts` · 8g-2) — 절은 여기에
 * 선언하고, 패널이 선 절도 내비에 선다(`visibleSettingGroups` 의 둘째 인자).
 */

import type { WorkspaceRole } from '../auth/session-context.ts'
import type { BooleanEntitlementKey } from '../billing/entitlement.ts'
import { isTimeZoneSetting } from './time-zone.ts'
import { parseWorkspaceIconValue, workspaceIconValue } from '../workspace/icon.ts'

/** 지금 쓰는 범위 — `device`(12 의 테마 · 고대비)와 `organization`(조직 기능)은 그것이 생길 때 더한다(정본 ③). */
export type SettingScope = 'account' | 'workspace'

export type SettingControl =
  /** 한 줄 글자 — 앞뒤 공백을 떼고 연속 공백을 하나로 접은 뒤 1 ~ `maxLength` 자. */
  | { readonly kind: 'text'; readonly maxLength: number; readonly check?: (text: string) => boolean }
  /** 켜고 끄기. */
  | { readonly kind: 'toggle' }
  /** 몇 가지 중 하나 고르기(8h) — 값은 `options` 의 `value` 중 하나. */
  | { readonly kind: 'choice'; readonly options: readonly { readonly value: string; readonly label: string }[] }
  /** 정수 하나(4b-3 · 정본 ⑧) — `min` ~ `max` · 화면은 값 뒤에 `unit` 을 붙인다. */
  | { readonly kind: 'number'; readonly min: number; readonly max: number; readonly unit: string }
  /** 워크스페이스 아이콘(WI-1) — 값은 글자 하나: `''`(없음) · 이모지 · `file:{id}`(`workspace/icon.ts`). */
  | { readonly kind: 'icon' }

/** 테마 — `system` 은 OS 를 따른다(기본 · 정본 [보강] 설정 값 표 · 테마 ③). 루트 레이아웃 · 단축키가 이 값을 쓴다. */
export const THEMES = ['system', 'light', 'dark'] as const
export type Theme = (typeof THEMES)[number]
export const DEFAULT_THEME: Theme = 'system'
export const isTheme = (value: unknown): value is Theme => typeof value === 'string' && (THEMES as readonly string[]).includes(value)
const THEME_LABEL: Readonly<Record<Theme, string>> = { system: '시스템 설정 따르기', light: '밝게', dark: '어둡게' }

/**
 * 단축키(Ctrl/Cmd + Shift + L)가 고를 테마 — **지금 보이는 것의 반대**다(정본 [보강] 설정 값 표 · 테마 ④). `system` 이면 OS 가 고른 것의
 * 반대다. 결과는 늘 밝게 · 어둡게 중 하나 — 단축키로 `system` 에 돌아가지 않는다(설정 화면에서 고른다).
 */
export function toggledTheme(current: Theme, osPrefersDark: boolean): Exclude<Theme, 'system'> {
  const showing = current === 'system' ? (osPrefersDark ? 'dark' : 'light') : current
  return showing === 'dark' ? 'light' : 'dark'
}

export type SettingValue = string | boolean | number

/** 누가 — 모두(게스트 포함)이거나 역할 목록. */
export type Audience = 'everyone' | readonly WorkspaceRole[]

/** 게스트를 뺀 모든 역할 — 워크스페이스 범위를 보는 사람(정본 ④). */
const MEMBERS = ['owner', 'membership_admin', 'member', 'restricted_member'] as const satisfies readonly WorkspaceRole[]
const OWNER = ['owner'] as const satisfies readonly WorkspaceRole[]

/** 설정 화면의 왼쪽 내비 — 범위마다 묶음 하나 · 그 안의 절. 항목이 하나도 보이지 않는 절 · 묶음은 서지 않는다. */
export const SETTING_GROUPS = [
  {
    scope: 'account',
    label: '내 계정',
    sections: [
      { id: 'account.profile', label: '프로필' },
      { id: 'account.preferences', label: '환경설정' },
      // 알림(NE-2 · F-11-11) — 알림 메일 · 앱을 보고 있어도 받기. 누구에게나(게스트 포함 — 내 계정의 설정이다).
      { id: 'account.notifications', label: '알림' },
      { id: 'account.security', label: '보안' },
      // 오프라인(OF-5 · F-12-04) — 이 기기에 내려받은 것 · 자동 내려받기. 누구에게나(패널 하나로 선다 · 이 브라우저의 값이다).
      { id: 'account.offline', label: '오프라인' },
      // API 토큰(API-1 · F-09-02) — 이 워크스페이스의 내 개인 토큰. 누구에게나 서되(목록 · 폐기) 만들기는 게스트가 아닌 사람만(패널 하나로 선다).
      { id: 'account.api', label: 'API 토큰' },
    ],
  },
  {
    scope: 'workspace',
    label: '워크스페이스',
    sections: [
      { id: 'workspace.general', label: '일반' },
      { id: 'workspace.people', label: '사람' },
      { id: 'workspace.security', label: '보안' },
      // 커스텀 이모지(7c-2b · F-13-16) — 게스트가 아닌 사람에게(패널 하나로 선다 · "소유자만" 토글은 보안 절이다).
      { id: 'workspace.emoji', label: '이모지' },
      // 사이트 주소(6c-2 · F-13-08) — 소유자에게만(패널 하나로 선다).
      { id: 'workspace.sites', label: '사이트' },
      // AI(AI-1 · F-10-12) — 스위치(소유자만 바꾼다) · 쓴 양 · 공급자. 게스트가 아닌 사람에게(패널 하나로 선다).
      { id: 'workspace.ai', label: 'AI' },
      // 요금제(8k-3) — 지금 요금제 · 한도와 쓴 양 · 비교. 소유자 · 멤버 관리자에게만(패널 하나로 선다).
      { id: 'workspace.plan', label: '요금제' },
      // 워크스페이스 분석(VA-3 · F-17-02) — 소유자에게만(패널 하나로 선다 · 요금제는 패널이 말한다 · 탭은 멤버 — 콘텐츠는 VA-4).
      { id: 'workspace.analytics', label: '분석' },
      // 감사 로그(6d-2 · F-11-12) — 소유자에게만(패널 하나로 선다 · 요금제는 패널이 말한다).
      { id: 'workspace.audit', label: '감사 로그' },
      // 관리자 콘텐츠 검색(CS-2 · F-07-15) — 소유자에게만(패널 하나로 선다 · 요금제는 패널이 말한다).
      { id: 'workspace.content', label: '콘텐츠 검색' },
      // 스킬(SK-2 · F-10-19) — 내가 볼 수 있는 스킬의 목록(패널) · "스킬을 만들 수 있는 사람"(소유자만 바꾼다). 게스트가 아닌 사람에게.
      // 끝에 둔다 — 기존 절들의 이웃 관계(사이트 다음 AI · AI 다음 요금제)를 건드리지 않는다.
      { id: 'workspace.skills', label: '스킬' },
    ],
  },
] as const satisfies readonly {
  readonly scope: SettingScope
  readonly label: string
  readonly sections: readonly { readonly id: string; readonly label: string }[]
}[]

export type SettingSectionId = (typeof SETTING_GROUPS)[number]['sections'][number]['id']

export type SettingDefinition = {
  readonly key: string
  readonly scope: SettingScope
  readonly section: SettingSectionId
  readonly label: string
  readonly description: string
  readonly control: SettingControl
  /** 이 항목이 화면에 서는 사람. */
  readonly viewers: Audience
  /** 고칠 수 있는 사람 — `viewers` 안에 있어야 한다. */
  readonly editors: Audience
  /** 요금제 게이트(정본 ⑦) — 이 키가 거짓인 워크스페이스에서는 보이되 고칠 수 없다(`plan_required`). 없으면 모든 요금제. */
  readonly requires?: BooleanEntitlementKey
  /**
   * 사람 전용(AC-4) — 로그인 세션만 바꾼다(위임 · API 토큰은 `forbidden` · DB 의 `tg_human_only_actor` 도 막는다). 내 계정 범위는 늘 그렇다 —
   * 이 표지는 워크스페이스 범위의 그런 설정(모두의 조회 수집 스위치 — 조회 분석 VA-1)에 붙인다.
   */
  readonly humanOnly?: true
}

/** 모든 설정 — 화면의 순서이기도 하다. */
export const SETTINGS = [
  {
    key: 'account.name',
    scope: 'account',
    section: 'account.profile',
    label: '이름',
    description: '다른 사람에게 보이는 이름입니다. 멤버 목록 · 코멘트 · 멘션 · 공유 목록에 나오고, 모든 워크스페이스에서 같습니다.',
    control: { kind: 'text', maxLength: 100 },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    key: 'account.theme',
    scope: 'account',
    section: 'account.preferences',
    label: '테마',
    description: '모든 워크스페이스에서 같습니다. 어디서든 Ctrl/Cmd + Shift + L 로 밝게와 어둡게를 바꿀 수 있습니다.',
    control: { kind: 'choice', options: THEMES.map((value) => ({ value, label: THEME_LABEL[value] })) },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    // 언어와 지역(LR-1 · 정본 [보강 LR-1]) — `auto` 는 지금처럼 기기(쿠키)의 시간대. 이름이면 계정 설정이 기기보다 이긴다. 판정은 `time-zone-cookie.ts` 의 `resolveViewerTimeZone`
    key: 'account.time_zone',
    scope: 'account',
    section: 'account.preferences',
    label: '시간대',
    description:
      '"오늘" · 상대 날짜 필터 · 새로 거는 리마인더와 예약의 시각이 이 시간대를 따릅니다. 자동이면 지금 쓰는 기기의 시간대를 따르고, ' +
      '직접 고르면 어느 기기에서든 그 시간대입니다.',
    control: { kind: 'text', maxLength: 64, check: isTimeZoneSetting },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    // 언어와 지역(LR-1) — 뷰가 명시적으로 고른 주 시작이 이 설정보다 이긴다(`week-start.ts`)
    key: 'account.week_start',
    scope: 'account',
    section: 'account.preferences',
    label: '한 주의 시작',
    description: '날짜 그룹 · 캘린더 · "이번 주" 필터가 한 주를 시작하는 요일입니다. 자동이면 각 화면의 기본값을 따릅니다. 뷰에서 따로 고른 값이 있으면 그것이 먼저입니다.',
    control: {
      kind: 'choice',
      options: [
        { value: 'auto', label: '자동' },
        { value: 'sunday', label: '일요일' },
        { value: 'monday', label: '월요일' },
      ],
    },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    // 프라이버시(AC-5 · F-14-15) — 노션의 "Show my view history". 값은 `"user".analytics_opt_out` 을 뒤집은 것(17 F-17-03 의 계정 층 · 정본 [AC-5])
    key: 'account.show_view_history',
    scope: 'account',
    section: 'account.preferences',
    label: '내 조회 기록 남기기',
    description:
      '다른 사람이 보는 페이지 조회 기록(페이지 분석)에 내가 본 것을 남길지 정합니다. 끄면 그때부터 어느 페이지에도 남기지 않습니다(이미 ' +
      '남은 것은 그대로). 내 최근 방문 목록은 나만 보며 이 설정과 상관없습니다.',
    control: { kind: 'toggle' },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    // 프라이버시(AC-5 · F-14-15) — 노션의 "Profile discoverability". 판정은 이메일로 사람을 들이는 자리(`workspace/guest.ts`)가 읽는다
    key: 'account.discoverable_by_email',
    scope: 'account',
    section: 'account.preferences',
    label: '이메일로 내 프로필 찾기',
    description:
      '켜면 내 이메일 주소를 아는 사람이 공유 · 초대할 때 내 이름과 사진을 봅니다. 끄면 나와 워크스페이스를 함께 쓰지 않는 사람에게는 ' +
      '아무의 것도 아닌 주소와 똑같이 보이고, 페이지 공유는 내가 메일의 초대를 받아들일 때 들어옵니다. 같은 워크스페이스의 사람은 그대로 봅니다.',
    control: { kind: 'toggle' },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    // 알림 메일(NE-2 · F-11-11) — 값은 `user_notification_pref.email`(정본 [보강 NE-1]). 예약 트리거가 읽고, 보내기 직전에도 다시 본다
    key: 'account.notify_email',
    scope: 'account',
    section: 'account.notifications',
    label: '이메일 알림',
    description: '읽지 않은 알림이 있으면 5분 뒤 메일로 알려 줍니다. 메일에는 건수만 실립니다.',
    control: { kind: 'toggle' },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    // 값은 `user_notification_pref.always_send_email` — 첫째가 꺼져 있으면 메일 자체가 가지 않는다(의존 표현은 없다 · 설명으로만 알린다)
    key: 'account.notify_always_email',
    scope: 'account',
    section: 'account.notifications',
    label: '앱을 보고 있어도 메일 받기',
    description: '끄면 앱을 보고 있는 동안에는 메일을 보내지 않습니다. "이메일 알림" 이 꺼져 있으면 이 설정과 상관없이 메일이 가지 않습니다.',
    control: { kind: 'toggle' },
    viewers: 'everyone',
    editors: 'everyone',
  },
  {
    key: 'workspace.name',
    scope: 'workspace',
    section: 'workspace.general',
    label: '워크스페이스 이름',
    description: '사이드바 맨 위와 워크스페이스 목록에 나옵니다.',
    control: { kind: 'text', maxLength: 100 },
    viewers: MEMBERS,
    editors: OWNER,
  },
  {
    // 워크스페이스 아이콘(WI-1) — 값은 0001 의 `workspace.icon`. 이름과 같은 사람이 보고 고친다
    key: 'workspace.icon',
    scope: 'workspace',
    section: 'workspace.general',
    label: '워크스페이스 아이콘',
    description: '워크스페이스 이름 앞에 나옵니다. 이모지 하나나 올린 그림을 쓸 수 있습니다.',
    control: { kind: 'icon' },
    viewers: MEMBERS,
    editors: OWNER,
  },
  {
    // 조회 분석(VA-1 · F-17-03) — 노션의 "Save and display page view analytics". 값은 0001 의 `workspace.analytics_enabled` · 판정은
    // `analytics/page-view.ts` 의 게이트(워크스페이스 층)와 페이지 분석의 읽기가 읽는다(정본 §3.8 [보강 VA-0] ④ ⑤)
    key: 'workspace.analytics_enabled',
    scope: 'workspace',
    section: 'workspace.general',
    label: '페이지 조회 분석',
    description:
      '이 워크스페이스의 페이지를 누가 언제 봤는지 남기고, 페이지를 고칠 수 있는 사람에게 조회 수와 조회자를 보여 줍니다. 끄면 그때부터 ' +
      '남기지 않고 이미 남은 조회도 보이지 않습니다(다시 켜면 돌아옵니다). 멤버는 저마다 자기 조회를 남기지 않게 할 수 있습니다.',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
    humanOnly: true,
  },
  {
    key: 'workspace.allow_nonmember_page_access_request',
    scope: 'workspace',
    section: 'workspace.security',
    label: '워크스페이스 밖의 사람의 접근 요청',
    description:
      '가입했지만 이 워크스페이스의 멤버가 아닌 사람이 페이지 주소에서 접근을 요청할 수 있습니다. 끄면 그 주소는 없는 페이지로 보이고, ' +
      '대기 중이던 요청도 목록에서 빠집니다(다시 켜면 돌아옵니다).',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    key: 'workspace.allow_publish_sites_and_forms',
    scope: 'workspace',
    section: 'workspace.security',
    label: '웹 게시',
    description:
      '전체 권한을 가진 사람이 페이지를 웹에 게시할 수 있습니다. 끄면 새로 게시할 수 없고, 이미 게시한 페이지도 곧바로 열리지 ' +
      '않습니다(다시 켜면 돌아옵니다).',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    // 게시한 페이지의 복제(DU-2 · F-06-08) — 판정은 공개 경로가 읽는다
    key: 'workspace.allow_duplicate_to_other_workspace',
    scope: 'workspace',
    section: 'workspace.security',
    label: '다른 워크스페이스로 페이지 복제 허용',
    description:
      '끄면 게시한 페이지를 다른 워크스페이스에 복제할 수 없습니다. 같은 워크스페이스 안의 복제는 막지 않습니다.',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    key: 'workspace.allow_export',
    scope: 'workspace',
    section: 'workspace.security',
    label: '멤버의 내보내기',
    description: '멤버가 페이지 · 데이터베이스를 내보낼 수 있습니다. 끄면 소유자만 내보냅니다(워크스페이스 전체 내보내기는 원래 소유자만).',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    // 커스텀 이모지(7c-1 · F-13-16) — 13 *"Limit custom emoji creation to workspace owners"*. 판정은 `createCustomEmoji` 가 읽는다
    key: 'workspace.emoji_owners_only',
    scope: 'workspace',
    section: 'workspace.security',
    label: '커스텀 이모지는 소유자만 추가',
    description: '켜면 소유자만 커스텀 이모지를 올립니다. 끄면 멤버도 올립니다(게스트는 아니다). 이미 올린 이모지는 그대로입니다.',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    key: 'workspace.allow_member_invite_guests',
    scope: 'workspace',
    section: 'workspace.security',
    label: '멤버의 게스트 초대',
    description:
      '멤버가 페이지에 게스트를 초대하거나 게스트와 공유할 수 있습니다. 끄면 소유자 · 멤버 관리자만 합니다. 이미 들어온 게스트의 접근은 ' +
      '그대로입니다.',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    // 멤버 추가 요청(RQ-3 · F-06-15) — 06 *"Allow members to request adding other members"*. 판정은 `member-request.ts` 의 `requestAddMember` 가 읽는다
    key: 'workspace.allow_member_request_add_members',
    scope: 'workspace',
    section: 'workspace.security',
    label: '멤버의 멤버 추가 요청',
    description:
      '멤버가 다른 사람을 들여 달라고 요청할 수 있다. 끄면 새 요청을 받지 않습니다(멤버의 요청 화면도 사라집니다). 이미 들어온 요청은 소유자 · ' +
      '멤버 관리자가 계속 처리합니다.',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    // 게스트 추가 요청(RQ-4 · F-06-15) — 06 *"Allow members to request adding guests"*. 판정은 `guest-request.ts` 의 `requestAddGuest` 가 읽는다
    key: 'workspace.allow_member_request_add_guests',
    scope: 'workspace',
    section: 'workspace.security',
    label: '멤버의 게스트 초대 요청',
    description:
      '멤버가 게스트 초대를 관리자에게 요청할 수 있다. 위의 "멤버의 게스트 초대"가 꺼져 있을 때만 뜻이 있습니다. 끄면 새 요청을 받지 않습니다' +
      '(공유 패널의 요청 단추도 사라집니다). 이미 들어온 요청은 소유자 · 멤버 관리자가 계속 처리합니다.',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    // 게스트의 멤버 요청(RQ-5 · F-06-15) — 06 *"Allow page guests to request to be added as members"*. 판정은 `membership-request.ts` 의 `requestMembership` 이 읽는다
    key: 'workspace.allow_guest_request_membership',
    scope: 'workspace',
    section: 'workspace.security',
    label: '게스트의 멤버 요청',
    description:
      '게스트가 "멤버가 되고 싶습니다" 하고 관리자에게 요청할 수 있다. 끄면 새 요청을 받지 않습니다(게스트의 요청 화면도 사라집니다). ' +
      '이미 들어온 요청은 소유자 · 멤버 관리자가 계속 처리합니다.',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    // 스킬을 만들 수 있는 사람(SK-2 · F-10-19) — 판정은 `block/page-skill.ts` 의 `setPageSkillIn` 이 읽는다(앱 화면 · MCP 가 같은 명령)
    key: 'workspace.skill_creators',
    scope: 'workspace',
    section: 'workspace.skills',
    label: '스킬을 만들 수 있는 사람',
    description:
      '스킬은 반복 작업의 지시문을 적은 페이지입니다. "관리자만"이면 소유자 · 멤버 관리자만 스킬로 만들거나 설명을 고칩니다(멤버는 스킬 표시를 ' +
      '끌 수는 있습니다). 바꿔도 이미 있는 스킬은 그대로입니다.',
    control: {
      kind: 'choice',
      options: [
        { value: 'members', label: '모든 멤버' },
        { value: 'admins', label: '관리자만' },
      ],
    },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    // 웹훅 스위치(10n-70 · F-08-13) — 판정은 `notification/webhook-switch.ts` 가 읽는다(걸기 · 쌓기 · 보내기)
    key: 'workspace.allow_webhooks',
    scope: 'workspace',
    section: 'workspace.security',
    label: '웹훅',
    description:
      '페이지 웹훅과 자동화 · 버튼의 "웹훅 보내기" 가 이 워크스페이스의 활동을 바깥 주소로 보냅니다. 끄면 새로 걸 수 없고, 이미 건 웹훅도 ' +
      '보내지 않습니다. 다시 켜면 그 뒤의 활동부터 보냅니다(꺼진 동안의 것은 보내지 않습니다).',
    control: { kind: 'toggle' },
    viewers: OWNER,
    editors: OWNER,
  },
  {
    key: 'workspace.trash_days',
    scope: 'workspace',
    section: 'workspace.security',
    label: '휴지통 보관 기간',
    description:
      '휴지통에 넣은 페이지가 이 기간이 지나면 영구 삭제됩니다. 바꾼 기간은 지금부터 버리는 것에 적용됩니다 — 이미 휴지통에 있는 것은 ' +
      '버릴 때의 기간을 따릅니다.',
    control: { kind: 'number', min: 1, max: 3650, unit: '일' },
    viewers: OWNER,
    editors: OWNER,
    requires: 'trash.custom_retention',
  },
] as const satisfies readonly SettingDefinition[]

export type SettingKey = (typeof SETTINGS)[number]['key']

type DefinitionOf<K extends SettingKey> = Extract<(typeof SETTINGS)[number], { readonly key: K }>
/** 키의 값 모양 — 컨트롤이 정한다(고르기는 그 선택지의 값 중 하나). */
export type SettingValueOf<K extends SettingKey> = DefinitionOf<K>['control'] extends { readonly kind: 'toggle' }
  ? boolean
  : DefinitionOf<K>['control'] extends { readonly kind: 'number' }
    ? number
    : DefinitionOf<K>['control'] extends { readonly kind: 'choice'; readonly options: readonly (infer O)[] }
      ? O extends { readonly value: infer V } ? V : never
      : string

const reaches = (audience: Audience, role: WorkspaceRole): boolean => audience === 'everyone' || audience.includes(role)

export const canSeeSetting = (definition: SettingDefinition, role: WorkspaceRole): boolean => reaches(definition.viewers, role)

/** 고칠 수 있는가 — 보이지 않는 것은 고칠 수 없다. */
export const canEditSetting = (definition: SettingDefinition, role: WorkspaceRole): boolean =>
  canSeeSetting(definition, role) && reaches(definition.editors, role)

/** 이 설정을 고치는 데 필요한 엔타이틀먼트 — 없으면 null(모든 요금제). */
export const requiredEntitlement = (definition: SettingDefinition): BooleanEntitlementKey | null => definition.requires ?? null

/** 키 → 정의. 모르는 키면 null — 라우트가 주소에서 받는 값이라 문자열로 묻는다. */
export function settingDefinition(key: string): (typeof SETTINGS)[number] | null {
  return SETTINGS.find((d) => d.key === key) ?? null
}

/** 받은 값을 이 설정의 값으로 — 컨트롤의 규칙에 맞지 않으면 null. */
export function normalizeSettingValue(definition: SettingDefinition, raw: unknown): SettingValue | null {
  const control = definition.control
  if (control.kind === 'toggle') return typeof raw === 'boolean' ? raw : null
  if (control.kind === 'number') {
    return typeof raw === 'number' && Number.isInteger(raw) && raw >= control.min && raw <= control.max ? raw : null
  }
  if (typeof raw !== 'string') return null
  if (control.kind === 'icon') {
    const icon = parseWorkspaceIconValue(raw)
    return icon === undefined ? null : workspaceIconValue(icon)
  }
  if (control.kind === 'choice') return control.options.some((option) => option.value === raw) ? raw : null
  const text = raw.trim().replace(/\s+/g, ' ')
  if (text.length === 0 || text.length > control.maxLength) return null
  return control.check !== undefined && !control.check(text) ? null : text
}

/**
 * 이 역할에게 서는 내비 — 보이는 항목이나 보이는 패널이 하나라도 있는 절만, 절이 하나라도 있는 묶음만.
 *
 * @param panelSections 이 사람에게 보이는 패널의 절(`panels.ts` `visiblePanels`). 패널의 판정은 그 기능의 것이라 여기서 다시 짓지 않는다.
 */
export function visibleSettingGroups(role: WorkspaceRole, panelSections: readonly string[] = []) {
  return SETTING_GROUPS.map((group) => ({
    scope: group.scope,
    label: group.label,
    sections: group.sections.filter(
      (section) => panelSections.includes(section.id) || SETTINGS.some((d) => d.section === section.id && canSeeSetting(d, role)),
    ),
  })).filter((group) => group.sections.length > 0)
}

const ROLE_LABEL: Readonly<Record<WorkspaceRole, string>> = {
  owner: '소유자',
  membership_admin: '멤버 관리자',
  member: '멤버',
  restricted_member: '제한된 멤버',
  guest: '게스트',
}

/** 역할의 이름 — 화면 표시 전용(스위처 · 설정의 "누가 고치는가"). 모르는 값은 그대로. */
export const roleLabel = (role: string): string => ROLE_LABEL[role as WorkspaceRole] ?? role

/** 읽기 전용으로 설 때 누가 고칠 수 있는지 — "소유자만 바꿀 수 있습니다". 모두가 고칠 수 있으면 null. */
export function editorsNote(definition: SettingDefinition): string | null {
  if (definition.editors === 'everyone') return null
  return `${definition.editors.map((role) => ROLE_LABEL[role]).join(' · ')}만 바꿀 수 있습니다.`
}
