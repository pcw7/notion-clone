'use client'

/**
 * 워크스페이스 분석 — 설정 → 워크스페이스 → 분석 · 멤버 탭 (61번 트랙 조회 분석 VA-3 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] — 노션의 Settings → Analytics → Members: 지난 90일의 활동한 멤버 그래프 · 멤버마다
 * 페이지 조회 · 페이지 편집 · 마지막 활동(정렬) · 조회 기록을 끈 멤버의 표지 · 가장 활발한 편집자 · CSV.
 *
 *   · 보는 사람 — 탭이 하나라도 있는 사람(패널이 서는지는 `settings/panels.ts` · 탭은 서버 부품이 준다 · 요금제는 서버 부품이 먼저 말했다).
 *     읽기는 서버가 다시 묻는다(403).
 *   · 탭 — 소유자는 멤버 · 콘텐츠 · AI · 검색, 게스트가 아닌 멤버는 콘텐츠 하나([VA-4] — `analytics-content.tsx` · [VA-5] — AI · 검색은
 *     `analytics-search-ai.tsx`). 화살표 · Home · End 로 옮긴다.
 *   · 기간 — 30 · 90일 · 1년(처음 90일 — 서버의 기본과 같다). 날의 경계는 브라우저의 시간대. 다시 읽는 동안 앞의 그림을 흐리게 둔다.
 *   · 그래프 — 페이지 분석과 같은 부품(`app/day-chart.tsx` — 손으로 그린 SVG · 슬라이더 · 키보드) · 막대 = 그날 활동한 멤버.
 *   · 표 — 머리의 단추로 정렬(조회 · 편집 · 마지막 활동 — 같은 칸을 다시 누르면 뒤집는다 · `aria-sort`). 처음 차례는 서버의 차례 = CSV.
 *     계정에서 조회 기록을 끈 멤버는 이름 옆에 눈 표지("조회 기록을 끈 멤버"). 50명씩 "더 보기".
 *   · 수집이 꺼졌으면 수 대신 안내(일반 절로 가는 링크).
 *
 * 설정 화면이 이 절을 열 때만 받는다(`panels-lazy.tsx` — 지연 로드).
 */

