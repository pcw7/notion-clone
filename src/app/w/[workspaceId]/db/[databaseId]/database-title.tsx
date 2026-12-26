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
 *
 * 제목 아래의 설명(DD-1 · 정본 [보강 DD-1]) — 평문. 없으면 고칠 수 있는 사람에게만 제목 줄에 마우스를 올리거나 포커스가 있을 때 "설명 추가" 가
 * 선다(자리를 차지하지 않는다). 누르면 그 자리에서 고치고 벗어나면 저장한다. 입력칸은 늦게 받는다.
 */

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import { liveScreenOf } from '@/lib/nav/live-screen-name'
import { TitleField } from '../../[pageId]/title-field'
import { useTrailSignal } from '../../use-live-trail'
import { DatabaseDescriptionEditorLazy } from './editors-lazy'
import { renameDatabase } from './table-api'

const DESCRIPTION = 'px-1 text-sm whitespace-pre-wrap wrap-anywhere text-neutral-600 dark:text-neutral-300'
const preload = () => void import('./description-editor')

/**
 * `trail` 은 서버가 준 머리 경로 — 처음 이름이 거기서 온다. 다른 사람이 이름을 바꾸면 경로가 받은 새 줄(`nc:page-trail` · ST-7)에서 따라간다.
 * **이 사람이 편집 중이면**(칸에 포커스가 있거나 저장 안 된 글자가 있으면) 덮어쓰지 않는다 — 편집이 끝나면(저장할 것이 없을 때) 그때 따라간다.
 * 설명도 같은 줄에서 온다.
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
  const liveTrail = useTrailSignal(databaseId, trail)
  const liveName = liveScreenOf('database', liveTrail)?.name ?? ''
  const liveDescription = liveTrail.find((item) => item.kind === 'current')?.description ?? ''
  const [name, setName] = useState(liveName)
  const [error, setError] = useState<string | null>(null)
  /** 마지막으로 서버에 반영된 값. 같으면 보내지 않는다. */
  const saved = useRef(liveName)
  /** 편집 중이라 미뤄 둔, 다른 곳에서 바뀐 이름 — 편집이 끝나면 따라간다. */
  const pending = useRef<string | null>(null)
  const nameRef = useRef(name)
  const focused = useRef(false)

  // 저장했지만 줄이 아직 따라오지 않은 설명 — 줄이 바뀌면 버린다
  const [written, setWritten] = useState<string | null>(null)
  const [seenDescription, setSeenDescription] = useState(liveDescription)
  if (seenDescription !== liveDescription) {
    setSeenDescription(liveDescription)
    setWritten(null)
  }
  const description = written ?? liveDescription
  /** 고치는 중이면 열 때의 글 — 그사이 남이 고친 것은 닫은 뒤에 보인다. */
  const [editing, setEditing] = useState<string | null>(null)
  const openerRef = useRef<HTMLButtonElement>(null)
  const refocus = useRef(false)
  useLayoutEffect(() => {
    if (editing !== null || !refocus.current) return
    refocus.current = false
    openerRef.current?.focus({ preventScroll: true })
  }, [editing])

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
      <div className="flex flex-col gap-2">
        <h1 className="text-4xl font-bold tracking-tight wrap-anywhere">
          {liveName || <span className="text-neutral-300 dark:text-neutral-700">제목 없음</span>}
        </h1>
        {description !== '' && (
          <p data-testid="db-description" className={DESCRIPTION}>
            {description}
          </p>
        )}
      </div>
    )
  }

  async function save() {
    const next = name.replace(/\s+/g, ' ').trim()
    // 고치지 않았거나(HT-1 — 저장된 이름에 줄바꿈이 있어도) 결과가 같다
    if (name === saved.current || next === saved.current) {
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
    // "설명 추가" 는 흐름 밖(제목 바로 아래)에 선다 — 설명이 없는 데이터베이스에 빈 줄이 생기지 않는다
    <div className="group/title relative flex flex-col gap-2">
      <TitleField
        value={name}
        onChange={setName}
        onFocus={() => {
          focused.current = true
        }}
        onBlur={() => {
          focused.current = false
          void save()
        }}
        onEscape={() => setName(saved.current)}
        maxLength={200}
        label="데이터베이스 이름"
        typography="text-4xl font-bold tracking-tight"
      />
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
      {editing !== null ? (
        <DatabaseDescriptionEditorLazy
          workspaceId={workspaceId}
          databaseId={databaseId}
          initial={editing}
          onSaved={(next) => {
            setWritten(next)
            router.refresh()
          }}
          onClose={(back) => {
            refocus.current = back
            setEditing(null)
          }}
        />
      ) : description !== '' ? (
        <button
          ref={openerRef}
          type="button"
          data-testid="db-description"
          title="설명 고치기"
          onPointerEnter={preload}
          onFocus={preload}
          onClick={() => setEditing(description)}
          className={`${DESCRIPTION} w-full rounded text-left hover:bg-neutral-100 dark:hover:bg-neutral-800`}
        >
          {description}
        </button>
      ) : (
        <button
          ref={openerRef}
          type="button"
          data-testid="db-description-add"
          onPointerEnter={preload}
          onFocus={preload}
          onClick={() => setEditing('')}
          className="absolute top-full left-0 rounded px-1 text-xs leading-5 text-neutral-400 opacity-0 group-hover/title:opacity-100 group-focus-within/title:opacity-100 hover:bg-neutral-100 touch:opacity-100 dark:hover:bg-neutral-800"
        >
          설명 추가
        </button>
      )}
    </div>
  )
}
