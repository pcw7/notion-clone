'use client'

/**
 * 지운 속성 — 되살리기 목록 (PR-1 · F-03-02)
 *
 * 속성 패널의 맨 아래 "지운 속성" 줄이다. 누르면 이 표의 지운 속성(최근에 지운 것부터)을 읽어 보이고, 줄마다 "되살리기"가 선다. 되살리면
 * 지울 때 남아 있던 셀 값이 그대로 돌아온다(서버 `restoreProperty`) — 화면은 서버 렌더를 다시 받아 컬럼과 값을 그린다.
 *
 * 속성 패널을 열 때에야 이 조각을 읽는다(`next/dynamic` · 번들 예산). 목록은 줄을 펼칠 때마다 새로 읽는다 — 다른 사람이 그사이 지웠을 수 있다.
 * 이름이 겹치면 이름을 바꿔 주지 않고 거부한다(정본 [보강 PR-1] ③) — 알림이 무엇을 하면 되는지 말한다.
 */

import { useState } from 'react'

import type { DeletedPropertySummary } from '@/lib/database/property'
import { TYPE_ICON } from './cell-view'
import { messageOf } from './table-api'
import { relativeTime } from '../../settings/device-messages'

const RESTORE_MESSAGE: Readonly<Record<string, string>> = {
  duplicate_name: '같은 이름의 속성이 있습니다 — 그 속성의 이름을 바꾼 뒤 되살리세요.',
  unique_id_exists: '이미 ID 속성이 있어 되살릴 수 없습니다 — ID 속성은 표에 하나만 둘 수 있습니다.',
  verification_exists: '이미 검증 속성이 있어 되살릴 수 없습니다 — 검증 속성은 표에 하나만 둘 수 있습니다.',
}

export default function DeletedProperties({
  workspaceId,
  dataSourceId,
  onRestored,
}: {
  workspaceId: string
  dataSourceId: string
  /** 되살린 뒤 — 부른 쪽이 서버 렌더를 다시 받는다(컬럼 · 셀 값). */
  onRestored: () => void
}) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<readonly DeletedPropertySummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState<string | null>(null)

  const url = `/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/properties`

  const load = async () => {
    try {
      const res = await fetch(`${url}?deleted=1`)
      const body = (await res.json().catch(() => null)) as { deleted?: DeletedPropertySummary[]; error?: string } | null
      if (!res.ok || body?.deleted === undefined) {
        setError(messageOf(res.status, body))
        return
      }
      setError(null)
      setItems(body.deleted)
    } catch {
      setError('연결에 실패했습니다. 지운 속성을 읽지 못했습니다.')
    }
  }

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next) {
      setItems(null)
      setError(null)
      void load()
    }
  }

  const restore = async (propertyId: string) => {
    setWorking(propertyId)
    setError(null)
    try {
      const res = await fetch(`${url}/${encodeURIComponent(propertyId)}/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      const body = (await res.json().catch(() => null)) as { error?: string } | null
      if (!res.ok) {
        const known = body?.error === undefined ? undefined : RESTORE_MESSAGE[body.error]
        setError(known ?? messageOf(res.status, body))
        // 그사이 다른 사람이 이미 되살렸거나 지웠을 수 있다 — 목록을 다시 맞춘다
        if (body?.error === 'not_found') await load()
        return
      }
      setItems((current) => (current === null ? current : current.filter((p) => p.id !== propertyId)))
      onRestored()
    } catch {
      setError('연결에 실패했습니다. 되살리지 못했습니다.')
    } finally {
      setWorking(null)
    }
  }

  const now = new Date().toISOString()

  return (
    <div className="mt-1 flex flex-col gap-1 border-t border-neutral-200 pt-2 text-sm dark:border-neutral-800" data-testid="db-deleted-properties">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex items-center gap-2 text-left text-neutral-600 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
        data-testid="db-deleted-properties-toggle"
      >
        <span aria-hidden className="w-5 text-neutral-400">
          {open ? '▾' : '▸'}
        </span>
        지운 속성
      </button>
      {open && (
        <div className="flex flex-col gap-1 pl-6">
          {error !== null && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400" data-testid="db-deleted-properties-error">
              {error}
            </p>
          )}
          {items === null && error === null && <p className="text-xs text-neutral-400">읽는 중…</p>}
          {items !== null && items.length === 0 && (
            <p className="text-xs text-neutral-400" data-testid="db-deleted-properties-empty">
              지운 속성이 없습니다.
            </p>
          )}
          {items !== null && items.length > 0 && (
            <ul className="flex flex-col gap-1" data-testid="db-deleted-properties-list">
              {items.map((p) => (
                <li key={p.id} className="flex items-center gap-2" data-testid="db-deleted-property" data-property-id={p.id}>
                  <span aria-hidden className="w-5 text-neutral-400">
                    {TYPE_ICON[p.type]}
                  </span>
                  <span className="min-w-0 flex-1 truncate" data-testid="db-deleted-property-name">
                    {p.name}
                  </span>
                  <span className="shrink-0 text-xs text-neutral-400">{relativeTime(p.deletedAt, now)}</span>
                  <button
                    type="button"
                    disabled={working !== null}
                    onClick={() => void restore(p.id)}
                    className="shrink-0 rounded border border-neutral-200 px-1.5 py-0.5 text-xs hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                    data-testid="db-restore-property"
                    aria-label={`${p.name} 되살리기`}
                  >
                    되살리기
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
