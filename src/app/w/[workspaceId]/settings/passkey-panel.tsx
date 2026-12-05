'use client'

/**
 * 패스키 패널 — 설정 → 내 계정 → 보안 (72번 트랙 PK-2 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] ⑤ ⑥ · [보강 PK-2] — 목록은 서버가 준다(`listPasskeys` — 공개 키 · cred_id 는 오지 않는다). 이 화면은
 * 판정하지 않고 서버의 말(`reauth_required` · `limit_reached` …)을 옮긴다. 명령마다 서버가 다시 그린다(`router.refresh`).
 *
 *   · 줄마다 — 이름 · 만든 날 · 마지막 사용(없으면 "사용 안 함") · 동기화되는 패스키는 "동기화됨" · 이름 바꾸기 · 지우기(한 번 더 묻는다)
 *   · "패스키 추가" — 10분 안의 세션이 아니면 서버가 `reauth_required` 를 준다: 비밀번호가 있으면 칸을 보이고, 없으면 다시 로그인하라고 말한다
 *   · 다섯 개면 단추를 끈다 · 사용자가 인증 창을 닫으면 오류가 아니라 조용한 안내다
 *   · 브라우저가 패스키를 지원하지 않으면 단추를 그리지 않는다(하이드레이션 전에는 서버와 같게 그리지 않는다)
 */

import { useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { KeyRound } from 'lucide-react'

import { createPasskey, passkeySupported } from '@/lib/auth/passkey-client'
import {
  PASSKEY_CANCELLED,
  PASSKEY_LIMIT,
  PASSKEY_OFFLINE,
  PASSKEY_REAUTH,
  PASSKEY_RELOGIN,
  passkeyDoneMessage,
  passkeyFailureMessage,
  type PasskeyDone,
} from './passkey-messages'

type Status = { readonly kind: 'done' | 'error' | 'cancelled'; readonly text: string }
type Reauth = { readonly kind: 'add' } | { readonly kind: 'delete'; readonly id: string; readonly label: string }

export type PasskeyPanelProps = {
  readonly workspaceId: string
  readonly passkeys: readonly {
    readonly id: string
    readonly label: string
    /** 서버가 보는 사람의 시간대로 쓴 글("2026년 12월 5일"). */
    readonly createdLabel: string
    /** "사용 안 함" 이거나 날짜 글. */
    readonly lastUsedLabel: string
    readonly everUsed: boolean
    readonly backupEligible: boolean
  }[]
  readonly max: number
  readonly hasPassword: boolean
}

const INPUT = 'min-w-0 rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900'
const BUTTON =
  'rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900'
const DANGER_BUTTON =
  'rounded-md border border-red-300 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-40 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950'
const PRIMARY_BUTTON = 'rounded-md bg-neutral-900 px-3 py-1 text-sm text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900'
const ROW = 'flex flex-wrap items-center gap-2 border-b border-[rgb(240,239,237)] py-2 last:border-b-0 dark:border-[#2c2c2b]'
const BADGE = 'rounded px-1.5 py-0.5 text-[11px] font-medium'

const subscribeNothing = () => () => {}

export function PasskeyPanel({ workspaceId, passkeys, max, hasPassword }: PasskeyPanelProps) {
  const router = useRouter()
  // 서버 렌더에서는 "지원하지 않음" 으로 그린다 — 하이드레이션 뒤에 브라우저가 말한다.
  const supported = useSyncExternalStore(subscribeNothing, passkeySupported, () => false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  const [reauth, setReauth] = useState<Reauth | null>(null)
  const [current, setCurrent] = useState('')
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [renameId, setRenameId] = useState<string | null>(null)
  const [draft, setDraft] = useState('')

  const base = `/api/workspaces/${workspaceId}/account/passkeys`
  const full = passkeys.length >= max

  /** JSON 으로 부른다 — 못 닿으면 `null`. */
  const call = async (url: string, method: 'POST' | 'PATCH' | 'DELETE', body: Record<string, unknown>) => {
    try {
      const res = await fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null
      return { ok: res.ok, data }
    } catch {
      return null
    }
  }

  const fail = (data: Record<string, unknown> | null | undefined, offline: boolean) => {
    setStatus({ kind: 'error', text: offline ? PASSKEY_OFFLINE : passkeyFailureMessage(data?.error) })
    if (data?.error === 'not_found') router.refresh()
  }
  const done = (what: PasskeyDone) => {
    setStatus({ kind: 'done', text: passkeyDoneMessage(what) })
    router.refresh()
  }

  /** 서버가 재인증을 요구했다 — 비밀번호가 있으면 칸을, 없으면 다시 로그인하라는 말을. */
  const askReauth = (next: Reauth) => {
    if (hasPassword) {
      setReauth(next)
      setStatus({ kind: 'error', text: PASSKEY_REAUTH })
    } else {
      setReauth(null)
      setStatus({ kind: 'error', text: PASSKEY_RELOGIN })
    }
  }

  const add = async (password: string | null) => {
    setBusy(true)
    setStatus(null)
    try {
      const begun = await call(`${base}/register/options`, 'POST', password === null ? {} : { currentPassword: password })
      if (begun === null) return fail(null, true)
      if (!begun.ok) {
        if (begun.data?.error === 'reauth_required') return askReauth({ kind: 'add' })
        if (begun.data?.error === 'wrong_password') setCurrent('')
        return fail(begun.data, false)
      }
      setReauth(null)
      setCurrent('')
      const made = await createPasskey(begun.data?.options)
      if (made.kind === 'cancelled') return setStatus({ kind: 'cancelled', text: PASSKEY_CANCELLED })
      if (made.kind === 'failed') return fail({ error: made.reason === 'InvalidStateError' ? 'already_registered' : 'verification_failed' }, false)
      const finished = await call(`${base}/register/verify`, 'POST', { response: made.response })
      if (finished === null) return fail(null, true)
      if (!finished.ok) return fail(finished.data, false)
      const label = (finished.data?.passkey as { label?: unknown } | undefined)?.label
      done({ kind: 'added', label: typeof label === 'string' ? label : '패스키' })
    } finally {
      setBusy(false)
    }
  }

  const rename = async (id: string) => {
    setBusy(true)
    setStatus(null)
    try {
      const result = await call(`${base}/${id}`, 'PATCH', { label: draft })
      if (result === null) return fail(null, true)
      if (!result.ok) return fail(result.data, false)
      setRenameId(null)
      done({ kind: 'renamed', label: draft.trim() })
    } finally {
      setBusy(false)
    }
  }

  const remove = async (id: string, label: string, password: string | null) => {
    setBusy(true)
    setStatus(null)
    try {
      const result = await call(`${base}/${id}`, 'DELETE', password === null ? {} : { currentPassword: password })
      if (result === null) return fail(null, true)
      if (!result.ok) {
        if (result.data?.error === 'reauth_required') return askReauth({ kind: 'delete', id, label })
        if (result.data?.error === 'wrong_password') setCurrent('')
        return fail(result.data, false)
      }
      setConfirmId(null)
      setReauth(null)
      setCurrent('')
      done({ kind: 'removed', label })
    } finally {
      setBusy(false)
    }
  }

  return (
    <section data-testid="passkey-panel" data-count={passkeys.length} className="mt-6 flex min-w-0 flex-col gap-3">
      <h2 className="text-sm font-medium">패스키</h2>
      <p className="text-xs text-neutral-500">
        지문 · 얼굴 · 기기 잠금으로 비밀번호 없이 로그인합니다. 패스키로 들어오면 2단계 인증을 따로 묻지 않습니다. {max}개까지.
      </p>

      {passkeys.length === 0 ? (
        <p data-testid="passkey-empty" className="text-xs text-neutral-500">
          등록한 패스키가 없습니다.
        </p>
      ) : (
        <ul data-testid="passkey-list" className="flex min-w-0 flex-col">
          {passkeys.map((row) => (
            <li key={row.id} data-testid="passkey-row" data-passkey-id={row.id} data-label={row.label} className={ROW}>
              <KeyRound aria-hidden className="size-5 shrink-0 text-neutral-500 dark:text-neutral-400" strokeWidth={1.75} />
              <div className="min-w-0 flex-1">
                {renameId === row.id ? (
                  <form
                    className="flex flex-wrap items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void rename(row.id)
                    }}
                  >
                    <input
                      data-testid="passkey-rename-input"
                      aria-label="패스키 이름"
                      value={draft}
                      maxLength={60}
                      autoFocus
                      onChange={(e) => setDraft(e.target.value)}
                      className={INPUT}
                    />
                    <button type="submit" data-testid="passkey-rename-save" disabled={busy || draft.trim().length === 0} className={BUTTON}>
                      저장
                    </button>
                    <button type="button" data-testid="passkey-rename-cancel" onClick={() => setRenameId(null)} className={BUTTON}>
                      취소
                    </button>
                  </form>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 text-sm">
                    <span data-testid="passkey-label" className="break-words">
                      {row.label}
                    </span>
                    {row.backupEligible && (
                      <span data-testid="passkey-synced-badge" className={`${BADGE} bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300`}>
                        동기화됨
                      </span>
                    )}
                  </div>
                )}
                <div data-testid="passkey-meta" className="break-words text-xs text-neutral-500">
                  만든 날 {row.createdLabel} · 마지막 사용{' '}
                  <span data-testid="passkey-last-used" data-used={row.everUsed}>
                    {row.lastUsedLabel}
                  </span>
                </div>
              </div>
              {renameId !== row.id &&
                (confirmId === row.id ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-neutral-500">지우면 이 패스키로 로그인할 수 없습니다.</span>
                    <button type="button" data-testid="passkey-delete-confirm" disabled={busy} onClick={() => void remove(row.id, row.label, null)} className={DANGER_BUTTON}>
                      지우기
                    </button>
                    <button
                      type="button"
                      data-testid="passkey-delete-cancel"
                      onClick={() => {
                        setConfirmId(null)
                        setReauth(null)
                        setCurrent('')
                      }}
                      className={BUTTON}
                    >
                      취소
                    </button>
                  </span>
                ) : (
                  <span className="flex gap-2">
                    <button
                      type="button"
                      data-testid="passkey-rename"
                      aria-label={`${row.label} 이름 바꾸기`}
                      disabled={busy}
                      onClick={() => {
                        setRenameId(row.id)
                        setDraft(row.label)
                        setConfirmId(null)
                      }}
                      className={BUTTON}
                    >
                      이름 바꾸기
                    </button>
                    <button type="button" data-testid="passkey-delete" aria-label={`${row.label} 지우기`} disabled={busy} onClick={() => setConfirmId(row.id)} className={BUTTON}>
                      지우기
                    </button>
                  </span>
                ))}
            </li>
          ))}
        </ul>
      )}

      {reauth !== null && (
        <form
          className="flex flex-wrap items-center gap-2"
          data-testid="passkey-reauth"
          onSubmit={(e) => {
            e.preventDefault()
            if (reauth.kind === 'add') void add(current)
            else void remove(reauth.id, reauth.label, current)
          }}
        >
          <label htmlFor="passkey-reauth-password" className="text-xs text-neutral-600 dark:text-neutral-400">
            지금 비밀번호
          </label>
          <input
            id="passkey-reauth-password"
            data-testid="passkey-reauth-password"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            className={INPUT}
          />
          <button type="submit" data-testid="passkey-reauth-submit" disabled={busy || current.length === 0} className={BUTTON}>
            확인
          </button>
          <button
            type="button"
            data-testid="passkey-reauth-cancel"
            onClick={() => {
              setReauth(null)
              setCurrent('')
              setStatus(null)
            }}
            className={BUTTON}
          >
            취소
          </button>
        </form>
      )}

      {supported ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" data-testid="passkey-add" disabled={busy || full} onClick={() => void add(null)} className={PRIMARY_BUTTON}>
            {busy && reauth === null ? '기다리는 중…' : '패스키 추가'}
          </button>
          {full && (
            <span data-testid="passkey-full" className="text-xs text-neutral-500">
              {PASSKEY_LIMIT}
            </span>
          )}
        </div>
      ) : null}

      {status !== null && (
        <p
          role={status.kind === 'error' ? 'alert' : 'status'}
          data-testid="passkey-status"
          data-kind={status.kind}
          className={`text-xs ${status.kind === 'error' ? 'text-red-600 dark:text-red-400' : 'text-neutral-500'}`}
        >
          {status.text}
        </p>
      )}
    </section>
  )
}
