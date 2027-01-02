/**
 * 필터 · 정렬 패널의 초안 — W8-b (F-04-09 · F-04-10, DB 없음)
 *
 * 이 파일이 지키는 것.
 *
 *   ① **어떤 저장 트리든 그대로 읽고 돌려준다**(FG-1) — OR · 중첩도 뜻이 안 바뀐다. 상한을 넘는 트리만 편집 불가
 *   ② **덜 찬 규칙은 보내지 않는다** — 타이핑 중인 규칙이 나머지 저장을 막지 않는다
 *   ③ **지워진 속성의 규칙 · 정렬은 저장 전에 뺀다** — 서버의 쓰기 검증이 통째로 거부한다
 *   ④ 만든 필터 · 정렬은 **서버와 같은 검증 함수**를 통과한다
 */

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import {
  addItem,
  addSort,
  addSubGroup,
  canAddGroup,
  describeFilterChips,
  describeRule,
  draftGroup,
  draftRule,
  filterLeaves,
  filterPeopleIds,
  filterRowIds,
  isComplete,
  liveSorts,
  moveSort,
  readDraft,
  removeItem,
  replaceRule,
  ruleFor,
  rowTitleLabel,
  setGroupOp,
  sortFirst,
  toFilterTree,
  withOperator,
  type DraftGroup,
  type FilterRule,
  type RuleColumn,
} from './filter-draft.ts'
import { toFilter } from '../testing/flat-filter.ts'
import {
  MAX_FILTER_DEPTH,
  MAX_FILTER_GROUP_ITEMS,
  MAX_SORT_KEYS,
  validateFilter,
  validateSorts,
  type FilterNode,
  type SortKey,
} from './filter.ts'
import type { OperatorCatalogEntry } from './operator-catalog.ts'
import type { MvpPropertyType } from './property-types.ts'

// 마이그레이션 0015 시딩의 일부. 실제 표와의 일치는 filter.db.test.ts 가 본다.
const catalog: OperatorCatalogEntry[] = [
  { propertyType: 'rich_text', operator: 'contains', arity: 1, label: '포함' },
  { propertyType: 'rich_text', operator: 'is_empty', arity: 0, label: '비어 있음' },
  { propertyType: 'number', operator: 'equals', arity: 1, label: '같음' },
  { propertyType: 'number', operator: 'greater_than', arity: 1, label: '초과' },
  { propertyType: 'number', operator: 'is_empty', arity: 0, label: '비어 있음' },
  { propertyType: 'checkbox', operator: 'equals', arity: 1, label: '이다' },
  { propertyType: 'select', operator: 'equals', arity: 1, label: '같음' },
  { propertyType: 'date', operator: 'before', arity: 1, label: '이전' },
]

const types = new Map<string, MvpPropertyType>([
  ['memo', 'rich_text'],
  ['qty', 'number'],
  ['done', 'checkbox'],
  ['status', 'select'],
  ['due', 'date'],
])

const A = { property_id: 'qty', operator: 'equals', value: 3 }
const B = { property_id: 'qty', operator: 'equals', value: 4 }
const C = { property_id: 'memo', operator: 'is_empty' }

/** 읽었다가 그대로 저장 트리로 돌려준다 — 편집할 수 없으면 `undefined`. */
const roundTrip = (filter: FilterNode | null): FilterNode | null | undefined => {
  const read = readDraft(filter)
  return read.editable ? toFilterTree(read.root, types, catalog) : undefined
}

