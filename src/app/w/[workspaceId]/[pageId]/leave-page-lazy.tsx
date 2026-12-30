'use client'

/**
 * "이 페이지에서 나가기"의 지연 로드(GL-1) — 직접 받은 부여가 있을 때만 선다. `next/dynamic`(ssr 기본값)이라 서버 렌더는 그대로이고, 서지 않는
 * 화면의 첫 JS 에 들지 않는다(`row-page-lazy.tsx` 와 같다).
 */

import dynamic from 'next/dynamic'

export const LeavePageButton = dynamic(() => import('./leave-page-button').then((m) => m.LeavePageButton))
