'use client'

/**
 * 워크스페이스 분석 — 검색 · AI 탭 (61번 트랙 조회 분석 VA-5 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ③ ④ ⑥ — 노션의 Settings → Analytics → Search(queries · searches · unique searches ·
 * click-through rate · 두 사람 이상이 두 번 이상 찾은 말만) · AI(Active AI members · AI actions · AI actions per user).
 *
 *   · 둘 다 소유자에게만 선다(탭은 서버 부품이 준다 — `workspaceAnalyticsTabs`). 읽기는 서버가 다시 묻는다(403).
 *   · 기간 — 30 · 90일 · 1년(처음 90일 — 멤버 · 콘텐츠 탭과 같다). 날의 경계는 브라우저의 시간대. 다시 읽는 동안 앞의 것을 흐리게 둔다.
 *   · 검색 — 합(검색 · 검색한 사람 · 클릭률) · 기준의 말 · 검색어 표(많이 찾은 차례 — 서버가 기준을 넘은 말만 준다) · CSV. 누가 찾았는지는
 *     어디에도 없다. 수집이 꺼졌으면 수 대신 안내(멤버 탭과 같다).
 *   · AI — 합(AI 를 쓴 멤버 · AI 작업 · 1인당) · 날마다 AI 를 쓴 멤버 그래프(`app/day-chart.tsx`) · 사람마다의 작업 표. 원장(요금의 셈)이라
 *     조회 분석의 스위치와 상관없이 보인다.
 *
 * 분석 패널(`analytics-panel.tsx`)과 함께 설정 화면이 그 절을 열 때만 받는다(지연 로드).
 */

import { useEffect, useMemo, useState } from 'react'

import type { WorkspaceSearchAnalytics } from '@/lib/analytics/search-log'
import type { WorkspaceAiAnalytics } from '@/lib/analytics/workspace-ai'
import { actionsPerMember, clickRatePercent } from '@/lib/analytics/search-shared'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import { DayChart } from '@/app/day-chart'
import { PersonAvatar } from '@/app/person-avatar'
import { AnalyticsOff } from './analytics-content'
import {
  aiReadout,
  lastActiveLabel,
  MEMBER_DEFAULT_DAYS,
  MEMBER_RANGE_CHOICES,
  percentLabel,
  PLAN_REQUIRED,
  rangeLabel,
  SEARCH_THRESHOLD_NOTE,
  tabUrl,
} from './analytics-messages'

const ERRORS: Readonly<Record<string, string>> = {
  forbidden: '이 탭은 소유자만 봅니다.',
  plan_required: PLAN_REQUIRED,
}
const READ_FAILED = '분석을 읽지 못했습니다.'
/** 그래프의 틀 — 멤버 탭과 같다. */
const FRAME = { width: 600, height: 120 }

const SEGMENT_LABEL =
  'inline-flex h-7 cursor-pointer items-center rounded-md border border-neutral-200 px-2 text-xs text-neutral-700 ' +
  'peer-checked:border-neutral-800 peer-checked:bg-neutral-800 peer-checked:text-white ' +
  'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-500 ' +
  'dark:border-neutral-700 dark:text-neutral-300 dark:peer-checked:border-neutral-200 dark:peer-checked:bg-neutral-200 dark:peer-checked:text-neutral-900'
const CELL = 'border-b border-neutral-100 py-1.5 pr-3 align-middle dark:border-neutral-800'
const HEAD = 'border-b border-neutral-200 py-1 pr-3 text-left font-normal text-neutral-500 dark:border-neutral-700 dark:text-neutral-400'
const NOTE = 'text-xs text-neutral-500 dark:text-neutral-400'
const H3 = 'text-xs font-semibold text-neutral-600 dark:text-neutral-400'

type Tab = 'search' | 'ai'

/** 한 탭의 읽기 — 기간마다 다시. DB 가 모르는 시간대(드물다)면 UTC 로 한 번 더(날의 경계만 달라진다). */
function useTabRead<T>(workspaceId: string, tab: Tab) {
  const [days, setDays] = useState<number>(MEMBER_DEFAULT_DAYS)
  const [zone, setZone] = useState('UTC')
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // 날의 경계는 보는 사람의 시간대(계정 설정 > 기기 · LR-2)
  const viewerZone = useViewerTimeZone()

  useEffect(() => {
    let live = true
    const run = async () => {
      let tz = viewerZone
      let res = await fetch(tabUrl(workspaceId, tab, days, tz))
      if (res.status === 400 && tz !== 'UTC') {
        tz = 'UTC'
        res = await fetch(tabUrl(workspaceId, tab, days, tz))
      }
      const body = (await res.json().catch(() => ({}))) as { analytics?: T; error?: string }
      if (!live) return
      if (!res.ok || body.analytics === undefined) setError(ERRORS[body.error ?? ''] ?? READ_FAILED)
      else {
        setError(null)
        setZone(tz)
        setData(body.analytics)
      }
      setLoading(false)
    }
    run().catch(() => {
      if (!live) return
      setError(READ_FAILED)
      setLoading(false)
    })
    return () => {
      live = false
    }
  }, [workspaceId, tab, days, viewerZone])

  const chooseDays = (next: number) => {
    setDays(next)
    setLoading(true)
  }
  return { data, zone, loading, error, chooseDays }
}