describe('readDraft — ① 어떤 저장 트리든 그대로 읽는다 (FG-1)', () => {
  test('필터가 없으면 빈 AND 그룹이다', () => {
    const read = readDraft(null)
    assert.ok(read.editable)
    assert.equal(read.root.op, 'and')
    assert.equal(read.root.items.length, 0)
    assert.equal(roundTrip(null), null)
  })

  test('규칙 하나(그룹 없음)는 그 규칙을 든 AND 그룹이다', () => {
    assert.deepEqual(roundTrip(A), { op: 'and', children: [A] })
  })

  test('★ 평평한 AND 의 왕복은 예전과 같다 — 저장 모양이 안 바뀐다', () => {
    const flat: FilterNode = { op: 'and', children: [A, C] }
    assert.deepEqual(roundTrip(flat), flat)
    // 예전의 `toFilter(규칙 목록)` 과 같은 결과다
    assert.deepEqual(toFilter([A, C], types, catalog), flat)
  })

  test('★ OR 그룹을 읽고 그대로 돌려준다 — 뜻이 바뀌지 않는다', () => {
    const or: FilterNode = { op: 'or', children: [A, B] }
    assert.deepEqual(roundTrip(or), or)
  })

  test('★ 중첩 트리를 읽고 그대로 돌려준다 — A 그리고 (B 또는 C)', () => {
    const tree: FilterNode = { op: 'and', children: [A, { op: 'or', children: [B, C] }] }
    assert.deepEqual(roundTrip(tree), tree)
    // 단일 항목 OR 도 사용자가 만든 모양 그대로다
    const single: FilterNode = { op: 'or', children: [A] }
    assert.deepEqual(roundTrip(single), single)
  })

  test('★ 그룹 깊이 상한을 넘는 트리만 편집할 수 없다 — 루트 그룹이 layer 1 · 규칙은 층이 아니다(쓰기 검증과 같다)', () => {
    const nest = (groups: number): FilterNode => (groups === 0 ? A : { op: 'and', children: [nest(groups - 1)] })
    assert.ok(readDraft(nest(0)).editable)
    assert.ok(readDraft(nest(MAX_FILTER_DEPTH)).editable)
    assert.equal(readDraft(nest(MAX_FILTER_DEPTH + 1)).editable, false)
    // 읽을 수 있는 트리는 쓰기 검증도 통과한다
    assert.deepEqual(validateFilter(nest(MAX_FILTER_DEPTH), types), [])
    assert.notDeepEqual(validateFilter(nest(MAX_FILTER_DEPTH + 1), types), [])
  })

  test('★ 한 그룹의 항목 상한을 넘는 트리는 편집할 수 없다', () => {
    const many = (n: number): FilterNode => ({ op: 'and', children: Array.from({ length: n }, () => A) })
    assert.ok(readDraft(many(MAX_FILTER_GROUP_ITEMS)).editable)
    assert.equal(readDraft(many(MAX_FILTER_GROUP_ITEMS + 1)).editable, false)
  })

  test('filterLeaves — 깊이와 상관없이 규칙을 차례대로', () => {
    assert.deepEqual(filterLeaves(null), [])
    assert.deepEqual(filterLeaves(A), [A])
    assert.deepEqual(filterLeaves({ op: 'and', children: [A, { op: 'or', children: [B, C] }] }), [A, B, C])
  })
})

