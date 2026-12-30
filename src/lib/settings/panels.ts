/**
 * 설정 화면의 패널 — 값 하나가 아니라 목록 · 명령을 가진 관리 화면 (설정 정보구조 8g-2조각 · F-17-12)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강] 설정 정보구조 ④ · 17-ops-governance.md F-17-12 의 워크스페이스 계층
 *       *"General … Export all workspace content"* · 노션 설정의 People 탭(멤버 · 게스트 · 그룹 · 초대)
 *       14-auth-accounts.md F-14-03 *"Settings → {내 이름} → Set a password"*(8i-1b — 계정의 보안 절)
 *
 * 레지스트리(`registry.ts`)의 항목은 값 하나다. 사람(멤버 · 초대 · 게스트 · 그룹)과 워크스페이스 내보내기는 목록과 명령이 있는 화면이라
 * 그 한 줄로 그릴 수 없다 — 그래서 절 안의 **패널**로 선다. 전에는 워크스페이스 홈의 절들이었다.
 *
 * **누가 보는가는 그 기능의 판정 함수 그대로다** — 레지스트리로 옮겨 적지 않는다(판정이 둘이 되지 않게). 화면은 이 목록의 순서로
 * 그리고(`settings/page.tsx`), 패널이 선 절은 내비에도 선다(`visibleSettingGroups` 의 둘째 인자). 데이터를 읽는 곳 · 명령의 판정은
 * 각 기능의 것이 다시 한다(목록 함수 · 라우트).
 */

import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { canSeeAiSettings } from '../ai/usage.ts'
import { canOpenWorkspaceAnalytics } from '../analytics/workspace-analytics.ts'
import { canReadAudit } from '../audit/audit.ts'
import { canOpenAdminContent } from '../search/admin-content.ts'
import { canSeeSkillList } from '../block/skill-list.ts'
import { canSeePlan } from '../billing/overview.ts'
import { canSeeEmojiLibrary } from '../emoji/custom-emoji.ts'
import { canExportWorkspace } from '../export/download.ts'
import { canManageSiteDomain } from '../publish/site.ts'
import { canManageAdminRoles } from '../workspace/admin-role.ts'
import { canDeleteWorkspace } from '../workspace/delete.ts'
import { canSeeGroups } from '../workspace/group.ts'
import { canManageGuests } from '../workspace/guest.ts'
import { canInvite } from '../workspace/invite.ts'
import { canListMembers } from '../workspace/list.ts'
import { canRequestAddMember } from '../workspace/member-request.ts'
import { canLeaveWorkspace } from '../workspace/member-rules.ts'
import { canRequestMembership } from '../workspace/membership-request.ts'
import type { SettingSectionId } from './registry.ts'

