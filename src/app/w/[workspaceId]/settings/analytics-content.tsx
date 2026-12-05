'use client'

/**
 * 워크스페이스 분석 — 콘텐츠 탭 (61번 트랙 조회 분석 VA-4 · F-17-02)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4] — 노션의 Settings → Analytics → Content: 페이지마다 조회 · 고유 조회자 · 마지막
 * 편집 · 이름으로 찾기 · 만든 때 / 만든 사람 / 팀스페이스 필터 · CSV. 소유자가 아닌 멤버는 이 탭만 · 볼 수 있는 페이지만.
 *
 *   · 거르기 · 정렬 · 쪽 나누기는 서버가 한다(권한이 필터보다 먼저 — 건수 · CSV 도 같은 조건). 화면은 조건을 고르고 받은 쪽을 잇는다.
 *   · 이름으로 찾기는 치는 동안 잠깐(250ms) 기다렸다 묻는다 · 만든 때는 날짜 둘(거꾸로 고르면 바꿔 묻는다) · 만든 사람은 표의 사람 칸과 같은
 *     고르개(`PeopleEditor` — 맨 위 "나" · 열 때만 받는다) · 팀스페이스는 내가 볼 수 있는 것.
 *   · 표 — 머리의 단추로 정렬(조회 · 고유 조회자 · 마지막 편집 · 만든 때 — 같은 칸을 다시 누르면 뒤집는다 · `aria-sort`). 조회가 0 인 페이지도
 *     선다(조회 오름차순이면 맨 앞 — 쓰이지 않는 페이지). 50개씩 "더 보기".
 *   · CSV — 지금 기간 · 필터 · 정렬 그대로(쪽은 보지 않는다).
 *   · 수집이 꺼졌으면 수 대신 안내(멤버 탭과 같은 말).
 *
 * 분석 패널과 함께 지연 로드된다(`panels-lazy.tsx` — 설정의 첫 JS 에 들지 않는다).
 */

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import dynamic from 'next/dynamic'

import type { ContentPage, ContentSortKey, WorkspaceContentAnalytics } from '@/lib/analytics/workspace-content'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import Link from '@/app/link'
import type { PeopleNames } from '../db/[databaseId]/cell-view'
import { PageIconView } from '../page-icon-view'
import {
  ariaSort,
  lastActiveLabel,
  MEMBER_DEFAULT_DAYS,
  MEMBER_RANGE_CHOICES,
  nextSort,
  PLAN_REQUIRED,
  WORKSPACE_ANALYTICS_OFF,
  type TableSort,
} from './analytics-messages'
import {
  activeContentFilters,
  appendContentPages,
  CONTENT_PAGE,
  CONTENT_SORT_KEYS_SHOWN,
  CONTENT_SORT_LABEL,
  CONTENT_ME,
  contentCountLabel,
  contentTitle,
  contentUrl,
  DEFAULT_CONTENT_SORT,
  emptyContentLabel,
  type ContentConditions,
} from './content-messages'

// 만든 사람 고르개 — 표의 사람 칸과 같은 부품(검색 창의 사람 필터와 같다). 열 때만 받는다(칩에 올리면 미리).
const PeopleEditor = dynamic(() => import('../db/[databaseId]/people-editor').then((m) => m.PeopleEditor))
const prefetchPeopleEditor = () => {
  void import('../db/[databaseId]/people-editor').catch(() => undefined)
}

const ERRORS: Readonly<Record<string, string>> = {
  forbidden: '콘텐츠 분석을 볼 수 없습니다.',
  plan_required: PLAN_REQUIRED,
  invalid_filter: '필터를 읽지 못했습니다. 다시 골라 주세요.',
}
const READ_FAILED = '분석을 읽지 못했습니다.'
/** 만든 사람 고르개의 "나" — 주소에 그대로 싣고 서버가 보는 사람으로 읽는다(검색의 사람 필터와 같다 · 화면은 내 id 를 모른다). */
const MY_PICK = CONTENT_ME
/** 이름으로 찾기 — 치는 동안 기다리는 시간. */
const TYPE_PAUSE_MS = 250

