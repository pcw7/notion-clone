/**
 * 본문 안의 카드 뷰(보드 · 갤러리) — 저절로 다시 읽은 묶음을 서 있는 카드와 맞추는 셈 (IB-5a · F-04-03 · F-04-05 · 정본 §3.5 [보강 IB-1])
 *
 * 카드 뷰의 부품은 서버가 준 행의 **정체(배열의 참조)** 가 바뀌면 그것을 통째로 받아들이고, 화면이 아는 커서도 그 묶음의 것으로 옮긴다
 * (`useAdoptServerValue` · `useViewDeltaSync`). 그래서 새 값과 새 커서를 **함께** 넘기면 그만이다 — 다만 그때 "더 보기"로 불러 둔 카드는 처음
 * 묶음으로 줄어든다. 넘기지 않아야 할 때(그대로다 · 더 불러 뒀다 · 읽는 사이 켜져 구독이 맞춘다)는 앞의 행을 **같은 참조로** 두고 커서도 넘기지
 * 않는다(`keepCards` — 커서만 새로 주면 화면이 거기까지 안다고 치고 그 사이의 변경을 영영 묻지 않는다).
 */

import type { ScreenContent } from './screen-bundle.ts'

/** 카드로 서는 모양 — 보드(하위 그룹 포함) · 갤러리 · 그룹마다의 갤러리. */
export type CardContent = Extract<ScreenContent, { readonly shape: 'board' | 'gallery' | 'grouped_gallery' }>

export const isCardContent = (content: ScreenContent): content is CardContent =>
  content.shape === 'board' || content.shape === 'gallery' || content.shape === 'grouped_gallery'

/** 이 묶음이 처음 그리는 카드 수 — 화면의 카드가 이보다 많으면 더 불러 둔 것이다. 값이 여럿인 카드는 열마다 센다(화면도 그렇다). */
export function cardsIn(content: CardContent): number {
  if (content.shape === 'gallery') return content.gallery.rows.length
  const groups = content.shape === 'board' ? (content.board?.groups ?? []) : content.groupedGallery.groups
  return groups.reduce((sum, group) => sum + group.rows.length, 0)
}

/**
 * 행과 행에 매인 것(더 보기 커서 · 미리보기 · rollup · 가로줄)은 서 있던 것을 같은 참조로, 나머지(권한 · 이름 · 설정)는 새 묶음의 것으로.
 * 모양이 다르면 둘 수 없다 — null.
 */
export function keepCards(next: CardContent, shown: ScreenContent): CardContent | null {
  if (next.shape === 'board') {
    if (shown.shape !== 'board' || next.board === null || shown.board === null) return null
    const { groups, covers, rollupValues, sub } = shown.board
    return { shape: 'board', board: { ...next.board, groups, covers, rollupValues, sub } }
  }
  if (next.shape === 'gallery') {
    if (shown.shape !== 'gallery') return null
    const { rows, hasMore, nextCursor, covers, rollupValues } = shown.gallery
    return { shape: 'gallery', gallery: { ...next.gallery, rows, hasMore, nextCursor, covers, rollupValues } }
  }
  if (shown.shape !== 'grouped_gallery') return null
  const { groups, gallery } = shown.groupedGallery
  return {
    shape: 'grouped_gallery',
    groupedGallery: { ...next.groupedGallery, groups, gallery: { ...next.groupedGallery.gallery, covers: gallery.covers, rollupValues: gallery.rollupValues } },
  }
}

/**
 * 두 번 읽은 내용이 같은지 견줄 글 — **내용만**이다: 묶음의 머리(커서 · 읽은 시각)와 도구줄은 뺀다. 수식의 지금(`now`)도 읽을 때마다 달라 뺀다(부품은
 * 새 값을 속성으로 받으니 새로 설 까닭이 아니다).
 */
export function contentText(content: ScreenContent): string {
  return JSON.stringify([content.shape, dataOf(content)], (key, value: unknown) =>
    key === 'formulaPlan' && typeof value === 'object' && value !== null ? { ...value, now: null } : value,
  )
}

/** 그 모양의 재료 — null 이면 그릴 속성이 지워져 안내 한 줄만 선다. 모양을 더하면 타입검사가 여기서 먼저 떨어진다. */
export function dataOf(content: ScreenContent): object | null {
  switch (content.shape) {
    case 'table':
      return content.table
    case 'grouped':
      return content.grouped
    case 'board':
      return content.board
    case 'gallery':
      return content.gallery
    case 'grouped_gallery':
      return content.groupedGallery
    case 'calendar':
      return content.calendar
    case 'timeline':
      return content.timeline
    case 'chart':
      return content.chart
    case 'map':
      return content.map
  }
}
