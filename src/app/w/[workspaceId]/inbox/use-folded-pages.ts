'use client'

/**
 * 인박스 묶음의 접힘 — 이 브라우저에, 사람 · 워크스페이스마다 (IG-1 · 정본 §3.8 [보강 IG-1])
 *
 * 저장 도우미는 토글의 접힘(TG-1 `toggle-memory.ts`)을 그대로 쓰고 저장 자리만 따로 둔다. 서버가 그린 첫 화면에는 접힌 것이 없으므로
 * `useSyncExternalStore` 로 읽는다(하이드레이션 어긋남 없음 — 표의 그룹 접기 `group-collapse.ts` 와 같다). 저장소가 막혀도 이 탭 안에서는
 * 메모리의 값으로 따른다.
 */

import { useCallback, useSyncExternalStore } from 'react'

import { readCollapsed, writeCollapsed } from '@/lib/editor/toggle-memory'
import { withFolded } from '@/lib/notification/inbox-groups'

const STORAGE_KEY = 'nc:inbox-folded'
const NONE: ReadonlySet<string> = new Set()
const cache = new Map<string, ReadonlySet<string>>()
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    // 화면을 떠나면 다음에 저장소를 다시 읽는다(다른 탭이 바꿨을 수 있다)
    if (listeners.size === 0) cache.clear()
  }
}

const snapshot = (scope: string): ReadonlySet<string> => {
  let current = cache.get(scope)
  if (current === undefined) {
    current = readCollapsed(scope, undefined, STORAGE_KEY)
    cache.set(scope, current)
  }
  return current
}

export function useFoldedPages(userId: string, workspaceId: string) {
  const scope = `${userId}:${workspaceId}`
  const folded = useSyncExternalStore(
    subscribe,
    () => snapshot(scope),
    () => NONE,
  )
  const setFolded = useCallback(
    (pageId: string, fold: boolean) => {
      const next = withFolded(snapshot(scope), pageId, fold)
      cache.set(scope, new Set(next))
      writeCollapsed(scope, next, undefined, STORAGE_KEY)
      for (const listener of listeners) listener()
    },
    [scope],
  )
  return [folded, setFolded] as const
}