describe('초안 편집 — 그룹 더하기 · 지우기 · op 바꾸기 (FG-1)', () => {
  const rule = draftRule

  test('★ 그룹의 op 를 바꾸면 그 그룹 전체가 바뀐다 — 다른 그룹은 그대로', () => {
    const inner = draftGroup('and', [rule(B), rule(C)])
    const root = draftGroup('and', [rule(A), inner])
    const changed = setGroupOp(root, inner.key, 'or')
    assert.deepEqual(toFilterTree(changed, types, catalog), { op: 'and', children: [A, { op: 'or', children: [B, C] }] })
    assert.deepEqual(toFilterTree(setGroupOp(root, root.key, 'or'), types, catalog), {
      op: 'or',
      children: [A, { op: 'and', children: [B, C] }],
    })
  })

  test('그룹 더하기는 깊이 상한에서 멈춘다 — 루트(1)와 2층 그룹은 되고, 3층 그룹은 안 된다', () => {
    assert.equal(canAddGroup(1), true)
    assert.equal(canAddGroup(2), true)
    assert.equal(canAddGroup(3), false)
    const root = draftGroup('and', [rule(A)])
    const withGroup = addSubGroup(root, root.key, 1)
    assert.equal(withGroup.items.length, 2)
    const sub = withGroup.items[1] as DraftGroup
    const withGrand = addSubGroup(withGroup, sub.key, 2)
    assert.notEqual(withGrand, withGroup)
    const grand = (withGrand.items[1] as DraftGroup).items[0] as DraftGroup
    assert.equal(addSubGroup(withGrand, grand.key, 3), withGrand)
  })

  test('항목 상한이면 더하지 않는다', () => {
    const full = draftGroup('and', Array.from({ length: MAX_FILTER_GROUP_ITEMS }, () => rule(A)))
    assert.equal(addItem(full, full.key, rule(B)), full)
  })

  test('규칙 · 그룹을 지우고 규칙을 바꾼다', () => {
    const r1 = rule(A)
    const inner = draftGroup('or', [rule(B), rule(C)])
    const root = draftGroup('and', [r1, inner])
    assert.deepEqual(toFilterTree(removeItem(root, inner.key), types, catalog), { op: 'and', children: [A] })
    assert.deepEqual(toFilterTree(replaceRule(root, r1.key, B), types, catalog), {
      op: 'and',
      children: [B, { op: 'or', children: [B, C] }],
    })
  })

  test('칩 — 평평한 AND 는 규칙마다 · OR 은 한 줄 · 하위 그룹은 괄호', () => {
    const say = (r: FilterRule) => r.property_id
    assert.deepEqual(describeFilterChips({ op: 'and', children: [A, C] }, say), ['qty', 'memo'])
    assert.deepEqual(describeFilterChips({ op: 'or', children: [A, C] }, say), ['qty 또는 memo'])
    assert.deepEqual(describeFilterChips({ op: 'and', children: [A, { op: 'or', children: [B, C] }] }, say), ['qty', '(qty 또는 memo)'])
    assert.deepEqual(describeFilterChips(null, say), [])
  })
})

describe('toFilterTree — 덜 찬 규칙 · 빈 그룹 · 한 항목 그룹 (FG-1)', () => {
  const draft = draftRule

  test('★ 덜 찬 규칙과 빈 그룹은 뺀다 — 루트가 비면 null', () => {
    const half = { property_id: 'qty', operator: 'equals' }
    const root = draftGroup('or', [draft(A), draft(half), draftGroup('and', [draft(half)]), draftGroup('and')])
    assert.deepEqual(toFilterTree(root, types, catalog), { op: 'or', children: [A] })
    assert.equal(toFilterTree(draftGroup('and', [draftGroup('and', [draft(half)])]), types, catalog), null)
  })

  test('★ 항목이 하나뿐인 하위 그룹은 그대로 둔다 · 서버 쓰기 검증을 통과한다', () => {
    const root = draftGroup('and', [draft(A), draftGroup('or', [draft(B)])])
    const tree = toFilterTree(root, types, catalog)
    assert.deepEqual(tree, { op: 'and', children: [A, { op: 'or', children: [B] }] })
    assert.deepEqual(validateFilter(tree, types), [])
  })

  test('★ 깊이 상한을 넘는 그룹은 저장 트리에 안 든다', () => {
    const l4 = draftGroup('and', [draft(C)])
    const l3 = draftGroup('and', [draft(B), l4])
    const deep = draftGroup('and', [draft(A), draftGroup('and', [l3])])
    const tree = toFilterTree(deep, types, catalog)
    // 3층 그룹(l3)은 규칙을 가질 수 있고, 4층(l4)은 빠진다
    assert.deepEqual(tree, { op: 'and', children: [A, { op: 'and', children: [{ op: 'and', children: [B] }] }] })
    assert.deepEqual(validateFilter(tree, types), [])
  })
})