/** 기간 고르기 · (있으면) CSV 단추 — 멤버 탭과 같은 모양. */
function RangeBar({
  id,
  days,
  onDays,
  testId,
  csvHref,
}: {
  id: string
  days: number
  onDays: (days: number) => void
  testId: string
  csvHref?: string
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div role="radiogroup" aria-label="기간" data-testid={`${testId}-range`} className="flex flex-wrap gap-1">
        {MEMBER_RANGE_CHOICES.map((choice) => (
          <label key={choice.days}>
            <input
              type="radio"
              name={`${id}-range`}
              checked={days === choice.days}
              onChange={() => onDays(choice.days)}
              data-days={choice.days}
              className="peer sr-only"
            />
            <span className={SEGMENT_LABEL}>{choice.label}</span>
          </label>
        ))}
      </div>
      {csvHref !== undefined && (
        <a
          href={csvHref}
          download
          data-testid={`${testId}-csv`}
          className="inline-flex h-7 items-center rounded-md border border-neutral-300 px-2 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          CSV 내려받기
        </a>
      )}
    </div>
  )
}

function Stat({ label, value, testId, unit }: { label: string; value: string | number; testId: string; unit?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-neutral-500">{label}</dt>
      <dd data-testid={testId} className="text-xl font-semibold tabular-nums">
        {value}
        {unit !== undefined && <span className="ml-1 text-xs font-normal text-neutral-500">{unit}</span>}
      </dd>
    </div>
  )
}

function ReadError({ error }: { error: string | null }) {
  return error === null ? null : (
    <p role="alert" className="text-xs text-red-600 dark:text-red-400">
      {error}
    </p>
  )
}

// ── 검색 ──────────────────────────────────────────────────────────────

