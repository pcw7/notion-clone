'use client'

/**
 * "내 조회 기록" — 이 페이지에서 내가 본 것을 페이지 분석에 남길지 (61번 트랙 조회 분석 VA-2 · F-17-03)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑤ ⑩ [VA-2] — 노션의 Analytics → Settings → My view history(Record / Don't record ·
 * 나만 · 이 페이지만). **볼 수 있는 사람이면 누구나** 바꾼다(자기 흔적의 일). 고칠 수 있는 사람에게는 분석 탭의 "설정" 칸에, 분석을 못 보는
 * 사람에게는 "업데이트 및 분석" 패널의 아래 칸에 선다 — 이 칸은 분석의 수를 하나도 보이지 않는다(내 설정과 지금 막는 층뿐이다).
 *
 * 패널을 열 때만 받는다(`page-updates.tsx` 가 dynamic 으로) — 페이지 화면의 첫 JS 에 들지 않는다.
 */

import { useEffect, useId, useRef, useState } from 'react'

import type { ViewHistoryState } from '@/lib/analytics/page-view'
import { myHistoryNotice } from './analytics-view'

/** 둘 중 하나를 고르는 칸(기간 · 내 조회 기록) — 진짜 라디오를 숨기고 옆의 글자가 모양을 진다(키보드 · 낭독기는 라디오 그대로). */
export const SEGMENT_LABEL =
  'inline-flex h-7 cursor-pointer items-center rounded-md border border-neutral-200 px-2 text-xs text-neutral-700 ' +
  'peer-checked:border-neutral-800 peer-checked:bg-neutral-800 peer-checked:text-white ' +
  'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-500 ' +
  'peer-disabled:cursor-default peer-disabled:opacity-60 ' +
  'dark:border-neutral-700 dark:text-neutral-300 dark:peer-checked:border-neutral-200 dark:peer-checked:bg-neutral-200 dark:peer-checked:text-neutral-900'

type Body = { record?: unknown; blockedBy?: unknown }
const stateOf = (body: Body): ViewHistoryState | null =>
  typeof body.record === 'boolean' ? { record: body.record, blockedBy: (body.blockedBy ?? null) as ViewHistoryState['blockedBy'] } : null

export function PageViewHistory({
  workspaceId,
  pageId,
  initial,
  onChange,
}: {
  workspaceId: string
  pageId: string
  /** 분석 탭은 읽기가 이미 준 상태를 넘긴다(한 번 덜 부른다) — 없으면 이 칸이 읽는다. */
  initial?: ViewHistoryState
  onChange?: (next: ViewHistoryState) => void
}) {
  const [state, setState] = useState<ViewHistoryState | null>(initial ?? null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = `/api/workspaces/${workspaceId}/pages/${pageId}/analytics/view-history`
  const id = useId()
  const ticket = useRef(0)
  const given = initial !== undefined

  useEffect(() => {
    if (given) return
    let live = true
    fetch(url)
      .then(async (res) => {
        const next = res.ok ? stateOf((await res.json().catch(() => ({}))) as Body) : null
        if (!live) return
        if (next === null) setError('내 조회 기록을 읽지 못했습니다.')
        else setState(next)
      })
      .catch(() => {
        if (live) setError('내 조회 기록을 읽지 못했습니다.')
      })
    return () => {
      live = false
    }
  }, [url, given])

  const choose = async (record: boolean) => {
    if (state === null || state.record === record) return
    const mine = ++ticket.current
    const before = state
    setState({ ...state, record })
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ record }) })
      const next = res.ok ? stateOf((await res.json().catch(() => ({}))) as Body) : null
      if (mine !== ticket.current) return
      if (next === null) {
        setState(before)
        setError('바꾸지 못했습니다.')
        return
      }
      setState(next)
      onChange?.(next)
    } catch {
      if (mine === ticket.current) {
        setState(before)
        setError('바꾸지 못했습니다.')
      }
    } finally {
      if (mine === ticket.current) setSaving(false)
    }
  }

  // 페이지 층은 고른 칸이 이미 말한다 — 위의 층(조직 · 워크스페이스 · 계정)이 막을 때만 까닭을 붙인다
  const notice = state === null || state.blockedBy === 'page' ? null : myHistoryNotice(state.blockedBy)
  return (
    <section
      data-testid="page-view-history"
      data-record={state === null ? undefined : String(state.record)}
      data-blocked-by={state?.blockedBy ?? undefined}
      aria-labelledby={`${id}-title`}
      className="flex flex-col gap-1.5"
    >
      <h3 id={`${id}-title`} className="text-xs font-semibold">
        내 조회 기록
      </h3>
      <p id={`${id}-hint`} className="text-xs text-neutral-500">
        이 페이지에서 내가 본 것을 페이지 분석에 남길지 정합니다. 나에게만 · 이 페이지에만 적용됩니다.
      </p>
      <div role="radiogroup" aria-labelledby={`${id}-title`} aria-describedby={`${id}-hint`} className="flex flex-wrap gap-1">
        {([true, false] as const).map((record) => (
          <label key={String(record)}>
            <input
              type="radio"
              name={`${id}-record`}
              checked={state?.record === record}
              disabled={state === null || saving}
              onChange={() => void choose(record)}
              data-testid={record ? 'page-view-history-record' : 'page-view-history-off'}
              className="peer sr-only"
            />
            <span className={SEGMENT_LABEL}>{record ? '기록' : '기록하지 않음'}</span>
          </label>
        ))}
      </div>
      {notice !== null && (
        <p data-testid="page-view-history-notice" className="text-xs text-amber-700 dark:text-amber-400">
          {notice}
        </p>
      )}
      {error !== null && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  )
}