describe('toFilter — ② 덜 찬 규칙 · ③ 지워진 속성', () => {
  test('★ 값이 없는 규칙은 빼고 나머지를 저장한다', () => {
    const filter = toFilter(
      [
        { property_id: 'qty', operator: 'greater_than', value: 10 },
        { property_id: 'memo', operator: 'contains' }, // 타이핑 전
        { property_id: 'memo', operator: 'contains', value: '' }, // 지운 뒤
      ],
      types,
      catalog,
    )
    assert.deepEqual(filter, { op: 'and', children: [{ property_id: 'qty', operator: 'greater_than', value: 10 }] })
  })

  test('값이 필요 없는 연산자는 값 없이도 완성이고, 남은 값을 싣지 않는다', () => {
    const filter = toFilter([{ property_id: 'memo', operator: 'is_empty', value: '옛 값' }], types, catalog)
    assert.deepEqual(filter, { op: 'and', children: [{ property_id: 'memo', operator: 'is_empty' }] })
  })

  test('★ 지워진 속성의 규칙은 뺀다 — 그대로 보내면 다른 규칙의 저장까지 거부된다', () => {
    const filter = toFilter(
      [
        { property_id: 'gone', operator: 'equals', value: 1 },
        { property_id: 'qty', operator: 'equals', value: 1 },
      ],
      types,
      catalog,
    )
    assert.deepEqual(filter, { op: 'and', children: [{ property_id: 'qty', operator: 'equals', value: 1 }] })
  })

  test('그 타입에 없는 연산자는 뺀다', () => {
    assert.equal(toFilter([{ property_id: 'done', operator: 'contains', value: true }], types, catalog), null)
  })

  test('남는 규칙이 없으면 null — "필터 없음"이다', () => {
    assert.equal(toFilter([], types, catalog), null)
    assert.equal(toFilter([{ property_id: 'memo', operator: 'contains' }], types, catalog), null)
  })

  test('★ 만든 필터는 서버의 쓰기 검증을 통과한다', () => {
    const filter = toFilter(
      [
        { property_id: 'qty', operator: 'greater_than', value: 10 },
        { property_id: 'done', operator: 'equals', value: true },
        { property_id: 'status', operator: 'equals', value: 'opt-1' },
        { property_id: 'due', operator: 'before', value: '2026-09-13' },
        { property_id: 'memo', operator: 'is_empty' },
        { property_id: 'gone', operator: 'equals', value: 1 },
      ],
      types,
      catalog,
    )
    assert.ok(filter !== null)
    assert.deepEqual(validateFilter(filter, types), [])
  })
})

describe('규칙 편집', () => {
  test('속성을 고르면 그 타입의 첫 연산자가 되고 값은 비어 있다', () => {
    assert.deepEqual(ruleFor('qty', 'number', catalog), { property_id: 'qty', operator: 'equals' })
    assert.equal(isComplete(ruleFor('qty', 'number', catalog), 'number', catalog), false)
  })

  test('체크박스는 true 로 시작해 곧바로 완성이다', () => {
    const rule = ruleFor('done', 'checkbox', catalog)
    assert.deepEqual(rule, { property_id: 'done', operator: 'equals', value: true })
    assert.equal(isComplete(rule, 'checkbox', catalog), true)
  })

  test('값이 필요 없는 연산자로 바꾸면 값을 버린다', () => {
    const rule = withOperator({ property_id: 'qty', operator: 'equals', value: 3 }, 'is_empty', 'number', catalog)
    assert.deepEqual(rule, { property_id: 'qty', operator: 'is_empty' })
  })

  test('값이 필요한 연산자끼리 바꾸면 값을 남긴다', () => {
    const rule = withOperator({ property_id: 'qty', operator: 'equals', value: 3 }, 'greater_than', 'number', catalog)
    assert.deepEqual(rule, { property_id: 'qty', operator: 'greater_than', value: 3 })
  })

  test('★ "이 페이지"(EP-1)는 "포함"에만 선다 — 다른 연산자로 바꾸면 값을 버린다', () => {
    const here = { property_id: 'rel', operator: 'contains', value: { $context: 'current_page' } }
    assert.deepEqual(withOperator(here, 'does_not_contain', 'relation', catalog), { property_id: 'rel', operator: 'does_not_contain' })
    assert.deepEqual(withOperator(here, 'contains', 'relation', catalog), here)
    assert.equal(rowTitleLabel(here.value, {}), '이 페이지')
  })
})

