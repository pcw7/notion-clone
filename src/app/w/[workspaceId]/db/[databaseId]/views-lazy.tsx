'use client'

/**
 * 뷰의 본체를 그 뷰를 그릴 때만 받는다 (CH-2 · MP-2 · TL-2 · BD-10)
 *
 * 한 화면은 뷰 하나를 그린다. 모두 첫 JS 에 실으면 표를 여는 사람이 보드 · 캘린더 · 차트까지 받는다(`check:bundle` 예산). 서버 렌더는 그대로
 * 하므로 뷰는 첫 HTML 에 있고, 그 청크도 HTML 이 미리 부른다. 표(`database-table.tsx`)만 늘 싣는다 — 가장 흔한 뷰다.
 */

import dynamic from 'next/dynamic'

export const BoardView = dynamic(() => import('./board-view').then((m) => m.BoardView))
export const DatabaseCalendar = dynamic(() => import('./database-calendar').then((m) => m.DatabaseCalendar))
export const DatabaseChart = dynamic(() => import('./database-chart').then((m) => m.DatabaseChart))
export const DatabaseGallery = dynamic(() => import('./database-gallery').then((m) => m.DatabaseGallery))
export const DatabaseTimeline = dynamic(() => import('./database-timeline').then((m) => m.DatabaseTimeline))
export const FormEditor = dynamic(() => import('./form-editor').then((m) => m.FormEditor))

/** Leaflet 은 불러올 때 `window` 를 만지므로 서버 렌더를 하지 않는다. */
export const DatabaseMap = dynamic(() => import('./database-map').then((m) => m.DatabaseMap), {
  ssr: false,
  loading: () => <div aria-hidden className="h-24" />,
})
