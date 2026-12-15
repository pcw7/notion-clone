'use client'

/**
 * 사이드바 트리의 실시간 갱신(ST-1 · ST-4 · F-07-16 · F-05-01) — 다른 사람(또는 다른 탭)이 제목 · 아이콘 · 위치 · 휴지통을 바꾸면 새로고침 없이
 * **사이드바 데이터만** 다시 받는다(트리 묻기의 답에 실려 온다 — 화면 전체를 다시 읽지 않는다: 표 · 보드 · 폼 · 팝오버의 상태가 흔들린다). 화면에 아무것도 그리지 않는다.
 * 밖의 사람이 되면(`revoked`) 그때만 `router.refresh()` — 서버 레이아웃이 "밖의 사람" 틀로 바뀌어야 한다.
 *
 * 연결 · 몰기 · 숨은 탭 · 뒤로 가기 캐시는 `tree-live-connect.ts` — 사이드바의 처음 받는 JS 를 늘리지 않으려고 마운트 뒤에 지연 로드한다.
 * `since` 는 서버 레이아웃이 트리를 읽기 전의 시각이다(구독이 붙기 전의 틈) — 마운트 때의 것만 쓴다.
 */

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'

export function TreeLive({ workspaceId, since }: { readonly workspaceId: string; readonly since: number }) {
  const router = useRouter()
  const revoked = useRef(() => router.refresh())
  useEffect(() => {
    revoked.current = () => router.refresh()
  })
  const sinceAtMount = useRef(since)

  useEffect(() => {
    let off: (() => void) | null = null
    let cancelled = false
    void import('./tree-live-connect').then(({ connectTreeChanges }) => {
      if (cancelled) return
      off = connectTreeChanges(workspaceId, sinceAtMount.current, () => revoked.current())
    })
    return () => {
      cancelled = true
      off?.()
    }
  }, [workspaceId])
  return null
}
