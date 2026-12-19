'use client'

/**
 * 본문 안의 표들 — 편집기가 만든 자리(`inline-database-host.ts`)마다 표를 세운다 (IB-1b · F-04-14 · 정본 §3.5 [보강 IB-1])
 *
 * 자리는 ProseMirror 의 DOM 안에 있고 표는 React 다 — 포털로 잇는다. 본문 편집기는 트랜잭션마다 다시 그리므로 따로 떼어 `memo` 한다(표까지 다시
 * 그리지 않게). 표의 코드는 화면에 처음 들 때 받는다 — 데이터베이스가 없는 페이지의 첫 JS 에는 이 파일뿐이다. 받지 못하면(오프라인 등) 떨어지는 길.
 */

import { memo, useEffect, useState, useSyncExternalStore, type ComponentType } from 'react'
import { createPortal } from 'react-dom'

import type { InlineDatabaseEntry, InlineDatabaseHost } from '@/lib/editor/inline-database-host'

export type InlineDatabaseProps = {
  readonly host: InlineDatabaseHost
  readonly entry: InlineDatabaseEntry
  readonly workspaceId: string
  /** 제안 모드 — 표는 읽기 전용이 된다(표에 쓰는 것은 제안이 될 수 없다). */
  readonly suggesting: boolean
  /** 행을 피크로 띄울 페이지(IB-4) — 피크 안의 본문 · 템플릿 편집이면 null(행 화면으로 간다). */
  readonly peekPageId: string | null
}

const NONE: readonly InlineDatabaseEntry[] = []
const none = (): readonly InlineDatabaseEntry[] => NONE

export const InlineDatabases = memo(function InlineDatabases({ host, ...rest }: Omit<InlineDatabaseProps, 'entry'>) {
  const entries = useSyncExternalStore(host.subscribe, host.entries, none)
  const [View, setView] = useState<ComponentType<InlineDatabaseProps> | null>(null)
  useEffect(() => {
    if (View !== null || entries.length === 0) return
    import('./inline-database').then(
      (module) => setView(() => module.InlineDatabase),
      () => {
        for (const { id } of entries) host.show(id, 'preview')
      },
    )
  }, [View, entries, host])
  return View === null ? null : entries.map((entry) => createPortal(<View host={host} entry={entry} {...rest} />, entry.container, entry.id))
})
