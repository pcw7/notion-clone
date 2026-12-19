'use client'

/**
 * 페이지 위의 행 피크의 지연 로드(IB-4) — 본문의 표에서 행을 열 때만 받는다. 서버 렌더는 그대로 한다(`?peek=` 주소로 바로 열어도 창이 곧바로
 * 보인다 · `row-page-lazy.tsx` 와 같은 방식). 피크 없는 페이지의 첫 JS 는 늘지 않는다.
 */

import dynamic from 'next/dynamic'

export const PagePeek = dynamic(() => import('./page-peek').then((m) => m.PagePeek))
