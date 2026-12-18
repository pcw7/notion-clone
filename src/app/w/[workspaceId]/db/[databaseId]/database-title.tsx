'use client'

/**
 * 표 이름 — F-04-14 (*"풀페이지: … 페이지 아이콘·커버·제목을 그대로 사용한다"*)
 *
 * `page-title.tsx` 와 같은 규칙이다. 저장은 **blur 와 Enter** 에서만 한다 — 이름이
 * 두 곳에 쓰이므로(`renameDatabase` 머리말) 타이핑마다 보내면 두 행을 글자 수만큼
 * 고친다.
 *
 * 고칠 수 없는 사람에게는 입력칸을 주지 않는다. F-04-01: *"비활성 표시보다
 * 미노출이 안전."*
 */

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { liveScreenOf } from '@/lib/nav/live-screen-name'
import { useTrailSignal } from '../../use-live-trail'
import { renameDatabase } from './table-api'

/**
 * `trail` 은 서버가 준 머리 경로 — 처음 이름이 거기서 온다. 다른 사람이 이름을 바꾸면 경로가 받은 새 줄(`nc:page-trail` · ST-7)에서 따라간다.
 * **이 사람이 편집 중이면**(칸에 포커스가 있거나 저장 안 된 글자가 있으면) 덮어쓰지 않는다 — 편집이 끝나면(저장할 것이 없을 때) 그때 따라간다.
 */
export function DatabaseTitle({
  workspaceId,
  databaseId,
  trail,
  canEdit,
}: {
  workspaceId: string
  databaseId: string
  trail: BreadcrumbTrail
  canEdit: boolean
}) {
  const router = useRouter()
  const liveName = liveScreenOf('database', useTrailSignal(databaseId, trail))?.name ?? ''
  const [name, setName] = useState(liveName)
  const [error, setError] = useState<string | null>(null)
  /** 마지막으로 서버에 반영된 값. 같으면 보내지 않는다. */
  const saved = useRef(liveName)
  /** 편집 중이라 미뤄 둔, 다른 곳에서 바뀐 이름 — 편집이 끝나면 따라간다. */
  const pending = useRef<string | null>(null)
  const nameRef = useRef(name)
  const focused = useRef(false)

  useEffect(() => {
    nameRef.current = name
  })
  // 다른 곳에서 이름이 바뀌면 따라간다. 편집 중인 값은 덮어쓰지 않는다.
  useEffect(() => {
    if (liveName === saved.current) {
      pending.current = null
      return
    }
    if (focused.current || nameRef.current !== saved.current) {
      pending.current = liveName
      return
    }
    pending.current = null
    saved.current = liveName
    setName(liveName)
  }, [liveName])

  if (!canEdit) {
    return (
      <h1 className="text-4xl font-bold tracking-tight">
        {liveName || <span className="text-neutral-300 dark:text-neutral-700">제목 없음</span>}
      </h1>
    )
  }

  async function save() {
    const next = name.replace(/\s+/g, ' ').trim()
    if (next === saved.current) {
      // 저장할 것이 없다 — 편집하는 동안 다른 사람이 바꾼 이름이 있으면 이제 따라간다
      const later = pending.current
      pending.current = null
      if (later !== null && later !== saved.current) {
        saved.current = later
        setName(later)
      }
      return
    }
    pending.current = null
    setError(null)
    const result = await renameDatabase(workspaceId, databaseId, next)
    if (!result.ok) {
      setError(result.message)
      return
    }
    saved.current = next
    // 사이드바·breadcrumb 이 서버 렌더다.
    router.refresh()
  }

  return (
    <div>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={() => {
          focused.current = false
          void save()
        }}
        onKeyDown={(e) => {
          // IME 조합 중 Enter 는 조합 확정이다. 가로채면 마지막 글자가 사라진다.
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
          if (e.key === 'Escape') {
            setName(saved.current)
            e.currentTarget.blur()
          }
        }}
        placeholder="제목 없음"
        maxLength={200}
        aria-label="데이터베이스 이름"
        className="w-full bg-transparent text-4xl font-bold tracking-tight outline-none placeholder:text-neutral-300 dark:placeholder:text-neutral-700"
      />
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
