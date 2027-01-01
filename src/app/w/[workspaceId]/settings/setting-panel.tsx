/**
 * 설정 화면의 패널 하나 — 사람(멤버 · 초대 · 게스트 · 그룹) · 워크스페이스 내보내기 (설정 정보구조 8g-2조각 · F-17-12)
 *
 * 전에는 워크스페이스 홈의 절이었다 — 모양과 testid 를 그대로 옮겼다. 패널이 서는지는 `settings/panels.ts` 가 정했고(그 기능의 판정
 * 함수), 데이터는 패널마다 그 기능의 목록 함수가 다시 판정하며 읽는다. 명령(초대 · 올리기 · 빼기 · 그룹)은 각 클라이언트 패널이 그
 * 기능의 라우트로 보내고, 끝나면 서버가 이 화면을 다시 그린다(멤버 목록이 함께 바뀐다).
 */

import { readAiConfig } from '@/lib/ai/config'
import { workspaceAnalyticsGate, workspaceAnalyticsTabs } from '@/lib/analytics/workspace-analytics'
import { aiSettingsSummary } from '@/lib/ai/usage'
import { aiInstructionsViewFor } from '@/lib/ai/chat-store'
import { aiModelSettingsFor } from '@/lib/ai/model-setting'
import { canCreateApiToken, listApiTokens } from '@/lib/api/api-token'
import { emailsStatus } from '@/lib/auth/account-email'
import { listDevices } from '@/lib/auth/devices'
import { readProfile } from '@/lib/auth/profile'
import { MAX_TOTP_METHODS, mfaStatus } from '@/lib/auth/mfa'
import { listPasskeys } from '@/lib/auth/passkey'
import { passwordStatus } from '@/lib/auth/password'
import { MAX_PASSKEYS } from '@/lib/auth/constants'
import { dayLabel, lastUsedLabel } from './passkey-messages'
import { listWorkspaceAudit } from '@/lib/audit/audit'
import { entitlement } from '@/lib/billing/entitlement'
import { planOverview } from '@/lib/billing/overview'
import { collabServerUrl } from '@/lib/collab/collab-url'
import { canCreateCustomEmoji, listCustomEmoji } from '@/lib/emoji/custom-emoji'
import { readSiteDomain } from '@/lib/publish/site'
import Link from '@/app/link'
import { plainTitleOf } from '@/lib/block/page'
import { formatEditStamp } from '@/lib/block/edit-info'
import { listVisibleSkills } from '@/lib/block/skill-list'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'
import type { SessionContext } from '@/lib/auth/session-context'
import type { SettingPanelId } from '@/lib/settings/panels'
import { canManageGroups, listGroups } from '@/lib/workspace/group'
import { listGuests } from '@/lib/workspace/guest'
import { listMembers, listPendingInvites, workspaceHeadOf } from '@/lib/workspace/list'
import { teamspaceBlockedMembers } from '@/lib/workspace/member'
import { invitableRoles } from '@/lib/workspace/member-rules'
import { listAddMemberRequests, memberRequestFormAvailable } from '@/lib/workspace/member-request'
import { MEMBER_REQUEST_HEADING, MEMBER_REQUEST_NOTE } from '../member-request-messages'
import { listMembershipRequests, membershipRequestState } from '@/lib/workspace/membership-request'
import { MEMBERSHIP_REQUEST_HEADING, MEMBERSHIP_REQUEST_NOTE } from '../membership-request-messages'
import { readDevicePreferences } from '@/lib/settings/device-preferences-cookie'
import { AiUsagePanel } from './ai-lazy'
// 클라이언트 패널은 지연 로드를 거친다(BD-1) — 서버 렌더는 그대로 · 열지 않은 패널은 첫 JS 에 들지 않는다(`panels-lazy.tsx`)
import {
  AdminContentPanel,
  AdminRolesPanel,
  AccountDeletePanel,
  AccessibilityPanel,
  AiInstructionsPanel,
  AiPanel,
  AnalyticsPanel,
  ApiTokenPanel,
  AuditPanel,
  AvatarPanel,
  DeleteWorkspacePanel,
  DevicesPanel,
  EmailsPanel,
  EmojiPanel,
  EmailDomainPanel,
  ExportButton,
  GroupPanel,
  GuestPanel,
  InviteForm,
  InviteLinkPanel,
  LeavePanel,
  MemberPanel,
  MemberRequestForm,
  MemberRequestList,
  MembershipRequestForm,
  MembershipRequestList,
  MfaPanel,
  OfflinePanel,
  PasskeyPanel,
  PasswordPanel,
  PendingInviteList,
  SitePanel,
} from './panels-lazy'
import { PLAN_REQUIRED } from './analytics-messages'
import { ADMIN_CONTENT_PLAN_REQUIRED } from './admin-content-messages'
import { ADMIN_ROLE_PLAN_REQUIRED } from './admin-role-messages'
import { canManageAdminRoles, listAdminRoles } from '@/lib/workspace/admin-role'
import { PlanPanel } from './plan-panel'

