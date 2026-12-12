'use client'

/**
 * 관리 역할 패널 — 설정 → 워크스페이스 → 사람 (80번 트랙 AR-2 · F-17-13)
 *
 * 정본: 00-canonical-data-model.md [보강 AR-1]
 *
 * 역할마다 이름 · 권한(넷 중 부분집합) · 받은 사람 수. 만들기와 고치기는 같은 칸이다. **지우기는 두 번 누른다** — 누르기 전에 "받은 N명의 권한이
 * 바로 사라진다" 를 말한다. 판정은 서버가 한다(owner 의 로그인 세션 · 요금제) — 이 패널은 같은 함수(`canManageAdminRoles`)가 세웠다.
 * 바꾼 뒤에는 목록을 다시 읽고 서버 렌더를 다시 받는다(멤버 목록의 고르개가 새 역할을 보게).
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import type { AdminCap } from '@/lib/auth/admin-caps'
import {
  ADMIN_CAP_CHOICES,
  adminCapsText,
  adminRoleDeletedNotice,
  adminRoleFailureMessage,
  adminRoleMemberCountText,
  deleteAdminRoleNotice,
  toggleAdminCap,
} from './admin-role-messages'

/** 서버가 주는 역할 — `AdminRole`(서버 모듈)의 화면 몫. */
export type AdminRoleView = {
  readonly id: string
  readonly name: string
  readonly caps: readonly AdminCap[]
  readonly memberCount: number
}

const BUTTON = 'rounded border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-800'
const FIELD = 'rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700'

export function AdminRolesPanel({ workspaceId, initialRoles }: { workspaceId: string; initialRoles: readonly AdminRoleView[] }) {
  const router = useRouter()
  const [roles, setRoles] = useState<readonly AdminRoleView[]>(initialRoles)
  /** 고치는 역할(없으면 새로 만든다). */
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [caps, setCaps] = useState<readonly AdminCap[]>([])
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const base = `/api/workspaces/${workspaceId}/admin-roles`

  const resetForm = () => {
    setEditing(null)
    setName('')
    setCaps([])
  }

  /** 명령을 보내고 — 성공이면 목록을 다시 읽는다. 거부면 그 이유를 말하고 false. */
  async function send(url: string, init: RequestInit, done: string | null): Promise<boolean> {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(url, init)
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      if (!res.ok) {
        setError(adminRoleFailureMessage(data.error))
        return false
      }
      const list = await fetch(base, { cache: 'no-store' })
      if (list.ok) setRoles(((await list.json()) as { roles: AdminRoleView[] }).roles)
      if (done !== null) setNotice(done)
      router.refresh()
      return true
    } catch {
      setError('연결에 실패했습니다.')
      return false
    } finally {
      setBusy(false)
    }
  }

  async function save(): Promise<void> {
    const body = JSON.stringify({ name, caps })
    const ok = await send(
      editing === null ? base : `${base}/${editing}`,
      { method: editing === null ? 'POST' : 'PATCH', headers: { 'content-type': 'application/json' }, body },
      editing === null ? `"${name}" 역할을 만들었습니다.` : `"${name}" 역할을 고쳤습니다.`,
    )
    if (ok) resetForm()
  }

  async function remove(role: AdminRoleView): Promise<void> {
    const ok = await send(`${base}/${role.id}`, { method: 'DELETE' }, adminRoleDeletedNotice(role.name))
    setConfirming(null)
    if (ok && editing === role.id) resetForm()
  }

  return (
    <section data-testid="admin-roles-panel" className="mt-8">
      <h2 className="text-base font-semibold">관리 역할</h2>
      <p className="mt-1 text-xs text-neutral-500">
        멤버에게 감사 로그 · 콘텐츠 검색 · 분석 같은 관리 화면의 일부만 열어 줍니다. 멤버 관리 · 보안 · 요금제는 열 수 없습니다.
      </p>
      <ul data-testid="admin-role-list" className="mt-3 divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
        {roles.length === 0 && <li className="px-4 py-3 text-sm text-neutral-500">만든 역할이 없습니다.</li>}
        {roles.map((role) => (
          <li key={role.id} data-testid="admin-role-row" data-role-name={role.name} className="flex flex-col gap-1 px-4 py-3">
            <span className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span data-testid="admin-role-name-text" className="block truncate text-sm font-medium">
                  {role.name}
                </span>
                <span className="block text-xs text-neutral-500">{adminCapsText(role.caps)}</span>
                <span data-testid="admin-role-count" className="block text-xs text-neutral-500">
                  {adminRoleMemberCountText(role.memberCount)}
                </span>
              </span>
              <span className="flex flex-none gap-1">
                <button
                  type="button"
                  data-testid="admin-role-edit"
                  disabled={busy}
                  onClick={() => {
                    setEditing(role.id)
                    setName(role.name)
                    setCaps(role.caps)
                    setConfirming(null)
                  }}
                  className={BUTTON}
                >
                  고치기
                </button>
                {confirming !== role.id && (
                  <button type="button" data-testid="admin-role-delete" disabled={busy} onClick={() => setConfirming(role.id)} className={BUTTON}>
                    지우기
                  </button>
                )}
              </span>
            </span>
            {confirming === role.id && (
              <span className="flex flex-col gap-1">
                <span data-testid="admin-role-delete-notice" className="text-xs text-neutral-500">
                  {deleteAdminRoleNotice(role.name, role.memberCount)}
                </span>
                <span className="flex gap-1">
                  <button
                    type="button"
                    data-testid="admin-role-delete-confirm"
                    disabled={busy}
                    onClick={() => void remove(role)}
                    className="rounded border border-red-300 px-2 py-0.5 text-xs text-red-600 disabled:opacity-40 dark:border-red-800"
                  >
                    정말 지우기
                  </button>
                  <button type="button" disabled={busy} onClick={() => setConfirming(null)} className={BUTTON}>
                    취소
                  </button>
                </span>
              </span>
            )}
          </li>
        ))}
      </ul>

      <form
        data-testid="admin-role-form"
        className="mt-3 flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          void save()
        }}
      >
        <h3 className="text-sm font-medium">{editing === null ? '새 역할' : '역할 고치기'}</h3>
        <input
          data-testid="admin-role-name"
          aria-label="역할 이름"
          value={name}
          maxLength={100}
          placeholder="역할 이름"
          disabled={busy}
          onChange={(event) => setName(event.target.value)}
          className={FIELD}
        />
        <fieldset className="flex flex-col gap-1" disabled={busy}>
          <legend className="text-xs text-neutral-500">권한</legend>
          {ADMIN_CAP_CHOICES.map(({ cap, label }) => (
            <label key={cap} className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                data-testid={`admin-role-cap-${cap}`}
                checked={caps.includes(cap)}
                onChange={(event) => setCaps((now) => toggleAdminCap(now, cap, event.target.checked))}
              />
              {label}
            </label>
          ))}
        </fieldset>
        <span className="flex gap-1">
          <button type="submit" data-testid="admin-role-save" disabled={busy || name === '' || caps.length === 0} className={BUTTON}>
            {editing === null ? '만들기' : '저장'}
          </button>
          {editing !== null && (
            <button type="button" disabled={busy} onClick={resetForm} className={BUTTON}>
              취소
            </button>
          )}
        </span>
      </form>
      {notice && (
        <p data-testid="admin-role-notice" className="mt-2 text-xs text-neutral-500">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" data-testid="admin-role-error" className="mt-2 text-xs text-red-600">
          {error}
        </p>
      )}
    </section>
  )
}
