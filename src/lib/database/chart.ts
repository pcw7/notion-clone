/**
 * 차트 레이아웃 — 종류 · 값 표시 · 누적 (38번 트랙 CH-1 · F-04-08 · DB 를 모르는 모듈)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강 CH-1] ③ · 04-database-views.md F-04-08
 *
 * X축은 `view.group_by`, Y값은 `group_by.calculation`(없으면 개수)이다 — 차트만의 설정은 `view.configuration.chart` 한 키에 둔다
 * (갤러리와 같은 규칙: 다른 뷰 종류의 키와 섞이지 않게 · JSON 전체 교체 금지). 그 안은 **여덟 키 모두** 늘 쓴다(앞의 세 키는 필수 · 꾸밈 다섯은 아래).
 * 모양은 CHECK(`ck_view_chart_layout` · 0127 → 0131 → 0197)이 막는다.
 *
 *   kind         'column' 세로 막대 · 'bar' 가로 막대 · 'line' 선 · 'donut' 도넛 · 'number' 값 하나(CH-4 · 뷰의 모든 행의 계산)
 *   data_labels  막대 · 점 · 조각에 값을 적는다
 *   cumulative   앞 그룹까지의 값을 더해 간다(Y 가 개수/합이고 X 오름차순일 때만 그린다 — 그 밖에는 저장값만 둔다)
 *
 * 꾸밈 다섯 키(CH-7 · 0197 · 정본 [보강 CH-7]) — **선택**이다. 키가 없으면 아래 기본값으로 읽어 지금 저장된 뷰의 모양이 바뀌지 않는다.
 * 쓰기는 여덟 키 모두 쓴다(한 번 고치면 그 뒤로는 늘 여덟 키).
 *
 *   color        'auto'(기본 — 옵션 색 · 한 색) 또는 단색 하나(옵션 색 이름 · `default` 제외). 세로 · 가로 막대와 선의 마크 색 — 도넛(차례로 도는 색) ·
 *                쌓기(하위 그룹 색)에서는 읽지 않는다(`auto` 와 같다)
 *   x_axis_name  X축(= 그룹 기준) 이름 — 글(앞뒤 공백 정리 · 60자 이하) 또는 null. 빈 글은 null 이다. 도넛 · 숫자에는 축이 없어 저장만 한다
 *   y_axis_name  Y값 축 이름 — 같은 규칙
 *   legend       범례를 그린다(기본 true — 지금 범례를 그리는 도넛 · 쌓은 막대가 그대로). 쌓지 않은 막대 · 선에는 그릴 범례가 없다
 *   grid_lines   눈금선(기본 true — 지금 그대로). 0 의 기준선은 늘 그린다. 도넛 · 숫자에는 눈금이 없다
 */

import type { ValidationIssue } from '../contracts/rich-text.ts'
import { OPTION_COLORS, type OptionColor } from './property-types.ts'

export const CHART_KINDS = ['column', 'bar', 'line', 'donut', 'number'] as const
export type ChartKind = (typeof CHART_KINDS)[number]

/** `auto` + 옵션 색 이름에서 `default`(회색과 구분되지 않는다)만 뺀 것. */
export const CHART_COLORS = ['auto', ...OPTION_COLORS.filter((c) => c !== 'default')] as readonly ('auto' | Exclude<OptionColor, 'default'>)[]
export type ChartColor = (typeof CHART_COLORS)[number]

export const CHART_COLOR_LABEL: Readonly<Record<ChartColor, string>> = {
  auto: '자동',
  gray: '회색',
  brown: '갈색',
  orange: '주황',
  yellow: '노랑',
  green: '초록',
  blue: '파랑',
  purple: '보라',
  pink: '분홍',
  red: '빨강',
}

export const CHART_AXIS_NAME_MAX = 60

export type ChartLayout = {
  readonly kind: ChartKind
  readonly data_labels: boolean
  readonly cumulative: boolean
  readonly color: ChartColor
  readonly x_axis_name: string | null
  readonly y_axis_name: string | null
  readonly legend: boolean
  readonly grid_lines: boolean
}

/** 꾸밈만 — 그리는 쪽(앱 · 공개)이 받는 모양. */
export type ChartLook = Pick<ChartLayout, 'color' | 'x_axis_name' | 'y_axis_name' | 'legend' | 'grid_lines'>

export const DEFAULT_CHART_LAYOUT: ChartLayout = {
  kind: 'column',
  data_labels: false,
  cumulative: false,
  color: 'auto',
  x_axis_name: null,
  y_axis_name: null,
  legend: true,
  grid_lines: true,
}

const isKind = (v: unknown): v is ChartKind => typeof v === 'string' && (CHART_KINDS as readonly string[]).includes(v)
export const isChartColor = (v: unknown): v is ChartColor => typeof v === 'string' && (CHART_COLORS as readonly string[]).includes(v)

