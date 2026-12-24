/**
 * 열 집계(Calculations) — 함수 목록 · 타입별 허용 · 결과 만들기 (DB 심화 2d-1조각 · F-04-16 · DB 를 모르는 모듈)
 *
 * 정본: 00-canonical-data-model.md §3.6 `view_property.calculation` · [보강] 열 집계
 *       04-database-views.md F-04-16
 *
 * ──────────────────────────────────────────────────────────────────────
 * 서버가 통계를 내고, 이 파일이 함수의 값을 만든다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 집계 대상은 **필터를 지난 행 전부**다 — 페이지에 들어오지 않은 행도(04 *"반드시 서버측 계산"*). 그래서 서버(`calculate.ts`)가 열마다
 * 한 줄의 통계(`ColumnStats` — 값 있는 칸 수 · 고유 값 수 · 합 · 평균 · 중앙값 · 최소 · 최대 · 날짜의 처음과 끝 · 체크된 칸 수)를 한 질의로
 * 내고, 함수의 값은 여기서 만든다. 함수가 늘어도 SQL 은 그대로다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 0 과 빈 값을 가른다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 04 엣지 케이스: *"행 0개 → count 계열 = 0, sum = 0, average/median/min/max = 빈 값. 0 과 빈 값을 구분해야 함"*. 값이 전부 비어 있으면
 * 평균은 0 이 아니라 빈 값이다(SQL `AVG` 가 NULL 인 것과 같은 뜻). 비율은 행이 0개면 빈 값이다(0으로 나누지 않는다).
 */

import { formatNumber, type NumberFormat } from './number-format.ts'
import { isAutoMetaType, isMvpPropertyType, type AutoMetaType, type MvpPropertyType } from './property-types.ts'

/** 저장되는 함수 이름(마이그레이션 0054 의 CHECK 과 같은 목록 — 순서는 화면의 목록 순서). */
export const CALCULATIONS = [
  'count_all',
  'count_values',
  'count_empty',
  'count_unique',
  'percent_empty',
  'percent_not_empty',
  'sum',
  'average',
  'median',
  'min',
  'max',
  'range',
  'earliest_date',
  'latest_date',
  'date_range',
  'checked',
  'unchecked',
  'percent_checked',
  'percent_unchecked',
  'percent_complete',
  'count_per_group',
  'percent_per_group',
] as const
export type Calculation = (typeof CALCULATIONS)[number]

export function isCalculation(c: unknown): c is Calculation {
  return typeof c === 'string' && (CALCULATIONS as readonly string[]).includes(c)
}

export const CALCULATION_LABEL: Readonly<Record<Calculation, string>> = {
  count_all: '모두 세기',
  count_values: '값 세기',
  count_empty: '빈 칸 세기',
  count_unique: '고유 값 세기',
  percent_empty: '빈 칸 비율',
  percent_not_empty: '값 비율',
  sum: '합계',
  average: '평균',
  median: '중앙값',
  min: '최솟값',
  max: '최댓값',
  range: '범위',
  earliest_date: '가장 이른 날',
  latest_date: '가장 늦은 날',
  date_range: '기간',
  checked: '체크됨',
  unchecked: '체크 안 됨',
  percent_checked: '체크 비율',
  percent_unchecked: '체크 안 됨 비율',
  percent_complete: '완료 비율',
  count_per_group: '그룹마다 세기',
  percent_per_group: '그룹마다 비율',
}

/**
 * 값이 여럿(그룹마다)이라 **하나의 수**를 바라는 곳(차트의 값 축 · rollup · 공개 차트)에서는 고를 수 없는 함수(CG-1). 그런 곳은
 * 이 목록으로 거른다(차트 `NON_NUMERIC_CALCULATIONS` · 공개 차트는 숫자 속성만이라 애초에 없다 · rollup 은 제 함수 목록이 따로다).
 */