/** 검색 탭(소유자) — 합 · 기준을 넘은 검색어 · CSV. */
export function SearchTab({ id, workspaceId }: { id: string; workspaceId: string }) {
  const { data, zone, loading, error, chooseDays } = useTabRead<WorkspaceSearchAnalytics>(workspaceId, 'search')
  if (data === null) return error === null ? <p className={NOTE}>읽는 중…</p> : <ReadError error={error} />
  if (!data.enabled) return <AnalyticsOff workspaceId={workspaceId} testId="workspace-search-off" />
  const label = rangeLabel(data.range.days)
  return (
    <>
      <ReadError error={error} />
      <RangeBar id={id} days={data.range.days} onDays={chooseDays} testId="workspace-search" csvHref={tabUrl(workspaceId, 'search', data.range.days, zone, true)} />
      <div aria-busy={loading} className={`flex min-w-0 flex-col gap-4 ${loading ? 'opacity-60' : ''}`}>
        <dl data-testid="workspace-search-summary" className="flex flex-wrap gap-x-8 gap-y-2">
          <Stat label={`검색 · 지난 ${label}`} value={data.searches} testId="workspace-search-searches" />
          <Stat label="검색한 사람" value={data.searchers} unit="명" testId="workspace-search-searchers" />
          <Stat label="클릭률" value={percentLabel(clickRatePercent(data.opened, data.searches))} testId="workspace-search-ctr" />
        </dl>
        <p className={NOTE}>
          검색은 검색창에서 멈춘 말 하나입니다(결과를 열거나 잠시 그대로 둔 것). 클릭률은 결과를 연 검색의 비율입니다. {SEARCH_THRESHOLD_NOTE}
        </p>
        <section aria-label="자주 찾은 검색어" className="flex min-w-0 flex-col gap-2">
          <h3 className={H3}>자주 찾은 검색어</h3>
          {data.queries.length === 0 ? (
            <p data-testid="workspace-search-empty" className={NOTE}>
              이 기간에는 보일 만큼 자주 찾은 검색어가 없습니다.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table data-testid="workspace-search-table" className="w-full min-w-[22rem] border-collapse text-xs">
                <thead>
                  <tr>
                    <th scope="col" className={HEAD}>
                      검색어
                    </th>
                    <th scope="col" className={`${HEAD} whitespace-nowrap`}>
                      검색
                    </th>
                    <th scope="col" className={`${HEAD} whitespace-nowrap`}>
                      검색한 사람
                    </th>
                    <th scope="col" className={`${HEAD} whitespace-nowrap`}>
                      클릭률
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.queries.map((q) => (
                    <tr key={q.query} data-testid="workspace-search-row" data-query={q.query}>
                      <td data-col="query" className={`${CELL} font-medium [overflow-wrap:anywhere]`}>
                        {q.query}
                      </td>
                      <td data-col="searches" className={`${CELL} tabular-nums`}>
                        {q.searches}
                      </td>
                      <td data-col="searchers" className={`${CELL} tabular-nums`}>
                        {q.searchers}
                      </td>
                      <td data-col="ctr" className={`${CELL} tabular-nums`}>
                        {percentLabel(clickRatePercent(q.opened, q.searches))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  )
}

// ── AI ────────────────────────────────────────────────────────────────

/** AI 탭(소유자) — 합 · 날마다 AI 를 쓴 멤버 · 사람마다의 작업. */
export function AiTab({ id, workspaceId }: { id: string; workspaceId: string }) {
  const { data, loading, error, chooseDays } = useTabRead<WorkspaceAiAnalytics>(workspaceId, 'ai')
  const points = useMemo(() => (data?.days ?? []).map((d) => ({ day: d.day, bar: d.active, line: null })), [data])
  if (data === null) return error === null ? <p className={NOTE}>읽는 중…</p> : <ReadError error={error} />
  const today = data.range.to
  const label = rangeLabel(data.range.days)
  return (
    <>
      <ReadError error={error} />
      <RangeBar id={id} days={data.range.days} onDays={chooseDays} testId="workspace-ai" />
      <div aria-busy={loading} className={`flex min-w-0 flex-col gap-4 ${loading ? 'opacity-60' : ''}`}>
        <dl data-testid="workspace-ai-summary" className="flex flex-wrap gap-x-8 gap-y-2">
          <Stat label={`AI 를 쓴 멤버 · 지난 ${label}`} value={data.activeMembers} unit="명" testId="workspace-ai-members" />
          <Stat label="AI 작업" value={data.actions} testId="workspace-ai-actions" />
          <Stat label="1인당 AI 작업" value={actionsPerMember(data.actions, data.activeMembers)} testId="workspace-ai-per-member" />
        </dl>
        <p className={NOTE}>
          AI 작업은 실패하지 않은 AI 응답 하나입니다(질문 · 편집 · 번역 · 블록 · 채팅). AI 설정의 사용량과 같은 기록이라 조회 분석을 꺼도 보입니다.
        </p>
        <section aria-label="AI 를 쓴 멤버" className="flex min-w-0 flex-col gap-1">
          <h3 className={H3}>날마다 AI 를 쓴 멤버</h3>
          <DayChart
            key={data.range.days}
            points={points}
            today={today}
            readout={(i) => aiReadout(data.days[i]!, today)}
            label="날마다 AI 를 쓴 멤버"
            legend={{ bar: 'AI 를 쓴 멤버' }}
            testId="workspace-ai"
            frame={FRAME}
          />
        </section>
        <section aria-label="멤버마다 AI 작업" className="flex min-w-0 flex-col gap-2">
          <h3 className={H3}>멤버마다 AI 작업</h3>
          {data.members.length === 0 ? (
            <p data-testid="workspace-ai-empty" className={NOTE}>
              이 기간에 AI 를 쓴 멤버가 없습니다.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table data-testid="workspace-ai-table" className="w-full min-w-[22rem] border-collapse text-xs">
                <thead>
                  <tr>
                    <th scope="col" className={HEAD}>
                      멤버
                    </th>
                    <th scope="col" className={`${HEAD} whitespace-nowrap`}>
                      AI 작업
                    </th>
                    <th scope="col" className={`${HEAD} whitespace-nowrap`}>
                      마지막으로 쓴 때
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.members.map((m) => (
                    <tr key={m.userId} data-testid="workspace-ai-row" data-user-id={m.userId}>
                      <td className={CELL}>
                        <span className="flex min-w-0 items-center gap-2">
                          <PersonAvatar userId={m.userId} name={m.name} avatarUrl={m.avatarUrl} size={20} />
                          <span className="flex min-w-0 flex-col">
                            <span className="truncate font-medium">{m.name || '이름 없음'}</span>
                            {m.email !== null && <span className="truncate text-[11px] text-neutral-500">{m.email}</span>}
                          </span>
                        </span>
                      </td>
                      <td data-col="actions" className={`${CELL} tabular-nums`}>
                        {m.actions}
                      </td>
                      <td data-col="lastUsed" className={`${CELL} whitespace-nowrap text-neutral-600 dark:text-neutral-400`}>
                        <time dateTime={m.lastUsedAt}>{lastActiveLabel(m.lastUsedAt)}</time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  )
}
