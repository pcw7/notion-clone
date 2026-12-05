'use client'

/**
 * 분석 탭 — "업데이트 및 분석" 패널의 둘째 탭 (61번 트랙 조회 분석 VA-2 · F-17-02 · F-17-03 · F-11-04 화면)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑦ ⑩ [VA-2] — 노션의 `···` → Updates & analytics → Analytics: 날마다 총 · 고유 조회의
 * 그래프(날을 가리키면 그날의 총 · 고유) · 누가 만들고 · 고치고 · 봤는지 · Settings → My view history.
 *
 *   · 보는 사람 — 그 페이지를 고칠 수 있는 사람(`edit_content`). 탭을 세울지는 서버가 정했다(`page-updates.tsx` 의 `analytics`) — 읽기도
 *     다시 묻는다(403).
 *   · 그래프 — 손으로 그린 SVG(라이브러리 없음). 막대 = 총 조회 · 선 = 고유 조회 · 축 하나. 가리키거나(마우스 · 탭) 포커스한 뒤 화살표로
 *     날을 고르면 "날짜 · 조회 N · 고유 M" 이 위 줄에 선다(같은 글이 슬라이더의 `aria-valuetext` 다). 움직임이 없다(전환 · 애니메이션 없음).
 *   · 기간 — 7 · 30 · 90일 · 1년(기본 30 — 서버의 기본과 같다). 다시 읽는 동안 앞의 그림을 흐리게 둔다(틀이 흔들리지 않게).
 *   · 익명 방문자는 수로만("익명 방문자 N명") — 한 명씩 세우지 않는다.
 *
 * 패널에서 이 탭을 열 때만 받는다(dynamic) — 페이지 화면의 첫 JS 에 들지 않는다.
 */

import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'

import type { AnalyticsDay, AnalyticsPerson, PageAnalytics as Analytics, ViewHistoryState } from '@/lib/analytics/page-view'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import { formatVersionTime } from '@/lib/history/format'
import { DayChart } from '@/app/day-chart'
import { PersonAvatar } from '@/app/person-avatar'
import {
  anonymousLine,
  DEFAULT_RANGE_DAYS,
  dayReadout,
  LIST_STEP,
  myHistoryNotice,
  NO_VIEWS_NOTICE,
  pageChartPoints,
  peopleViewed,
  personLabel,
  RANGE_CHOICES,
  WORKSPACE_OFF_NOTICE,
} from './analytics-view'
import { PageViewHistory, SEGMENT_LABEL } from './page-view-history'

const ERRORS: Readonly<Record<string, string>> = {
  forbidden: '이 페이지의 분석은 고칠 수 있는 사람만 봅니다.',
  not_found: '페이지를 찾을 수 없습니다.',
}

