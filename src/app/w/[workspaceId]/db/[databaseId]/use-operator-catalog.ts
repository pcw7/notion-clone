'use client'

/** 필터 연산자 목록을 처음 필요할 때 한 번 받는다 — 탭 설정 · "조건에 맞는 행 고치기" 의 조건 칸(EP-1)이 같이 쓴다. */

import { useEffect, useState } from 'react'

import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'

let cache: OperatorCatalogEntry[] | null = null

export function useOperatorCatalog(workspaceId: string): { readonly catalog: OperatorCatalogEntry[] | null; readonly failed: boolean } {
  const [catalog, setCatalog] = useState(cache)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (catalog !== null) return
    let live = true
    fetch(`/api/workspaces/${workspaceId}/filter-operators`)
      .then(async (res) => {
        if (!res.ok) throw new Error('filter-operators')
        cache = ((await res.json()) as { operators: OperatorCatalogEntry[] }).operators
        if (live) setCatalog(cache)
      })
      .catch(() => {
        if (live) setFailed(true)
      })
    return () => {
      live = false
    }
  }, [catalog, workspaceId])
  return { catalog, failed }
}
