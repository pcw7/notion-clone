'use client'

/**
 * 비밀 초대 링크 — 멤버 초대 칸 아래의 줄 (IL-1 · F-14-10 ②)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 IL-1]
 *
 * 만들 수 있는 사람(owner · membership_admin)에게만 선다 — 서버의 라우트가 다시 묻는다(403 이면 줄이 비어 있다).
 * **주소를 화면에 글로 펼치지 않는다**(화면 공유 중에 새지 않게) — 복사 단추만. 상태는 마운트한 뒤에 받는다(서버가 그린 HTML 에 주소가
 * 실리지 않는다). 바꾸기 · 끄기는 두 번 누른다. 결과는 늘 떠 있는 `aria-live` 칸에 적는다.
 */

import { useCallback, useEffect, useRef, useState } from 'react'

import { copyText } from '@/lib/editor/copy-text'
import { DEFAULT_INVITE_LINK_DAYS, INVITE_LINK_DAYS, type InviteLinkDays } from '@/lib/workspace/invite-link-days'
import {
  INVITE_LINK_NOTICE,
  INVITE_LINK_UNSHOWABLE,
  inviteLinkExpiry,
  inviteLinkFailureMessage,
  inviteLinkJoined,
} from './invite-link-messages'

type Link = { url: string | null; expiresAt: string; createdBy: string; joined: number }

const SMALL = 'rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-neutral-700'
const DANGER = 'rounded border border-red-300 px-2 py-1 text-xs text-red-600 disabled:opacity-40 dark:border-red-800'

export function InviteLinkPanel({ workspaceId }: { workspaceId: string }) {
  const base = `/api/workspaces/${workspaceId}/invite-link`
  // undefined — 아직 받지 못했다 · null — 꺼져 있다
  const [link, setLink] = useState<Link | null | undefined>(undefined)
  const [allowed, setAllowed] = useState(true)
  const [asking, setAsking] = useState<'renew' | 'off' | null>(null)
  const [days, setDays] = useState<InviteLinkDays>(DEFAULT_INVITE_LINK_DAYS)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  // 누른 단추가 사라지면(만들기 → 복사 · 확인 → 취소) 키보드의 자리를 잃는다 — 일이 끝나면 줄의 첫 단추로 옮긴다
  const root = useRef<HTMLDivElement>(null)
  const refocus = useRef(false)
  useEffect(() => {
    if (busy || asking !== null || !refocus.current) return
    refocus.current = false
    root.current?.querySelector('button')?.focus()
  }, [busy, asking])

  const load = useCallback(async () => {
    try {
      const res = await fetch(base, { cache: 'no-store' })
      if (res.status === 403) return setAllowed(false)
      if (!res.ok) throw new Error('failed')
      setLink(((await res.json()) as { link: Link | null }).link)
    } catch {
      setNotice('초대 링크를 불러오지 못했습니다.')
    }
  }, [base])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 마운트 때 한 번 받는다(서버 렌더에 주소를 싣지 않는다)
    void load()
  }, [load])

  async function send(method: 'POST' | 'DELETE', done: string): Promise<void> {
    setBusy(true)
    setNotice('')
    try {
      const res = await fetch(base, {
        method,
        ...(method === 'POST' ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ days }) } : {}),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      await load()
      setNotice(res.ok ? done : inviteLinkFailureMessage(data.error))
    } catch {
      setNotice('연결에 실패했습니다.')
    } finally {
      refocus.current = true
      setBusy(false)
      setAsking(null)
    }
  }

  async function copy(url: string): Promise<void> {
    setNotice((await copyText(url)) ? '초대 링크를 복사했습니다.' : '복사하지 못했습니다.')
  }

  if (!allowed) return null

  const picker = (
    <select
      aria-label="초대 링크 기한"
      data-testid="invite-link-days"
      value={days}
      disabled={busy}
      onChange={(event) => setDays(Number(event.target.value) as InviteLinkDays)}
      className="rounded border border-neutral-300 px-1 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
    >
      {INVITE_LINK_DAYS.map((d) => (
        <option key={d} value={d}>
          {d}일 동안
        </option>
      ))}
    </select>
  )

  return (
    <div ref={root} data-testid="invite-link" className="mt-4 flex flex-col gap-2 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
      <div>
        <h3 className="text-sm font-medium">초대 링크</h3>
        <p className="mt-1 text-xs text-neutral-500">{INVITE_LINK_NOTICE}</p>
      </div>

      {link === null && (
        <div className="flex flex-wrap items-center gap-2">
          {picker}
          <button type="button" data-testid="invite-link-create" disabled={busy} onClick={() => void send('POST', '초대 링크를 만들었습니다.')} className={SMALL}>
            링크 만들기
          </button>
        </div>
      )}

      {link && (
        <>
          <p data-testid="invite-link-status" className="text-xs text-neutral-500">
            {inviteLinkExpiry(link.expiresAt)} · 만든 사람 {link.createdBy} · {inviteLinkJoined(link.joined)}
          </p>
          {link.url === null && (
            <p data-testid="invite-link-unshowable" className="text-xs text-amber-700 dark:text-amber-400">
              {INVITE_LINK_UNSHOWABLE}
            </p>
          )}
          {asking === null ? (
            <div className="flex flex-wrap items-center gap-2">
              {link.url !== null && (
                <button type="button" data-testid="invite-link-copy" disabled={busy} onClick={() => void copy(link.url as string)} className={SMALL}>
                  링크 복사
                </button>
              )}
              <button type="button" data-testid="invite-link-renew" disabled={busy} onClick={() => setAsking('renew')} className={SMALL}>
                새 링크로 바꾸기
              </button>
              <button type="button" data-testid="invite-link-off" disabled={busy} onClick={() => setAsking('off')} className={SMALL}>
                끄기
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-neutral-500">
                {asking === 'renew' ? '지금 나가 있는 링크는 곧바로 통하지 않게 됩니다.' : '나가 있는 링크로는 더 들어올 수 없습니다.'}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {asking === 'renew' && picker}
                <button
                  type="button"
                  data-testid="invite-link-confirm"
                  disabled={busy}
                  onClick={() => void (asking === 'renew' ? send('POST', '새 링크로 바꿨습니다.') : send('DELETE', '초대 링크를 껐습니다.'))}
                  className={DANGER}
                >
                  {asking === 'renew' ? '정말 바꾸기' : '정말 끄기'}
                </button>
                <button
                  type="button"
                  autoFocus
                  disabled={busy}
                  onClick={() => {
                    refocus.current = true
                    setAsking(null)
                  }}
                  className={SMALL}
                >
                  취소
                </button>
              </div>
            </div>
          )}
        </>
      )}

      <p role="status" aria-live="polite" data-testid="invite-link-notice" className="min-h-4 text-xs text-neutral-500">
        {notice}
      </p>
    </div>
  )
}
