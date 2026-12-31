'use client'

/**
 * DB automation 의 단추 — 도구줄 줄의 ⚡ 와 배지 (자동화 5b-3a · F-08-09)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] DB automation — 화면 ① ⓐ ~ ⓔ
 *   08 *"DB 헤더의 ⚡ 아이콘(활성 automation 개수 배지), automation 목록 팝오버, 켜기/끄기 토글"*
 *
 * 서버가 이 단추를 세울지 정한다 — 그 표의 전체 권한이 있을 때만 배지를 준다(정의의 문과 같다). 판의 안(목록 · 실행 기록 · 편집기)은 처음
 * 누를 때 받는다(BD-10 — `automation-list.tsx`).
 */

import dynamic from 'next/dynamic'
import { useEffect, useRef, useState } from 'react'

import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'
import { containsAcrossLayers } from '../../anchored-layer'
import type { DbAutomationJson } from './table-api'

const AutomationList = dynamic(() => import('./automation-list'))

type Badge = { readonly enabled: number; readonly attention: number }

export function AutomationPanel(props: {
  workspaceId: string
  dataSourceId: string
  badge: Badge
  /** 잠긴 동안은 실행되지 않는다(정본 화면 ⓔ — 붙인 소스면 원본의 잠금). */
  locked: boolean
  catalog: readonly OperatorCatalogEntry[]
}) {
  const { workspaceId, dataSourceId, locked, catalog } = props
  const [open, setOpen] = useState(false)
  const [automations, setAutomations] = useState<readonly DbAutomationJson[] | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  // 배지 — 목록을 받았으면 목록에서, 아니면 서버가 준 것
  const badge: Badge =
    automations === null
      ? props.badge
      : { enabled: automations.filter((a) => a.enabled).length, attention: automations.filter((a) => a.disabledReason !== null).length }

  const toggleOpen = () => {
    if (!open) setAutomations(null)
    setOpen(!open)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      // 몸으로 나간 층(날짜 고르개 · DE-2)은 판 안의 것이다
      if (boxRef.current !== null && !containsAcrossLayers(boxRef.current, e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        data-testid="db-automations-button"
        aria-expanded={open}
        aria-label={`자동화 — 켜진 ${badge.enabled}개${badge.attention > 0 ? ' · 확인할 것이 있음' : ''}`}
        onClick={toggleOpen}
        className="flex items-center gap-1 rounded-md px-2 py-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        <span aria-hidden>⚡</span>
        {badge.enabled > 0 && (
          <span data-testid="db-automations-count" className="rounded-full bg-neutral-200 px-1.5 text-xs text-neutral-700 dark:bg-neutral-700 dark:text-neutral-200">
            {badge.enabled}
          </span>
        )}
        {badge.attention > 0 && (
          <span data-testid="db-automations-attention" className="font-semibold text-amber-600">
            !
          </span>
        )}
      </button>

      {open && (
        <AutomationList
          workspaceId={workspaceId}
          dataSourceId={dataSourceId}
          locked={locked}
          catalog={catalog}
          automations={automations}
          setAutomations={setAutomations}
        />
      )}
    </div>
  )
}
