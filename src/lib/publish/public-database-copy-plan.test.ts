/**
 * 공개 표 → 사본의 모양 (DU-3 · 순수) — 열 합치기 · 뷰 짓기 · 옵션 다시 매기기 · 화면에 서는 행 · 칸 옮기기
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'

import { DEFAULT_CHART_LAYOUT } from '../database/chart.ts'
import { textRun } from '../contracts/rich-text.ts'
import { COPY_ROWS_PER_TAB, copyCell, mergeCopyColumns, placesAsText, planOptions, planViews, remapGroup, shownOptionIds, shownRowsOf, type SourceView } from './public-database-copy-plan.ts'
import type { PublicColumn, PublicRow, PublicTable } from './public-database.ts'

const column = (id: string, type: PublicColumn['type'], options: PublicColumn['options'] = []): PublicColumn => ({ id, name: id, type, options, prefix: null })
const row = (id: string, over: Partial<PublicRow> = {}): PublicRow => ({
  id, title: [], icon: null, cells: {}, uniqueSeq: null, groupKey: null, span: null, barColor: 'default', preview: null, color: null, ...over,
})
const table = (over: Partial<PublicTable>): PublicTable => ({
  viewId: 'v', tabs: [], layout: 'table', viewType: 'table', board: null, chart: null, map: null, cardSize: 'medium', cardAspect: 'cover', window: null,
  viewName: '', columns: [], rows: [], truncated: false, ...over,
})
const view = (type: SourceView['type'], over: Partial<SourceView> = {}): SourceView => ({
  name: '', type, columns: [], cardSize: 'medium', cardAspect: 'cover', cover: null, group: null, date: null, chart: null, map: null, ...over,
})

test('열의 합 — 첫 탭의 차례 · 다음 탭의 새 열 · 검증은 없다', () => {
  const merged = mergeCopyColumns([
    table({ columns: [column('t', 'title'), column('b', 'number'), column('v', 'verification')] }),
    table({ columns: [column('c', 'url'), column('b', 'number')] }),
  ])
  assert.deepEqual(merged.map((c) => c.id), ['t', 'b', 'c'])
})

test('화면에 서는 행 — 보드의 숨긴 열 · 달력이 숨긴 주말 · 100줄', () => {
  const spec = { type: 'select' as const, options: [{ id: 'a', name: 'A', color: 'red' }, { id: 'h', name: '숨김', color: 'red' }], hidden: ['h'], hideEmpty: false }
  const board = table({ layout: 'board', board: { propertyName: 'p', spec }, rows: [row('1', { groupKey: 'a' }), row('2', { groupKey: 'h' })] })
  assert.deepEqual(shownRowsOf(board).rows.map((r) => r.id), ['1'])
  assert.deepEqual([...shownOptionIds([board], [])].sort(), ['', 'a'])

  const calendar = table({
    layout: 'calendar',
    window: { kind: 'calendar', from: '2026-12-01', to: '2026-12-31', month: '2026-12', zoom: 'week', weekStart: 'sunday', showWeekends: false, prev: '', next: '', nav: false },
    // 2026-12-05 는 토요일
    rows: [row('sat', { span: { start: '2026-12-05', end: '2026-12-05' } }), row('mon', { span: { start: '2026-12-07', end: '2026-12-07' } })],
  })
  assert.deepEqual(shownRowsOf(calendar).rows.map((r) => r.id), ['mon'])

  const long = table({ rows: Array.from({ length: COPY_ROWS_PER_TAB + 1 }, (_, i) => row(String(i))) })
  assert.deepEqual([shownRowsOf(long).rows.length, shownRowsOf(long).truncated], [COPY_ROWS_PER_TAB, true])
  assert.equal(shownRowsOf(table({ layout: 'chart', truncated: true, rows: [] })).truncated, false)
})

test('뷰 — 재료 속성이 사본에 없으면 보드 · 달력 · 타임라인은 표, 차트 · 지도는 뺀다', () => {
  const types = new Map([['t', 'title'], ['s', 'select']])
  const chart = { layout: DEFAULT_CHART_LAYOUT, calculation: null }
  const planned = planViews(
    [
      view('board', { name: '숨은 속성 보드', group: { property_id: 'hidden' }, columns: [{ id: 't' }] }),
      view('calendar', { date: { propertyId: null, weekStart: 'sunday', showWeekends: true, zoom: 'week', colorBy: null } }),
      view('timeline', { date: { propertyId: 'hidden', weekStart: 'sunday', showWeekends: true, zoom: 'week', colorBy: null } }),
      view('chart', { chart }),
      view('map', { map: { propertyId: null, height: 400 } }),
      view('board', { group: { property_id: 's' } }),
      view('chart', { chart, group: { property_id: 's' } }),
    ],
    types,
  )
  assert.deepEqual(planned.map((v) => v.type), ['table', 'table', 'table', 'board', 'chart'])
  assert.equal(planned[0]!.name, '숨은 속성 보드')
  assert.deepEqual(planned[0]!.columns, [{ id: 't' }])
  assert.equal(planned[0]!.group, null)
  assert.equal(JSON.stringify(planned).includes('hidden'), false)
})

test('뷰 — 하나도 남지 않으면 모든 열의 표 하나', () => {
  const planned = planViews([view('map', { map: { propertyId: null, height: 400 } })], new Map([['t', 'title']]))
  assert.deepEqual(planned.map((v) => [v.type, v.columns.map((c) => c.id)]), [['table', ['t']]])
})

test('옵션은 새 id · 같은 이름 · 색 · 차례 — 묶기의 숨긴 키도 새 id 로, 값이 키인 묶기는 버린다', () => {
  const columns = [column('s', 'select', [{ id: 'o1', name: '하나', color: 'red' }, { id: 'o2', name: '둘', color: 'blue' }])]
  const options = planOptions(columns).get('s')!
  assert.deepEqual([...options.values()].map((o) => [o.name, o.color]), [['하나', 'red'], ['둘', 'blue']])
  assert.ok([...options.values()].every((o) => o.id !== 'o1' && o.id !== 'o2'))
  const ids = new Map([['s', 'S'], ['r', 'R']])
  assert.deepEqual(remapGroup({ property_id: 's', hidden: ['o2', 'gone', ''] }, 'select', false, ids, options), { property_id: 'S', hidden: [options.get('o2')!.id, ''] })
  assert.deepEqual(remapGroup({ property_id: 'r', hidden: ['비밀 값'], sort: 'descending' }, 'rich_text', false, ids, undefined), { property_id: 'R', sort: 'descending' })
})

test('칸 — 아는 칸만 새로 짓는다 · 모르는 옵션 · 원본 id 가 든 주소는 비운다', () => {
  const context = {
    options: new Map([['o', { id: 'O', name: 'x', color: 'red' }]]),
    remapRuns: () => [],
    portable: (url: string) => !url.includes('source'),
    files: [],
    pin: null,
  }
  assert.deepEqual(copyCell(column('s', 'select'), { type: 'select', select: { id: 'o' } }, context), { type: 'select', select: { id: 'O' } })
  assert.equal(copyCell(column('s', 'select'), { type: 'select', select: { id: 'gone' } }, context), null)
  assert.equal(copyCell(column('u', 'url'), { type: 'url', url: 'https://x/source' }, context), null)
  assert.deepEqual(
    copyCell(column('d', 'date'), { type: 'date', date: { start: '2026-01-01', reminder: { lead: 'x' } } }, context),
    { type: 'date', date: { start: '2026-01-01' } },
  )
  assert.equal(copyCell(column('c', 'created_time'), { type: 'created_time' }, context), null)
})

test('파일 칸(EF-1) — 링크는 차례대로 · 옮긴 카드는 그림 이름의 자리 · 원본 id 가 든 주소는 뺀다', () => {
  const context = { options: undefined, remapRuns: () => [], portable: (url: string) => !url.includes('source'), pin: null }
  const link = (tail: string) => ({ url: `https://files.example.test/${tail}`, name: tail })
  const shown = { type: 'files', files: [link('a'), { name: '메모.txt' }, { name: '사진.png' }, link('source'), link('b')] }
  const column_ = column('f', 'files')
  assert.deepEqual(copyCell(column_, shown, { ...context, files: [{ id: 'N', name: '사진.png' }] }), { type: 'files', files: [link('a'), { id: 'N', name: '사진.png' }, link('b')] })
  assert.deepEqual(copyCell(column_, shown, { ...context, files: [] }), { type: 'files', files: [link('a'), link('b')] })
  assert.equal(copyCell(column_, { type: 'files', files: [{ name: '메모.txt' }] }, { ...context, files: [] }), null)
})

test('장소 — 좌표는 지도의 핀이 준 것만 · 핀이 없는 열은 이름을 담은 글 열이 된다', () => {
  const context = { options: undefined, remapRuns: () => [], portable: () => true, files: [], pin: null }
  const seoul = { type: 'place', place: { name: '서울' } }
  assert.deepEqual(copyCell(column('p', 'place'), seoul, { ...context, pin: { lat: 37.5, lng: 126.9 } }), {
    type: 'place',
    place: { name: '서울', address: '', lat: 37.5, lng: 126.9 },
  })
  assert.equal(copyCell(column('p', 'place'), seoul, context), null, '좌표를 지어내지 않는다')

  const columns = placesAsText([column('p', 'place'), column('q', 'place'), column('n', 'number')], new Set(['p']))
  assert.deepEqual(columns.map((c) => c.type), ['place', 'rich_text', 'number'])
  assert.deepEqual(copyCell(columns[1]!, seoul, context), { type: 'rich_text', rich_text: [textRun('서울')] })
  assert.equal(copyCell(columns[1]!, { type: 'place', place: { name: '' } }, context), null)
})
