'use client'

/**
 * 표의 열 머리 → 형제 도구줄 · 새로 선 표로 가는 신호(HM-1). 둘은 React 트리의 형제라(그리고 표는 구조가 바뀌면 새로 마운트된다) 뷰 id 로 매긴 작은
 * 모듈 저장소 하나를 둔다. 한 번 받으면 지운다.
 */

import { useEffect, useRef, type RefObject } from 'react'

/** 본문 안의 데이터베이스는 같은 뷰가 둘일 수 있다 — 요청한 표와 같은 블록의 도구줄만 받는다. 데이터베이스 화면은 둘 다 `null`. */
const BLOCK = '.blk-database-preview'
const scopeOf = (element: Element | null) => element?.closest(BLOCK) ?? null

/** 도구줄이 끝내 서지 않으면(불러오기 실패 · 화면을 떠남) 나중에 저절로 열리지 않게. */
const EXPIRES_MS = 15_000

export type FilterRequest = { readonly propertyId: string; readonly seq: number }

let seq = 0
const filters = new Map<string, FilterRequest & { readonly scope: Element | null; readonly at: number }>()
const listeners = new Set<() => void>()

/** "이 속성으로 필터" — `from` 은 누른 표의 어느 요소. */
export function requestFilter(viewId: string, propertyId: string, from: Element | null): void {
  seq += 1
  filters.set(viewId, { propertyId, seq, scope: scopeOf(from), at: Date.now() })
  for (const listener of listeners) listener()
}

export function useFilterRequest(viewId: string, root: RefObject<Element | null>, take: (request: FilterRequest) => void): void {
  const latest = useRef(take)
  useEffect(() => {
    latest.current = take
  })
  useEffect(() => {
    const check = () => {
      const request = filters.get(viewId)
      if (request === undefined || scopeOf(root.current) !== request.scope) return
      filters.delete(viewId)
      if (Date.now() - request.at < EXPIRES_MS) latest.current({ propertyId: request.propertyId, seq: request.seq })
    }
    check()
    listeners.add(check)
    return () => void listeners.delete(check)
  }, [viewId, root])
}

/** 새 열이 그려지면 할 일 — 머리로 굴려 포커스 · 낭독(복제). 다시 읽어 표가 새로 서도 남는다. */
export type ColumnArrival = { readonly propertyId: string | null; readonly say: string | null }

const arrivals = new Map<string, ColumnArrival & { readonly at: number }>()

export function expectColumn(viewId: string, arrival: ColumnArrival): void {
  arrivals.set(viewId, { ...arrival, at: Date.now() })
}

/** 기다리던 열(`columns` 에 선 것)이 있으면 꺼낸다. */
export function takeArrival(viewId: string, columns: readonly { readonly propertyId: string }[]): ColumnArrival | null {
  const arrival = arrivals.get(viewId)
  if (arrival === undefined) return null
  if (Date.now() - arrival.at >= EXPIRES_MS) {
    arrivals.delete(viewId)
    return null
  }
  if (arrival.propertyId !== null && !columns.some((c) => c.propertyId === arrival.propertyId)) return null
  arrivals.delete(viewId)
  return arrival
}