import { useEffect, useId, useMemo, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { EyeOff } from 'lucide-react'

import type { MemberActivity, WorkspaceAnalyticsTab, WorkspaceMembersAnalytics } from '@/lib/analytics/workspace-analytics'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import { DayChart } from '@/app/day-chart'
import { PersonAvatar } from '@/app/person-avatar'
import { AnalyticsOff, ContentTab } from './analytics-content'
import { AiTab, SearchTab } from './analytics-search-ai'
import {
  activeReadout,
  ariaSort,
  DEFAULT_MEMBER_SORT,
  lastActiveLabel,
  MEMBER_DEFAULT_DAYS,
  MEMBER_RANGE_CHOICES,
  membersUrl,
  nextSort,
  PLAN_REQUIRED,
  rangeLabel,
  SORT_LABEL,
  sortMembers,
  topEditors,
  VIEW_HISTORY_OFF_LABEL,
  type MemberSort,
  type MemberSortKey,
} from './analytics-messages'

const ERRORS: Readonly<Record<string, string>> = {
  forbidden: '워크스페이스 분석은 소유자만 봅니다.',
  plan_required: PLAN_REQUIRED,
}
/** 그래프의 틀 — 설정의 내용 폭에 맞춘 넓은 비율(1년이면 막대 하나가 1.6 칸). */
const FRAME = { width: 600, height: 120 }
const PAGE = 50

const SEGMENT_LABEL =
  'inline-flex h-7 cursor-pointer items-center rounded-md border border-neutral-200 px-2 text-xs text-neutral-700 ' +
  'peer-checked:border-neutral-800 peer-checked:bg-neutral-800 peer-checked:text-white ' +
  'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-500 ' +
  'dark:border-neutral-700 dark:text-neutral-300 dark:peer-checked:border-neutral-200 dark:peer-checked:bg-neutral-200 dark:peer-checked:text-neutral-900'
const CELL = 'border-b border-neutral-100 py-1.5 pr-3 align-middle dark:border-neutral-800'
const HEAD = 'border-b border-neutral-200 py-1 pr-3 text-left font-normal text-neutral-500 dark:border-neutral-700 dark:text-neutral-400'

const TAB_LABEL: Readonly<Record<WorkspaceAnalyticsTab, string>> = { members: '멤버', content: '콘텐츠', ai: 'AI', search: '검색' }

/**
 * 분석 절 — 탭 줄과 탭마다의 칸. `tabs` 는 서버가 이 사람에게 준 것(`workspaceAnalyticsTabs` — 소유자 멤버 · 콘텐츠 · 게스트가 아닌 멤버
 * 콘텐츠). 처음은 첫 탭이고, 한 번 연 탭은 숨겨 둔다(다시 와도 필터 · 정렬 · 받은 쪽이 그대로).
 */
export function AnalyticsPanel({ workspaceId, tabs }: { workspaceId: string; tabs: readonly WorkspaceAnalyticsTab[] }) {
  const id = useId()
  const [tab, setTab] = useState<WorkspaceAnalyticsTab>(tabs[0] ?? 'content')
  const [opened, setOpened] = useState<ReadonlySet<WorkspaceAnalyticsTab>>(() => new Set([tabs[0] ?? 'content']))
  const tabId = (t: WorkspaceAnalyticsTab) => `${id}-${t}-tab`
  const choose = (t: WorkspaceAnalyticsTab) => {
    setTab(t)
    setOpened((seen) => (seen.has(t) ? seen : new Set([...seen, t])))
  }
  // 탭 사이는 화살표 · Home · End(탭 목록의 키보드 규약 — 페이지의 "업데이트 및 분석" 과 같다) — 고르면 그 탭으로 포커스도 옮긴다
  const onTabKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const at = tabs.indexOf(tab)
    const next =
      e.key === 'Home' ? tabs[0] : e.key === 'End' ? tabs.at(-1) : e.key === 'ArrowRight' ? tabs[(at + 1) % tabs.length] : e.key === 'ArrowLeft' ? tabs[(at - 1 + tabs.length) % tabs.length] : undefined
    if (next === undefined) return
    e.preventDefault()
    choose(next)
    document.getElementById(tabId(next))?.focus()
  }

  return (
    <section data-testid="workspace-analytics" className="mt-6 flex min-w-0 flex-col gap-3">
      <p className="text-xs text-neutral-500">
        {tabs.includes('members')
          ? '멤버가 페이지를 얼마나 보고 고치는지 봅니다. 조회는 페이지를 새로 연 한 번이고 조회 기록을 켠 사람의 것만 남습니다. 편집은 한 사람이 한 페이지를 1분 안에 고친 것을 하나로 셉니다.'
          : '내가 볼 수 있는 페이지가 얼마나 읽히는지 봅니다. 조회는 페이지를 새로 연 한 번이고 조회 기록을 켠 사람의 것만 남습니다.'}
      </p>
      <div role="tablist" aria-label="분석" onKeyDown={onTabKey} className="flex gap-1 border-b border-neutral-200 dark:border-neutral-700">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            id={tabId(t)}
            aria-selected={tab === t}
            aria-controls={`${id}-${t}`}
            tabIndex={tab === t ? 0 : -1}
            data-testid={`workspace-analytics-tab-${t}`}
            onClick={() => choose(t)}
            className={`-mb-px border-b-2 px-2 pb-1.5 text-sm focus-visible:outline-2 focus-visible:outline-blue-500 ${
              tab === t
                ? 'border-neutral-800 font-medium dark:border-neutral-200'
                : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200'
            }`}
          >
            {TAB_LABEL[t]}
          </button>
        ))}
      </div>
      {tabs.map((t) =>
        opened.has(t) ? (
          <div
            key={t}
            role="tabpanel"
            id={`${id}-${t}`}
            aria-labelledby={tabId(t)}
            hidden={tab !== t}
            data-testid={`workspace-analytics-${t}`}
            className={`${tab === t ? 'flex' : 'hidden'} min-w-0 flex-col gap-4`}
          >
            {t === 'members' ? (
              <MembersTab id={`${id}-m`} workspaceId={workspaceId} />
            ) : t === 'content' ? (
              <ContentTab id={`${id}-c`} workspaceId={workspaceId} />
            ) : t === 'ai' ? (
              <AiTab id={`${id}-a`} workspaceId={workspaceId} />
            ) : (
              <SearchTab id={`${id}-s`} workspaceId={workspaceId} />
            )}
          </div>
        ) : null,
      )}
    </section>
  )
}