const SEGMENT_LABEL =
  'inline-flex h-7 cursor-pointer items-center rounded-md border border-neutral-200 px-2 text-xs text-neutral-700 ' +
  'peer-checked:border-neutral-800 peer-checked:bg-neutral-800 peer-checked:text-white ' +
  'peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-500 ' +
  'dark:border-neutral-700 dark:text-neutral-300 dark:peer-checked:border-neutral-200 dark:peer-checked:bg-neutral-200 dark:peer-checked:text-neutral-900'
const CELL = 'border-b border-neutral-100 py-1.5 pr-3 align-middle dark:border-neutral-800'
const HEAD = 'border-b border-neutral-200 py-1 pr-3 text-left font-normal text-neutral-500 dark:border-neutral-700 dark:text-neutral-400'
// 칸은 패널보다 넓어지지 않는다(`min-w-0` · 쓰는 곳마다 `max-w-…`) — 설정의 내용 칸은 폰 폭 · 큰 글자에서 100px 안팎까지 좁아진다(날짜
// 칸의 고유 폭이 그보다 넓어 화면 전체가 가로로 밀렸다)
const FIELD =
  'h-7 min-w-0 rounded-md border border-neutral-200 bg-transparent px-2 text-xs text-neutral-800 outline-none focus-visible:border-neutral-400 ' +
  'focus-visible:outline-2 focus-visible:outline-blue-500 dark:border-neutral-700 dark:text-neutral-200 dark:[color-scheme:dark]'
const CHIP =
  'inline-flex h-7 min-w-0 max-w-full items-center rounded-md border border-neutral-200 px-2 text-xs text-neutral-700 hover:bg-neutral-50 ' +
  'aria-pressed:border-neutral-800 aria-pressed:font-medium focus-visible:outline-2 focus-visible:outline-blue-500 ' +
  'dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:aria-pressed:border-neutral-200'

/** 수집이 꺼졌을 때 — 수 대신 안내와 일반 절의 링크(멤버 탭 · 콘텐츠 탭이 같다). */
export function AnalyticsOff({ workspaceId, testId }: { workspaceId: string; testId: string }) {
  return (
    <p role="status" data-testid={testId} className="rounded-md bg-neutral-100 px-2 py-1.5 text-xs text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300">
      {WORKSPACE_ANALYTICS_OFF}.{' '}
      <Link href={`/w/${workspaceId}/settings?s=workspace.general`} className="underline underline-offset-2">
        일반
      </Link>
      의 &quot;페이지 조회 분석&quot;을 켜면 쌓인 수가 다시 보입니다.
    </p>
  )
}

type Loaded = { readonly data: WorkspaceContentAnalytics; readonly tz: string } | { readonly error: string }

/** 한 쪽을 읽는다 — DB 가 모르는 시간대(드물다)면 UTC 로 한 번 더(날의 경계만 달라진다). */
async function readContent(workspaceId: string, conditions: Omit<ContentConditions, 'timeZone'>, timeZone: string, offset: number): Promise<Loaded> {
  let tz = timeZone
  let res = await fetch(contentUrl(workspaceId, { ...conditions, timeZone: tz }, { offset, limit: CONTENT_PAGE }))
  let body = (await res.json().catch(() => ({}))) as { analytics?: WorkspaceContentAnalytics; error?: string }
  if (res.status === 400 && body.error === 'invalid_range' && tz !== 'UTC') {
    tz = 'UTC'
    res = await fetch(contentUrl(workspaceId, { ...conditions, timeZone: tz }, { offset, limit: CONTENT_PAGE }))
    body = (await res.json().catch(() => ({}))) as typeof body
  }
  if (!res.ok || body.analytics === undefined) return { error: ERRORS[body.error ?? ''] ?? READ_FAILED }
  return { data: body.analytics, tz }
}