export const GROUPED_CALCULATIONS: readonly Calculation[] = ['count_per_group', 'percent_per_group']

const COMMON: readonly Calculation[] = ['count_all', 'count_values', 'count_empty', 'count_unique', 'percent_empty', 'percent_not_empty']

/** 이 타입이 고를 수 있는 함수(04 *"사용 가능 함수는 프로퍼티 타입에 의존한다"*). 체크박스에는 빈 값이 없어 세기 계열 대신 체크 계열이다. */
export function calculationsFor(type: MvpPropertyType | AutoMetaType): readonly Calculation[] {
  switch (type) {
    // 만든 · 고친 시각(PT-3)은 날짜와 같고(가장 이른 · 늦은 · 기간) 사람은 사람처럼 세기만이다. 값이 언제나 있어 빈 칸 세기는 0 이다
    case 'created_time':
    case 'last_edited_time':
      return ['count_all', 'earliest_date', 'latest_date', 'date_range']
    case 'created_by':
    case 'last_edited_by':
      return ['count_all', 'count_values', 'count_empty', 'percent_empty', 'percent_not_empty']
    case 'number':
      return [...COMMON, 'sum', 'average', 'median', 'min', 'max', 'range']
    case 'date':
      return [...COMMON, 'earliest_date', 'latest_date', 'date_range']
    case 'checkbox':
      return ['count_all', 'checked', 'unchecked', 'percent_checked', 'percent_unchecked']
    // 상태(10n-30) — 세기 계열 + 완료 비율(완료 그룹에 든 행의 비율 · rollup 의 완료 비율과 같은 뜻)
    case 'status':
      return [...COMMON, 'percent_complete', 'count_per_group', 'percent_per_group']
    // 사람(6g-1) — 세기만. 고유 값 세기는 사이드카(사람 id 의 이음)의 조합을 세게 되어 뜻이 없다(정본 [보강] 사람 속성 ⑤)
    case 'people':
    // 다중 선택(PT-1) — 같다. 고유 값 세기는 옵션 조합을 세게 되어 뜻이 없다. 값 세기는 칩 수의 합이다(`ColumnStats.values`)
    case 'multi_select':
    // 파일과 미디어(PT-4) — 같다(값 있는 칸 수)
    case 'files':
    // 장소(MP-1) — 같다(고유 값은 이름이 같은 다른 곳을 하나로 접어 뜻이 없다)
    case 'place':
      return ['count_all', 'count_values', 'count_empty', 'percent_empty', 'percent_not_empty']
    default:
      return COMMON
  }
}

/**
 * 이 타입의 칸으로 이 함수를 계산할 수 있는가 — 고를 때(명령)와 읽을 때(맞지 않게 된 저장값은 무시) 같은 술어다. 셀 타입이 아니면
 * (relation · rollup · 고유 ID — 아직 · §7) 아무것도 고를 수 없다.
 */
export function canCalculate(type: string, fn: Calculation): boolean {
  return isMvpPropertyType(type) && calculationsFor(type).includes(fn)
}

/**
 * 표 아래 열 집계로 이 함수를 계산할 수 있는가 — `canCalculate` + 만든 · 고친 시각과 사람(PT-3 · 값이 block 의 열이라 `calculate.ts` 만 읽는다.
 * 보드 그룹 머리의 집계(`group.ts`)는 `page_property_value` 만 읽으므로 `canCalculate` 를 그대로 쓴다).
 */
export function canCalculateColumn(type: string, fn: Calculation): boolean {
  return canCalculate(type, fn) || (isAutoMetaType(type) && calculationsFor(type).includes(fn))
}

/**
 * 보드 그룹 머리에서 속성을 고르면 처음 붙는 함수(2d-3). 노션 보드의 기본이 카드 수라, 속성을 골랐다면 카드 수와 다른 것을 원한 것이다 —
 * 숫자는 합계, 날짜는 가장 늦은 날, 체크박스는 체크 비율, 그 밖은 값 세기.
 */