/** 멤버 탭(VA-3 · 소유자) — 기간마다 다시 읽는다. */
function MembersTab({ id, workspaceId }: { id: string; workspaceId: string }) {
  const [days, setDays] = useState<number>(MEMBER_DEFAULT_DAYS)
  const [zone, setZone] = useState('UTC')
  const [data, setData] = useState<WorkspaceMembersAnalytics | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // 날의 경계는 보는 사람의 시간대(계정 설정 > 기기 · LR-2)
  const viewerZone = useViewerTimeZone()

  useEffect(() => {
    let live = true
    const run = async () => {
      let tz = viewerZone
      let res = await fetch(membersUrl(workspaceId, days, tz))
      // DB 가 모르는 시간대(드물다)면 UTC 로 한 번 더 — 날의 경계만 달라진다
      if (res.status === 400 && tz !== 'UTC') {
        tz = 'UTC'
        res = await fetch(membersUrl(workspaceId, days, tz))
      }
      const body = (await res.json().catch(() => ({}))) as { analytics?: WorkspaceMembersAnalytics; error?: string }
      if (!live) return
      if (!res.ok || body.analytics === undefined) setError(ERRORS[body.error ?? ''] ?? '분석을 읽지 못했습니다.')
      else {
        setError(null)
        setZone(tz)
        setData(body.analytics)
      }
      setLoading(false)
    }
    run().catch(() => {
      if (!live) return
      setError('분석을 읽지 못했습니다.')
      setLoading(false)
    })
    return () => {
      live = false
    }
  }, [workspaceId, days, viewerZone])

  return (
    <>
      {error !== null && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {data === null ? (
        error === null && <p className="text-xs text-neutral-500">읽는 중…</p>
      ) : !data.enabled ? (
        <AnalyticsOff workspaceId={workspaceId} testId="workspace-analytics-off" />
      ) : (
        <Members
          id={id}
          workspaceId={workspaceId}
          data={data}
          zone={zone}
          loading={loading}
          onDays={(next) => {
            setDays(next)
            setLoading(true)
          }}
        />
      )}
    </>
  )
}

function Members({
  id,
  workspaceId,
  data,
  zone,
  loading,
  onDays,
}: {
  id: string
  workspaceId: string
  data: WorkspaceMembersAnalytics
  zone: string
  loading: boolean
  onDays: (days: number) => void
}) {
  const [sort, setSort] = useState<MemberSort>(DEFAULT_MEMBER_SORT)
  const [shown, setShown] = useState(PAGE)
  const sorted = useMemo(() => sortMembers(data.members, sort), [data.members, sort])
  const editors = useMemo(() => topEditors(data.members), [data.members])
  const points = useMemo(() => data.days.map((d) => ({ day: d.day, bar: d.active, line: null })), [data.days])
  const today = data.range.to
  const label = rangeLabel(data.range.days)

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label="기간" data-testid="workspace-analytics-range" className="flex flex-wrap gap-1">
          {MEMBER_RANGE_CHOICES.map((choice) => (
            <label key={choice.days}>
              <input
                type="radio"
                name={`${id}-range`}
                checked={data.range.days === choice.days}
                onChange={() => onDays(choice.days)}
                data-days={choice.days}
                className="peer sr-only"
              />
              <span className={SEGMENT_LABEL}>{choice.label}</span>
            </label>
          ))}
        </div>
        <a
          href={membersUrl(workspaceId, data.range.days, zone, true)}
          download
          data-testid="workspace-analytics-csv"
          className="inline-flex h-7 items-center rounded-md border border-neutral-300 px-2 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          CSV 내려받기
        </a>
      </div>

      <div aria-busy={loading} className={`flex min-w-0 flex-col gap-4 ${loading ? 'opacity-60' : ''}`}>
        <dl data-testid="workspace-analytics-summary" className="flex flex-wrap gap-x-8 gap-y-2">
          <div>
            <dt className="text-xs text-neutral-500">활동한 멤버 · 지난 {label}</dt>
            <dd data-testid="workspace-analytics-active" className="text-xl font-semibold tabular-nums">
              {data.activeMembers}
              <span className="ml-1 text-xs font-normal text-neutral-500">/ {data.members.length}명</span>
            </dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500">페이지 조회</dt>
            <dd data-testid="workspace-analytics-views" className="text-xl font-semibold tabular-nums">
              {data.views}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-neutral-500">페이지 편집</dt>
            <dd data-testid="workspace-analytics-edits" className="text-xl font-semibold tabular-nums">
              {data.edits}
            </dd>
          </div>
        </dl>

        <section aria-label="활동한 멤버" className="flex min-w-0 flex-col gap-1">
          <h3 className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">날마다 활동한 멤버</h3>
          <DayChart
            key={data.range.days}
            points={points}
            today={today}
            readout={(i) => activeReadout(data.days[i]!, today)}
            label="날마다 활동한 멤버"
            legend={{ bar: '페이지를 보거나 고친 멤버' }}
            testId="workspace-analytics"
            frame={FRAME}
          />
        </section>

        <section aria-label="가장 활발한 편집자" className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">가장 활발한 편집자</h3>
          {editors.length === 0 ? (
            <p className="text-xs text-neutral-500">이 기간에 페이지를 고친 멤버가 없습니다.</p>
          ) : (
            <ol data-testid="workspace-analytics-top-editors" className="flex flex-col gap-1.5">
              {editors.map((m, i) => (
                <li key={m.userId} data-testid="workspace-analytics-top-editor" data-user-id={m.userId} className="flex items-center gap-2 text-xs">
                  <span className="w-4 text-right tabular-nums text-neutral-500">{i + 1}</span>
                  <PersonAvatar userId={m.userId} name={m.name} avatarUrl={m.avatarUrl} size={20} />
                  <span className="min-w-0 flex-1 truncate">{m.name || '이름 없음'}</span>
                  <span className="tabular-nums text-neutral-600 dark:text-neutral-400">편집 {m.edits}회</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section aria-label="멤버" className="flex min-w-0 flex-col gap-2">
          <h3 className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">멤버 {data.members.length}명</h3>
          <div className="overflow-x-auto">
            <table data-testid="workspace-analytics-table" className="w-full min-w-[24rem] border-collapse text-xs">
              <thead>
                <tr>
                  <th scope="col" className={HEAD}>
                    멤버
                  </th>
                  {(['views', 'edits', 'lastActive'] as const).map((key) => (
                    <SortHead key={key} sortKey={key} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} />
                  ))}
                </tr>
              </thead>
              <tbody>
                {sorted.slice(0, shown).map((m) => (
                  <MemberRow key={m.userId} member={m} />
                ))}
              </tbody>
            </table>
          </div>
          {sorted.length > shown && (
            <button
              type="button"
              data-testid="workspace-analytics-more"
              onClick={() => setShown((n) => n + PAGE)}
              className="self-start rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              더 보기 ({sorted.length - shown})
            </button>
          )}
        </section>
      </div>
    </>
  )
}

function SortHead({ sortKey, sort, onSort }: { sortKey: MemberSortKey; sort: MemberSort; onSort: (key: MemberSortKey) => void }) {
  const state = ariaSort(sort, sortKey)
  return (
    <th scope="col" aria-sort={state} className={`${HEAD} whitespace-nowrap`}>
      <button
        type="button"
        data-testid="workspace-analytics-sort"
        data-key={sortKey}
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-0.5 rounded hover:text-neutral-800 focus-visible:outline-2 focus-visible:outline-blue-500 dark:hover:text-neutral-200 ${
          state === 'none' ? '' : 'font-medium text-neutral-800 dark:text-neutral-200'
        }`}
      >
        {SORT_LABEL[sortKey]}
        <span aria-hidden className="w-3 text-center">
          {state === 'descending' ? '↓' : state === 'ascending' ? '↑' : ''}
        </span>
      </button>
    </th>
  )
}

function MemberRow({ member: m }: { member: MemberActivity }) {
  return (
    <tr data-testid="workspace-analytics-row" data-user-id={m.userId} data-view-history-off={m.viewHistoryOff ? 'true' : undefined}>
      <td className={CELL}>
        <span className="flex min-w-0 items-center gap-2">
          <PersonAvatar userId={m.userId} name={m.name} avatarUrl={m.avatarUrl} size={20} />
          <span className="flex min-w-0 flex-col">
            <span className="flex min-w-0 items-center gap-1">
              <span className="truncate font-medium">{m.name || '이름 없음'}</span>
              {m.viewHistoryOff && (
                <span
                  role="img"
                  aria-label={VIEW_HISTORY_OFF_LABEL}
                  title={VIEW_HISTORY_OFF_LABEL}
                  data-testid="workspace-analytics-view-off"
                  className="inline-flex shrink-0 text-neutral-500 dark:text-neutral-400"
                >
                  <EyeOff aria-hidden size={13} strokeWidth={2} />
                </span>
              )}
            </span>
            {m.email !== null && <span className="truncate text-[11px] text-neutral-500">{m.email}</span>}
          </span>
        </span>
      </td>
      <td data-col="views" className={`${CELL} tabular-nums`}>
        {m.views}
      </td>
      <td data-col="edits" className={`${CELL} tabular-nums`}>
        {m.edits}
      </td>
      <td data-col="lastActive" className={`${CELL} whitespace-nowrap text-neutral-600 dark:text-neutral-400`}>
        {m.lastActiveAt === null ? '—' : <time dateTime={m.lastActiveAt}>{lastActiveLabel(m.lastActiveAt)}</time>}
      </td>
    </tr>
  )
}
