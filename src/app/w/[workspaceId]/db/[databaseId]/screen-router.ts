'use client'

/**
 * 데이터베이스 화면의 부품이 쓰는 라우터 (IB-1b · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 * 표는 구조가 바뀌면(열 이름 · 정렬 · 유형 …) `router.refresh()` 로 서버 화면을 다시 받아 새로 선다. 본문 안의 표에서는 그 "화면"이 페이지 전체가
 * 아니라 **그 표의 묶음**(`GET …/databases/{id}/screen`)이다 — 호스트(`inline-database.tsx`)가 이 맥락으로 자기 `refresh` 를 끼운다. 맥락이 없으면
 * (데이터베이스 화면 · 행 페이지 · 템플릿) 진짜 라우터 그대로다.
 *
 * 쓰는 쪽은 import 한 줄만 바꾼다 — `import { useScreenRouter as useRouter } from './screen-router'`.
 *
 * 검색어(IB-3)도 같다 — 데이터베이스 화면에서는 주소의 `q` 이고, 본문에서는 페이지의 주소를 건드리지 않고 그 자리가 든다(`setSearch` ·
 * `view-search.tsx` 의 `useSetSearch` 가 가른다).
 */

import { createContext, useContext } from 'react'
import { useRouter } from 'next/navigation'

export type ScreenRouter = ReturnType<typeof useRouter>

/** 본문의 자리가 끼우는 것 — 라우터에 더해, 주소가 하던 일을 받는다. */
export type ScreenHost = ScreenRouter & {
  /** 검색어를 바꾼다 — 빈 글 · null 이면 없앤다. */
  readonly setSearch: (next: string | null) => void
}

export const ScreenRouterContext = createContext<ScreenHost | null>(null)

export function useScreenRouter(): ScreenRouter {
  const router = useRouter()
  return useContext(ScreenRouterContext) ?? router
}

/**
 * 접혀 있는 도구줄을 펴고 그룹 패널을 여는 길(IB-3) — 숨긴 그룹의 안내가 "도구줄의 그룹"을 가리키는데 본문의 도구줄은 접혀 있을 수 있다. 이미 펴져
 * 있거나 데이터베이스 화면이면(도구줄이 늘 서 있다) 없다.
 */
export const OpenGroupToolsContext = createContext<(() => void) | null>(null)