describe('describeRule — 칩의 요약', () => {
  const status: RuleColumn = {
    propertyId: 'status',
    name: '상태',
    type: 'select',
    options: [{ id: 'opt-1', name: '진행 중', color: 'blue' }],
  }

  test('속성 · 연산자 라벨 · 값', () => {
    assert.equal(describeRule({ property_id: 'status', operator: 'equals', value: 'opt-1' }, status, catalog), '상태 · 같음 · 진행 중')
  })

  test('★ select 는 옵션 이름을, 지워진 옵션이면 그렇다고 말한다 (F-03-17)', () => {
    assert.equal(describeRule({ property_id: 'status', operator: 'equals', value: 'gone' }, status, catalog), '상태 · 같음 · 지워진 옵션')
  })

  test('★ 지워진 속성의 규칙은 무시된다고 말한다 — 조용히 사라지지 않는다', () => {
    assert.equal(describeRule({ property_id: 'gone', operator: 'equals', value: 1 }, undefined, catalog), '지워진 속성 (무시됨)')
  })

  test('★ 숫자 값은 속성의 표시 형식으로(NF-1)', () => {
    const price: RuleColumn = { propertyId: 'price', name: '값', type: 'number', options: [], numberFormat: 'won' }
    assert.equal(describeRule({ property_id: 'price', operator: 'equals', value: 1200 }, price, catalog), '값 · 같음 · ₩1,200')
    const rate: RuleColumn = { ...price, numberFormat: 'percent' }
    assert.equal(describeRule({ property_id: 'price', operator: 'equals', value: 0.07 }, rate, catalog), '값 · 같음 · 7%')
  })

  test('값이 없는 연산자 · 아직 값을 안 넣은 규칙 · 날짜 · 체크박스', () => {
    const qty: RuleColumn = { propertyId: 'qty', name: '수량', type: 'number', options: [] }
    const due: RuleColumn = { propertyId: 'due', name: '마감', type: 'date', options: [] }
    const done: RuleColumn = { propertyId: 'done', name: '완료', type: 'checkbox', options: [] }
    assert.equal(describeRule({ property_id: 'qty', operator: 'is_empty' }, qty, catalog), '수량 · 비어 있음')
    assert.equal(describeRule({ property_id: 'qty', operator: 'equals' }, qty, catalog), '수량 · 같음 · …')
    assert.equal(describeRule({ property_id: 'due', operator: 'before', value: '2026-09-13' }, due, catalog), '마감 · 이전 · 2026년 9월 13일')
    assert.equal(describeRule({ property_id: 'done', operator: 'equals', value: false }, done, catalog), '완료 · 이다 · 체크 안 됨')
  })

  test('★ 사람 값은 이름으로 · 이름 지도에 없으면 "떠난 사용자"(6g-2b) · 원형의 이름은 이름이 아니다', () => {
    const owner: RuleColumn = { propertyId: 'owner', name: '담당', type: 'people', options: [] }
    const peopleCatalog: OperatorCatalogEntry[] = [{ propertyType: 'people', operator: 'contains', arity: 1, label: '포함' }]
    const rule = (value: string) => ({ property_id: 'owner', operator: 'contains', value })
    assert.equal(describeRule(rule('u-1'), owner, peopleCatalog, { 'u-1': '김하나' }), '담당 · 포함 · 김하나')
    assert.equal(describeRule(rule('u-2'), owner, peopleCatalog, { 'u-1': '김하나' }), '담당 · 포함 · 떠난 사용자')
    assert.equal(describeRule(rule('constructor'), owner, peopleCatalog), '담당 · 포함 · 떠난 사용자')
    assert.equal(
      describeRule({ property_id: 'owner', operator: 'contains', value: { $context: 'me' } }, owner, peopleCatalog, { 'u-1': '김하나' }),
      '담당 · 포함 · 나',
      '"나"(6g-2c)',
    )
  })
})

