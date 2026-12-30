/**
 * 칸 범위의 복사 · 붙여넣기 — 범위 규칙 · TSV 왕복 · 타입별 읽기 · 붙일 자리 · 결과 글 (CB-1 · 순수)
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { extendTo, inRect, posOfCell, rectOf, spanRect, type CellSpan } from './cell-range.ts'
import { MAX_PASTE_ROWS } from './limits.ts'
import { missingOptionNames, pastedNumber, readPastedText } from './cell-paste-read.ts'
import {
  copyCell,
  copyPayload,
  HAS_MORE_MESSAGE,
  overLimitMessage,
  parseTsv,
  pasteSummary,
  planClear,
  planPaste,
  readClipboard,
  toTsv,
  undoSummary,
  type CopyColumn,
} from './cell-clipboard.ts'

test('채우기의 결과 글(FH-1)', () => {
  assert.equal(pasteSummary('fill', { pasted: 1200, created: 0, unreadable: 1, droppedCols: 0, droppedRows: 0, skippedRows: 0 }), '1,200개 칸을 채웠습니다 · 읽지 못한 값 1칸')
})

describe('범위', () => {
  const size = { rows: 3, cols: 4 }
  const rowIds = ['r1', 'r2', 'r3']
  const props = ['p1', 'p2', 'p3', 'p4']
  const span: CellSpan = { anchor: { rowId: 'r1', propertyId: 'p2' }, end: { rowId: 'r2', propertyId: 'p3' } }

  test('닻과 끝의 직사각형 — 방향과 무관하다', () => {
    assert.deepEqual(rectOf({ row: 2, col: 3 }, { row: 0, col: 1 }), { top: 0, bottom: 2, left: 1, right: 3 })
    assert.equal(inRect({ top: 0, bottom: 1, left: 1, right: 2 }, 1, 2), true)
    assert.equal(inRect({ top: 0, bottom: 1, left: 1, right: 2 }, 2, 2), false)
  })

  test('Shift+화살표는 표 끝에서 멈춘다', () => {
    assert.deepEqual(extendTo({ row: 0, col: 0 }, 'ArrowUp', size), { row: 0, col: 0 })
    assert.deepEqual(extendTo({ row: 2, col: 3 }, 'ArrowDown', size), { row: 2, col: 3 })
    assert.deepEqual(extendTo({ row: 1, col: 1 }, 'ArrowRight', size), { row: 1, col: 2 })
  })

  test('끝이 지금 고른 칸일 때만 범위다', () => {
    assert.deepEqual(spanRect(span, { row: 1, col: 2 }, rowIds, props), { top: 0, bottom: 1, left: 1, right: 2 })
    // 다른 곳으로 옮겼으면 범위가 아니다
    assert.equal(spanRect(span, { row: 2, col: 2 }, rowIds, props), null)
    // 한 칸으로 줄면 범위가 아니다
    assert.equal(spanRect({ anchor: span.end, end: span.end }, { row: 1, col: 2 }, rowIds, props), null)
  })

  test('행은 id 로 따라간다 — 남이 위에 넣어도 · 닻이 사라지면 접힌다', () => {
    assert.deepEqual(spanRect(span, { row: 2, col: 2 }, ['r0', ...rowIds], props), { top: 1, bottom: 2, left: 1, right: 2 })
    assert.equal(spanRect(span, { row: 0, col: 2 }, ['r2', 'r3'], props), null)
    assert.equal(posOfCell({ rowId: 'r9', propertyId: 'p1' }, rowIds, props), null)
  })
})

describe('TSV', () => {
  const rows = [
    ['a', 'b\tc', '줄\n둘'],
    ['"따옴표"', '', '  공백  '],
    ['', '', ''],
  ]

  test('★ 쓰고 읽으면 같다 — 탭 · 줄바꿈 · 따옴표 · 빈 칸 · 끝의 빈 줄', () => {
    assert.deepEqual(parseTsv(toTsv(rows)), rows)
  })

  test('엑셀의 끝 줄바꿈 하나는 버린다 · CRLF', () => {
    assert.deepEqual(parseTsv('1\t2\r\n3\t4\r\n'), [['1', '2'], ['3', '4']])
  })

  test('닫히지 않은 따옴표는 글로 본다', () => {
    assert.deepEqual(parseTsv('"a\tb'), [['"a', 'b']])
  })
})

describe('복사', () => {
  const lookup = { names: new Map<string, string>(), labels: {}, shown: '화면 글' }
  const col = (type: string): CopyColumn => ({ propertyId: type, type })

  test('숫자는 서식 없이 · 체크박스는 Yes/No · 날짜는 ISO · 셀이 아닌 칸은 화면 글', () => {
    assert.equal(copyCell(col('number'), { type: 'number', number: 1200 }, lookup).text, '1200')
    assert.equal(copyCell(col('checkbox'), { type: 'checkbox', checkbox: false }, lookup).text, 'No')
    assert.equal(copyCell(col('date'), { type: 'date', date: { start: '2026-01-02', end: '2026-01-04' } }, lookup).text, '2026-01-02 → 2026-01-04')
    assert.deepEqual(copyCell(col('formula'), undefined, lookup), { text: '화면 글' })
  })

  test('볼 수 없는 연결이 섞이면 값은 싣지 않는다', () => {
    const cell = copyCell(col('relation'), { type: 'relation', relation: [{ id: 'x' }], count: 2 }, { ...lookup, labels: { x: '보임' } })
    assert.deepEqual(cell, { text: '보임' })
  })

  test('★ 칸 하나 — 보이는 글 그대로(전화번호 앞에 `\'` 가 없다) · HTML 표는 없다 · 우리 형식은 있다', () => {
    const one = copyPayload('ds', [{ propertyId: 'p', type: 'phone_number' }], [[{ text: '+82-10-1234-5678', value: { type: 'phone_number', phone_number: '+82-10-1234-5678' } }]])
    assert.equal(one.text, '+82-10-1234-5678')
    assert.equal(one.html, null)
    assert.equal(readClipboard(one.json, one.text)!.rows[0]![0]!.text, '+82-10-1234-5678')
    assert.equal(copyPayload('ds', [{ propertyId: 'p', type: 'rich_text' }], [[{ text: '한 줄\n두 "줄"' }]]).text, '한 줄\n두 "줄"')
    // 둘 이상이면 엑셀이 수식으로 읽지 않게 막는다
    assert.equal(copyPayload('ds', [{ propertyId: 'p', type: 'phone_number' }], [[{ text: '+82' }], [{ text: '010' }]]).text, "'+82\n010")
  })

  test('★ 세 모양 — 수식 막기 · HTML 이스케이프 · 우리 형식은 값을 지닌다', () => {
    const columns = [col('rich_text'), col('number')]
    const p = copyPayload('ds', columns, [[{ text: '=1+1 <b>' }, { text: '-3' }]])
    assert.equal(p.text, "'=1+1 <b>\t-3")
    assert.ok(p.html !== null)
    assert.match(p.html, /&lt;b&gt;/)
    assert.doesNotMatch(p.html, /<b>/)
    const clip = readClipboard(p.json, p.text)!
    assert.equal(clip.source!.dataSourceId, 'ds')
    assert.equal(clip.rows[0]![0]!.text, '=1+1 <b>')
  })

  test('우리 형식이 망가졌으면 글로 · 둘 다 없으면 null', () => {
    assert.deepEqual(readClipboard('{"v":1', 'a'), { source: null, rows: [[{ text: 'a' }]] })
    assert.equal(readClipboard('', ''), null)
  })
})

describe('타입별 읽기', () => {
  const [o1, o2, o3, u1] = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`) as [string, string, string, string]
  const lookup = {
    optionId: (n: string) => ({ 빨강: o1, '가, 나': o2, 파랑: o3 })[n] ?? null,
    personId: (n: string) => (n === '철수' ? u1 : null),
  }
  const read = (text: string, type: Parameters<typeof readPastedText>[1]) => readPastedText(text, type, lookup)

  test('수 — 쉼표 · 통화 · % · 그 밖은 읽지 못함', () => {
    assert.equal(pastedNumber('1,200'), 1200)
    assert.equal(pastedNumber('$1,200'), 1200)
    assert.equal(pastedNumber('₩ 1,200원'), 1200)
    assert.equal(pastedNumber('-$3'), -3)
    assert.equal(pastedNumber('50%'), 0.5)
    assert.equal(pastedNumber('7%'), 0.07)
    assert.equal(pastedNumber('천'), null)
    assert.deepEqual(read('천', 'number'), { kind: 'unreadable' })
  })

  test('★ 빈 글은 비우기 · 읽지 못한 것은 비우기가 아니다', () => {
    assert.deepEqual(read('  ', 'number'), { kind: 'clear' })
    assert.deepEqual(read('글', 'date'), { kind: 'unreadable' })
    assert.deepEqual(read('아마', 'checkbox'), { kind: 'unreadable' })
    assert.deepEqual(read('없는 상태', 'status'), { kind: 'unreadable' })
  })

  test('선택 · 다중 선택 — 통째로 하나의 이름이 먼저 · 아니면 쉼표', () => {
    assert.deepEqual(read('가, 나', 'multi_select'), { kind: 'value', value: { type: 'multi_select', multi_select: [{ id: o2 }] } })
    assert.deepEqual(read('빨강, 파랑', 'multi_select'), { kind: 'value', value: { type: 'multi_select', multi_select: [{ id: o1 }, { id: o3 }] } })
    assert.deepEqual(missingOptionNames('빨강, 초록', 'multi_select', lookup.optionId), ['초록'])
    assert.deepEqual(missingOptionNames('초록', 'status', lookup.optionId), [])
  })

  test('사람은 하나로 정해질 때만 · 파일 · 장소는 글로 만들지 않는다', () => {
    assert.equal(read('철수', 'people').kind, 'value')
    assert.equal(read('영희', 'people').kind, 'unreadable')
    assert.equal(read('a.png', 'files').kind, 'unreadable')
    assert.equal(read('서울', 'place').kind, 'unreadable')
  })

  test('글 — 제목은 줄바꿈이 없고 · 텍스트는 지킨다 · 붙인 작은따옴표는 뗀다', () => {
    const title = read('a\nb', 'title')
    assert.equal(title.kind === 'value' && title.value.type === 'title' && title.value.title[0]!.plain_text, 'a b')
    const body = read("'=x\ny", 'rich_text')
    assert.equal(body.kind === 'value' && body.value.type === 'rich_text' && body.value.rich_text[0]!.plain_text, '=x\ny')
  })
})

describe('붙일 자리', () => {
  const columns: CopyColumn[] = [
    { propertyId: 'title', type: 'title' },
    { propertyId: 'n', type: 'number' },
    { propertyId: 'f', type: 'formula' },
    { propertyId: 's', type: 'select' },
  ]
  const base = { rowIds: ['r1', 'r2'], columns, dataSourceId: 'ds', hasMore: false, canCreate: true, groupCells: [] }
  const clip = (rows: string[][]) => ({ source: null, rows: rows.map((r) => r.map((text) => ({ text }))) })
  const ok = (p: ReturnType<typeof planPaste>) => {
    assert.equal(p.ok, true)
    if (!p.ok) throw new Error('unreachable')
    return p
  }

  test('★ 한 칸을 여러 칸에 · 계산 열은 자리만 차지한다', () => {
    const p = ok(planPaste({ ...base, clip: clip([['7']]), rect: { top: 0, bottom: 1, left: 1, right: 3 } }))
    assert.deepEqual(p.rows.map((r) => r.cells.map((c) => c.propertyId)), [['n', 's'], ['n', 's']])
    assert.equal(p.creates.length, 0)
  })

  test('★ 넘친 열은 버리고 세며 · 모자란 행은 새로 만든다(그룹 값을 받는다)', () => {
    const p = ok(planPaste({ ...base, groupCells: [{ propertyId: 's', text: '묶음' }], clip: clip([['a', 'b'], ['c', 'd']]), rect: { top: 1, bottom: 1, left: 3, right: 3 } }))
    assert.equal(p.droppedCols, 1)
    assert.deepEqual(p.rows, [{ rowId: 'r2', cells: [{ propertyId: 's', text: 'a' }] }])
    assert.deepEqual(p.creates, [{ cells: [{ propertyId: 's', text: 'c' }] }])
    const blank = ok(planPaste({ ...base, groupCells: [{ propertyId: 's', text: '묶음' }], clip: clip([['x'], ['']]), rect: { top: 1, bottom: 1, left: 3, right: 3 } }))
    assert.deepEqual(blank.creates, [{ cells: [{ propertyId: 's', text: '묶음' }] }])
  })

  test('아직 안 불러온 행이 있으면 새로 만들지 않고 · 만들 권한이 없으면 있는 행에만', () => {
    const input = { ...base, clip: clip([['a'], ['b']]), rect: { top: 1, bottom: 1, left: 0, right: 0 } }
    assert.deepEqual(planPaste({ ...input, hasMore: true }), { ok: false, message: HAS_MORE_MESSAGE })
    const p = ok(planPaste({ ...input, canCreate: false }))
    assert.equal(p.droppedRows, 1)
    assert.equal(p.creates.length, 0)
  })

  test('값은 같은 소스 · 같은 타입일 때만 그대로 — 선택은 같은 속성이어야 한다', () => {
    const value = { type: 'number', number: 1 }
    const from = (dataSourceId: string, propertyId: string, type: string) => ({
      source: { dataSourceId, columns: [{ propertyId, type }] },
      rows: [[{ text: '1', value }]],
    })
    const at = (c: number) => ({ top: 0, bottom: 0, left: c, right: c })
    assert.deepEqual(ok(planPaste({ ...base, clip: from('ds', 'other', 'number'), rect: at(1) })).rows[0]!.cells, [{ propertyId: 'n', value }])
    assert.deepEqual(ok(planPaste({ ...base, clip: from('else', 'n', 'number'), rect: at(1) })).rows[0]!.cells, [{ propertyId: 'n', text: '1' }])
    assert.deepEqual(ok(planPaste({ ...base, clip: from('ds', 'other', 'select'), rect: at(3) })).rows[0]!.cells, [{ propertyId: 's', text: '1' }])
  })

  test('상한 — 행 수', () => {
    const many = clip(Array.from({ length: MAX_PASTE_ROWS + 1 }, () => ['a']))
    assert.deepEqual(planPaste({ ...base, clip: many, rect: { top: 0, bottom: 0, left: 0, right: 0 } }), { ok: false, message: overLimitMessage })
  })

  test('비우기 — 쓸 수 있는 칸만 빈 글', () => {
    const p = ok(planClear({ top: 0, bottom: 1, left: 1, right: 2 }, ['r1', 'r2'], columns))
    assert.deepEqual(p.rows, [
      { rowId: 'r1', cells: [{ propertyId: 'n', text: '' }] },
      { rowId: 'r2', cells: [{ propertyId: 'n', text: '' }] },
    ])
  })
})

describe('결과 글', () => {
  test('붙인 것 · 새 행 · 읽지 못한 값 · 넘친 열', () => {
    assert.equal(
      pasteSummary('paste', { pasted: 12, created: 3, unreadable: 2, droppedCols: 1, droppedRows: 0, skippedRows: 0 }),
      '12칸을 붙였습니다 · 새 행 3개 · 읽지 못한 값 2칸 · 넘친 열 1개',
    )
    assert.equal(pasteSummary('clear', { pasted: 4, created: 0, unreadable: 0, droppedCols: 0, droppedRows: 0, skippedRows: 1 }), '4칸을 비웠습니다 · 지워진 행 1개 건너뜀')
    assert.equal(undoSummary({ keptCells: 0, keptRows: 0, skippedRows: 0 }), '되돌렸습니다')
    assert.equal(undoSummary({ keptCells: 2, keptRows: 1, skippedRows: 0 }), '되돌렸습니다 · 그 사이 바뀐 2칸은 두었습니다 · 그 사이 바뀐 새 행 1개는 두었습니다')
  })
})
