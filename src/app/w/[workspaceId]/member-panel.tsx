'use client'

/**
 * 멤버 — 목록 · 역할 바꾸기 · 내보내기 (멤버 관리 10o-2 · F-06-02)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강] 멤버 내보내기 · 역할 바꾸기 ⑧
 *
 * 설정의 사람 절이다. 누구에게나 목록을 그리고(역할은 이름으로), **다룰 수 있는 줄에만** 역할 고르개와 "내보내기" 를 세운다 — 판정은
 * 명령과 같은 순수 함수(`member-rules.ts` `assignableRoles` · `mayManage`)다. 게스트 · 초대만 받은 · 멈춘 사람의 줄에는 서지 않는다
 * (게스트는 게스트 절). 자기 줄에는 내보내기가 없다(나가기는 다른 길이다).
 *
 * 고르개는 고르는 순간 바꾼다 — 거부되면 원래 역할로 돌아가고 이유를 말한다. **내보내기는 두 번 누른다**(게스트 빼기와 같은 규칙) —
 * 누르기 전에 그 자리에서 M1 을 말한다. 끝나면 서버 렌더를 다시 받는다(목록 · 사이드바가 함께 바뀐다).
 *
 * 임시 멤버(TM-1 · 정본 §3.3 [보강 TM-1]) — 다룰 수 있는 `member` 줄에 "기한 정하기 · 바꾸기 · 없애기". 고른 **날의 끝**(보는 사람의
 * 시간대)에 끝난다. 이름 옆 "임시 · …까지" 꼬리표는 누구에게나(자기 줄 포함) 선다.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { PersonAvatar } from '@/app/person-avatar'
import { roleLabel } from '@/lib/settings/registry'
import { canHoldAdminRole } from '@/lib/auth/admin-caps'
import { todayIn } from '@/lib/database/date-group'
import { endOfDayExpiresAt } from '@/lib/database/verification-ui'
import { useViewerTimeZoneAfterMount } from '@/lib/settings/viewer-locale-client'
import { assignableRoles, mayManage } from '@/lib/workspace/member-rules'
import { NO_ADMIN_ROLE_LABEL, adminRoleAssignedNotice, adminRoleFailureMessage } from './settings/admin-role-messages'
import {
  EXPIRED_NOTICE,
  EXPIRY_BLOCKED_NOTICE,
  REMOVE_MEMBER_NOTICE,
  expiryChoiceNotice,
  expiryDateRange,
  expiryDayLabel,
  expirySetNotice,
  memberManageFailureMessage,
  memberRoleText,
  removedMemberNotice,
  roleChangedNotice,
  type MemberView,
} from './member-messages'

const SMALL = 'rounded border border-neutral-300 px-2 py-0.5 text-xs disabled:opacity-40 dark:border-neutral-700'

export function MemberPanel({
  workspaceId,
  viewerId,
  viewerRole,
  members,
  adminRoles = null,
}: {
  workspaceId: string
  viewerId: string
  viewerRole: string
  members: MemberView[]
  /** 줄 수 있는 관리 역할(AR-2) — owner 의 로그인 세션 · 요금제가 켜졌을 때만 서버가 준다. null 이면 고르개 없이 받은 이름만 글로. */
  adminRoles?: readonly { readonly id: string; readonly name: string }[] | null
}) {
  const router = useRouter()
  const [confirming, setConfirming] = useState<string | null>(null)
  // 고른 역할 — 서버 렌더가 새 값을 줄 때까지 고르개가 옛 값으로 튀지 않게 붙든다. 거부되면 버린다(원래 역할로 돌아간다)
  const [chosen, setChosen] = useState<Readonly<Record<string, string>>>({})
  // 고른 관리 역할('' = 없음) — 위와 같은 이유로 붙든다
  const [chosenAdmin, setChosenAdmin] = useState<Readonly<Record<string, string>>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  // 기한 고르기(TM-1) — 한 줄만 연다. 날짜는 보는 사람의 시간대(마운트 뒤에 안다)
  const [expiring, setExpiring] = useState<{ readonly userId: string; readonly date: string } | null>(null)
  const zone = useViewerTimeZoneAfterMount()
  const base = `/api/workspaces/${workspaceId}/members`
  const forget = (userId: string) =>
    setChosen((now) => Object.fromEntries(Object.entries(now).filter(([id]) => id !== userId)))

  const forgetAdmin = (userId: string) =>
    setChosenAdmin((now) => Object.fromEntries(Object.entries(now).filter(([id]) => id !== userId)))

  // 고른 값이 이제 없는 역할(그동안 지웠다)이면 서버의 값으로 돌아간다
  const adminChoiceOf = (userId: string, serverId: string | null, roles: readonly { readonly id: string }[] | null): string => {
    const picked = chosenAdmin[userId]
    return picked !== undefined && (picked === '' || (roles?.some((r) => r.id === picked) ?? false)) ? picked : (serverId ?? '')
  }

  async function send(member: MemberView, request: { method: 'PATCH' | 'DELETE'; role?: string }): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`${base}/${member.userId}`, {
        method: request.method,
        ...(request.role === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ role: request.role }) }),
      })
      // 거부면 `teamspaces` 는 이름 목록(teamspace 의 마지막 owner), 역할 바꾸기의 성공이면 들어간 기본 팀스페이스 수다
      const data = (await res.json().catch(() => ({}))) as { error?: unknown; teamspaces?: unknown; to?: unknown }
      if (!res.ok) {
        setError(memberManageFailureMessage(data.error, Array.isArray(data.teamspaces) ? data.teamspaces.map(String) : undefined))
        forget(member.userId)
      } else if (request.method === 'DELETE') {
        setNotice(removedMemberNotice(member.name))
      } else {
        const to = typeof data.to === 'string' ? data.to : (request.role ?? member.role)
        setNotice(roleChangedNotice(member.name, to, typeof data.teamspaces === 'number' ? data.teamspaces : 0))
      }
      router.refresh()
    } catch {
      setError('연결에 실패했습니다.')
      forget(member.userId)
    } finally {
      setBusy(false)
      setConfirming(null)
    }
  }

  /** 관리 역할을 주거나(roleId) 거둔다(null) — 거부되면 고른 값을 버려 서버의 값으로 돌아간다. 끝나면 서버 렌더를 다시 받는다. */
  async function sendAdminRole(member: MemberView, roleId: string | null): Promise<void> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`${base}/${member.userId}/admin-role`, {
        method: roleId === null ? 'DELETE' : 'PUT',
        ...(roleId === null ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ roleId }) }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      if (!res.ok) {
        setError(adminRoleFailureMessage(data.error))
        forgetAdmin(member.userId)
      } else setNotice(adminRoleAssignedNotice(member.name, roleId === null ? null : (adminRoles?.find((r) => r.id === roleId)?.name ?? null)))
      router.refresh()
    } catch {
      setError('연결에 실패했습니다.')
      forgetAdmin(member.userId)
    } finally {
      setBusy(false)
    }
  }

  /** 기한을 정하거나(ISO) 없앤다(null) — 끝나면 서버 렌더를 다시 받는다. */
  async function sendExpiry(member: MemberView, expiresAt: string | null): Promise<void> {
    if (zone === null) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`${base}/${member.userId}/expiry`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ expiresAt }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      if (!res.ok) setError(memberManageFailureMessage(data.error))
      else {
        setNotice(expirySetNotice(member.name, expiresAt, zone, new Date()))
        setExpiring(null)
      }
      router.refresh()
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-3 flex flex-col gap-2">
      <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
        {members.map((m) => {
          const active = m.status === 'active'
          const choices = active ? assignableRoles(viewerRole, m.role) : []
          const removable = active && m.userId !== viewerId && m.role !== 'guest' && mayManage(viewerRole, m.role)
          const asking = confirming === m.userId
          const temporary = m.expiresAt != null
          const expirable = active && m.userId !== viewerId && m.role === 'member' && mayManage(viewerRole, m.role)
          const picked = expiring?.userId === m.userId ? expiring.date : null
          const pickedAt = picked === null || zone === null ? null : endOfDayExpiresAt(picked, zone)
          return (
            <li key={m.userId} data-testid="member-row" data-user-id={m.userId} className="flex flex-col gap-1 px-4 py-3">
              <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <span className="flex min-w-40 flex-1 items-center gap-2">
                  <PersonAvatar userId={m.userId} name={m.name} avatarUrl={m.avatarUrl} size={24} />
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-x-1.5">
                      <span className="truncate text-sm font-medium">{m.name}</span>
                      {temporary && (
                        <span
                          data-testid="member-temporary"
                          className="flex-none rounded bg-amber-100 px-1.5 text-xs text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
                        >
                          {zone === null ? '임시' : `임시 · ${expiryDayLabel(m.expiresAt as string, zone, new Date())}까지`}
                        </span>
                      )}
                    </span>
                    <span className="block truncate text-xs text-neutral-500">{m.email}</span>
                  </span>
                </span>
                <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
                  {choices.length > 0 ? (
                    // 고르는 순간 바꾼다 — 거부되면 고른 값을 버려 서버의 역할(`m.role`)로 돌아간다
                    <select
                      aria-label={`${m.name} 님의 역할`}
                      data-testid="member-role-select"
                      value={chosen[m.userId] ?? m.role}
                      disabled={busy}
                      onChange={(event) => {
                        const role = event.target.value
                        setChosen((now) => ({ ...now, [m.userId]: role }))
                        void send(m, { method: 'PATCH', role })
                      }}
                      className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-xs dark:border-neutral-700"
                    >
                      {choices.map((role) => (
                        <option key={role} value={role}>
                          {roleLabel(role)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span data-testid="member-role" className="text-xs text-neutral-500">
                      {memberRoleText(m)}
                    </span>
                  )}
                  {active && adminRoles !== null && canHoldAdminRole(m.role) ? (
                    // 관리 역할(AR-2) — 받을 수 있는 사람(member · membership_admin)의 줄에만. 판정은 서버가 다시 한다
                    <select
                      aria-label={`${m.name} 님의 관리 역할`}
                      data-testid="member-admin-role-select"
                      value={adminChoiceOf(m.userId, m.adminRoleId ?? null, adminRoles)}
                      disabled={busy}
                      onChange={(event) => {
                        const roleId = event.target.value
                        setChosenAdmin((now) => ({ ...now, [m.userId]: roleId }))
                        void sendAdminRole(m, roleId === '' ? null : roleId)
                      }}
                      className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-xs dark:border-neutral-700"
                    >
                      <option value="">{NO_ADMIN_ROLE_LABEL}</option>
                      {adminRoles.map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    active &&
                    m.adminRoleName != null && (
                      <span data-testid="member-admin-role" className="text-xs text-neutral-500">
                        {m.adminRoleName}
                      </span>
                    )
                  )}
                  {expirable && picked === null && (
                    <button
                      type="button"
                      data-testid="member-expiry"
                      disabled={busy || zone === null}
                      onClick={() => setExpiring({ userId: m.userId, date: '' })}
                      className={SMALL}
                    >
                      {temporary ? '기한 바꾸기' : '기한 정하기'}
                    </button>
                  )}
                  {expirable && temporary && picked === null && (
                    <button
                      type="button"
                      data-testid="member-expiry-clear"
                      disabled={busy || zone === null}
                      onClick={() => void sendExpiry(m, null)}
                      className={SMALL}
                    >
                      기한 없애기
                    </button>
                  )}
                  {removable && !asking && (
                    <button type="button" data-testid="member-remove" disabled={busy} onClick={() => setConfirming(m.userId)} className={SMALL}>
                      내보내기
                    </button>
                  )}
                </span>
              </span>
              {m.expired === true && (
                <span data-testid="member-expired" className="text-xs text-red-600">
                  {m.expiryBlocked === true ? EXPIRY_BLOCKED_NOTICE : EXPIRED_NOTICE}
                </span>
              )}
              {expirable && picked !== null && zone !== null && (
                <span className="flex flex-col gap-1">
                  <span data-testid="member-expiry-note" className="text-xs text-neutral-500">
                    {expiryChoiceNotice(pickedAt, zone, new Date())}
                  </span>
                  <span className="flex flex-wrap items-center gap-1">
                    <input
                      type="date"
                      aria-label={`${m.name} 님의 기한`}
                      data-testid="member-expiry-date"
                      value={picked}
                      {...expiryDateRange(todayIn(zone, new Date()))}
                      onChange={(event) => setExpiring({ userId: m.userId, date: event.target.value })}
                      className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 text-xs dark:border-neutral-700"
                    />
                    <button
                      type="button"
                      data-testid="member-expiry-save"
                      disabled={busy || pickedAt === null}
                      onClick={() => void sendExpiry(m, pickedAt)}
                      className={SMALL}
                    >
                      저장
                    </button>
                    <button type="button" disabled={busy} onClick={() => setExpiring(null)} className={SMALL}>
                      취소
                    </button>
                  </span>
                </span>
              )}
              {asking && (
                <span className="flex flex-col gap-1">
                  <span className="text-xs text-neutral-500">{REMOVE_MEMBER_NOTICE}</span>
                  <span className="flex gap-1">
                    <button
                      type="button"
                      data-testid="member-remove-confirm"
                      disabled={busy}
                      onClick={() => void send(m, { method: 'DELETE' })}
                      className="rounded border border-red-300 px-2 py-0.5 text-xs text-red-600 disabled:opacity-40 dark:border-red-800"
                    >
                      정말 내보내기
                    </button>
                    <button type="button" disabled={busy} onClick={() => setConfirming(null)} className={SMALL}>
                      취소
                    </button>
                  </span>
                </span>
              )}
            </li>
          )
        })}
      </ul>
      {notice && (
        <p data-testid="member-notice" className="text-xs text-neutral-500">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" data-testid="member-error" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
