/**
 * 표 컴포넌트의 배치 규칙 — 보드 4c-2조각(List · F-04-04) · 템플릿 6c-3조각(record · F-08-02), DOM 없음
 *
 * 이 파일이 지키는 것.
 *
 *   ① List 는 제목이 맨 앞이다 — 뷰의 컬럼 순서와 무관하게. 표는 건드리지 않는다
 *   ② **빈 칸은 접는다**(F-04-04 "빈 배지 렌더 금지") — 단 선택 · 편집 중인 칸은 비어 있어도 보인다
 *   ③ 제목은 비어도, 체크박스는 `false` 여도 접지 않는다
 *   ④ **`record` 는 반대다** — 제목과 rollup 을 빼고, 남은 것은 비어 있어도 **접지 않는다**(채우는 화면이다)
 *
 * 반사실(HANDOFF §3.3-157): `active` 예외를 빼면 ② 의 "선택된 빈 칸" 이, 체크박스를 빈 값으로 보면 ③ 이 실패한다.
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  LIST_MORE_CHIP_PX,
  LIST_TITLE_MIN_PX,
  fitListBadges,
  isCollapsed,
  isRelationCollapsed,
  isRollupCollapsed,
  listColumns,
  variantOf,
} from './list-layout.ts'
import { emptyValue, type CellValue, type MvpPropertyType } from './property-types.ts'
import { textRun } from '../contracts/rich-text.ts'

describe('variantOf', () => {
  test('list 만 list 이고 나머지(table · 모르는 값)는 table 이다', () => {
    assert.equal(variantOf('list'), 'list')
    assert.equal(variantOf('table'), 'table')
    assert.equal(variantOf('calendar'), 'table')
  })
})

describe('listColumns', () => {
  const columns: { id: string; type: MvpPropertyType }[] = [
    { id: 'a', type: 'number' },
    { id: 't', type: 'title' },
    { id: 'b', type: 'status' },
  ]

  test('★ List 는 제목이 맨 앞 — 나머지는 뷰 순서 그대로', () => {
    assert.deepEqual(listColumns('list', columns).map((c) => c.id), ['t', 'a', 'b'])
  })

  test('표는 뷰 순서 그대로다 · 원래 배열을 바꾸지 않는다', () => {
    assert.deepEqual(listColumns('table', columns).map((c) => c.id), ['a', 't', 'b'])
    listColumns('list', columns)
    assert.deepEqual(columns.map((c) => c.id), ['a', 't', 'b'])
  })
})

describe('isCollapsed', () => {
  const filled: Record<Exclude<MvpPropertyType, 'title'>, CellValue> = {
    rich_text: { type: 'rich_text', rich_text: [textRun('메모')] },
    number: { type: 'number', number: 0 },
    select: { type: 'select', select: { id: 'o' } },
    status: { type: 'status', status: { id: 'o' } },
    checkbox: { type: 'checkbox', checkbox: true },
    date: { type: 'date', date: { start: '2026-09-20' } },
    people: { type: 'people', people: [{ id: 'u' }] },
    multi_select: { type: 'multi_select', multi_select: [{ id: 'o' }] },
    url: { type: 'url', url: 'https://example.com' },
    email: { type: 'email', email: 'a@example.com' },
    phone_number: { type: 'phone_number', phone_number: '010-0000-0000' },
    files: { type: 'files', files: [{ id: 'f', name: '사진.png' }] },
    place: { type: 'place', place: { name: '서울', address: '', lat: 37.5, lng: 127 } },
  }

  test('표에서는 아무것도 접지 않는다', () => {
    for (const type of Object.keys(filled) as (keyof typeof filled)[]) {
      assert.equal(isCollapsed('table', type, emptyValue(type), false), false, type)
    }
  })

  test('★ List 에서 빈 칸은 접고 값이 있는 칸은 세운다 — 숫자 0 도 값이다', () => {
    for (const type of ['rich_text', 'number', 'select', 'status', 'date', 'people', 'multi_select', 'url', 'email', 'phone_number', 'files', 'place'] as const) {
      assert.equal(isCollapsed('list', type, emptyValue(type), false), true, `빈 ${type}`)
      assert.equal(isCollapsed('list', type, filled[type], false), false, `값 있는 ${type}`)
    }
  })

  test('★ 선택 · 편집 중인 칸은 비어 있어도 보인다 — 키보드로 옮겨 간 자리가 화면에 있어야 한다', () => {
    for (const type of ['rich_text', 'number', 'select', 'status', 'date'] as const) {
      assert.equal(isCollapsed('list', type, emptyValue(type), true), false, type)
    }
  })

  test('★ 체크박스는 false 여도 접지 않는다 — 접으면 누를 곳이 없다', () => {
    assert.equal(isCollapsed('list', 'checkbox', { type: 'checkbox', checkbox: false }, false), false)
    assert.equal(isCollapsed('list', 'checkbox', filled.checkbox, false), false)
  })

  test('제목은 비어도 접지 않는다 — 항목이 사라지면 안 된다', () => {
    assert.equal(isCollapsed('list', 'title', emptyValue('title'), false), false)
  })
})

describe('isRelationCollapsed (relation 5b-1)', () => {
  const none = { type: 'relation' as const, relation: [], count: 0 }
  // 캐시의 id 가 전부 볼 수 없는 행이어도 count 는 남는다 — 화면이 "볼 수 없는 연결 N개"를 말한다.
  const hiddenOnly = { type: 'relation' as const, relation: [{ id: 'x' }], count: 1 }

  test('★ 연결이 하나도 없을 때만 접는다 — 개수를 본다(그릴 수 있는 칩의 수가 아니다)', () => {
    assert.equal(isRelationCollapsed('list', none, false), true)
    assert.equal(isRelationCollapsed('list', hiddenOnly, false), false)
  })

  test('선택된 칸 · 표에서는 접지 않는다', () => {
    assert.equal(isRelationCollapsed('list', none, true), false)
    assert.equal(isRelationCollapsed('table', none, false), false)
  })
})

describe('isRollupCollapsed (rollup 5c-2)', () => {
  const filled = { state: 'ok', result: { kind: 'number', number: 3 }, hidden: 0 } as const
  const none = { state: 'ok', result: { kind: 'number', number: null }, hidden: 0 } as const

  test('★ 그릴 것이 없으면 접는다 — **아직 받지 못한 칸도** 접는다(받으면 그때 선다)', () => {
    assert.equal(isRollupCollapsed('list', undefined, false), true)
    assert.equal(isRollupCollapsed('list', none, false), true)
    assert.equal(isRollupCollapsed('list', filled, false), false)
  })

  test('선택된 칸은 비어 있어도 선다 · 표는 접지 않는다', () => {
    assert.equal(isRollupCollapsed('list', undefined, true), false)
    assert.equal(isRollupCollapsed('table', undefined, false), false)
  })

  test('0 은 값이다 — 접지 않는다', () => {
    assert.equal(isRollupCollapsed('list', { state: 'ok', result: { kind: 'number', number: 0 }, hidden: 0 }, false), false)
  })
})

// ── record — 한 행을 세로로 펼친 모양 (템플릿 6c-3 · F-08-02) ──────────

describe('record — 템플릿 편집 화면의 모양', () => {
  const columns: { id: string; type: string }[] = [
    { id: 'a', type: 'number' },
    { id: 't', type: 'title' },
    { id: 'r', type: 'rollup' },
    { id: 'b', type: 'status' },
    { id: 'rel', type: 'relation' },
  ]

  test('★ 제목과 rollup 을 뺀다 — 나머지는 뷰 순서 그대로', () => {
    assert.deepEqual(listColumns('record', columns).map((c) => c.id), ['a', 'b', 'rel'])
  })

  test('제목을 빼는 것은 record 뿐이다 — 표 · List 는 그대로 들고 있다', () => {
    assert.ok(listColumns('table', columns).some((c) => c.type === 'title'))
    assert.ok(listColumns('list', columns).some((c) => c.type === 'title'))
    assert.ok(listColumns('table', columns).some((c) => c.type === 'rollup'))
  })

  test('★ 빈 칸을 접지 않는다 — 채우는 화면이라 보이지 않으면 채울 곳이 없다', () => {
    // List 는 같은 값을 접는다. 그 대비가 이 규칙의 전부다.
    assert.equal(isCollapsed('list', 'number', emptyValue('number'), false), true)
    assert.equal(isCollapsed('record', 'number', emptyValue('number'), false), false)

    assert.equal(isRelationCollapsed('list', { type: 'relation', relation: [], count: 0 }, false), true)
    assert.equal(isRelationCollapsed('record', { type: 'relation', relation: [], count: 0 }, false), false)

    assert.equal(isRollupCollapsed('list', undefined, false), true)
    assert.equal(isRollupCollapsed('record', undefined, false), false)
  })

  test('뷰 종류에서는 나오지 않는다 — 화면이 직접 고른다', () => {
    for (const type of ['table', 'list', 'board', 'calendar', '']) {
      assert.notEqual(variantOf(type), 'record', type)
    }
  })
})

describe('fitListBadges (LV-1)', () => {
  // 제목 200 + 배지마다 (gap 4 + 폭 100) · 칩 (gap 4 + 40)
  const base = { title: 200, gap: 4, more: 40 }

  test('다 들어가면 숨기지 않는다 — 칩도 없다', () => {
    assert.deepEqual(fitListBadges({ ...base, available: 200 + 3 * 104, widths: [100, 100, 100] }), [])
    assert.deepEqual(fitListBadges({ ...base, available: 0, widths: [] }), [])
  })

  test('넘치면 뒤쪽부터 숨긴다', () => {
    // 배지 2개(208) + 제목 200 + 칩 44 = 452 ≤ 460 (셋이면 556)
    assert.deepEqual(fitListBadges({ ...base, available: 460, widths: [100, 100, 100, 100] }), [2, 3])
  })

  test('칩의 폭을 넣으면 하나 더 숨는다', () => {
    const w4 = [100, 100, 100, 100]
    // 넷이 딱 맞는 폭(200+416=616)이면 칩이 없다 · 1 모자라면 하나 숨기고 칩(200+312+44=556)
    assert.deepEqual(fitListBadges({ ...base, available: 616, widths: w4 }), [])
    assert.deepEqual(fitListBadges({ ...base, available: 615, widths: w4 }), [3])
    assert.deepEqual(fitListBadges({ ...base, available: 556, widths: w4 }), [3])
    // 555 — 칩이 없었다면 셋(512)이 들어갈 폭이지만 칩 폭을 넣으면 하나 더 숨는다
    assert.deepEqual(fitListBadges({ ...base, available: 555, widths: w4 }), [2, 3])
    assert.deepEqual(fitListBadges({ ...base, available: 540, widths: w4 }), [2, 3])
    // 칩이 배지보다 넓으면: 배지 30 짜리 둘 — 숨겨도 칩(44)이 더 들어와 둘 다 숨긴다
    assert.deepEqual(fitListBadges({ ...base, available: 200 + 2 * 34 - 1, widths: [30, 30] }), [0, 1])
  })

  test('제목의 최소 폭은 배지에 내주지 않는다', () => {
    assert.deepEqual(fitListBadges({ ...base, available: 200, widths: [10, 10] }), [0, 1])
    assert.deepEqual(fitListBadges({ ...base, available: 100, widths: [10] }), [0])
  })

  test('keep 이 뒤쪽이면 그 앞의 것을 대신 숨긴다', () => {
    // keep 없이는 [2,3] — 3 을 지켜야 하면 3 은 남기고 앞의 것을 숨긴다(2 → 1)
    assert.deepEqual(fitListBadges({ ...base, available: 460, widths: [100, 100, 100, 100], keep: [3] }), [1, 2])
    assert.deepEqual(fitListBadges({ ...base, available: 460, widths: [100, 100, 100, 100], keep: new Set([0, 3]) }), [1, 2])
  })

  test('keep 하나만으로도 넘치면 나머지를 다 숨기고 그 칸은 남긴다', () => {
    assert.deepEqual(fitListBadges({ ...base, available: 250, widths: [100, 400, 100], keep: [1] }), [0, 2])
  })

  test('폭 0 · 잴 수 없는 폭은 0 으로 본다', () => {
    assert.deepEqual(fitListBadges({ ...base, available: 0, widths: [100, 100] }), [0, 1])
    assert.deepEqual(fitListBadges({ ...base, available: 208, widths: [0, Number.NaN] }), [])
    assert.deepEqual(fitListBadges({ title: 0, gap: 0, more: 0, available: 0, widths: [5] }), [0])
  })

  test('상수 — 제목 최소 폭은 12rem', () => {
    assert.equal(LIST_TITLE_MIN_PX, 192)
    assert.equal(LIST_MORE_CHIP_PX, 44)
  })
})
