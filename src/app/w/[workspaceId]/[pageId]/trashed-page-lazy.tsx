'use client'

/**
 * 휴지통 화면의 몸은 늦은 조각이다(TV-1) — 살아 있는 페이지의 첫 JS 에 들지 않는다. `next/dynamic`(ssr 기본값)이라 서버 렌더는 그대로이고 이
 * 화면을 그릴 때만 그 청크를 받는다(`no-access-lazy.tsx` 와 같다).
 */

import dynamic from 'next/dynamic'

export const TrashedPage = dynamic(() => import('./trashed-page').then((m) => m.TrashedPage))
