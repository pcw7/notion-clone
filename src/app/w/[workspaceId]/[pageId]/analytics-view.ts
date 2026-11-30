/**
 * 페이지 분석 탭의 순수 부분 — 기간 · 날짜 글자 · 그래프의 모양 · 키 · 안내 (61번 트랙 조회 분석 VA-2 · F-17-02 · F-17-03 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑦ ⑩ [VA-2]
 *
 * 수는 전부 서버가 셌다(`analytics/page-view.ts` 의 `readPageAnalytics`) — 여기는 그 수를 글자와 막대로 옮길 뿐이다. 날은 서버가 보는
 * 사람의 시간대로 이미 정했으므로 다시 풀지 않는다('YYYY-MM-DD' 그대로 읽는다).
 */

import { withViaApi } from '../../../../lib/api/via-api.ts'
import type { AnalyticsDay, AnalyticsPerson, ViewGateLayer } from '@/lib/analytics/page-view'

// ── 기간 ──────────────────────────────────────────────────────────────

/** 기간 고르기 — 화면이 주는 넷(서버는 1 ~ 365일을 받는다). 노션의 도움말은 기간 선택지를 적지 않는다 — 정본 ⑦ [VA-2]. */
export const RANGE_CHOICES = [
  { days: 7, label: '7일' },
  { days: 30, label: '30일' },
  { days: 90, label: '90일' },
  { days: 365, label: '1년' },
] as const
/** 처음 고른 기간 — 서버의 기본(`ANALYTICS_DEFAULT_DAYS`)과 같은 30일(API 로 부르는 쪽과 화면이 같은 수를 본다). */
export const DEFAULT_RANGE_DAYS = 30

// ── 날짜 글자 ─────────────────────────────────────────────────────────

/** 'YYYY-MM-DD' → "오늘" · "11월 30일" · 해가 다르면 "2025년 11월 30일". `today` 는 서버가 준 기간의 끝(보는 사람의 오늘). */
export function formatDay(day: string, today: string): string {
  if (day === today) return '오늘'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (m === null) return day
  const md = `${Number(m[2])}월 ${Number(m[3])}일`
  return m[1] === today.slice(0, 4) ? md : `${m[1]}년 ${md}`
}

/** 그래프에서 고른 날의 한 줄 — "날짜 · 조회 N · 고유 M"(마우스 · 키보드 · 화면 낭독기가 같은 글을 받는다). */
export function dayReadout(d: AnalyticsDay, today: string): string {
  return `${formatDay(d.day, today)} · 조회 ${d.total} · 고유 ${d.unique}`
}

// ── 그래프의 모양 ─────────────────────────────────────────────────────

/** 그래프의 좌표계(viewBox) — 패널의 내용 폭(320 - 여백 32)에 맞췄다. 좁은 화면에서는 같은 비율로 줄어든다. */
export const CHART_WIDTH = 288
export const CHART_HEIGHT = 88
const CHART_TOP = 4
/** 막대의 최대 굵기 · 막대 사이의 바탕 틈. */
const BAR_MAX = 24
const BAR_GAP = 2

/** 축의 위 끝 — 1 · 2 · 5 × 10ⁿ 으로 올린다(가장 큰 날이 맨 위에 붙지 않게 · 0 이면 1). */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(max))
  for (const step of [1, 2, 5]) if (step * p >= max) return step * p
  return 10 * p
}

const fix = (v: number): string => String(Math.round(v * 100) / 100)

/** 위 끝만 둥근(4px) 막대 — 바닥은 각지다. 좁거나 낮으면 반지름을 줄인다. */
export function barPath(x: number, base: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height)
  const top = base - height
  return (
    `M${fix(x)} ${fix(base)}V${fix(top + r)}Q${fix(x)} ${fix(top)} ${fix(x + r)} ${fix(top)}` +
    `H${fix(x + width - r)}Q${fix(x + width)} ${fix(top)} ${fix(x + width)} ${fix(top + r)}V${fix(base)}Z`
  )
}

export type ChartBar = {
  readonly day: string
  /** 그날의 칸의 가운데(고유 선의 점 · 가리킨 날의 띠). */
  readonly cx: number
  /** 총 조회의 막대 — 0 인 날은 null(그리지 않는다). */
  readonly path: string | null
  /** 고유 조회의 높이(선의 점). */
  readonly uniqueY: number
}
export type ChartShape = {
  /** 축의 위 끝(이 수가 맨 위다). */
  readonly max: number
  /** 한 날의 칸 폭. */
  readonly slot: number
  readonly bars: readonly ChartBar[]
  /** 고유 조회의 선 — `points` 속성 그대로. */
  readonly uniqueLine: string
}

