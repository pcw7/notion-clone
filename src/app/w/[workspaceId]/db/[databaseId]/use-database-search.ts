'use client'

/**
 * 표 고르기의 검색 — 목록을 읽고, 검색어가 바뀌면 잠시 뒤 서버에 이름으로 묻는다 (RL-1 · F-03-10)
 *
 * 데이터베이스 목록은 상한(`DATABASE_LIST_LIMIT` = 200)이 있어 표가 많은 워크스페이스에서는 찾는 표가 목록 밖에 있다. 서버가 이름으로
 * 거른다(`GET /databases?q=` · 10p-2) — 데이터 소스 패널(N-1)과 같은 방식이다: 글자마다 묻지 않고(200ms) · 늦게 온 앞의 답은 버린다.
 * 켜지는(`enabled`) 순간 한 번 읽는다 — 폼을 열 때마다 읽지 않는다.
 */

import { useEffect, useState } from 'react'

import type { DatabaseListItem } from '@/lib/database/database'
import { DATABASE_LIST_LIMIT } from '@/lib/database/linked-picker'
import * as panelsApi from './table-api-panels'

export type DatabaseSearch = {
  readonly query: string
  readonly setQuery: (query: string) => void
  /** 읽는 동안은 `null`. 읽지 못했으면 빈 목록이고 `error` 가 있다. */
  readonly databases: readonly DatabaseListItem[] | null
  /** 목록이 상한에 닿았다 — 더 있을 수 있으니 이름으로 좁히라고 말한다. */
  readonly capped: boolean
  readonly error: string | null
}

/**
 * `initial` 은 부모가 이미 읽어 둔 첫 목록이다(검색어가 비었을 때의 목록) — 주면 검색어가 빌 때 다시 읽지 않고 그것을 쓴다.
 * 안 주면(`undefined`) 이 훅이 첫 목록도 읽는다.
 */
export function useDatabaseSearch(
  workspaceId: string,
  enabled: boolean,
  initial?: readonly DatabaseListItem[] | null,
): DatabaseSearch {
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<readonly DatabaseListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const usesInitial = initial !== undefined && query.trim() === ''
  const databases = usesInitial ? initial : found

  useEffect(() => {
    if (!enabled || usesInitial) return
    let alive = true
    // 비어 있으면(처음 · 지운 뒤) 바로, 글자를 치는 중이면 잠시 뒤에
    const timer = window.setTimeout(
      () => {
        void panelsApi.listDatabases(workspaceId, query).then((result) => {
          if (!alive) return
          setError(result.ok ? null : result.message)
          setFound(result.ok ? result.value : [])
        })
      },
      query.trim() === '' ? 0 : 200,
    )
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [enabled, query, usesInitial, workspaceId])

  return { query, setQuery, databases, capped: databases !== null && databases.length >= DATABASE_LIST_LIMIT, error }
}