export function ContentTab({ id, workspaceId }: { id: string; workspaceId: string }) {
  const [days, setDays] = useState<number>(MEMBER_DEFAULT_DAYS)
  const [typed, setTyped] = useState('')
  const [query, setQuery] = useState('')
  const [createdFrom, setCreatedFrom] = useState('')
  const [createdTo, setCreatedTo] = useState('')
  const [createdBy, setCreatedBy] = useState<string | null>(null)
  const [teamspace, setTeamspace] = useState<string | null>(null)
  const [sort, setSort] = useState<TableSort<ContentSortKey>>(DEFAULT_CONTENT_SORT)
  const [names, setNames] = useState<PeopleNames>({})
  const [picker, setPicker] = useState(false)

  const [data, setData] = useState<WorkspaceContentAnalytics | null>(null)
  const [pages, setPages] = useState<ContentPage[]>([])
  const [zone, setZone] = useState('UTC')
  // 받은 답의 조건 — 지금 조건과 다르면 읽는 중이다(같은 값을 다시 골라도 "읽는 중" 에 멈추지 않는다)
  const [loadedKey, setLoadedKey] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // 늦게 온 옛 답은 버린다 — 조건을 바꿀 때마다 번호가 는다
  const generation = useRef(0)
  const zoneRef = useRef<string | null>(null)
  // 첫 요청의 시간대 — 보는 사람의 것(계정 설정 > 기기 · LR-2). 서버가 받아들인 이름은 `zoneRef` 가 쥔다
  const viewerZone = useViewerTimeZone()
  const chipRef = useRef<HTMLButtonElement>(null)

  // 이름으로 찾기 — 치기를 멈추면 묻는다
  useEffect(() => {
    const timer = setTimeout(() => setQuery(typed), TYPE_PAUSE_MS)
    return () => clearTimeout(timer)
  }, [typed])

  const conditions = useMemo(
    (): Omit<ContentConditions, 'timeZone'> => ({ days, query, createdFrom, createdTo, createdBy, teamspace, sort }),
    [days, query, createdFrom, createdTo, createdBy, teamspace, sort],
  )
  const key = useMemo(() => JSON.stringify(conditions), [conditions])

  useEffect(() => {
    const mine = ++generation.current
    const run = async () => {
      const got = await readContent(workspaceId, conditions, zoneRef.current ?? viewerZone, 0)
      if (mine !== generation.current) return
      if ('error' in got) setError(got.error)
      else {
        zoneRef.current = got.tz
        setError(null)
        setZone(got.tz)
        setData(got.data)
        setPages([...got.data.pages])
      }
      setLoadedKey(key)
    }
    run().catch(() => {
      if (mine !== generation.current) return
      setError(READ_FAILED)
      setLoadedKey(key)
    })
  }, [workspaceId, conditions, key, viewerZone])

  // 조건을 바꾸면 앞의 그림을 흐리게 둔 채 다시 읽는다(틀이 흔들리지 않게) — 치는 중(쉼을 기다린다)도 읽는 중이다
  const loading = loadedKey !== key
  const busy = loading || more || typed !== query

  const loadMore = async () => {
    const mine = generation.current
    setMore(true)
    try {
      const got = await readContent(workspaceId, conditions, zoneRef.current ?? 'UTC', pages.length)
      if (mine !== generation.current) return
      if ('error' in got) setError(got.error)
      else {
        setData(got.data)
        setPages((shown) => appendContentPages(shown, got.data.pages))
      }
    } catch {
      if (mine === generation.current) setError(READ_FAILED)
    } finally {
      setMore(false)
    }
  }

  const filters = activeContentFilters({ query: typed, createdFrom, createdTo, createdBy, teamspace })
  const clearFilters = () => {
    setTyped('')
    setQuery('')
    setCreatedFrom('')
    setCreatedTo('')
    setCreatedBy(null)
    setTeamspace(null)
  }
  const pickCreator = (value: string | null) => {
    setCreatedBy(value)
    setPicker(false)
    chipRef.current?.focus()
  }
  const creatorName = (value: string): string => (value === MY_PICK ? '나' : Object.hasOwn(names, value) ? names[value]! : '고른 사람')
  const onPickerKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') return
    e.preventDefault()
    e.stopPropagation()
    setPicker(false)
    chipRef.current?.focus()
  }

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
        <AnalyticsOff workspaceId={workspaceId} testId="workspace-content-off" />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="radiogroup" aria-label="기간" data-testid="workspace-content-range" className="flex flex-wrap gap-1">
              {MEMBER_RANGE_CHOICES.map((choice) => (
                <label key={choice.days}>
                  <input
                    type="radio"
                    name={`${id}-range`}
                    checked={days === choice.days}
                    onChange={() => setDays(choice.days)}
                    data-days={choice.days}
                    className="peer sr-only"
                  />
                  <span className={SEGMENT_LABEL}>{choice.label}</span>
                </label>
              ))}
            </div>
            <a
              href={contentUrl(workspaceId, { ...conditions, timeZone: zone }, 'csv')}
              download
              data-testid="workspace-content-csv"
              className="inline-flex h-7 items-center rounded-md border border-neutral-300 px-2 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
            >
              CSV 내려받기
            </a>
          </div>

          <div role="group" aria-label="필터" data-testid="workspace-content-filters" className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
            <input
              type="search"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="페이지 이름으로 찾기"
              aria-label="페이지 이름으로 찾기"
              data-testid="workspace-content-search"
              autoComplete="off"
              className={`${FIELD} w-48 max-w-full`}
            />
            <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-1 text-neutral-600 dark:text-neutral-400">
              만든 때
              <input
                type="date"
                value={createdFrom}
                max={createdTo || undefined}
                onChange={(e) => setCreatedFrom(e.target.value)}
                aria-label="만든 때 — 이날부터"
                data-testid="workspace-content-created-from"
                className={`${FIELD} max-w-full`}
              />
              <span aria-hidden>~</span>
              <input
                type="date"
                value={createdTo}
                min={createdFrom || undefined}
                onChange={(e) => setCreatedTo(e.target.value)}
                aria-label="만든 때 — 이날까지"
                data-testid="workspace-content-created-to"
                className={`${FIELD} max-w-full`}
              />
            </span>
            <button
              ref={chipRef}
              type="button"
              aria-pressed={createdBy !== null}
              aria-expanded={picker}
              data-testid="workspace-content-creator"
              onPointerEnter={prefetchPeopleEditor}
              onFocus={prefetchPeopleEditor}
              onClick={() => setPicker((open) => !open)}
              className={CHIP}
            >
              <span className="truncate">
                만든 사람{createdBy !== null && `: ${creatorName(createdBy)}`} ▾
              </span>
            </button>
            {data.teamspaces.length > 0 && (
              <select
                aria-label="팀스페이스"
                data-testid="workspace-content-teamspace"
                value={teamspace ?? ''}
                onChange={(e) => setTeamspace(e.target.value === '' ? null : e.target.value)}
                className={`${FIELD} max-w-[min(12rem,100%)]`}
              >
                <option value="">팀스페이스 — 전체</option>
                {data.teamspaces.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
            {filters > 0 && (
              <button
                type="button"
                data-testid="workspace-content-clear"
                onClick={clearFilters}
                className="rounded px-1 text-neutral-500 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-blue-500 dark:text-neutral-400"
              >
                필터 풀기
              </button>
            )}
          </div>
          {/* 만든 사람 고르개 — 칩 줄 아래 제자리에 · Esc 나 바깥으로 포커스가 나가면 닫힌다 */}
          {picker && (
            <div
              data-testid="workspace-content-person"
              onKeyDown={onPickerKey}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPicker(false)
              }}
              className="max-w-sm"
            >
              <PeopleEditor
                inline
                workspaceId={workspaceId}
                current={createdBy === null || createdBy === MY_PICK ? [] : [createdBy]}
                names={names}
                leading={
                  <button
                    type="button"
                    data-testid="workspace-content-person-me"
                    data-picked={createdBy === MY_PICK || undefined}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => pickCreator(createdBy === MY_PICK ? null : MY_PICK)}
                    className="mb-1 flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
                  >
                    <span className="w-3 text-xs text-blue-600" aria-hidden>
                      {createdBy === MY_PICK ? '✓' : ''}
                    </span>
                    <span className="flex-1">나</span>
                  </button>
                }
                onChange={(ids, known) => {
                  setNames((n) => ({ ...n, ...known }))
                  // 한 사람 — 새로 든 사람이 값이다. 고른 사람을 다시 고르면 푼다
                  pickCreator(ids.find((pid) => pid !== createdBy) ?? null)
                }}
              />
            </div>
          )}

          <div aria-busy={busy} className={`flex min-w-0 flex-col gap-2 ${busy && !more ? 'opacity-60' : ''}`}>
            <p data-testid="workspace-content-count" className="text-xs font-semibold text-neutral-600 dark:text-neutral-400">
              {contentCountLabel(data.total, pages.length)}
            </p>
            {pages.length === 0 ? (
              <p data-testid="workspace-content-empty" className="text-xs text-neutral-500">
                {emptyContentLabel(filters)}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table data-testid="workspace-content-table" className="w-full min-w-[38rem] border-collapse text-xs">
                  <thead>
                    <tr>
                      <th scope="col" className={HEAD}>
                        페이지
                      </th>
                      {CONTENT_SORT_KEYS_SHOWN.map((sortKey) => (
                        <SortHead key={sortKey} sortKey={sortKey} sort={sort} onSort={(k) => setSort(nextSort(sort, k))} />
                      ))}
                      <th scope="col" className={HEAD}>
                        팀스페이스
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {pages.map((p) => (
                      <ContentRow key={p.pageId} workspaceId={workspaceId} page={p} />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pages.length < data.total && (
              <button
                type="button"
                data-testid="workspace-content-more"
                disabled={more || loading}
                onClick={() => void loadMore()}
                className="self-start rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-50 disabled:opacity-60 dark:border-neutral-700 dark:hover:bg-neutral-800"
              >
                더 보기 ({data.total - pages.length})
              </button>
            )}
          </div>
        </>
      )}
    </>
  )
}