export function defaultCalculationFor(type: MvpPropertyType): Calculation {
  switch (type) {
    case 'number':
      return 'sum'
    case 'date':
      return 'latest_date'
    case 'checkbox':
      return 'percent_checked'
    default:
      return 'count_values'
  }
}

/** 열 하나의 통계 — 서버가 한 질의로 낸다(`calculate.ts`). 값이 없으면 null. */
export type ColumnStats = {
  /** 필터를 지난 행 수(열과 무관 — 표 전체에 하나). */
  readonly total: number
  /** 값이 있는 칸 수. */
  readonly filled: number
  readonly distinct: number
  readonly sum: number | null
  readonly avg: number | null
  readonly median: number | null
  readonly min: number | null
  readonly max: number | null
  /** 날짜의 가장 이른 시작 · 가장 늦은 끝(ISO). */
  readonly dateMin: string | null
  readonly dateMax: string | null
  readonly checked: number
  /** 상태 열에서 옵션이 완료 그룹에 든 칸 수(10n-30). 상태가 아니면 0. */
  readonly complete: number
  /** 상태 열에서 옵션이 할 일 · 진행 중 그룹에 든 칸 수(CG-1 · 그룹마다 세기). 상태가 아니면 없다. */
  readonly todo?: number
  readonly inProgress?: number
  /** 다중 선택 열의 칩 수의 합(PT-1) — 그 밖의 열은 0 이거나 없다. `count_values` 가 0 보다 크면 이것을 센다. */
  readonly values?: number
}

/** 화면이 그리는 값 — 종류가 모양을 정한다(비율은 %, 날짜는 날짜, 기간은 일). */
export type CalculationResult =
  | { readonly kind: 'count'; readonly value: number }
  | { readonly kind: 'number'; readonly value: number | null }
  | { readonly kind: 'percent'; readonly value: number | null }
  | { readonly kind: 'date'; readonly value: string | null }
  | { readonly kind: 'days'; readonly value: number | null }
  /** 상태의 그룹마다 세기(CG-1) — 칸 수. */
  | { readonly kind: 'groups'; readonly value: GroupValues }
  /** 상태의 그룹마다 비율(CG-1) — 퍼센트. 행이 0개면 null(빈 값). */
  | { readonly kind: 'group_percents'; readonly value: GroupValues | null }

/** 상태의 세 그룹마다의 값(칸 수 또는 퍼센트). */
export type GroupValues = { readonly todo: number; readonly in_progress: number; readonly complete: number }

const percent = (part: number, total: number): CalculationResult => ({ kind: 'percent', value: total === 0 ? null : (part / total) * 100 })