/** 공백(줄바꿈 포함)을 한 칸으로 접고 앞뒤를 정리한다 — 빈 글은 null. 상한은 보지 않는다(`validateChartPatch` 가 거부한다). */
export function normalizeAxisName(raw: string | null): string | null {
  if (raw === null) return null
  const s = raw.replace(/\s+/g, ' ').trim()
  return s === '' ? null : s
}

/** 읽기는 너그럽다 — 글이 아니거나 60자를 넘으면 null. */
function readAxisName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = normalizeAxisName(v)
  return s !== null && [...s].length <= CHART_AXIS_NAME_MAX ? s : null
}

/** 저장된 `configuration` 에서 차트 레이아웃을 읽는다 — 없거나 모르는 값이면 기본값(읽기 경로는 너그럽다). */
export function readChartLayout(configuration: unknown): ChartLayout {
  const c = (configuration as { chart?: unknown } | null | undefined)?.chart as Record<string, unknown> | undefined
  if (typeof c !== 'object' || c === null) return DEFAULT_CHART_LAYOUT
  return {
    kind: isKind(c.kind) ? c.kind : DEFAULT_CHART_LAYOUT.kind,
    data_labels: typeof c.data_labels === 'boolean' ? c.data_labels : DEFAULT_CHART_LAYOUT.data_labels,
    cumulative: typeof c.cumulative === 'boolean' ? c.cumulative : DEFAULT_CHART_LAYOUT.cumulative,
    color: isChartColor(c.color) ? c.color : DEFAULT_CHART_LAYOUT.color,
    x_axis_name: readAxisName(c.x_axis_name),
    y_axis_name: readAxisName(c.y_axis_name),
    legend: typeof c.legend === 'boolean' ? c.legend : DEFAULT_CHART_LAYOUT.legend,
    grid_lines: typeof c.grid_lines === 'boolean' ? c.grid_lines : DEFAULT_CHART_LAYOUT.grid_lines,
  }
}

/** 바꾸려는 키만 보낸다(부분) — 모르는 키 · 모르는 값은 거부한다. 빈 객체도 거부한다(바꿀 것이 없다). */
export function validateChartPatch(raw: unknown): ValidationIssue[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [{ path: 'chart', message: '객체여야 합니다' }]
  const c = raw as Record<string, unknown>
  const keys = Object.keys(c)
  if (keys.length === 0) return [{ path: 'chart', message: '바꿀 것이 없습니다' }]
  const issues: ValidationIssue[] = []
  for (const key of keys) {
    if (key === 'kind') {
      if (!isKind(c.kind)) issues.push({ path: 'chart.kind', message: `${CHART_KINDS.join(' · ')} 중 하나여야 합니다` })
    } else if (key === 'data_labels') {
      if (typeof c.data_labels !== 'boolean') issues.push({ path: 'chart.data_labels', message: 'true 또는 false 여야 합니다' })
    } else if (key === 'cumulative') {
      if (typeof c.cumulative !== 'boolean') issues.push({ path: 'chart.cumulative', message: 'true 또는 false 여야 합니다' })
    } else if (key === 'color') {
      if (!isChartColor(c.color)) issues.push({ path: 'chart.color', message: `${CHART_COLORS.join(' · ')} 중 하나여야 합니다` })
    } else if (key === 'x_axis_name' || key === 'y_axis_name') {
      const v = c[key]
      if (v !== null && typeof v !== 'string') issues.push({ path: `chart.${key}`, message: '글 또는 null 이어야 합니다' })
      else if (typeof v === 'string' && [...(normalizeAxisName(v) ?? '')].length > CHART_AXIS_NAME_MAX) {
        issues.push({ path: `chart.${key}`, message: `${CHART_AXIS_NAME_MAX}자 이하여야 합니다` })
      }
    } else if (key === 'legend' || key === 'grid_lines') {
      if (typeof c[key] !== 'boolean') issues.push({ path: `chart.${key}`, message: 'true 또는 false 여야 합니다' })
    } else {
      issues.push({ path: `chart.${key}`, message: '모르는 키입니다' })
    }
  }
  return issues
}

/** 지금 레이아웃 위에 바꾸려는 키만 얹는다. `validateChartPatch` 를 지난 값만 — 축 이름은 여기서 정리한다(빈 글 → null). */
export function mergeChartLayout(current: ChartLayout, patch: Partial<ChartLayout>): ChartLayout {
  const axis = (key: 'x_axis_name' | 'y_axis_name') => (patch[key] === undefined ? current[key] : normalizeAxisName(patch[key]))
  return {
    kind: patch.kind ?? current.kind,
    data_labels: patch.data_labels ?? current.data_labels,
    cumulative: patch.cumulative ?? current.cumulative,
    color: patch.color ?? current.color,
    x_axis_name: axis('x_axis_name'),
    y_axis_name: axis('y_axis_name'),
    legend: patch.legend ?? current.legend,
    grid_lines: patch.grid_lines ?? current.grid_lines,
  }
}
