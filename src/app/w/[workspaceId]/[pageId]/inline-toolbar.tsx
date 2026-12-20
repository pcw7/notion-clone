'use client'

/**
 * 본문 안의 표의 도구줄 — 데이터베이스 화면의 것(`view-toolbar.tsx`)을 그대로 세운다 (IB-3 · F-04-14 · F-04-09 · F-04-10 · F-04-27 · 정본 §3.5
 * [보강 IB-1])
 *
 * 여기서 하는 일은 받아 오는 것뿐이다: 도구줄의 코드와 연산자 목록을 **처음 펼 때** 한 번 받아 이 탭이 나눠 쓴다("도구" 단추만 보이는 동안은 받지
 * 않는다). 서는 때 · 접기는 `inline-tools.ts`, 저장 뒤의 다시 읽기와 검색어는 호스트(`inline-database.tsx`)의 것이다.
 */

import { useEffect, useState } from 'react'

import type { ToolbarData } from '@/lib/database/inline-screen'
import type { ToolsPanel } from '@/lib/database/inline-tools'
import type { OperatorCatalogEntry } from '@/lib/database/operator-catalog'

import type { ViewToolbar } from '../db/[databaseId]/view-toolbar'

type Parts = { readonly Toolbar: typeof ViewToolbar; readonly catalog: OperatorCatalogEntry[] }

let loaded: Parts | null = null
let loading: Promise<Parts | null> | null = null

/** 받지 못하면 null — 다음에 다시 청할 수 있다. 여럿이 한꺼번에 펴져도 요청은 하나다. */
function loadParts(workspaceId: string): Promise<Parts | null> {
  loading ??= Promise.all([import('../db/[databaseId]/view-toolbar'), fetch(`/api/workspaces/${workspaceId}/filter-operators`)])
    .then(async ([code, res]) => {
      if (res.ok) loaded = { Toolbar: code.ViewToolbar, catalog: ((await res.json()) as { operators: OperatorCatalogEntry[] }).operators }
      return loaded
    })
    .catch(() => null)
    .finally(() => {
      loading = null
    })
  return loading
}

export function InlineToolbar({
  data,
  search,
  readOnly,
  initialPanel,
}: {
  readonly data: ToolbarData
  /** 검색 칸이 청한 검색어 — 답(`data.search`)보다 앞선다. 답이 오기 전에 지워도 지운 것이 이긴다. */
  readonly search: string | null
  /** 제안 모드 — 아무것도 저장하지 않는다. */
  readonly readOnly: boolean
  readonly initialPanel: ToolsPanel | null
}) {
  const [parts, setParts] = useState(loaded)
  const [state, setState] = useState<'loading' | 'failed'>('loading')
  const { workspaceId } = data
  useEffect(() => {
    if (parts !== null || state === 'failed') return
    let live = true
    void loadParts(workspaceId).then((next) => {
      if (!live) return
      if (next === null) setState('failed')
      else setParts(next)
    })
    return () => {
      live = false
    }
  }, [parts, state, workspaceId])

  if (parts !== null) {
    return <parts.Toolbar {...data} catalog={parts.catalog} search={search} canEdit={data.canEdit && !readOnly} canEditStructure={data.canEditStructure && !readOnly} readOnly={readOnly} initialPanel={initialPanel} />
  }
  if (state === 'loading') return <div data-testid="inline-db-tools-loading" aria-busy className="h-7" />
  return (
    <p role="alert" data-testid="inline-db-tools-failed" className="text-xs text-red-600 dark:text-red-400">
      도구를 불러오지 못했습니다.{' '}
      <button type="button" onClick={() => setState('loading')} className="rounded px-1 underline underline-offset-2">
        다시
      </button>
    </p>
  )
}
