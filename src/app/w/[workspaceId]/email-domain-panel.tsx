'use client'

/**
 * 허용 이메일 도메인 — 초대 링크 아래의 칸 (DJ-1 · F-14-10 ③)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 DJ-1]
 *
 * 소유자에게만 선다 — 서버의 라우트가 다시 묻는다(403 이면 칸이 없다). 지우기는 한 번에(다시 넣으면 된다). 국제화 도메인은 저장한 모양
 * (퓨니코드)을 그대로 보인다. 결과는 늘 떠 있는 `aria-live` 칸에 적는다.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { EMAIL_DOMAIN_NOTICE, EMAIL_DOMAIN_OFF, emailDomainFailureMessage } from './email-domain-messages'

type Settings = { domains: string[]; suggestions: string[] }

const SMALL = 'rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-neutral-700'

export function EmailDomainPanel({ workspaceId }: { workspaceId: string }) {
  const base = `/api/workspaces/${workspaceId}/email-domains`
  // null — 아직 받지 못했다
  const [settings, setSettings] = useState<Settings | null>(null)
  const [allowed, setAllowed] = useState(true)
  const [domain, setDomain] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  // 누른 단추는 사라지거나 잠긴다 — 일이 끝나면 넣는 칸으로 포커스를 옮겨 키보드의 자리를 잃지 않는다
  const input = useRef<HTMLInputElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (busy || !refocus.current) return
    refocus.current = false
    input.current?.focus()
  }, [busy])

  const load = useCallback(async () => {
    try {
      const res = await fetch(base, { cache: 'no-store' })
      if (res.status === 403) return setAllowed(false)
      if (!res.ok) throw new Error('failed')
      setSettings((await res.json()) as Settings)
    } catch {
      setNotice('허용 이메일 도메인을 불러오지 못했습니다.')
    }
  }, [base])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 마운트 때 한 번 받는다
    void load()
  }, [load])

  async function send(method: 'POST' | 'DELETE', value: string, done: string): Promise<void> {
    setBusy(true)
    setNotice('')
    try {
      const res = await fetch(base, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ domain: value }) })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      await load()
      if (res.ok && method === 'POST') setDomain('')
      setNotice(res.ok ? done : emailDomainFailureMessage(data.error))
    } catch {
      setNotice('연결에 실패했습니다.')
    } finally {
      refocus.current = true
      setBusy(false)
    }
  }

  const add = (value: string) => void send('POST', value, '도메인을 넣었습니다.')

  if (!allowed) return null

  return (
    <div data-testid="email-domains" className="mt-4 flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div>
        <h3 className="text-sm font-medium">허용 이메일 도메인</h3>
        <p className="mt-1 text-xs text-neutral-500">{EMAIL_DOMAIN_NOTICE}</p>
      </div>

      {settings !== null && (
        <>
          {settings.domains.length === 0 ? (
            <p data-testid="email-domains-off" className="text-xs text-neutral-500">
              {EMAIL_DOMAIN_OFF}
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {settings.domains.map((d) => (
                <li key={d} data-testid="email-domain" className="flex items-center justify-between gap-2">
                  <span className="min-w-0 text-sm break-all">{d}</span>
                  <button
                    type="button"
                    data-testid="email-domain-remove"
                    aria-label={`${d} 지우기`}
                    disabled={busy}
                    onClick={() => void send('DELETE', d, '도메인을 지웠습니다.')}
                    className={`shrink-0 ${SMALL}`}
                  >
                    지우기
                  </button>
                </li>
              ))}
            </ul>
          )}

          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              if (!busy && domain.trim() !== '') add(domain)
            }}
          >
            <input
              ref={input}
              aria-label="넣을 이메일 도메인"
              data-testid="email-domain-input"
              value={domain}
              onChange={(event) => setDomain(event.target.value)}
              placeholder="example.com"
              maxLength={253}
              autoCapitalize="none"
              spellCheck={false}
              className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            />
            <button type="submit" data-testid="email-domain-add" disabled={busy || domain.trim() === ''} className={SMALL}>
              넣기
            </button>
          </form>

          {settings.suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {settings.suggestions.map((d) => (
                <button key={d} type="button" data-testid="email-domain-suggestion" disabled={busy} onClick={() => add(d)} className={`break-all ${SMALL}`}>
                  {d} 넣기
                </button>
              ))}
            </div>
          )}
        </>
      )}

      <p role="status" aria-live="polite" data-testid="email-domains-notice" className="min-h-4 text-xs text-neutral-500">
        {notice}
      </p>
    </div>
  )
}
