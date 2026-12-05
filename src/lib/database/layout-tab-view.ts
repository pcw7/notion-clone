/**
 * 관련 데이터베이스 탭 화면의 순수 규칙 (LT-2 · F-16-08 · F-16-06)
 *
 * 정본: 00-canonical-data-model.md [보강 LT-2]
 *
 * 화면(`row-tabs.tsx`)이 쓰는 판단만 모았다 — DB 를 모른다(클라이언트에서 값으로 불러도 된다). 서버의 판정이 진실이고
 * 여기는 **미리 알려 주는 것**이다: 한쪽 relation 을 피커에서 회색으로 두는 것 · 탭 순서를 한 칸 옮긴 목록 · 상태의 안내 글.
 */

import { isCellColumn, type ViewColumn } from './view-columns.ts'

/** 이 데이터 소스의 속성 목록에서 읽는 만큼만 — `PropertySummary` 의 부분집합이다. */
export type PickerProperty = {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly config: Readonly<Record<string, unknown>>
}

export type RelationTabOption = {
  readonly id: string
  readonly name: string
  /** 짝(`synced_property_id`)이 있다 — 서버가 짝의 쪽도 다시 본다(`relation_not_two_way`). */
  readonly twoWay: boolean
}

/** 한쪽 relation 을 회색으로 둘 때 붙이는 까닭. */
export const ONE_WAY_REASON = '양방향 관계만 탭이 됩니다'

/**
 * `+` 피커의 목록 — relation 속성만(다른 유형은 탭이 될 수 없다 · 보이지도 않는다). 양방향은 고를 수 있고 한쪽은 회색이다.
 * 이미 탭이 있는 relation 도 다시 고를 수 있다(서버가 막지 않는다 — 같은 관계의 탭을 둘 만들 수 있다).
 */
export function relationTabOptions(properties: readonly PickerProperty[]): readonly RelationTabOption[] {
  return properties
    .filter((p) => p.type === 'relation')
    .map((p) => ({ id: p.id, name: p.name, twoWay: typeof p.config.synced_property_id === 'string' }))
}

/** 탭 한 칸을 `dir` 쪽으로 옮긴 순서. 끝이라 옮길 수 없거나 없는 id 면 null. */
export function moveTab(order: readonly string[], id: string, dir: 'left' | 'right'): readonly string[] | null {
  const from = order.indexOf(id)
  if (from < 0) return null
  const to = dir === 'left' ? from - 1 : from + 1
  if (to < 0 || to >= order.length) return null
  const next = [...order]
  next[from] = next[to]!
  next[to] = id
  return next
}

/** 탭이 `ok` 가 아닐 때 그 안에 쓰는 글(F-16-08 엣지 케이스) — `ok` 면 null. */
export function tabStateNote(state: 'ok' | 'config_error' | 'inaccessible'): string | null {
  switch (state) {
    case 'ok':
      return null
    case 'config_error':
      return '이 탭의 관계 속성이 사라졌습니다'
    case 'inaccessible':
      return '대상 데이터베이스가 휴지통에 있습니다'
  }
}

/** 서버가 거부한 까닭을 사람의 말로. `layout_conflict` 는 부르는 쪽이 새로 읽고 따로 안내한다. */
export function tabFailureMessage(reason: string | null): string {
  switch (reason) {
    case 'relation_not_two_way':
      return ONE_WAY_REASON
    case 'forbidden':
      return '이 데이터베이스의 구조를 바꿀 권한이 없습니다'
    case 'locked':
      return '잠긴 데이터베이스는 탭을 바꿀 수 없습니다'
    case 'too_many_tabs':
      return '탭은 더 만들 수 없습니다 — 안 쓰는 탭을 먼저 지워 주세요'
    case 'layout_conflict':
      return '다른 사람이 레이아웃을 바꿨습니다 — 새로 고쳤습니다'
    case 'not_found':
      return '대상을 찾을 수 없습니다'
    default:
      return '탭을 바꾸지 못했습니다'
  }
}

/** 보는 사람이 탭 바를 보는가 — 서버가 파생한 `structure` 만 본다(F-16-06 · 보이는 탭이 없으면 바도 없다). */
export const showsTabBar = (structure: 'simple' | 'tabbed'): boolean => structure === 'tabbed'

/** 행 질의의 디바운스(ms) — 행을 빠르게 넘길 때 매번 묻지 않는다. */
export const TAB_ROWS_DEBOUNCE_MS = 200

/** 탭 안의 표에 그리는 속성의 수 — 이름 말고 몇 개만(좁은 피크에서도 읽힌다). */
export const TAB_SHOWN_COLUMNS = 4

/**
 * 탭 안의 표에 그리는 열(LT-3) — 보이는 속성 중 제목 아닌 것 앞에서 {@link TAB_SHOWN_COLUMNS} 개. 셀 값이 있는 열(사람 · 파일 포함)과 관계 · 롤업이다
 * (수식 · 버튼 · 자동 메타 · 고유 ID · 검증은 이 표에 그리지 않는다). **서버가 그 열의 사람 이름 · 관계 제목 · 롤업 값을 싣는 기준도 이 함수 하나다**
 * (화면이 그리는 열과 서버가 준비하는 열이 어긋나지 않게).
 */
export function tabShownColumns(columns: readonly ViewColumn[]): ViewColumn[] {
  return columns.filter((c) => c.visible && c.type !== 'title' && (isCellColumn(c) || c.type === 'relation' || c.type === 'rollup')).slice(0, TAB_SHOWN_COLUMNS)
}