/** 통계 → 함수의 값. */
export function calculationResult(fn: Calculation, s: ColumnStats): CalculationResult {
  switch (fn) {
    case 'count_all':
      return { kind: 'count', value: s.total }
    case 'count_values':
      // 다중 선택은 칩 수의 합(`values`) · 그 밖은 값 있는 칸 수
      return { kind: 'count', value: s.values !== undefined && s.values > 0 ? s.values : s.filled }
    case 'count_empty':
      return { kind: 'count', value: s.total - s.filled }
    case 'count_unique':
      return { kind: 'count', value: s.distinct }
    case 'percent_empty':
      return percent(s.total - s.filled, s.total)
    case 'percent_not_empty':
      return percent(s.filled, s.total)
    case 'sum':
      // 합은 0 이 자연스럽다(더할 것이 없으면 0) — 04 *"행 0개 → sum = 0"*.
      return { kind: 'number', value: s.sum ?? 0 }
    case 'average':
      return { kind: 'number', value: s.avg }
    case 'median':
      return { kind: 'number', value: s.median }
    case 'min':
      return { kind: 'number', value: s.min }
    case 'max':
      return { kind: 'number', value: s.max }
    case 'range':
      return { kind: 'number', value: s.min === null || s.max === null ? null : s.max - s.min }
    case 'earliest_date':
      return { kind: 'date', value: s.dateMin }
    case 'latest_date':
      return { kind: 'date', value: s.dateMax }
    case 'date_range': {
      if (s.dateMin === null || s.dateMax === null) return { kind: 'days', value: null }
      const days = Math.round((Date.parse(s.dateMax) - Date.parse(s.dateMin)) / 86_400_000)
      return { kind: 'days', value: days }
    }
    case 'checked':
      return { kind: 'count', value: s.checked }
    case 'unchecked':
      return { kind: 'count', value: s.total - s.checked }
    case 'percent_checked':
      return percent(s.checked, s.total)
    case 'percent_unchecked':
      return percent(s.total - s.checked, s.total)
    case 'percent_complete':
      // 빈 상태도 분모 — "아직 끝나지 않았다"(rollup 의 완료 비율과 같다) · 행이 0개면 빈 값
      return percent(s.complete, s.total)
    case 'count_per_group':
      // 빈 칸(옵션 없음)은 어느 그룹에도 세지 않는다
      return { kind: 'groups', value: { todo: s.todo ?? 0, in_progress: s.inProgress ?? 0, complete: s.complete } }
    case 'percent_per_group':
      // 분모는 다른 비율 함수와 같은 필터를 지난 행 수(`total`) — 빈 상태도 분모라 세 비율의 합이 100 이 아닐 수 있다
      return {
        kind: 'group_percents',
        value: s.total === 0 ? null : {
          todo: ((s.todo ?? 0) / s.total) * 100,
          in_progress: ((s.inProgress ?? 0) / s.total) * 100,
          complete: (s.complete / s.total) * 100,
        },
      }
  }
}

const GROUP_ORDER = ['todo', 'in_progress', 'complete'] as const
const GROUP_NAME: Readonly<Record<(typeof GROUP_ORDER)[number], string>> = { todo: '할 일', in_progress: '진행 중', complete: '완료' }

/** 차트가 막대의 길이로 쓰는 수 — 날짜 · 그룹마다 값(여럿)은 수가 아니라 null. */
export function numericValueOf(result: CalculationResult): number | null {
  switch (result.kind) {
    case 'date':
    case 'groups':
    case 'group_percents':
      return null
    default:
      return result.value
  }
}

/**
 * 화면에 그리는 글자. 빈 값은 `—`(0 과 가른다). 비율은 소수 한 자리까지, 수는 그 나라의 쉼표로. `format`(NF-1)은 값의 단위가 그 속성의
 * 것인 계산(합계 · 평균 · 중앙값 · 최소 · 최대 · 범위)에만 건다 — 개수 · 비율은 그대로. 평균이 긴 소수가 되지 않게 화면에 보이는 두 자리로
 * (퍼센트는 ×100 뒤 두 자리) 먼저 줄인다.
 */
export function formatCalculation(result: CalculationResult, format?: NumberFormat): string {
  if (result.value === null) return '—'
  if (result.kind === 'number' && format !== undefined && format !== 'number') {
    return formatNumber(Number(result.value.toFixed(format === 'percent' ? 4 : 2)), format)
  }
  switch (result.kind) {
    case 'count':
      return result.value.toLocaleString('ko-KR')
    case 'number':
      return result.value.toLocaleString('ko-KR', { maximumFractionDigits: 2 })
    case 'percent':
      return `${result.value.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`
    case 'date':
      return result.value.slice(0, 10)
    case 'days':
      return `${result.value.toLocaleString('ko-KR')}일`
    case 'groups':
      return GROUP_ORDER.map((g) => `${GROUP_NAME[g]} ${result.value[g].toLocaleString('ko-KR')}`).join(' · ')
    case 'group_percents': {
      const v = result.value
      return GROUP_ORDER.map((g) => `${GROUP_NAME[g]} ${v[g].toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`).join(' · ')
    }
  }
}