function SortHead({ sortKey, sort, onSort }: { sortKey: ContentSortKey; sort: TableSort<ContentSortKey>; onSort: (key: ContentSortKey) => void }) {
  const state = ariaSort(sort, sortKey)
  return (
    <th scope="col" aria-sort={state} className={`${HEAD} whitespace-nowrap`}>
      <button
        type="button"
        data-testid="workspace-content-sort"
        data-key={sortKey}
        onClick={() => onSort(sortKey)}
        className={`inline-flex items-center gap-0.5 rounded hover:text-neutral-800 focus-visible:outline-2 focus-visible:outline-blue-500 dark:hover:text-neutral-200 ${
          state === 'none' ? '' : 'font-medium text-neutral-800 dark:text-neutral-200'
        }`}
      >
        {CONTENT_SORT_LABEL[sortKey]}
        <span aria-hidden className="w-3 text-center">
          {state === 'descending' ? '↓' : state === 'ascending' ? '↑' : ''}
        </span>
      </button>
    </th>
  )
}

function ContentRow({ workspaceId, page: p }: { workspaceId: string; page: ContentPage }) {
  return (
    <tr data-testid="workspace-content-row" data-page-id={p.pageId}>
      <td className={`${CELL} max-w-[16rem]`}>
        <span className="flex min-w-0 items-center gap-1.5">
          <Link href={`/w/${workspaceId}/${p.pageId}`} className="flex min-w-0 items-center gap-1.5 rounded hover:underline focus-visible:outline-2 focus-visible:outline-blue-500">
            <PageIconView icon={p.icon} fallback />
            <span className="truncate font-medium">{contentTitle(p.title)}</span>
          </Link>
          {p.row && (
            <span title="데이터베이스의 행 — 기간 안에 조회 · 편집이 있을 때만 섭니다" className="shrink-0 rounded bg-neutral-100 px-1 text-[10px] text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">
              행
            </span>
          )}
        </span>
      </td>
      <td data-col="views" className={`${CELL} tabular-nums`}>
        {p.views}
      </td>
      <td data-col="viewers" className={`${CELL} tabular-nums`}>
        {p.viewers}
      </td>
      <td data-col="lastEdited" className={`${CELL} whitespace-nowrap`}>
        <Stamp at={p.lastEdited.at} by={p.lastEdited.by?.name ?? null} />
      </td>
      <td data-col="created" className={`${CELL} whitespace-nowrap`}>
        <Stamp at={p.created.at} by={p.created.by?.name ?? null} />
      </td>
      <td data-col="teamspace" className={`${CELL} max-w-[10rem] truncate text-neutral-600 dark:text-neutral-400`}>
        {p.teamspace?.name ?? '—'}
      </td>
    </tr>
  )
}

/** 시각 · 사람 — 두 줄(마지막 편집 · 만든 때). */
function Stamp({ at, by }: { at: string; by: string | null }) {
  return (
    <span className="flex flex-col">
      <time dateTime={at} className="text-neutral-700 dark:text-neutral-300">
        {lastActiveLabel(at)}
      </time>
      {by !== null && <span className="max-w-[9rem] truncate text-[11px] text-neutral-500">{by || '이름 없음'}</span>}
    </span>
  )
}
