'use client'

/**
 * 처음 화면의 "참여할 수 있는 워크스페이스" — 허용 이메일 도메인(DJ-1 · F-14-10 ③)
 *
 * 정본: 00-canonical-data-model.md §3.3 [보강 DJ-1]
 *
 * 눌러야 들어간다 — 로그인만으로 저절로 들어가지 않는다. 서버가 조건을 다시 보고, 거부의 까닭은 하나다. 목록이 없으면 구역도 없다.
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import type { JoinableWorkspace } from '@/lib/workspace/email-domains'

export function JoinableWorkspaces({ workspaces }: { workspaces: readonly JoinableWorkspace[] }) {
  const router = useRouter()
  const [joining, setJoining] = useState<string | null>(null)
  const [failed, setFailed] = useState<{ id: string; message: string } | null>(null)

  async function join(workspaceId: string): Promise<void> {
    setJoining(workspaceId)
    setFailed(null)
    try {
      const res = await fetch('/api/account/joinable-workspaces', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceId }),
      })
      if (res.ok) {
        // 들어갔다 — 단추는 다음 화면이 설 때까지 눌린 채로 둔다
        router.push(`/w/${workspaceId}`)
        router.refresh()
        return
      }
      setFailed({
        id: workspaceId,
        message:
          res.status === 404
            ? '지금은 참여할 수 없습니다. 워크스페이스 소유자에게 초대를 부탁하세요.'
            : res.status === 401
              ? '로그인이 끝났습니다. 다시 로그인해 주세요.'
              : '참여하지 못했습니다. 잠시 뒤 다시 눌러 주세요.',
      })
    } catch {
      setFailed({ id: workspaceId, message: '연결에 실패했습니다.' })
    }
    setJoining(null)
  }

  if (workspaces.length === 0) return null
  return (
    <section data-testid="joinable" className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-neutral-500">참여할 수 있는 워크스페이스</h2>
      <ul className="flex flex-col gap-2">
        {workspaces.map((w) => (
          <li
            key={w.workspaceId}
            data-testid="joinable-workspace"
            data-workspace-id={w.workspaceId}
            className="rounded-lg border border-neutral-200 px-4 py-3 dark:border-neutral-800"
          >
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="flex size-8 shrink-0 items-center justify-center rounded bg-neutral-100 text-sm font-medium dark:bg-neutral-800">
                {w.emoji ?? [...w.name][0]}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{w.name}</span>
                <span className="block text-xs break-all text-neutral-500">{w.domain} 이메일로 참여할 수 있습니다</span>
              </span>
              <button
                type="button"
                data-testid="joinable-join"
                aria-label={`${w.name} 참여`}
                disabled={joining !== null}
                onClick={() => void join(w.workspaceId)}
                className="shrink-0 rounded-md bg-neutral-900 px-3 py-1.5 text-sm text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
              >
                참여
              </button>
            </div>
            <p role="status" aria-live="polite" data-testid="joinable-error" className="text-xs text-red-600 not-empty:mt-2 dark:text-red-400">
              {failed?.id === w.workspaceId ? failed.message : ''}
            </p>
          </li>
        ))}
      </ul>
    </section>
  )
}
