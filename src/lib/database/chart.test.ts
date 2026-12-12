import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DEFAULT_CHART_LAYOUT, mergeChartLayout, normalizeAxisName, readChartLayout, validateChartPatch } from './chart.ts'

test('readChartLayout — 없거나 모르는 값이면 기본값', () => {
  assert.deepEqual(readChartLayout(null), DEFAULT_CHART_LAYOUT)
  assert.deepEqual(readChartLayout({}), DEFAULT_CHART_LAYOUT)
  assert.deepEqual(readChartLayout({ chart: 'x' }), DEFAULT_CHART_LAYOUT)
  assert.deepEqual(readChartLayout({ chart: { kind: 'pie', data_labels: 1 } }), DEFAULT_CHART_LAYOUT)
})

test('readChartLayout — 저장된 값을 읽는다', () => {
  assert.deepEqual(readChartLayout({ chart: { kind: 'donut', data_labels: true, cumulative: true } }), {
    ...DEFAULT_CHART_LAYOUT,
    kind: 'donut',
    data_labels: true,
    cumulative: true,
  })
})

test('readChartLayout — 꾸밈 키가 없는 옛 뷰는 지금 그대로(CH-7)', () => {
  const old = readChartLayout({ chart: { kind: 'bar', data_labels: true, cumulative: false } })
  assert.equal(old.color, 'auto')
  assert.equal(old.x_axis_name, null)
  assert.equal(old.y_axis_name, null)
  assert.equal(old.legend, true)
  assert.equal(old.grid_lines, true)
})

test('readChartLayout — 꾸밈 키를 읽고, 잘못된 값은 기본값으로 너그럽게(CH-7)', () => {
  const c = readChartLayout({ chart: { kind: 'line', data_labels: false, cumulative: false, color: 'red', x_axis_name: '  달 ', y_axis_name: '건수', legend: false, grid_lines: false } })
  assert.deepEqual([c.color, c.x_axis_name, c.y_axis_name, c.legend, c.grid_lines], ['red', '달', '건수', false, false])
  const bad = readChartLayout({ chart: { kind: 'line', color: 'magenta', x_axis_name: 3, y_axis_name: 'a'.repeat(61), legend: 'no', grid_lines: null } })
  assert.deepEqual([bad.color, bad.x_axis_name, bad.y_axis_name, bad.legend, bad.grid_lines], ['auto', null, null, true, true])
  assert.equal(readChartLayout({ chart: { x_axis_name: '   ' } }).x_axis_name, null)
})

test('validateChartPatch — 꾸밈 키(CH-7)', () => {
  assert.deepEqual(validateChartPatch({ color: 'auto', x_axis_name: '달', y_axis_name: null, legend: false, grid_lines: true }), [])
  assert.deepEqual(validateChartPatch({ x_axis_name: '   ' }), []) // 빈 글은 null 로 접힌다
  assert.deepEqual(validateChartPatch({ x_axis_name: 'a'.repeat(60) }), [])
  assert.equal(validateChartPatch({ x_axis_name: 'a'.repeat(61) })[0]?.path, 'chart.x_axis_name')
  assert.equal(validateChartPatch({ y_axis_name: ' ' + 'a'.repeat(61) })[0]?.path, 'chart.y_axis_name')
  assert.equal(validateChartPatch({ x_axis_name: 3 })[0]?.path, 'chart.x_axis_name')
  assert.equal(validateChartPatch({ color: 'magenta' })[0]?.path, 'chart.color')
  assert.equal(validateChartPatch({ color: 'default' })[0]?.path, 'chart.color')
  assert.equal(validateChartPatch({ legend: 'yes' })[0]?.path, 'chart.legend')
  assert.equal(validateChartPatch({ grid_lines: null })[0]?.path, 'chart.grid_lines')
})

test('normalizeAxisName — 공백 접기 · 빈 글은 null', () => {
  assert.equal(normalizeAxisName('  월 \n 별  '), '월 별')
  assert.equal(normalizeAxisName(''), null)
  assert.equal(normalizeAxisName('\t '), null)
  assert.equal(normalizeAxisName(null), null)
})

test('validateChartPatch — 올바른 부분 · 거부', () => {
  assert.deepEqual(validateChartPatch({ kind: 'line' }), [])
  assert.deepEqual(validateChartPatch({ kind: 'number' }), [])
  assert.deepEqual(readChartLayout({ chart: { kind: 'number', data_labels: false, cumulative: false } }).kind, 'number')
  assert.deepEqual(validateChartPatch({ data_labels: true, cumulative: false }), [])
  assert.equal(validateChartPatch(null).length, 1)
  assert.equal(validateChartPatch([]).length, 1)
  assert.equal(validateChartPatch({}).length, 1)
  assert.equal(validateChartPatch({ kind: 'pie' })[0]?.path, 'chart.kind')
  assert.equal(validateChartPatch({ data_labels: 'yes' })[0]?.path, 'chart.data_labels')
  assert.equal(validateChartPatch({ cumulative: 1 })[0]?.path, 'chart.cumulative')
  assert.equal(validateChartPatch({ stack: true })[0]?.path, 'chart.stack')
})

test('mergeChartLayout — 바꾸려는 키만 얹는다', () => {
  assert.deepEqual(mergeChartLayout(DEFAULT_CHART_LAYOUT, { kind: 'bar' }), { ...DEFAULT_CHART_LAYOUT, kind: 'bar' })
  assert.deepEqual(mergeChartLayout({ ...DEFAULT_CHART_LAYOUT, kind: 'bar', data_labels: true }, { cumulative: true }), {
    ...DEFAULT_CHART_LAYOUT,
    kind: 'bar',
    data_labels: true,
    cumulative: true,
  })
})

test('mergeChartLayout — 축 이름은 정리해 얹고 빈 글은 null · 안 건드린 키는 그대로(CH-7)', () => {
  const a = mergeChartLayout(DEFAULT_CHART_LAYOUT, { x_axis_name: '  달  ', y_axis_name: '건수' })
  assert.deepEqual([a.x_axis_name, a.y_axis_name], ['달', '건수'])
  const b = mergeChartLayout(a, { x_axis_name: '   ', color: 'green', legend: false })
  assert.deepEqual([b.x_axis_name, b.y_axis_name, b.color, b.legend, b.grid_lines], [null, '건수', 'green', false, true])
  assert.equal(mergeChartLayout(b, { y_axis_name: null }).y_axis_name, null)
})
