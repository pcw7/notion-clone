/**
 * 본문 안의 표의 도구줄이 서는 때 (IB-3 · F-04-14 · 정본 §3.5 [보강 IB-1]) — 순수 규칙, 화면은 `inline-database.tsx`
 *
 * 본문이 어수선하지 않게 도구줄은 접혀 있고 탭 줄 끝의 "도구" 단추가 편다. 다만 **걸려 있는 조건이 있으면 펴진 채** 선다 — 행이 왜 적게 보이는지 알 수
 * 없는 표가 가장 나쁘다(`view-toolbar.tsx` 머리말). 편 뒤에 마지막 조건을 지워도 접히지 않는다: 그 조건을 지운 패널이 아직 열려 있다.
 *
 * 펴고 접은 것은 어디에도 남기지 않는다. 뷰를 바꾸면 그 뷰의 처음부터다.
 */

import type { ToolbarData } from './inline-screen.ts'

/** 거르기 · 정렬 · 나만의 것 · 검색어 중 하나라도 걸려 있나. */
export function hasConditions({ filter, sorts, personal, search }: Pick<ToolbarData, 'filter' | 'sorts' | 'personal' | 'search'>): boolean {
  return filter !== null || sorts.length > 0 || Boolean(personal) || Boolean(search)
}

/** 안내가 가리키는 패널 — "숨긴 그룹" · 그릴 속성이 지워진 보드 · 캘린더 · 차트(`group-tools.tsx`) · 열 머리의 "이 속성으로 필터"(HM-1). */
export type ToolsPanel = 'group' | 'calendar' | 'chart' | 'filter'

export type ToolsFold = {
  readonly viewId: string | null
  /** `null` 은 사람이 정하지 않았고 조건도 걸린 적이 없다 — 접혀 있되, 조건이 걸리면 편다. */
  readonly open: boolean | null
  /** 펴면서 함께 열 패널 — 안내에서 폈을 때. */
  readonly panel: ToolsPanel | null
}

export const FOLDED: ToolsFold = { viewId: null, open: null, panel: null }

/** 지금 선 뷰 · 조건에서의 접힘 — 바뀐 것이 없으면 받은 것을 그대로 돌려준다(그릴 때마다 견준다). */
export function settleFold(fold: ToolsFold, viewId: string | null, conditions: boolean): ToolsFold {
  const here = fold.viewId === viewId ? fold : { ...FOLDED, viewId }
  return here.open === null && conditions ? { ...here, open: true } : here
}
