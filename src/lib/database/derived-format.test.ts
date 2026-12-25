/**
 * 수식 · 롤업 · 차트 · 그룹 머리 · 칩의 표시 형식 — DF-2 (정본 [보강 DF-2])
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { numberFormatChoice, resultKindOf, rollupNumberFormat, roundForFormat, takesDateLook } from './derived-format.ts'
import { rollupFunctionsFor, rollupResultKind, type RollupColumnInfo, type RollupFunction } from './rollup-functions.ts'
import { chartData, chartValueFormat, stackedData, accumulate, type SummaryInput } from './chart-geometry.ts'
import { describeRule, type RuleColumn } from './filter-draft.ts'
import { groupLabel } from './board-drag.ts'
import { filterColumnOf, type ViewColumn } from './view-columns.ts'
import { chartSeriesOf } from '../publish/public-chart.ts'
import { formatNumber, type NumberFormat } from './number-format.ts'
import type { MvpPropertyType } from './property-types.ts'

const info = (fn: RollupFunction, targetType: MvpPropertyType, targetFormat?: NumberFormat): RollupColumnInfo => ({
  state: 'ok',
  function: fn,
  relationPropertyId: 'r',
  targetPropertyId: 't',
  targetType,
  targetOptions: [],
  ...(targetFormat === undefined ? {} : { targetFormat }),
})

describe('형식을 고를 수 있는가', () => {
  test('★ 수식은 결과 타입으로', () => {
    for (const [resultType, kind] of [
      ['number', 'number'],
      ['date', 'date'],
      ['text', null],
      ['boolean', null],
    ] as const) {
      assert.equal(resultKindOf({ type: 'formula', formula: { resultType } }), kind, resultType)
    }
  })

  test('★ 롤업은 계산 × 대상 타입으로 — 개수 · 비율 · 일수는 아니다', () => {
    const kinds = (type: MvpPropertyType) =>
      Object.fromEntries(rollupFunctionsFor(type).flatMap((fn) => (rollupResultKind(fn, type) === null ? [] : [[fn, rollupResultKind(fn, type)]])))
    assert.deepEqual(kinds('number'), {
      show_original: 'number',
      show_unique: 'number',
      sum: 'number',
      average: 'number',
      median: 'number',
      min: 'number',
      max: 'number',
      range: 'number',
    })
    assert.deepEqual(kinds('date'), { show_original: 'date', show_unique: 'date', earliest_date: 'date', latest_date: 'date' })
    for (const type of ['rich_text', 'checkbox', 'status', 'select'] as const) assert.deepEqual(kinds(type), {}, type)
  })

  test('★ 숫자 형식 · 날짜 형식이 서는 열', () => {
    assert.deepEqual(numberFormatChoice({ type: 'number' }), { value: 'number' })
    assert.deepEqual(numberFormatChoice({ type: 'formula', formula: { resultType: 'number' }, numberFormat: 'percent' }), { value: 'percent' })
    assert.deepEqual(numberFormatChoice({ type: 'rollup' }, info('sum', 'number', 'won')), { value: null, inherit: { format: 'won' } })
    assert.deepEqual(numberFormatChoice({ type: 'rollup', numberFormat: 'number' }, info('sum', 'number')), {
      value: 'number',
      inherit: { format: 'number' },
    })
    assert.equal(numberFormatChoice({ type: 'rollup' }, info('count', 'number', 'won')), null)
    assert.equal(numberFormatChoice({ type: 'rollup' }, { state: 'target_missing' }), null)
    assert.equal(numberFormatChoice({ type: 'rollup' }), null)
    assert.equal(numberFormatChoice({ type: 'rich_text' }), null)
    assert.equal(takesDateLook({ type: 'rollup' }, info('latest_date', 'date')), true)
    assert.equal(takesDateLook({ type: 'rollup' }, info('date_range', 'date')), false)
    assert.equal(takesDateLook({ type: 'created_time' }), true)
    assert.equal(takesDateLook({ type: 'number' }), false)
  })
})

describe('롤업의 물려받기', () => {
  test('★ 고름 > 대상 > 없음 · `number` 를 고르면 물려받지 않는다', () => {
    assert.equal(rollupNumberFormat('dollar', info('sum', 'number', 'won')), 'dollar')
    assert.equal(rollupNumberFormat(undefined, info('sum', 'number', 'won')), 'won')
    assert.equal(rollupNumberFormat(undefined, info('sum', 'number')), undefined)
    assert.equal(rollupNumberFormat('number', info('sum', 'number', 'won')), 'number')
    assert.equal(formatNumber(1200000, rollupNumberFormat('number', info('sum', 'number', 'won'))), '1200000')
    // 개수 · 끊긴 설정에는 걸지 않는다
    assert.equal(rollupNumberFormat('won', info('count', 'number', 'won')), undefined)
    assert.equal(rollupNumberFormat('won', { state: 'relation_missing' }), undefined)
  })

  test('★ 형식이 없으면 수는 그대로 · 있으면 보이던 자리로 줄인다', () => {
    for (const format of [undefined, 'number'] as const) assert.equal(roundForFormat(10 / 3, format), 10 / 3)
    assert.equal(formatNumber(roundForFormat(10 / 3, 'won'), 'won'), '₩3.33')
    assert.equal(formatNumber(roundForFormat(1 / 3, 'percent'), 'percent'), '33.33%')
  })
})

const summary = (fn: 'sum' | 'count_all', format?: NumberFormat): SummaryInput => ({
  propertyType: 'checkbox',
  propertyName: '완료',
  calculation: { property_id: 'p', function: fn },
  dateUnit: null,
  numberSize: null,
  textMode: null,
  ...(format === undefined ? {} : { valueFormat: format }),
  groups: [{ key: 'true', option: null, statusGroup: null, count: 2, hidden: false, value: { kind: fn === 'sum' ? 'number' : 'count', value: 1200000 } }],
})

describe('차트의 값', () => {
  test('★ 합계 · 평균 · 중앙값 · 최소 · 최대 · 범위에만 형식 — 개수는 아니다', () => {
    for (const fn of ['sum', 'average', 'median', 'min', 'max', 'range'] as const) assert.equal(chartValueFormat(fn, 'won'), 'won', fn)
    for (const fn of ['count_all', 'count_values', 'count_unique', null] as const) assert.equal(chartValueFormat(fn, 'won'), undefined)
    assert.equal(chartValueFormat('sum', 'number'), undefined)
    assert.equal(chartValueFormat('sum', undefined), undefined)
  })

  test('★ 글자 — 형식이 없으면 지금 그대로 · 있으면 통화', () => {
    assert.equal(chartData(summary('sum')).data[0]!.text, '1,200,000')
    assert.equal(chartData(summary('sum', 'won')).data[0]!.text, '₩1,200,000')
    assert.equal(chartData(summary('count_all')).data[0]!.text, '1,200,000')
    assert.equal(accumulate(chartData(summary('sum')).data)[0]!.text, '1,200,000')
    assert.equal(accumulate(chartData(summary('sum', 'won')).data, 'won')[0]!.text, '₩1,200,000')
    const stacked = stackedData({
      ...summary('sum', 'won'),
      sub: {
        propertyType: 'checkbox',
        propertyName: '하위',
        dateUnit: null,
        numberSize: null,
        textMode: null,
        groups: [{ key: 'true', option: null, statusGroup: null, count: 1, hidden: false }],
        cells: { true: { true: { count: 1, value: { kind: 'number', value: 1500 } } } },
      },
    })!
    assert.equal(stacked.bars[0]!.segments[0]!.text, '₩1,500')
    assert.equal(stacked.bars[0]!.totalText, '₩1,500')
  })

  test('★ 공개 차트도 같은 글', () => {
    const groups = [{ key: 'a', name: '진행', color: null, count: 1, value: { kind: 'number' as const, value: 1200 } }]
    assert.equal(chartSeriesOf(groups, 'sum', 'won').data[0]!.text, '₩1,200')
    assert.equal(chartSeriesOf(groups, 'sum').data[0]!.text, '1,200')
  })
})

describe('필터 칩의 날짜', () => {
  const column = (look: Partial<RuleColumn>): RuleColumn => ({ propertyId: 'd', name: '마감', type: 'date', options: [], ...look })
  const chip = (look: Partial<RuleColumn>, value = '2026-03-05') => describeRule({ property_id: 'd', operator: 'equals', value }, column(look), [])

  test('★ 상대 형식은 짧은 날짜로 · 형식이 없으면 지금 글', () => {
    assert.equal(chip({}), '마감 · equals · 2026년 3월 5일')
    assert.equal(chip({ dateFormat: 'relative' }), '마감 · equals · 2026. 3. 5.')
    assert.equal(chip({ dateFormat: 'year_month_day' }), '마감 · equals · 2026/03/05')
    assert.equal(chip({ timeFormat: '12_hour' }), '마감 · equals · 2026년 3월 5일')
    assert.equal(chip({ timeFormat: '12_hour' }, '2026-03-05T15:30'), '마감 · equals · 2026년 3월 5일 오후 3:30')
  })

  test('★ 내일 날짜의 칩도 "내일" 이 아니다 — 저장한 조건은 날이 지나도 같은 글이다', () => {
    const next = new Date()
    next.setUTCDate(next.getUTCDate() + 1)
    const [y, m, d] = next.toISOString().slice(0, 10).split('-').map(Number)
    assert.equal(chip({ dateFormat: 'relative' }, next.toISOString().slice(0, 10)), `마감 · equals · ${y}. ${m}. ${d}.`)
  })

  test('★ 수식 컬럼의 칩 · 입력칸은 그 수식의 형식을 든다', () => {
    const formula = {
      propertyId: 'f',
      name: '세금',
      type: 'formula',
      visible: true,
      orderKey: 'a',
      width: null,
      wrap: false,
      options: [],
      numberFormat: 'won',
      formula: { expression: '1', source: '1', resultType: 'number' },
    } as unknown as ViewColumn
    assert.equal(filterColumnOf(formula)!.numberFormat, 'won')
    assert.equal(describeRule({ property_id: 'f', operator: 'equals', value: 1200 }, filterColumnOf(formula) as RuleColumn, []), '세금 · equals · ₩1,200')
  })
})

describe('날짜 그룹의 머리', () => {
  const head = (dateUnit: 'day' | 'month' | 'week' | 'year', key: string, extra: object = {}) =>
    groupLabel('date', '마감', { key, option: null }, { dateUnit, ...extra })

  test('★ 일 단위에만 뷰의 형식 · 상대는 오늘이 있어야', () => {
    assert.equal(head('day', '2026-03-05'), '2026년 3월 5일')
    assert.equal(head('day', '2026-03-05', { dateFormat: 'year_month_day' }), '2026/03/05')
    assert.equal(head('day', '2026-03-05', { dateFormat: 'relative', labelToday: '2026-03-05' }), '오늘')
    assert.equal(head('day', '2026-03-05', { dateFormat: 'relative', labelToday: '2026-03-04' }), '내일')
    assert.equal(head('day', '2026-03-05', { dateFormat: 'relative' }), '2026. 3. 5.')
    assert.equal(head('month', '2026-03-01', { dateFormat: 'short' }), '2026년 3월')
    assert.equal(head('year', '2026-01-01', { dateFormat: 'short' }), '2026년')
    assert.equal(head('day', '', { dateFormat: 'short' }), '마감 없음')
  })
})