/** 설정의 스킬 목록에 한 번에 싣는 수 — 넘치면 더 최근 것부터 이만큼(MCP 의 search-skills 한도와 같은 읽기). */
const SKILL_LIST_LIMIT = 100

const HEADING = 'text-sm font-medium'
const NOTE = 'mt-1 text-xs text-neutral-500'

export async function SettingPanelView({ id, ctx }: { id: SettingPanelId; ctx: SessionContext }) {
  switch (id) {
    case 'avatar': {
      const profile = await readProfile(ctx)
      return <AvatarPanel workspaceId={ctx.workspaceId} userId={ctx.userId} name={profile.name} avatarUrl={profile.avatarUrl} />
    }
    case 'emails': {
      // 이메일 주소(AC-1) — 주소 · 확인 대기 · 재인증이 필요한가는 서버가 판정한다.
      const status = await emailsStatus(ctx)
      return <EmailsPanel workspaceId={ctx.workspaceId} {...status} />
    }
    case 'password': {
      // 자기 계정의 비밀번호(8i-1b) — 있는가 · 지금 비밀번호를 묻는가는 서버가 판정한다.
      const status = await passwordStatus(ctx)
      return <PasswordPanel workspaceId={ctx.workspaceId} hasPassword={status.hasPassword} currentRequired={status.currentRequired} />
    }
    case 'devices': {
      // 로그인한 기기(AC-3) — 이 사람의 살아 있는 세션 · 이 세션이 맨 위. 위임 · API 토큰이면 그리지 않는다(설정 화면은 로그인 세션이 연다).
      // 상대 시각은 서버의 지금으로 센다 — 하이드레이션이 같은 글을 그린다.
      const devices = await listDevices(ctx)
      if (!devices.ok) return null
      return <DevicesPanel workspaceId={ctx.workspaceId} devices={[...devices.value]} now={new Date().toISOString()} />
    }
    case 'account-delete':
      // 계정 삭제(AD-3) — 미리보기는 확인 창이 열릴 때 읽는다. 내보내기 링크가 이 워크스페이스의 설정을 가리키려고 id 만 받는다
      return <AccountDeletePanel workspaceId={ctx.workspaceId} />
    case 'mfa': {
      // 2단계 인증(8i-2b) — 켜졌는가 · 수단 · 남은 백업 코드 · 비밀번호가 있는가는 서버가 판정한다.
      const status = await mfaStatus(ctx)
      return (
        <MfaPanel
          workspaceId={ctx.workspaceId}
          enabled={status.enabled}
          methods={[...status.methods]}
          backupCodesLeft={status.backupCodesLeft}
          hasPassword={status.hasPassword}
          maxMethods={MAX_TOTP_METHODS}
        />
      )
    }
    case 'passkeys': {
      // 패스키(PK-2) — 목록은 서버가 읽는다(공개 키 · cred_id 없음). 날짜는 보는 사람의 시간대 글로 — 서버 렌더와 하이드레이션이 같다.
      // 위임 · API 토큰이면 그리지 않는다(설정 화면은 로그인 세션이 연다). 비밀번호가 있는가는 재인증 칸을 보일지 정한다.
      const [list, status, timeZone] = await Promise.all([listPasskeys(ctx), passwordStatus(ctx), readViewerTimeZone(ctx)])
      if (!list.ok) return null
      return (
        <PasskeyPanel
          workspaceId={ctx.workspaceId}
          passkeys={list.value.map((p) => ({
            id: p.id,
            label: p.label,
            createdLabel: dayLabel(p.createdAt.toISOString(), timeZone),
            lastUsedLabel: lastUsedLabel(p.lastUsedAt?.toISOString() ?? null, timeZone),
            everUsed: p.lastUsedAt !== null,
            backupEligible: p.backupEligible,
          }))}
          max={MAX_PASSKEYS}
          hasPassword={status.hasPassword}
        />
      )
    }
    case 'plan': {
      // 요금제(8k-3) — 읽기만. 볼 수 없는 역할이면 null(패널 목록이 이미 걸렀다 — 서버가 다시 묻는다).
      const overview = await planOverview(ctx)
      return overview === null ? null : <PlanPanel overview={overview} />
    }
    case 'emoji': {
      // 커스텀 이모지(7c-2b) — 목록 · 올릴 수 있는가를 여기서 읽는다. 명령(올리기 · 바꾸기 · 지우기)은 라우트가 다시 판정한다.
      const [list, canCreate] = await Promise.all([listCustomEmoji(ctx), canCreateCustomEmoji(ctx)])
      return <EmojiPanel workspaceId={ctx.workspaceId} initial={list} canCreate={canCreate} />
    }
    case 'skills': {
      // 스킬 목록(SK-2 · F-10-19) — **내가 볼 수 있는** 스킬만(MCP 의 search-skills 와 같은 읽기 · `block/skill-list.ts`). 서버 렌더 · 클라이언트 JS 없음
      const [rows, timeZone] = await Promise.all([listVisibleSkills(ctx, [], SKILL_LIST_LIMIT), readViewerTimeZone(ctx)])
      return (
        <section className="mt-8" data-testid="skills-panel">
          <h2 className={HEADING}>스킬</h2>
          <p className={NOTE}>
            스킬은 반복 작업의 지시문을 적은 페이지입니다. AI 에이전트(MCP)가 이름과 설명으로 찾고, 본문은 읽어서 따릅니다.
          </p>
          {rows.length === 0 ? (
            <p data-testid="skills-empty" className="mt-3 text-sm text-neutral-500">
              스킬은 반복 작업의 지시문을 적은 페이지입니다 · 페이지 <code>•••</code> → 스킬로 만들기
            </p>
          ) : (
            <ul data-testid="skills-list" className="mt-3 flex flex-col divide-y divide-neutral-200 text-sm dark:divide-neutral-800">
              {rows.map((row) => (
                <li key={row.id} data-testid="skills-row" className="flex flex-col gap-0.5 py-2 sm:flex-row sm:items-baseline sm:gap-4">
                  <Link href={`/w/${ctx.workspaceId}/${row.id}`} className="min-w-0 break-words font-medium underline-offset-2 hover:underline sm:w-56 sm:flex-none">
                    {plainTitleOf(row.properties).trim() || '제목 없음'}
                  </Link>
                  <span className="min-w-0 flex-1 break-words text-neutral-600 dark:text-neutral-300">{row.skill_description ?? '설명 없음'}</span>
                  <span className="flex-none text-xs text-neutral-500">{formatEditStamp(row.last_edited_at, timeZone)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )
    }
    case 'accessibility':
      // 이 기기의 고대비 · 움직임 줄이기(10d-2) — 지금 값은 요청의 쿠키에서(계정의 설정 표가 아니다)
      return <AccessibilityPanel initial={await readDevicePreferences()} />
    case 'offline':
      // 이 기기에 내려받은 것 · 자동 내려받기(OF-5) — 목록 · 스위치는 브라우저가 읽는다. 서버는 요금제가 자동 내려받기를 허락하는가만 준다
      // (원천 라우트가 다시 묻는다 — `plan_required`)
      return (
        <OfflinePanel
          workspaceId={ctx.workspaceId}
          userId={ctx.userId}
          collabUrl={collabServerUrl()}
          autoAllowed={await entitlement(ctx.workspaceId, 'offline.auto_download')}
        />
      )
    case 'api-tokens': {
      // 내 API 토큰(API-1) — 목록은 여기서 읽는다(값은 없다 · 다시 볼 수 없다). 만들기 · 폐기는 라우트가 다시 판정한다.
      const tokens = await listApiTokens(ctx)
      return <ApiTokenPanel workspaceId={ctx.workspaceId} initial={tokens.ok ? [...tokens.value] : []} canCreate={canCreateApiToken(ctx)} />
    }
    case 'ai': {
      // AI(AI-1) — 스위치 · 쓴 양 · 공급자의 host. 게스트면 null(패널 목록이 이미 걸렀다). 스위치는 `PUT /ai` 가 다시 판정한다.
      // 내 AI 지시(AI-6 · F-10-22) — 그 사람 자신의 것(AI 를 쓸 수 있는 사람만 · 로그인 세션). 고르기 · 만들기 · 해제는 `…/ai/instructions` 가 판정한다.
      // 모델(AI-7 · F-10-26) — 더한 모델 · 기본(소유자에게는 공급자의 목록 — 1시간 캐시). 사용량 분석은 패널이 열 때 읽는다.
      const config = readAiConfig()
      const [summary, instructions, models] = await Promise.all([
        aiSettingsSummary(ctx, { config }),
        aiInstructionsViewFor(ctx),
        aiModelSettingsFor(ctx, { config }),
      ])
      if (summary === null) return null
      return (
        <>
          <AiPanel workspaceId={ctx.workspaceId} initial={summary} models={models} />
          {instructions !== null && <AiInstructionsPanel workspaceId={ctx.workspaceId} initial={instructions} />}
          {/* 사용량(AI-7 · F-10-25) — 열고 나서 읽어 차므로 맨 아래(위의 절을 밀지 않게) */}
          <div className="mt-6">
            <AiUsagePanel workspaceId={ctx.workspaceId} />
          </div>
        </>
      )
    }
    case 'site':
      // 사이트 주소(6c-2) — 지금 주소는 여기서 읽는다. 정하는 것은 소유자만(패널 목록이 걸렀다 — 명령이 다시 묻는다).
      return <SitePanel workspaceId={ctx.workspaceId} initialName={await readSiteDomain(ctx)} />
    case 'analytics': {
      // 워크스페이스 분석(VA-3 · VA-4) — 문(탭 · 요금제)만 여기서 본다. 탭은 이 사람이 열 수 있는 것만(소유자 — 멤버 · 콘텐츠 · 게스트가 아닌
      // 멤버 — 콘텐츠). 수는 패널이 브라우저의 시간대로 읽는다(날의 경계 · 읽기가 문을 다시 본다). 요금제가 막으면 그렇다고만 말한다.
      const tabs = workspaceAnalyticsTabs(ctx)
      if (tabs.length === 0) return null
      const gate = await workspaceAnalyticsGate(ctx, tabs[0]!)
      if (gate === 'plan_required') {
        return (
          <section data-testid="workspace-analytics-plan-required" className="mt-6 text-sm">
            <p>{PLAN_REQUIRED}</p>
            <p className={NOTE}>조회 · 편집 · 검색 기록은 요금제와 상관없이 쌓이고 있습니다 — 요금제를 바꾸면 지난 365일치를 볼 수 있습니다.</p>
          </section>
        )
      }
      return gate === null ? <AnalyticsPanel workspaceId={ctx.workspaceId} tabs={tabs} /> : null
    }
    case 'audit': {
      // 감사 로그(6d-2) — 첫 쪽은 여기서 읽는다(최근 50). 요금제가 막으면 그렇다고만 말한다(기록은 쌓이고 있다).
      const first = await listWorkspaceAudit(ctx, { limit: 50 })
      if (!first.ok && first.reason === 'plan_required') {
        return (
          <section data-testid="audit-plan-required" className="mt-6 text-sm">
            <p>감사 로그는 엔터프라이즈 요금제에서 볼 수 있습니다.</p>
            <p className={NOTE}>기록은 요금제와 상관없이 쌓이고 있습니다 — 요금제를 바꾸면 지난 365일치를 볼 수 있습니다.</p>
          </section>
        )
      }
      return first.ok ? <AuditPanel workspaceId={ctx.workspaceId} initial={[...first.value]} /> : null
    }
    case 'content-search': {
      // 관리자 콘텐츠 검색(CS-2) — 이 화면은 읽지 않는다(찾을 때마다 감사 한 줄이 남는다 — 패널이 Enter 에서만 찾는다). 요금제가 막으면 그렇다고만 말한다.
      if (!(await entitlement(ctx.workspaceId, 'admin.content_search'))) {
        return (
          <section data-testid="admin-content-plan-required" className="mt-6 text-sm">
            <p>{ADMIN_CONTENT_PLAN_REQUIRED}</p>
          </section>
        )
      }
      const people = await listMembers(ctx.workspaceId)
      const creators = people.filter((m) => m.status === 'active').map((m) => ({ userId: m.userId, name: m.name, email: m.email }))
      return <AdminContentPanel workspaceId={ctx.workspaceId} members={creators} />
    }
    case 'admin-roles': {
      // 관리 역할(AR-2) — 목록은 여기서 읽는다(명령과 같은 `listAdminRoles`). 요금제가 막으면 그렇다고만 말한다(정의 · 배정은 남아 있다).
      const listed = await listAdminRoles(ctx)
      if (!listed.ok && listed.reason === 'plan_required') {
        return (
          <section data-testid="admin-roles-plan-required" className="mt-8 text-sm">
            <p>{ADMIN_ROLE_PLAN_REQUIRED}</p>
          </section>
        )
      }
      if (!listed.ok) return null
      const roles = listed.value.roles.map((r) => ({ id: r.id, name: r.name, caps: r.caps, memberCount: r.memberCount }))
      return <AdminRolesPanel workspaceId={ctx.workspaceId} initialRoles={roles} />
    }
    case 'members': {
      const members = await listMembers(ctx.workspaceId)
      // 관리 역할을 줄 수 있는 사람(owner 의 로그인 세션 · 요금제가 켜졌을 때)에게만 고르개의 선택지를 준다(AR-2) — 같은 `listAdminRoles` 다
      const assignable = canManageAdminRoles(ctx) ? await listAdminRoles(ctx) : null
      const adminRoleChoices = assignable?.ok === true ? assignable.value.roles.map((r) => ({ id: r.id, name: r.name })) : null
      // 기한이 지났는데 남아 있는 임시 멤버(TM-1) — teamspace 의 마지막 소유자라 내보내지 못하는지 묻는다
      const blocked = await teamspaceBlockedMembers(
        ctx.workspaceId,
        members.filter((m) => m.expired === true && m.status === 'active').map((m) => m.userId),
      )
      // 역할 고르개 · 내보내기는 다룰 수 있는 줄에만(10o-2 · 정본 §3.3 [보강] 멤버 내보내기 ⑧) — 판정은 명령과 같은 함수다
      return (
        <section data-testid="workspace-members" className="mt-8">
          <h2 className={HEADING}>멤버 {members.length}명</h2>
          <MemberPanel
            workspaceId={ctx.workspaceId}
            viewerId={ctx.userId}
            viewerRole={ctx.role}
            adminRoles={adminRoleChoices}
            members={members.map((m) => ({
              userId: m.userId,
              name: m.name,
              email: m.email,
              role: m.role,
              status: m.status,
              avatarUrl: m.avatarUrl,
              adminRoleId: m.adminRoleId ?? null,
              adminRoleName: m.adminRoleName ?? null,
              expiresAt: m.expiresAt ?? null,
              expired: m.expired ?? false,
              expiryBlocked: blocked.has(m.userId),
            }))}
          />
        </section>
      )
    }
    case 'member-request': {
      // 멤버 추가 요청(RQ-3) — 초대할 수 없는 멤버에게만, 정책이 켜져 있을 때만 폼이 선다(꺼져 있으면 패널이 비어 있다). 서버가 다시 묻는다.
      if (!(await memberRequestFormAvailable(ctx))) return null
      return (
        <section className="mt-8" data-testid="member-request-panel">
          <h2 className={HEADING}>{MEMBER_REQUEST_HEADING}</h2>
          <p className={NOTE}>{MEMBER_REQUEST_NOTE}</p>
          <MemberRequestForm workspaceId={ctx.workspaceId} />
        </section>
      )
    }
    case 'membership-request': {
      // 게스트의 멤버 요청(RQ-5) — 게스트에게만, 정책이 켜져 있을 때만 폼이 선다(꺼져 있으면 패널이 비어 있다). 서버가 다시 묻는다.
      const state = await membershipRequestState(ctx)
      if (state === 'none') return null
      return (
        <section className="mt-8" data-testid="membership-request-panel">
          <h2 className={HEADING}>{MEMBERSHIP_REQUEST_HEADING}</h2>
          <p className={NOTE}>{MEMBERSHIP_REQUEST_NOTE}</p>
          <MembershipRequestForm workspaceId={ctx.workspaceId} initialPending={state === 'pending'} />
        </section>
      )
    }
    case 'invites': {
      const [invites, requests, membershipRequests] = await Promise.all([
        listPendingInvites(ctx.workspaceId),
        listAddMemberRequests(ctx),
        listMembershipRequests(ctx),
      ])
      return (
        <section className="mt-8">
          <h2 className={HEADING}>멤버 초대</h2>
          <InviteForm workspaceId={ctx.workspaceId} roles={invitableRoles(ctx.role)} />
          {/* 비밀 초대 링크(IL-1) — 이 절 자체가 초대할 수 있는 사람에게만 선다(`settings/panels.ts`) · 서버의 라우트가 다시 묻는다 */}
          <InviteLinkPanel workspaceId={ctx.workspaceId} />
          {/* 허용 이메일 도메인(DJ-1) — 소유자에게만(기한 없이 열려 있는 문이다) · 서버의 라우트가 다시 묻는다 */}
          {ctx.role === 'owner' && <EmailDomainPanel workspaceId={ctx.workspaceId} />}
          {/* 멤버가 보낸 "이 사람을 들여 주세요"(RQ-3) — 대기 중인 초대 앞에 선다. 허락하면 아래 대기 중인 초대에 그 이메일이 선다. */}
          {requests.ok && (
            <MemberRequestList
              workspaceId={ctx.workspaceId}
              initialRequests={requests.value.map((r) => ({
                id: r.id,
                requesterName: r.requesterName,
                requesterEmail: r.requesterEmail,
                inviteeEmail: r.inviteeEmail,
                message: r.message,
              }))}
            />
          )}
          {/* 멤버가 되려는 게스트(RQ-5) — "멤버로 올리기"는 그 자리에서 역할을 바꾼다(초대가 아니다) */}
          {membershipRequests.ok && (
            <MembershipRequestList
              workspaceId={ctx.workspaceId}
              initialRequests={membershipRequests.value.map((r) => ({
                id: r.id,
                requesterName: r.requesterName,
                requesterEmail: r.requesterEmail,
                message: r.message,
                pages: r.pages,
              }))}
            />
          )}
          {/* 대기 중인 초대와 취소(7g-3) — 게스트의 대기 초대(7g-1)는 제목 없이 "게스트 · 페이지 하나"로 선다. */}
          <PendingInviteList workspaceId={ctx.workspaceId} initialInvites={[...invites]} />
        </section>
      )
    }
    case 'guests': {
      const guests = await listGuests(ctx)
      if (!guests.ok) return null
      return (
        <section data-testid="workspace-guests" className="mt-8">
          <h2 className={HEADING}>게스트 {guests.value.length}명</h2>
          <p className={NOTE}>게스트는 받은 페이지와 그 아래만 봅니다. 멤버로 올리거나 워크스페이스에서 뺄 수 있습니다.</p>
          <GuestPanel workspaceId={ctx.workspaceId} initialGuests={[...guests.value]} />
        </section>
      )
    }
    case 'groups': {
      const [groups, members] = await Promise.all([listGroups(ctx), listMembers(ctx.workspaceId)])
      if (!groups.ok) return null
      return (
        <section className="mt-8">
          <h2 className={HEADING}>그룹 {groups.value.length}개</h2>
          <p className={NOTE}>사람을 묶어 두면 페이지 공유에서 한 번에 줄 수 있습니다. 나중에 그룹에 들어온 사람도 곧바로 봅니다.</p>
          <GroupPanel
            workspaceId={ctx.workspaceId}
            canManage={canManageGroups(ctx.role)}
            initialGroups={[...groups.value]}
            members={members.map((m) => ({ userId: m.userId, name: m.name, email: m.email, role: m.role, status: m.status }))}
          />
        </section>
      )
    }
    case 'export':
      return (
        <section className="mt-8">
          <h2 className={HEADING}>데이터 내보내기</h2>
          <p className={NOTE}>
            워크스페이스 전체를 Markdown · CSV 로 내려받습니다. 소유자만 할 수 있고, 소유자도 볼 수 있는 페이지만 들어갑니다. 멤버는 페이지 ·
            데이터베이스 화면에서 각각 내보냅니다.
          </p>
          <div className="mt-3">
            <ExportButton workspaceId={ctx.workspaceId} label="워크스페이스 내보내기" align="left" variant="bordered" />
          </div>
        </section>
      )
    case 'leave':
      // 스스로 나가기(10o-3 · 정본 §3.3 [보강] 멤버 내보내기 ⑨) — 마지막 소유자인지는 명령이 센다
      return <LeavePanel workspaceId={ctx.workspaceId} guest={ctx.role === 'guest'} />
    case 'delete':
      // 워크스페이스 삭제(AD-1) — owner 만 보인다(패널 목록이 걸렀다 · 명령이 다시 묻는다). 이름은 확인 입력의 기준이다
      return <DeleteWorkspacePanel workspaceId={ctx.workspaceId} workspaceName={(await workspaceHeadOf(ctx)).name} />
  }
}