describe('filterPeopleIds — 이름을 물을 사람', () => {
  test('사람 속성의 값만 · 겹치지 않게 · 값이 없는 규칙은 빼고', () => {
    const peopleTypes = new Map([...types, ['owner', 'people' as const], ['reviewer', 'people' as const]])
    assert.deepEqual(
      filterPeopleIds(
        [
          { property_id: 'owner', operator: 'contains', value: 'u-1' },
          { property_id: 'reviewer', operator: 'does_not_contain', value: 'u-1' },
          { property_id: 'reviewer', operator: 'contains', value: 'u-2' },
          { property_id: 'owner', operator: 'is_empty' },
          { property_id: 'memo', operator: 'contains', value: 'u-3' },
        ],
        peopleTypes,
      ),
      ['u-1', 'u-2'],
    )
  })
})

describe('정렬', () => {
  const asc = (id: string): SortKey => ({ property_id: id, direction: 'asc' })

  test('더하면 오름차순으로 뒤에 붙는다', () => {
    assert.deepEqual(addSort([asc('qty')], 'due'), [asc('qty'), asc('due')])
  })

  test('★ 같은 속성은 두 번 넣지 않는다 — 서버도 거부한다', () => {
    assert.deepEqual(addSort([asc('qty')], 'qty'), [asc('qty')])
  })

  test('상한을 넘기지 않는다', () => {
    const full = ['qty', 'due', 'memo'].map(asc)
    assert.equal(full.length, MAX_SORT_KEYS)
    assert.deepEqual(addSort(full, 'status'), full)
  })

  test('우선순위를 한 칸 옮기고, 끝에서는 그대로다', () => {
    const s = ['qty', 'due', 'memo'].map(asc)
    assert.deepEqual(moveSort(s, 2, -1).map((k) => k.property_id), ['qty', 'memo', 'due'])
    assert.deepEqual(moveSort(s, 0, -1), s)
    assert.deepEqual(moveSort(s, 2, 1), s)
  })

  test('★ 머리 메뉴의 정렬은 그 속성을 첫 키로 둔다 — 뒤에 붙이면 눌러도 변화가 없어 보인다', () => {
    const s = [asc('qty'), asc('due')]
    assert.deepEqual(sortFirst(s, 'due', 'desc'), [{ property_id: 'due', direction: 'desc' }, asc('qty')])
    assert.deepEqual(sortFirst(['qty', 'due', 'memo'].map(asc), 'status', 'asc').map((k) => k.property_id), ['status', 'qty', 'due'])
  })

  test('★ 지워진 속성의 정렬 키를 뺀다 (F-04-10) — 결과는 서버 검증을 통과한다', () => {
    const s = liveSorts([asc('gone'), asc('qty')], types)
    assert.deepEqual(s, [asc('qty')])
    assert.deepEqual(validateSorts(s, types), [])
    assert.ok(validateSorts([asc('gone'), asc('qty')], types).length > 0, '빼지 않으면 서버가 거부한다')
  })
})