export function PageAnalytics({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  const [days, setDays] = useState<number>(DEFAULT_RANGE_DAYS)
  const [data, setData] = useState<Analytics | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  // 날의 경계는 보는 사람의 시간대(계정 설정 > 기기 · LR-2)
  const viewerZone = useViewerTimeZone()

  useEffect(() => {
    let live = true
    const base = `/api/workspaces/${workspaceId}/pages/${pageId}/analytics?days=${days}`
    const read = (tz: string) => fetch(`${base}&tz=${encodeURIComponent(tz)}`)
    const run = async () => {
      const zone = viewerZone
      let res = await read(zone)
      // DB 가 모르는 시간대(드물다)면 UTC 로 한 번 더 — 날의 경계만 달라진다
      if (res.status === 400 && zone !== 'UTC') res = await read('UTC')
      const body = (await res.json().catch(() => ({}))) as { analytics?: Analytics; error?: string }
      if (!live) return
      if (!res.ok || body.analytics === undefined) setError(ERRORS[body.error ?? ''] ?? '분석을 읽지 못했습니다.')
      else {
        setError(null)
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
  }, [workspaceId, pageId, days, viewerZone])

  const setMine = (mine: ViewHistoryState) => setData((prev) => (prev === null ? prev : { ...prev, mine }))

  if (data === null) {
    return (
      <div data-testid="page-analytics" className="flex flex-col gap-2">
        {error !== null ? (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        ) : (
          <p className="text-xs text-neutral-500">읽는 중…</p>
        )}
      </div>
    )
  }

  const today = data.range.to
  const rangeLabel = RANGE_CHOICES.find((c) => c.days === data.range.days)?.label ?? `${data.range.days}일`
  const mineNotice = myHistoryNotice(data.mine.blockedBy, false)
  return (
    <div data-testid="page-analytics" data-enabled={String(data.enabled)} aria-busy={loading} className="flex flex-col gap-3">
      {error !== null && (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {!data.enabled ? (
        <p role="status" data-testid="page-analytics-off" className="rounded-md bg-neutral-100 px-2 py-1.5 text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
          {WORKSPACE_OFF_NOTICE}. 워크스페이스 소유자가 설정 → 일반에서 다시 켤 수 있습니다.
        </p>
      ) : (
        <>
          <div role="radiogroup" aria-label="기간" data-testid="page-analytics-range" className="flex flex-wrap gap-1">
            {RANGE_CHOICES.map((choice) => (
              <label key={choice.days}>
                <input
                  type="radio"
                  name={`${id}-range`}
                  checked={days === choice.days}
                  onChange={() => {
                    setDays(choice.days)
                    setLoading(true)
                  }}
                  data-days={choice.days}
                  className="peer sr-only"
                />
                <span className={SEGMENT_LABEL}>{choice.label}</span>
              </label>
            ))}
          </div>
          {mineNotice !== null && (
            <p data-testid="page-analytics-mine-off" data-layer={data.mine.blockedBy ?? undefined} className="text-xs text-amber-700 dark:text-amber-400">
              {mineNotice}
            </p>
          )}
          <div className={`flex flex-col gap-2 ${loading ? 'opacity-60' : ''}`}>
            <dl data-testid="page-analytics-summary" className="flex gap-6">
              <div>
                <dt className="text-xs text-neutral-500">조회 · 지난 {rangeLabel}</dt>
                <dd data-testid="page-analytics-total" className="text-xl font-semibold tabular-nums">
                  {data.total}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-neutral-500">고유 조회</dt>
                <dd data-testid="page-analytics-unique" className="text-xl font-semibold tabular-nums">
                  {data.unique}
                </dd>
              </div>
            </dl>
            {data.total === 0 ? (
              <p data-testid="page-analytics-empty" className="rounded-md bg-neutral-50 px-2 py-6 text-center text-xs text-neutral-500 dark:bg-neutral-800/60">
                {NO_VIEWS_NOTICE}
              </p>
            ) : (
              <AnalyticsChart key={data.range.days} days={data.days} today={today} />
            )}
          </div>
        </>
      )}

      <People data={data} />

      <div className="border-t border-neutral-200 pt-3 dark:border-neutral-700">
        <PageViewHistory workspaceId={workspaceId} pageId={pageId} initial={data.mine} onChange={setMine} />
      </div>
    </div>
  )
}

// ── 그래프 ────────────────────────────────────────────────────────────

/** 막대 = 총 조회 · 선 = 고유 조회(부품은 워크스페이스 분석과 함께 쓴다 — `app/day-chart.tsx`). */
function AnalyticsChart({ days, today }: { days: readonly AnalyticsDay[]; today: string }) {
  const points = useMemo(() => pageChartPoints(days), [days])
  return (
    <DayChart
      points={points}
      today={today}
      readout={(i) => dayReadout(days[i]!, today)}
      label="날마다 조회"
      legend={{ bar: '조회', line: '고유 조회' }}
      testId="page-analytics"
    />
  )
}

// ── 사람 ──────────────────────────────────────────────────────────────

function PersonRow({ person, label, detail, testId }: { person: AnalyticsPerson | null; label: string; detail: ReactNode; testId: string }) {
  return (
    <li data-testid={testId} data-user-id={person?.userId} className="flex items-start gap-2 text-xs">
      {person === null ? (
        <span aria-hidden className="mt-0.5 h-5 w-5 shrink-0 rounded-full bg-neutral-200 dark:bg-neutral-700" />
      ) : (
        <PersonAvatar userId={person.userId} name={person.name} avatarUrl={person.avatarUrl} size={20} className="mt-0.5" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{label}</span>
        <span className="text-neutral-500">{detail}</span>
      </span>
    </li>
  )
}

const at = (iso: string) => (
  <time dateTime={iso} className="tabular-nums">
    {formatVersionTime(iso)}
  </time>
)

/** "더 보기"로 LIST_STEP 씩 여는 목록 — 서버가 준 것(최근 100명)까지만. */
function Expandable<T>({ items, render, testId }: { items: readonly T[]; render: (item: T) => ReactNode; testId: string }) {
  const [shown, setShown] = useState(LIST_STEP)
  return (
    <>
      <ul className="flex flex-col gap-2">{items.slice(0, shown).map(render)}</ul>
      {items.length > shown && (
        <button
          type="button"
          data-testid={`${testId}-more`}
          onClick={() => setShown((n) => n + LIST_STEP)}
          className="self-start rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          더 보기 ({items.length - shown})
        </button>
      )}
    </>
  )
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">{children}</h3>
}

function People({ data }: { data: Analytics }) {
  const viewed = peopleViewed(data)
  const anonymous = anonymousLine(data.anonymous)
  return (
    <div data-testid="page-analytics-people" className="flex flex-col gap-3">
      <section className="flex flex-col gap-2">
        <Heading>만든 사람 · 마지막 편집</Heading>
        <ul className="flex flex-col gap-2">
          <PersonRow
            testId="page-analytics-created"
            person={data.created.by}
            label={personLabel(data.created.by, data.created.viaApi)}
            detail={<>만듦 · {at(data.created.at)}</>}
          />
          <PersonRow
            testId="page-analytics-last-edited"
            person={data.lastEdited.by}
            label={personLabel(data.lastEdited.by, data.lastEdited.viaApi)}
            detail={<>마지막 편집 · {at(data.lastEdited.at)}</>}
          />
        </ul>
      </section>

      {data.editors.length > 0 && (
        <section className="flex flex-col gap-2">
          <Heading>고친 사람 · {data.editors.length}명</Heading>
          <Expandable
            testId="page-analytics-editors"
            items={data.editors}
            render={(editor) => (
              <PersonRow
                key={editor.userId}
                testId="page-analytics-editor"
                person={editor}
                label={personLabel(editor, editor.viaApi)}
                detail={<>마지막으로 고침 · {at(editor.lastEditedAt)}</>}
              />
            )}
          />
        </section>
      )}

      {data.enabled && (
        <section className="flex flex-col gap-2">
          <Heading>본 사람 · {viewed}명</Heading>
          {data.viewers.length === 0 && anonymous === null && <p className="text-xs text-neutral-500">이 기간에 본 사람이 없습니다.</p>}
          <Expandable
            testId="page-analytics-viewers"
            items={data.viewers}
            render={(viewer) => (
              <PersonRow
                key={viewer.userId}
                testId="page-analytics-viewer"
                person={viewer}
                label={personLabel(viewer)}
                detail={
                  <>
                    조회 {viewer.views}회 · {at(viewer.lastViewedAt)}
                  </>
                }
              />
            )}
          />
          {viewed > data.viewers.length && <p className="text-xs text-neutral-500">최근 {data.viewers.length}명까지 보입니다.</p>}
          {anonymous !== null && (
            <p data-testid="page-analytics-anonymous" className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-400">
              <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border border-dashed border-neutral-400" />
              {anonymous}
              <span className="text-neutral-500">— 공개 페이지의 방문(이름 없이 수로만)</span>
            </p>
          )}
        </section>
      )}
    </div>
  )
}