/** 모든 패널 — 절 안의 순서이기도 하다(값 항목들 뒤에 선다). */
export const SETTING_PANELS = [
  // 프로필 사진(AC-5 · F-14-15) — 누구나(게스트 포함). 프로필 절의 이름 아래. 판정 · 쓰기는 `auth/profile.ts`(로그인 세션만).
  { id: 'avatar', section: 'account.profile', visible: () => true },
  // 자기 계정의 이메일 주소(AC-1 · F-14-07) — 누구나(게스트 포함). 보안 절의 맨 위. 판정 · 쓰기는 `auth/account-email.ts` 가 한다.
  { id: 'emails', section: 'account.security', visible: () => true },
  // 자기 계정의 비밀번호 — 누구나(게스트 포함). 판정 · 쓰기는 `auth/password.ts` 가 한다.
  { id: 'password', section: 'account.security', visible: () => true },
  // 2단계 인증(8i-2b) — 누구나 본다(켜려면 비밀번호가 있어야 한다는 것은 패널이 말한다). 판정 · 쓰기는 `auth/mfa.ts`.
  { id: 'mfa', section: 'account.security', visible: () => true },
  // 패스키(PK-2 · F-14-04) — 누구나(게스트 포함). 목록 · 추가 · 이름 바꾸기 · 지우기의 판정은 `auth/passkey.ts`(로그인 세션만 · 재인증).
  { id: 'passkeys', section: 'account.security', visible: () => true },
  // 로그인한 기기(AC-3 · F-14-08) — 누구나(게스트 포함). 목록 · 끊기의 판정은 `auth/devices.ts`(자기 세션만 · 위임 · API 토큰은 거부).
  { id: 'devices', section: 'account.security', visible: () => true },
  // 계정 삭제(AD-3) — 누구나(게스트 포함). "내 계정" 절의 끝(위험 구역). 막힘 판정 · 삭제는 `/api/account/deletion` 이 한다.
  { id: 'account-delete', section: 'account.security', visible: () => true },
  // 이 기기의 고대비 · 움직임 줄이기(10d-2) — 누구나. 계정의 설정 표가 아니라 이 브라우저의 쿠키다(`settings/device-preferences.ts`).
  { id: 'accessibility', section: 'account.preferences', visible: () => true },
  // 이 기기에 내려받은 것 · 자동 내려받기(OF-5) — 누구나. 목록 · 스위치는 이 브라우저의 IndexedDB 다 · 자동 내려받기의 요금제는 패널이 말한다.
  { id: 'offline', section: 'account.offline', visible: () => true },
  // 내 API 토큰(API-1) — 누구나 본다(목록 · 폐기). 만들기 버튼은 게스트에게 서지 않는다(`canCreateApiToken` — 명령이 다시 판정한다).
  { id: 'api-tokens', section: 'account.api', visible: () => true },
  { id: 'members', section: 'workspace.people', visible: (ctx: SessionContext) => canListMembers(ctx.role) },
  { id: 'invites', section: 'workspace.people', visible: (ctx: SessionContext) => canInvite(ctx.role) },
  // 멤버 추가 요청(RQ-3 · F-06-15) — 초대할 수 없는 멤버(역할 member · 로그인 세션)에게만. 정책이 꺼져 있으면 패널이 비어 선다(폼 없음) — 서버가 다시 묻는다.
  { id: 'member-request', section: 'workspace.people', visible: (ctx: SessionContext) => canRequestAddMember(ctx.role) && isLoginSession(ctx) },
  // 게스트의 멤버 요청(RQ-5 · F-06-15) — 게스트(역할 guest · 로그인 세션)에게만. 정책이 꺼져 있으면 패널이 비어 선다(폼 없음) — 서버가 다시 묻는다.
  { id: 'membership-request', section: 'workspace.people', visible: (ctx: SessionContext) => canRequestMembership(ctx.role) && isLoginSession(ctx) },
  { id: 'guests', section: 'workspace.people', visible: (ctx: SessionContext) => canManageGuests(ctx.role) },
  { id: 'groups', section: 'workspace.people', visible: (ctx: SessionContext) => canSeeGroups(ctx.role) },
  // 관리 역할(AR-2 · F-17-13) — owner 의 로그인 세션만(`canManageAdminRoles` — 명령의 사람 문과 같은 함수). 요금제(Enterprise)가 아니면 패널이 그렇다고 말한다.
  { id: 'admin-roles', section: 'workspace.people', visible: (ctx: SessionContext) => canManageAdminRoles(ctx) },
  { id: 'export', section: 'workspace.general', visible: (ctx: SessionContext) => canExportWorkspace(ctx) },
  // 스스로 나가기(10o-3) — 멤버와 게스트(GL-1). 일반 절의 끝("위험 구역"). 마지막 owner 인지는 명령(`leaveWorkspace`)이 센다.
  { id: 'leave', section: 'workspace.general', visible: (ctx: SessionContext) => canLeaveWorkspace(ctx.role) },
  // 워크스페이스 삭제(AD-1) — 소유자만(위임 컨텍스트 아님). 일반 절의 끝("위험 구역"). 판정은 `deleteWorkspace` 가 다시 한다.
  { id: 'delete', section: 'workspace.general', visible: (ctx: SessionContext) => canDeleteWorkspace(ctx) },
  // 요금제(8k-3) — 소유자 · 멤버 관리자. 읽기만 한다(바꾸는 길은 운영자 명령).
  { id: 'plan', section: 'workspace.plan', visible: (ctx: SessionContext) => canSeePlan(ctx.role) },
  // 커스텀 이모지(7c-2b) — 게스트가 아닌 사람. 올릴 수 있는가 · 바꿀 수 있는가는 패널이 보이고 명령이 다시 판정한다(`emoji/custom-emoji.ts`).
  { id: 'emoji', section: 'workspace.emoji', visible: (ctx: SessionContext) => canSeeEmojiLibrary(ctx.role) },
  // 사이트 주소(6c-2) — 소유자. 판정 · 쓰기는 `publish/site.ts` 의 `setSiteDomain` 이 다시 한다.
  { id: 'site', section: 'workspace.sites', visible: (ctx: SessionContext) => canManageSiteDomain(ctx) },
  // AI(AI-1) — 게스트가 아닌 사람. 스위치는 소유자만(패널이 가리고 `setAiEnabled` 가 다시 판정한다).
  { id: 'ai', section: 'workspace.ai', visible: (ctx: SessionContext) => canSeeAiSettings(ctx) },
  // 스킬(SK-2) — 게스트가 아닌 사람. 목록은 내가 볼 수 있는 스킬만(`block/skill-list.ts` — MCP 의 search-skills 와 같은 읽기).
  { id: 'skills', section: 'workspace.skills', visible: (ctx: SessionContext) => canSeeSkillList(ctx.role) },
  // 워크스페이스 분석(VA-3 · VA-4) — 탭이 하나라도 있는 사람(로그인 세션 · 소유자는 멤버 + 콘텐츠 · 게스트가 아닌 멤버는 콘텐츠 하나 —
  // `workspaceAnalyticsTabs`). 요금제(Enterprise)가 아니면 패널이 그렇다고 말한다. 판정은 탭마다의 읽기가 다시 한다.
  { id: 'analytics', section: 'workspace.analytics', visible: (ctx: SessionContext) => canOpenWorkspaceAnalytics(ctx) },
  // 감사 로그(6d-2) — 소유자. 요금제(Enterprise)가 아니면 패널이 그렇다고 말한다. 판정은 `listWorkspaceAudit` 가 다시 한다.
  { id: 'audit', section: 'workspace.audit', visible: (ctx: SessionContext) => canReadAudit(ctx) },
  // 관리자 콘텐츠 검색(CS-2 · F-07-15) — 소유자 · 로그인 세션만(`canOpenAdminContent`). 요금제(Enterprise)가 아니면 패널이 그렇다고 말한다. 판정은 라우트의 `openAdminContentGrant` 가 다시 한다.
  { id: 'content-search', section: 'workspace.content', visible: (ctx: SessionContext) => canOpenAdminContent(ctx) },
] as const satisfies readonly {
  readonly id: string
  readonly section: SettingSectionId
  readonly visible: (ctx: SessionContext) => boolean
}[]

export type SettingPanel = (typeof SETTING_PANELS)[number]
export type SettingPanelId = SettingPanel['id']

/** 이 사람에게 서는 패널 — 목록의 순서로. */
export function visiblePanels(ctx: SessionContext): SettingPanel[] {
  return SETTING_PANELS.filter((panel) => panel.visible(ctx))
}