describe('status 의 그룹 단위 (10n-23)', () => {
  const statusCatalog: OperatorCatalogEntry[] = [
    { propertyType: 'status', operator: 'equals', arity: 1, label: '같음' },
    { propertyType: 'status', operator: 'is_empty', arity: 0, label: '비어 있음' },
    { propertyType: 'status', operator: 'group_is', arity: 1, label: '그룹이 같음' },
    { propertyType: 'status', operator: 'group_is_not', arity: 1, label: '그룹이 같지 않음' },
  ]
  const progress: RuleColumn = {
    propertyId: 'progress',
    name: '진행',
    type: 'status',
    options: [{ id: 'opt-1', name: '진행 중', color: 'blue', group: 'in_progress' }],
  }

  test('★ 옵션 ↔ 그룹으로 연산자를 바꾸면 값을 버린다 — 옵션 id 가 그룹 자리에 남지 않는다', () => {
    assert.deepEqual(withOperator({ property_id: 'progress', operator: 'equals', value: 'opt-1' }, 'group_is', 'status', statusCatalog),
      { property_id: 'progress', operator: 'group_is' })
    assert.deepEqual(withOperator({ property_id: 'progress', operator: 'group_is', value: 'complete' }, 'equals', 'status', statusCatalog),
      { property_id: 'progress', operator: 'equals' })
  })

  test('그룹 ↔ 그룹이면 값을 둔다', () => {
    assert.deepEqual(withOperator({ property_id: 'progress', operator: 'group_is', value: 'complete' }, 'group_is_not', 'status', statusCatalog),
      { property_id: 'progress', operator: 'group_is_not', value: 'complete' })
  })

  test('칩 — 그룹 이름으로 말한다', () => {
    assert.equal(describeRule({ property_id: 'progress', operator: 'group_is', value: 'complete' }, progress, statusCatalog), '진행 · 그룹이 같음 · 완료')
    assert.equal(describeRule({ property_id: 'progress', operator: 'group_is_not', value: 'todo' }, progress, statusCatalog), '진행 · 그룹이 같지 않음 · 할 일')
    // 옵션 연산자는 그대로 옵션 이름
    assert.equal(describeRule({ property_id: 'progress', operator: 'equals', value: 'opt-1' }, progress, statusCatalog), '진행 · 같음 · 진행 중')
  })
})

describe('relation 의 포함 — 칩은 행의 제목으로 (10n-45)', () => {
  const tasks: RuleColumn = { propertyId: 'tasks', name: '작업들', type: 'relation', options: [] }
  const relationCatalog: OperatorCatalogEntry[] = [
    { propertyType: 'relation', operator: 'is_empty', arity: 0, label: '비어 있음' },
    { propertyType: 'relation', operator: 'contains', arity: 1, label: '포함' },
  ]
  const titles = { r1: '설계', r2: '', r3: null }

  test('★ 제목 맵의 셋 — 볼 수 있음 · 볼 수 없음 · 지워짐(규칙은 남는다)', () => {
    assert.equal(rowTitleLabel('r1', titles), '설계')
    assert.equal(rowTitleLabel('r2', titles), '제목 없음')
    assert.equal(rowTitleLabel('r3', titles), '볼 수 없는 행')
    assert.equal(rowTitleLabel('r9', titles), '지워진 행')
    assert.equal(rowTitleLabel(42, titles), '지워진 행')
  })

  test('★ 칩 — 속성 · 연산자 · 행의 제목', () => {
    assert.equal(describeRule({ property_id: 'tasks', operator: 'contains', value: 'r1' }, tasks, relationCatalog, {}, titles), '작업들 · 포함 · 설계')
    assert.equal(describeRule({ property_id: 'tasks', operator: 'contains', value: 'r9' }, tasks, relationCatalog, {}, titles), '작업들 · 포함 · 지워진 행')
    assert.equal(describeRule({ property_id: 'tasks', operator: 'contains' }, tasks, relationCatalog, {}, titles), '작업들 · 포함 · …')
    assert.equal(describeRule({ property_id: 'tasks', operator: 'is_empty' }, tasks, relationCatalog), '작업들 · 비어 있음')
  })

  test('filterRowIds — relation 속성의 값만 · 겹치지 않게', () => {
    const types = new Map([['tasks', 'relation'], ['who', 'people'], ['name', 'title']] as const)
    assert.deepEqual(
      filterRowIds(
        [
          { property_id: 'tasks', operator: 'contains', value: 'r1' },
          { property_id: 'tasks', operator: 'does_not_contain', value: 'r1' },
          { property_id: 'tasks', operator: 'is_empty' },
          { property_id: 'who', operator: 'contains', value: 'u1' },
          { property_id: 'name', operator: 'equals', value: 'r2' },
        ],
        new Map(types),
      ),
      ['r1'],
    )
  })
})
