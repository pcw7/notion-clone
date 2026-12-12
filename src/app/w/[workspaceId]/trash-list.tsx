'use client'

/**
 * 휴지통 패널의 몸(BD-3 — `trash-panel.tsx` 에서 떼어 냈다) — 검색 · 삭제 루트 목록 · 복원 · 영구 삭제. 휴지통 줄을 펼칠 때에야 받는다.
 *
 * 규칙(삭제 루트만 · 빈 휴지통과 검색 결과 0건의 문구를 구분 · data source 는 그 소스의 주소로 보낸다)은 `trash-panel.tsx` 머리말 그대로다.
 * 검색어와 결과 문구는 접었다 펴도 남도록 줄 쪽(`trash-panel.tsx`)이 쥔다.
 */

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'

import { DATABASE_GLYPH } from '@/lib/block/page-icon'
import { PageIconView } from './page-icon-view'
import type { TrashRow } from './trash-panel'

const UNTITLED = '제목 없음'

/** 남은 보관 일수. 지났으면 0. */
function daysLeft(purgeAfter: string | null): number | null {
  if (purgeAfter === null) return null
  const ms = new Date(purgeAfter).getTime() - Date.now()
  return Math.max(0, Math.ceil(ms / 86_400_000))
}

export function TrashList({
  workspaceId,
  entries,
  filter,
  onFilter,
  message,
  onMessage,
}: {
  workspaceId: string
  entries: TrashRow[]
  filter: string
  onFilter(value: string): void
  message: string | null
  onMessage(value: string | null): void
}) {
  const router = useRouter()
  const [busyId, setBusyId] = useState<string | null>(null)

  const rows = useMemo(() => {
    const q = filter.trim().toLowerCase()
    if (q === '') return entries
    return entries.filter((e) => (e.title || UNTITLED).toLowerCase().includes(q))
  }, [entries, filter])

  async function act(entry: TrashRow, kind: 'restore' | 'purge') {
    const id = entry.id
    if (kind === 'purge') {
      // 영구 삭제는 되돌릴 수 없다 — 여기만 확인을 받는다.
      const okToGo = window.confirm('영구 삭제하면 목록에서 사라집니다. 계속할까요?')
      if (!okToGo) return
    }

    setBusyId(id)
    onMessage(null)
    try {
      const resource = entry.kind === 'data_source' ? 'data-sources' : 'pages'
      const res = await fetch(`/api/workspaces/${workspaceId}/${resource}/${id}/trash`, {
        method: kind === 'restore' ? 'DELETE' : 'PUT',
      })
      const data = await res.json()
      if (!res.ok) {
        onMessage(data.message ?? '처리하지 못했습니다.')
        return
      }
      if (kind === 'restore') {
        onMessage(
          data.reparented === true
            ? '원래 위치가 사라져 최상위로 복원했습니다.'
            : '복원했습니다.',
        )
      }
      router.refresh()
    } catch {
      onMessage('연결에 실패했습니다.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="rounded-lg border border-neutral-200 p-2 dark:border-neutral-800">
      {entries.length > 0 && (
        <input
          value={filter}
          onChange={(e) => onFilter(e.target.value)}
          placeholder="삭제된 페이지 검색"
          aria-label="휴지통 검색"
          className="mb-2 w-full rounded border border-neutral-300 px-2 py-1 text-sm outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
        />
      )}

      {entries.length === 0 ? (
        <p className="px-2 py-4 text-center text-sm text-neutral-400">
          휴지통이 비어 있습니다
        </p>
      ) : rows.length === 0 ? (
        // ★ 빈 휴지통과 다른 문구여야 한다 — 같으면 사용자가 검색어를 의심하지 않는다.
        <p className="px-2 py-4 text-center text-sm text-neutral-400">
          검색 결과가 없습니다
        </p>
      ) : (
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {rows.map((e) => {
            const left = daysLeft(e.purgeAfter)
            return (
              <li
                key={e.id}
                data-testid="trash-entry"
                data-trash-kind={e.kind}
                data-trash-id={e.id}
                className="flex items-center justify-between gap-2 px-1 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm">
                    <PageIconView
                      icon={e.icon}
                      fallback
                      {...(e.kind === 'page' ? {} : { glyph: DATABASE_GLYPH })}
                      className="mr-1.5 align-[-0.125em]"
                    />
                    {e.title || UNTITLED}
                  </p>
                  <p className="text-xs text-neutral-400">
                    {e.kind === 'data_source' && `데이터 소스 · ${e.databaseName || UNTITLED} · `}
                    {/* 데이터베이스(T-2) — 함께 간 것은 그 항목(행)과 하위 페이지다 */}
                    {e.kind === 'database' && '데이터베이스 · '}
                    {e.descendantCount > 0 &&
                      (e.kind === 'page' ? `하위 ${e.descendantCount}개 포함 · ` : `항목 ${e.descendantCount}개 포함 · `)}
                    {left === null ? '보관 기한 없음' : `${left}일 남음`}
                  </p>
                </div>
                <div className="flex flex-none gap-1">
                  <button
                    type="button"
                    disabled={busyId === e.id}
                    data-testid="trash-restore"
                    onClick={() => void act(e, 'restore')}
                    className="rounded border border-neutral-300 px-2 py-1 text-xs disabled:opacity-40 dark:border-neutral-700"
                  >
                    복원
                  </button>
                  <button
                    type="button"
                    disabled={busyId === e.id}
                    data-testid="trash-purge"
                    onClick={() => void act(e, 'purge')}
                    className="rounded border border-red-300 px-2 py-1 text-xs text-red-600 disabled:opacity-40 dark:border-red-900"
                  >
                    영구 삭제
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {message && (
        <p role="status" className="mt-2 px-1 text-xs text-neutral-500">
          {message}
        </p>
      )}
    </div>
  )
}
