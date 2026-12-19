'use client'

/**
 * 데이터베이스 화면의 부품이 쓰는 라우터 (IB-1b · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 * 표는 구조가 바뀌면(열 이름 · 정렬 · 유형 …) `router.refresh()` 로 서버 화면을 다시 받아 새로 선다. 본문 안의 표에서는 그 "화면"이 페이지 전체가
 * 아니라 **그 표의 묶음**(`GET …/databases/{id}/screen`)이다 — 호스트(`inline-database.tsx`)가 이 맥락으로 자기 `refresh` 를 끼운다. 맥락이 없으면
 * (데이터베이스 화면 · 행 페이지 · 템플릿) 진짜 라우터 그대로다.
 *
 * 쓰는 쪽은 import 한 줄만 바꾼다 — `import { useScreenRouter as useRouter } from './screen-router'`.
 */

import { createContext, useContext } from 'react'
import { useRouter } from 'next/navigation'

export type ScreenRouter = ReturnType<typeof useRouter>

export const ScreenRouterContext = createContext<ScreenRouter | null>(null)

export function useScreenRouter(): ScreenRouter {
  const router = useRouter()
  return useContext(ScreenRouterContext) ?? router
}
