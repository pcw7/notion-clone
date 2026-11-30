/**
 * 워크스페이스 분석 · 멤버 탭의 순수 부분 — 기간 · 정렬 · 가장 활발한 편집자 · 글 (61번 트랙 조회 분석 VA-3 · F-17-02 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] ④ ⑤
 *
 * 수는 전부 서버가 셌다(`analytics/workspace-analytics.ts`) — 여기는 그 수를 고르고 늘어놓고 글로 옮길 뿐이다. 화면(클라이언트)이 받으므로
 * 서버 모듈의 값을 가져오지 않는다(타입만 — 기본 기간이 서버와 같다는 것은 시험이 묶는다).
 */

import { formatDay } from '../../../../lib/analytics/chart.ts'
import { formatVersionTime } from '../../../../lib/history/format.ts'
import type { ActiveDay, MemberActivity } from '@/lib/analytics/workspace-analytics'

// ── 기간 ──────────────────────────────────────────────────────────────

/** 기간 고르기 — 30 · 90일 · 1년(노션의 멤버 그래프는 지난 90일 · 보존은 365일). 서버는 1 ~ 365일을 받는다. */
export const MEMBER_RANGE_CHOICES = [
  { days: 30, label: '30일' },
  { days: 90, label: '90일' },
  { days: 365, label: '1년' },
] as const
/** 처음 기간 — 서버의 기본(`WORKSPACE_ANALYTICS_DEFAULT_DAYS`)과 같은 90일. */
export const MEMBER_DEFAULT_DAYS = 90

export function rangeLabel(days: number): string {
  return MEMBER_RANGE_CHOICES.find((c) => c.days === days)?.label ?? `${days}일`
}

// ── 정렬 ──────────────────────────────────────────────────────────────

/** 표의 정렬 하나 — 멤버 탭 · 콘텐츠 탭([VA-4])이 같은 규칙을 쓴다. */
export type TableSort<K extends string> = { readonly key: K; readonly dir: 'desc' | 'asc' }

export type MemberSortKey = 'views' | 'edits' | 'lastActive'
export type MemberSort = TableSort<MemberSortKey>
/** 처음 정렬 — 서버가 준 차례(페이지 조회가 많은 차례)와 같다. CSV 도 이 차례다. */
export const DEFAULT_MEMBER_SORT: MemberSort = { key: 'views', dir: 'desc' }

export const SORT_LABEL: Readonly<Record<MemberSortKey, string>> = { views: '페이지 조회', edits: '페이지 편집', lastActive: '마지막 활동' }

/** 머리를 누르면 — 같은 칸이면 방향을 뒤집고 · 다른 칸이면 많은(최근) 것부터. */
export function nextSort<K extends string>(current: TableSort<K>, key: K): TableSort<K> {
  if (current.key === key) return { key, dir: current.dir === 'desc' ? 'asc' : 'desc' }
  return { key, dir: 'desc' }
}

/** 표의 `aria-sort` — 고른 칸만 방향이 있다. */
export function ariaSort<K extends string>(sort: TableSort<K>, key: K): 'ascending' | 'descending' | 'none' {
  if (sort.key !== key) return 'none'
  return sort.dir === 'desc' ? 'descending' : 'ascending'
}

/**
 * 멤버를 그 칸으로 늘어놓는다. 같으면 서버가 준 차례(조회 → 편집 → 마지막 활동 → 이름)를 지킨다 — 그래서 처음 정렬은 서버의 차례 ·
 * CSV 와 같다. 마지막 활동이 없는 사람(활동이 없다)은 방향과 상관없이 맨 뒤.
 */
export function sortMembers(members: readonly MemberActivity[], sort: MemberSort): MemberActivity[] {
  const value = (m: MemberActivity): number | null =>
    sort.key === 'views' ? m.views : sort.key === 'edits' ? m.edits : m.lastActiveAt === null ? null : Date.parse(m.lastActiveAt)
  const sign = sort.dir === 'desc' ? -1 : 1
  return members
    .map((member, index) => ({ member, index, v: value(member) }))
    .sort((a, b) => {
      if (a.v !== b.v) {
        if (a.v === null) return 1
        if (b.v === null) return -1
        return sign * (a.v - b.v)
      }
      return a.index - b.index
    })
    .map((x) => x.member)
}

// ── 가장 활발한 편집자 ────────────────────────────────────────────────

export const TOP_EDITORS = 5

/** 기간 안에 편집이 많은 차례로 다섯(노션의 "Most active editors") — 편집이 없는 사람은 빠진다. 같으면 서버의 차례. */
export function topEditors(members: readonly MemberActivity[], n: number = TOP_EDITORS): MemberActivity[] {
  return sortMembers(
    members.filter((m) => m.edits > 0),
    { key: 'edits', dir: 'desc' },
  ).slice(0, n)
}

// ── 글 ────────────────────────────────────────────────────────────────

/** 그래프에서 고른 날의 한 줄 — "날짜 · 활동한 멤버 N명". */
export function activeReadout(day: ActiveDay, today: string): string {
  return `${formatDay(day.day, today)} · 활동한 멤버 ${day.active}명`
}

/** 마지막 활동 — 없으면 "—"(남은 기록에 활동이 없다). */
export function lastActiveLabel(iso: string | null, now: Date = new Date(), timeZone?: string): string {
  return iso === null ? '—' : formatVersionTime(iso, now, timeZone)
}

export const VIEW_HISTORY_OFF_LABEL = '조회 기록을 끈 멤버'
export const WORKSPACE_ANALYTICS_OFF = '이 워크스페이스는 조회 분석을 끄고 있습니다'
export const PLAN_REQUIRED = '워크스페이스 분석은 엔터프라이즈 요금제에서 볼 수 있습니다.'

/** 읽기 · CSV 의 주소 — 기간 · 보는 사람의 시간대. */
export function membersUrl(workspaceId: string, days: number, timeZone: string, csv = false): string {
  return tabUrl(workspaceId, 'members', days, timeZone, csv)
}

/** 탭마다의 읽기 · CSV 주소([VA-5] — 멤버 · 검색 · AI 가 같은 모양 · 콘텐츠 탭은 조건이 더 있어 `contentUrl`). */
export function tabUrl(workspaceId: string, tab: 'members' | 'search' | 'ai', days: number, timeZone: string, csv = false): string {
  return `/api/workspaces/${workspaceId}/analytics/${tab}${csv ? '/csv' : ''}?days=${days}&tz=${encodeURIComponent(timeZone)}`
}

// ── 검색 · AI 탭([VA-5]) ──────────────────────────────────────────────

/** 검색 탭의 기준 — 노션의 *"more than 1 user and more than once"* 를 우리 말로(읽기의 HAVING 과 같은 뜻). */
export const SEARCH_THRESHOLD_NOTE =
  '개인정보를 지키려고 두 사람 이상이 각자 두 번 이상 찾은 검색어만 보입니다. 누가 찾았는지는 기록하지 않습니다.'

/** 클릭률 — "33%". */
export const percentLabel = (n: number): string => `${n}%`

/** 그래프에서 고른 날의 한 줄 — "날짜 · AI 를 쓴 멤버 N명 · 작업 M회". */
export function aiReadout(day: { readonly day: string; readonly active: number; readonly actions: number }, today: string): string {
  return `${formatDay(day.day, today)} · AI 를 쓴 멤버 ${day.active}명 · 작업 ${day.actions}회`
}
