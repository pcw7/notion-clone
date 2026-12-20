'use client'

/**
 * 사이드바 끌어 놓기의 확인 — SD-2 · 7c-13
 *
 * 끌어 놓아 부모가 바뀌면 볼 수 있는 사람이 바뀔 수 있다 — 옮기기 고르개(`move-page-control.tsx`)와 같은 미리보기 줄로 한 번 묻는다.
 * `next/dynamic` 으로만 불러온다(사이드바의 번들에 정적으로 넣지 않는다 · `bundle-budget.ts`). 옮기기는 지연 모듈의 `commitMove` 를 쓴다.
 */

import { useEffect, useRef, useState } from 'react'

import { moveConfirmTitle, movePreviewLines } from './[pageId]/move-messages'
import type { TreeMoveRequest } from './sidebar-tree-drag'

export function TreeMoveConfirm({ request, onClose }: { request: TreeMoveRequest; onClose: () => void }) {
  const confirmRef = useRef<HTMLButtonElement>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    confirmRef.current?.focus()
  }, [])

  /** 닫고 초점을 그 줄의 링크로 돌려준다. */
  const close = (): void => {
    onClose()
    document.querySelector<HTMLElement>(`[data-tree-id="${request.id}"] a`)?.focus()
  }
  const confirm = async (): Promise<void> => {
    setBusy(true)
    const { commitMove } = await import('./sidebar-tree-drag')
    await commitMove(request.env, request.id, request.body, request.into)
    onClose()
  }

  return (
    <div
      data-testid="tree-move-preview"
      role="alertdialog"
      aria-label="옮기기 확인"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          close()
        }
      }}
      className="flex flex-col gap-2 rounded-md border border-neutral-200 p-2 dark:border-neutral-700"
    >
      <p className="text-sm font-medium">{moveConfirmTitle(request.kind)}</p>
      <ul className="flex flex-col gap-1 text-xs text-neutral-600 dark:text-neutral-300">
        {movePreviewLines(request.preview, request.kind).map((line) => (
          <li key={line.key} data-testid={`tree-move-preview-${line.key}`}>
            {line.text}
          </li>
        ))}
      </ul>
      <span className="flex items-center gap-1">
        <button
          ref={confirmRef}
          type="button"
          data-testid="tree-move-preview-confirm"
          disabled={busy}
          onClick={() => void confirm()}
          className="rounded border border-neutral-900 px-2 py-0.5 text-xs disabled:opacity-40 dark:border-neutral-100"
        >
          옮기기
        </button>
        <button
          type="button"
          data-testid="tree-move-preview-cancel"
          disabled={busy}
          onClick={close}
          className="rounded border border-neutral-300 px-2 py-0.5 text-xs disabled:opacity-40 dark:border-neutral-700"
        >
          취소
        </button>
      </span>
    </div>
  )
}