/**
 * 날마다의 막대(총 조회)와 선(고유 조회). 칸이 넉넉하면 막대는 칸 - 2px(최대 24px), 좁으면(90일 · 1년) 칸의 3/4. 조회가 있는 날은
 * 아무리 작아도 1.5px 는 선다(0 과 1 이 같아 보이지 않게).
 */
export function chartShape(days: readonly AnalyticsDay[]): ChartShape {
  const n = Math.max(1, days.length)
  const slot = CHART_WIDTH / n
  const width = slot >= 6 ? Math.min(BAR_MAX, slot - BAR_GAP) : Math.max(0.5, slot * 0.75)
  const max = niceMax(Math.max(0, ...days.map((d) => d.total)))
  const plot = CHART_HEIGHT - CHART_TOP
  const yOf = (v: number) => CHART_HEIGHT - (v / max) * plot
  const bars = days.map((d, i): ChartBar => {
    const height = d.total > 0 ? Math.max(1.5, (d.total / max) * plot) : 0
    const x = i * slot + (slot - width) / 2
    return { day: d.day, cx: i * slot + slot / 2, path: height > 0 ? barPath(x, CHART_HEIGHT, width, height) : null, uniqueY: yOf(d.unique) }
  })
  return { max, slot, bars, uniqueLine: bars.map((b) => `${fix(b.cx)},${fix(b.uniqueY)}`).join(' ') }
}

/** 가리킨 자리(그래프 폭에 대한 0 ~ 1)의 날 — 칸 안 어디를 가리켜도 그날이다(과녁이 막대보다 크다). */
export function dayIndexAt(fraction: number, count: number): number {
  if (count <= 0) return 0
  return Math.min(count - 1, Math.max(0, Math.floor(fraction * count)))
}

/** 그래프에 포커스가 있을 때의 키 — 화살표는 하루 · Page Up/Down 은 일주일 · Home/End 는 처음 · 오늘. 그 밖의 키는 null. */
export function nextDayIndex(key: string, current: number, count: number): number | null {
  const last = Math.max(0, count - 1)
  const clamp = (i: number) => Math.min(last, Math.max(0, i))
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clamp(current - 1)
    case 'ArrowRight':
    case 'ArrowUp':
      return clamp(current + 1)
    case 'PageDown':
      return clamp(current - 7)
    case 'PageUp':
      return clamp(current + 7)
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}

// ── 안내 ──────────────────────────────────────────────────────────────

export const WORKSPACE_OFF_NOTICE = '이 워크스페이스는 조회 분석을 끄고 있습니다'
export const NO_VIEWS_NOTICE = '아직 조회가 없습니다'

/**
 * 내 조회가 지금 남지 않는 까닭 — 막는 첫 층(정본 ⑤ 의 `blockedBy`)을 말한다. 남으면 null. 워크스페이스 층은 분석 탭이 따로 크게 말하므로
 * `includeWorkspace` 가 거짓이면 뺀다.
 */
export function myHistoryNotice(blockedBy: ViewGateLayer | null, includeWorkspace = true): string | null {
  switch (blockedBy) {
    case null:
      return null
    case 'organization':
      return '조직 설정이 조회 기록을 끄고 있어 내가 본 것은 남지 않습니다.'
    case 'workspace':
      return includeWorkspace ? `${WORKSPACE_OFF_NOTICE} — 지금은 누구의 조회도 남지 않습니다.` : null
    case 'account':
      return '계정 설정에서 내 조회 기록을 끄셨습니다 — 내가 본 것은 어느 페이지에도 남지 않습니다.'
    case 'page':
      return '이 페이지에서 내 조회 기록을 끄셨습니다 — 내가 본 것은 이 페이지의 수에 들지 않습니다.'
  }
}

// ── 사람 ──────────────────────────────────────────────────────────────

/** 목록을 처음에 몇 줄 보이고 "더 보기"마다 몇 줄 더 여나. */
export const LIST_STEP = 10

/** 사람 한 줄의 이름 — 없으면 "시스템"(행위자가 없다) · 이름이 비면 "이름 없음" · 개인 토큰이면 "(API 로)"(AC-4). */
export function personLabel(by: AnalyticsPerson | null, viaApi = false): string {
  return by === null ? '시스템' : withViaApi(by.name || '이름 없음', viaApi)
}

/** 본 사람의 수 — 기간의 고유에서 익명 방문자를 뺀 것(목록은 최근 100명까지라 이 수가 더 클 수 있다). */
export function peopleViewed(a: { readonly unique: number; readonly anonymous: number }): number {
  return Math.max(0, a.unique - a.anonymous)
}

/** 익명 방문자는 수로만 — 한 명씩 세우지 않는다(정본 ⑧ · 노션도 이름이 없다). 0 이면 줄이 없다. */
export function anonymousLine(count: number): string | null {
  return count > 0 ? `익명 방문자 ${count}명` : null
}
