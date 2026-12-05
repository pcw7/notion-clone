'use client'

/**
 * 관리자 콘텐츠 검색 패널 — 설정 → 워크스페이스 → 콘텐츠 검색 (74번 트랙 CS-2 · F-07-15)
 *
 * 정본: 00-canonical-data-model.md [보강 CS-1] [보강 CS-2]
 *
 * ★ 찾는 것은 Enter · "찾기" 뿐이다 — 입력하는 대로 찾지 않는다(찾을 때마다 감사 로그에 한 줄이 남는다). "더 보기" · CSV 는 **마지막으로 찾은 조건**으로
 * 한다(지금 고치고 있는 칸이 아니다 — 보이는 표와 받는 파일이 같아야 한다). 결과는 메타데이터뿐이다 — 제목은 링크가 아니다(열어 보는 권한을 주지 않는다 ·
 * 정본 CS-1 ④). 본문 조각은 서버가 싣지 않는다.
 */

import { useRef, useState } from 'react'

import { ADMIN_AUDIENCES, ADMIN_AUDIENCE_LABEL, ADMIN_STATUS_LABEL, type AdminAudience, type AdminContentItem } from '@/lib/search/admin-content-model'
import {
  ADMIN_CONTENT_SUBMIT_NOTE,
  ADMIN_CONTENT_TRUNCATED,
  ADMIN_CONTENT_WARNING,
  NO_ADMIN_CONDITIONS,
  activeAdminFilters,
  adminContentErrorLabel,
  adminTitle,
  appendAdminItems,
  emptyAdminContentLabel,
  locationLabel,
  matchedLabel,
  requestBodyOf,
  sharesLabel,
  type AdminContentConditions,
} from './admin-content-messages'

export type AdminContentMember = { readonly userId: string; readonly name: string; readonly email: string | null }

const TH = 'border-b border-neutral-200 py-1 pr-2 font-normal dark:border-neutral-800'
const TD = 'border-b border-neutral-100 py-1 pr-2 dark:border-neutral-900'
const FIELD = 'rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900'
const BUTTON = 'rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800'

const when = (iso: string | null): string => (iso === null ? '' : new Date(iso).toLocaleString('ko-KR'))

