'use client'

/**
 * 타입 바꾸기의 결과 한 줄 — 얇은 입구(UC-1). 바꾸면 표가 새로 서므로 결과는 뷰 id 로 매긴 모듈 저장소에 둔다(`column-signals.ts` 와 같은
 * 까닭). 몸(`convert-notice-body.tsx`)은 알릴 것이 있을 때만 받는다.
 */

import dynamic from 'next/dynamic'
import { useSyncExternalStore } from 'react'

export type ConvertNoticeEntry = {
  readonly propertyId: string
  /** 바꾸기 앞 · 뒤의 타입. 열의 타입이 `to` 일 때만 보인다 — 그사이 또 바뀌었으면 옛 "되돌리기" 를 내놓지 않는다. */
  readonly from: string
  readonly to: string
  readonly lost: number
  readonly filtersRemoved: number
  readonly undone: boolean
}

/** 닫지 않고 둔 결과가 화면을 다시 열 때까지 남지 않게. */
const EXPIRES_MS = 10 * 60_000

const notices = new Map<string, ConvertNoticeEntry & { readonly path: string }>()
const listeners = new Set<() => void>()
const changed = () => {
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function dismissConvert(viewId: string): void {
  notices.delete(viewId)
  changed()
}

export function announceConvert(viewId: string, entry: ConvertNoticeEntry): void {
  const stored = { ...entry, path: window.location.pathname }
  notices.set(viewId, stored)
  setTimeout(() => {
    if (notices.get(viewId) === stored) dismissConvert(viewId)
  }, EXPIRES_MS)
  changed()
}

const Body = dynamic(() => import('./convert-notice-body').then((m) => m.ConvertNoticeBody), { ssr: false })

export function ConvertNotice({
  workspaceId,
  dataSourceId,
  viewId,
  columns,
  onChanged,
}: {
  workspaceId: string
  dataSourceId: string
  viewId: string
  columns: readonly { readonly propertyId: string; readonly name: string; readonly type: string }[]
  onChanged: () => void
}) {
  const notice = useSyncExternalStore(
    subscribe,
    () => notices.get(viewId) ?? null,
    () => null,
  )
  if (notice === null || notice.path !== window.location.pathname) return null
  const column = columns.find((c) => c.propertyId === notice.propertyId && c.type === notice.to)
  if (column === undefined) return null
  return (
    <Body
      key={`${notice.propertyId}:${notice.to}`}
      workspaceId={workspaceId}
      dataSourceId={dataSourceId}
      name={column.name}
      notice={notice}
      onAnnounce={(next) => {
        announceConvert(viewId, next)
        onChanged()
      }}
      onDismiss={() => dismissConvert(viewId)}
    />
  )
}
