/**
 * 페이지 분석 탭의 순수 부분 — 기간 · 날짜 글자 · 그래프의 모양 · 키 · 안내 (61번 트랙 조회 분석 VA-2 · F-17-02 · F-17-03 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑦ ⑩ [VA-2]
 *
 * 수는 전부 서버가 셌다(`analytics/page-view.ts` 의 `readPageAnalytics`) — 여기는 그 수를 글자와 막대로 옮길 뿐이다. 날은 서버가 보는
 * 사람의 시간대로 이미 정했으므로 다시 풀지 않는다('YYYY-MM-DD' 그대로 읽는다).
 */

import { withViaApi } from '../../../../lib/api/via-api.ts'
import { formatDay, type ChartPoint } from '../../../../lib/analytics/chart.ts'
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

// ── 그래프 ────────────────────────────────────────────────────────────
// 모양 · 날짜 글자 · 키는 워크스페이스 분석(VA-3)과 함께 쓰는 `analytics/chart.ts` 에 있다. 여기는 이 탭의 계열(막대 = 총 · 선 = 고유)과 글뿐이다.

/** 그래프에서 고른 날의 한 줄 — "날짜 · 조회 N · 고유 M"(마우스 · 키보드 · 화면 낭독기가 같은 글을 받는다). */
export function dayReadout(d: AnalyticsDay, today: string): string {
  return `${formatDay(d.day, today)} · 조회 ${d.total} · 고유 ${d.unique}`
}

/** 날마다의 수 → 그래프의 점(막대 = 총 조회 · 선 = 고유 조회). */
export function pageChartPoints(days: readonly AnalyticsDay[]): ChartPoint[] {
  return days.map((d) => ({ day: d.day, bar: d.total, line: d.unique }))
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
