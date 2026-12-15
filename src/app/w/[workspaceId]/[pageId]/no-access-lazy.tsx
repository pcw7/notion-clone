'use client'

/**
 * 접근 권한이 없을 때만 서는 화면(BD-4) — 요청 단추 · 메시지 칸 · 문구(`no-access.tsx` + `access-request-messages`)가 권한이 있는 사람의
 * 페이지 첫 JS 에도 들어갔다. `next/dynamic`(ssr 기본값)을 거치면 서버 렌더는 그대로이고, 이 화면을 그릴 때만 그 청크를 서버가 미리 받게 알린다
 * (`row-page-lazy.tsx` 와 같다). 하이드레이트는 그 청크가 온 뒤다.
 */

import dynamic from 'next/dynamic'

export const NoAccess = dynamic(() => import('./no-access').then((m) => m.NoAccess))
