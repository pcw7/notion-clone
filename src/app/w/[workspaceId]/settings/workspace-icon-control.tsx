'use client'

/**
 * 설정의 "워크스페이스 아이콘" 칸 (WI-1 · F-17-12)
 *
 * 페이지 아이콘의 고르개를 그대로 쓴다(`uploadOnly` — 이모지 · 올린 그림 둘만). 저장은 부르는 설정 한 줄(`setting-row.tsx`)의 것이다 —
 * 값은 `''`(없음) · 이모지 · `file:{id}`.
 */

import { useCallback, useRef, useState } from 'react'

import { randomEmoji } from '@/lib/emoji/catalog'
import { pageIconLabel } from '@/lib/block/page-icon'
import { parseWorkspaceIconValue, workspaceIconValue } from '@/lib/workspace/icon'
import { EmojiPickerLazy } from '../[pageId]/body-popups-lazy'
import { loadEmojiCatalog } from '../[pageId]/emoji-catalog-loader'
import { PageIconImage } from '../page-icon-image'

export function WorkspaceIconControl({
  id,
  describedBy,
  workspaceId,
  value,
  editable,
  busy,
  onChange,
}: {
  id: string
  describedBy: string
  workspaceId: string
  value: string
  editable: boolean
  busy: boolean
  onChange: (next: string) => void
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const icon = parseWorkspaceIconValue(value) ?? null

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])
  const isTrigger = useCallback((target: EventTarget | null) => target instanceof Node && !!triggerRef.current?.contains(target), [])

  const face =
    icon === null ? null : icon.type === 'emoji' ? (
      <span className="text-4xl leading-none">{icon.emoji}</span>
    ) : (
      <PageIconImage icon={icon} className="text-4xl" fallback={<span className="text-sm text-neutral-500">그림을 불러오지 못했습니다</span>} />
    )

  if (!editable) {
    return (
      <span id={id} data-testid="setting-control" data-workspace-icon={workspaceIconValue(icon)} className="text-sm text-neutral-500">
        {face ?? '없음'}
      </span>
    )
  }

  /** 고르개에서 고른 것 — 닫고 아이콘 단추로 돌아간 뒤 저장한다. */
  const pick = (next: string) => {
    close(true)
    onChange(next)
  }

  return (
    <div className="relative">
      <button
        ref={triggerRef}
        id={id}
        type="button"
        data-testid="setting-control"
        data-workspace-icon={workspaceIconValue(icon)}
        aria-label={icon === null ? '워크스페이스 아이콘 추가' : `워크스페이스 아이콘 바꾸기 — 지금 ${pageIconLabel(icon)}`}
        aria-describedby={describedBy}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-busy={busy || undefined}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-10 min-w-10 items-center justify-center rounded-md border border-neutral-300 px-2 py-1 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
      >
        {face ?? <span className="text-sm text-neutral-500">☺ 아이콘 추가</span>}
      </button>
      {open && (
        <EmojiPickerLazy
          current={icon?.type === 'emoji' ? icon.emoji : null}
          removable={icon !== null}
          uploadOnly
          workspaceId={workspaceId}
          onPick={pick}
          onPickImage={(image) => {
            if (image.type === 'file') pick(`file:${image.file_id}`)
          }}
          onRandom={() => {
            void loadEmojiCatalog().then((catalog) => {
              const entry = randomEmoji(catalog, icon?.type === 'emoji' ? icon.emoji : null)
              if (entry !== null) onChange(entry.emoji)
            })
          }}
          onRemove={() => pick('')}
          onClose={close}
          isTrigger={isTrigger}
        />
      )}
    </div>
  )
}