export function AdminContentPanel({ workspaceId, members }: { workspaceId: string; members: readonly AdminContentMember[] }) {
  const [form, setForm] = useState<AdminContentConditions>(NO_ADMIN_CONDITIONS)
  /** 마지막으로 찾은 조건 — "더 보기" · CSV · 빈 결과의 말이 이것을 본다. 찾기 전에는 null. */
  const [submitted, setSubmitted] = useState<AdminContentConditions | null>(null)
  const [items, setItems] = useState<readonly AdminContentItem[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  /** 늦게 온 응답이 새 결과를 덮지 않게 — 찾을 때마다 올린다. */
  const generation = useRef(0)

  const set = (patch: Partial<AdminContentConditions>) => setForm((prev) => ({ ...prev, ...patch }))
  const toggleAudience = (audience: AdminAudience) =>
    set({ audiences: form.audiences.includes(audience) ? form.audiences.filter((a) => a !== audience) : [...form.audiences, audience] })

  const run = async (conditions: AdminContentConditions, after: string | null) => {
    const mine = ++generation.current
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/admin/content-search`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(requestBodyOf(conditions, after ?? undefined)),
      })
      const body = (await res.json().catch(() => null)) as { items?: AdminContentItem[]; nextCursor?: string | null; error?: string } | null
      if (mine !== generation.current) return
      if (!res.ok || body?.items === undefined) {
        setError(adminContentErrorLabel(body?.error))
        return
      }
      setItems(after === null ? body.items : appendAdminItems(items, body.items))
      setCursor(body.nextCursor ?? null)
      setSubmitted(conditions)
    } catch {
      if (mine === generation.current) setError('연결에 실패했습니다.')
    } finally {
      if (mine === generation.current) setBusy(false)
    }
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    void run(form, null)
  }

  const downloadCsv = async () => {
    if (submitted === null || busy) return
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/admin/content-search/csv`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(requestBodyOf(submitted)),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        setError(adminContentErrorLabel(body?.error))
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'admin-content-search.csv'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
      if (res.headers.get('x-truncated') === '1') setNotice(ADMIN_CONTENT_TRUNCATED)
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }

  const copyId = async (pageId: string) => {
    try {
      await navigator.clipboard.writeText(pageId)
      setCopied(pageId)
    } catch {
      setError('복사하지 못했습니다 — 브라우저가 클립보드를 막았습니다.')
    }
  }

  return (
    <section data-testid="admin-content-search" className="mt-6 flex flex-col gap-3">
      <p data-testid="admin-content-warning" role="note" className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200">
        {ADMIN_CONTENT_WARNING}
      </p>

      <form onSubmit={submit} className="flex flex-col gap-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <input
            data-testid="admin-content-query"
            type="search"
            value={form.query}
            onChange={(e) => set({ query: e.target.value })}
            placeholder="제목 · 본문의 낱말 또는 페이지 ID"
            aria-label="찾는 말"
            className={`${FIELD} min-w-[16rem] flex-1`}
          />
          <button data-testid="admin-content-submit" type="submit" disabled={busy} className={BUTTON}>
            찾기
          </button>
          <button data-testid="admin-content-csv" type="button" disabled={busy || submitted === null} onClick={() => void downloadCsv()} className={BUTTON}>
            CSV 내려받기
          </button>
        </div>
        <p className="text-xs text-neutral-500">{ADMIN_CONTENT_SUBMIT_NOTE}</p>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label className="flex items-center gap-1">
            <span className="text-neutral-500">만든 때</span>
            <input data-testid="admin-content-filter-from" type="date" value={form.createdFrom} onChange={(e) => set({ createdFrom: e.target.value })} className={FIELD} aria-label="만든 때 시작" />
            <span className="text-neutral-500">~</span>
            <input data-testid="admin-content-filter-to" type="date" value={form.createdTo} onChange={(e) => set({ createdTo: e.target.value })} className={FIELD} aria-label="만든 때 끝" />
          </label>
          <label className="flex items-center gap-1">
            <span className="text-neutral-500">만든 사람</span>
            <select data-testid="admin-content-filter-creator" value={form.createdBy} onChange={(e) => set({ createdBy: e.target.value })} className={FIELD}>
              <option value="">누구나</option>
              {members.map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.name}
                  {m.email === null ? '' : ` (${m.email})`}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span className="text-neutral-500">상태</span>
            <select
              data-testid="admin-content-filter-status"
              value={form.status}
              onChange={(e) => set({ status: e.target.value as AdminContentConditions['status'] })}
              className={FIELD}
            >
              <option value="all">모두</option>
              <option value="live">{ADMIN_STATUS_LABEL.live}</option>
              <option value="trashed">{ADMIN_STATUS_LABEL.trashed}</option>
            </select>
          </label>
          <fieldset className="flex flex-wrap items-center gap-2" data-testid="admin-content-filter-audience">
            <legend className="sr-only">공개 범위</legend>
            <span className="text-neutral-500">공개 범위</span>
            {ADMIN_AUDIENCES.map((audience) => (
              <label key={audience} className="flex items-center gap-1">
                <input
                  data-testid={`admin-content-filter-audience-${audience}`}
                  type="checkbox"
                  checked={form.audiences.includes(audience)}
                  onChange={() => toggleAudience(audience)}
                />
                {ADMIN_AUDIENCE_LABEL[audience]}
              </label>
            ))}
          </fieldset>
        </div>
      </form>

      {error !== null && (
        <p data-testid="admin-content-error" role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {notice !== null && (
        <p data-testid="admin-content-notice" role="status" className="text-sm text-amber-700 dark:text-amber-300">
          {notice}
        </p>
      )}

      {submitted === null ? null : items.length === 0 ? (
        <p data-testid="admin-content-empty" className="text-sm text-neutral-500">
          {emptyAdminContentLabel(activeAdminFilters(submitted), submitted.query.trim() !== '')}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table data-testid="admin-content-table" className="w-full min-w-[60rem] border-collapse text-xs">
            <thead>
              <tr className="text-left text-neutral-500">
                <th className={TH}>제목</th>
                <th className={TH}>위치</th>
                <th className={TH}>공개 범위</th>
                <th className={TH}>공유 항목</th>
                <th className={TH}>만든 사람</th>
                <th className={TH}>고친 사람</th>
                <th className={TH}>상태</th>
                <th className={`${TH} pr-0`}>페이지 ID</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.pageId} data-testid="admin-content-row" data-page-id={item.pageId} data-audience={item.audience} data-status={item.status} className="align-top">
                  <td className={TD}>
                    {/* 링크가 아니다 — 소유자에게 열어 보는 권한을 주지 않는다(정본 CS-1 ④) */}
                    <span data-testid="admin-content-title">{adminTitle(item.title)}</span>
                    {matchedLabel(item.matched) !== '' && (
                      <span data-testid="admin-content-matched" className="ml-1 rounded bg-neutral-100 px-1 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                        {matchedLabel(item.matched)}
                      </span>
                    )}
                  </td>
                  <td data-testid="admin-content-location" className={TD}>
                    {locationLabel(item.location)}
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>
                    <span data-testid="admin-content-audience" className="rounded border border-neutral-300 px-1 dark:border-neutral-700">
                      {ADMIN_AUDIENCE_LABEL[item.audience]}
                    </span>
                  </td>
                  <td data-testid="admin-content-shares" className={`${TD} whitespace-nowrap`}>
                    {sharesLabel(item)}
                  </td>
                  <td className={TD}>
                    {item.createdBy?.name ?? ''}
                    <div className="text-neutral-500">{when(item.createdAt)}</div>
                  </td>
                  <td className={TD}>
                    {item.lastEditedBy?.name ?? ''}
                    <div className="text-neutral-500">{when(item.lastEditedAt)}</div>
                  </td>
                  <td className={`${TD} whitespace-nowrap`}>{ADMIN_STATUS_LABEL[item.status]}</td>
                  <td className="border-b border-neutral-100 py-1 dark:border-neutral-900">
                    <button type="button" data-testid="admin-content-copy-id" onClick={() => void copyId(item.pageId)} className={BUTTON} title={item.pageId}>
                      {copied === item.pageId ? '복사됨' : 'ID 복사'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {cursor !== null && submitted !== null && (
        <div>
          <button data-testid="admin-content-more" type="button" disabled={busy} onClick={() => void run(submitted, cursor)} className={BUTTON}>
            더 보기
          </button>
        </div>
      )}
    </section>
  )
}
