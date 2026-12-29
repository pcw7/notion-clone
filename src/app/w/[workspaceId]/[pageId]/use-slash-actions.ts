/** `/` 의 동작(SA-1)의 화면 배선 — `body-editor.tsx` 에서 나눴다. 판정 · 실행은 `lib/editor/slash-actions.ts` 이고 메뉴가 열릴 때에야 받는다. */

import { useCallback, useEffect, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { EditorState } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import type { CommandDeps } from '@/lib/editor/commands'
import type { SlashActionKind } from '@/lib/editor/slash-menu'
import type { Status } from './body-editor-measure'

const load = () => import('@/lib/editor/slash-actions')

/** 받기 전에는 동작이 서지 않는다. */
const NOT_LOADED: ReadonlySet<string> = new Set('duplicate delete move_to_page copy_link comment date remind'.split(' ').map((kind) => `action:${kind}`))

export function useSlashActions({
  viewRef,
  open,
  suggesting,
  online,
  canComment,
  deps,
  workspaceId,
  pageId,
  setStatus,
  setMoveUi,
  onComment,
}: {
  viewRef: RefObject<EditorView | null>
  /** `/` 메뉴가 열려 있는가. */
  open: boolean
  suggesting: boolean
  online: boolean
  canComment: boolean
  deps: CommandDeps
  workspaceId: string
  pageId: string
  setStatus: Dispatch<SetStateAction<Status>>
  /** "다른 페이지로 옮기기" 창. */
  setMoveUi: (ui: { key: number; blockIds: readonly string[] }) => void
  /** 블록에 코멘트 쓰는 창을 연다. */
  onComment: (blockId: string) => void
}): {
  /** 그 상태의 캐럿 블록에서 할 수 없는 동작의 명령 id. */
  readonly unavailableIn: (state: EditorState) => ReadonlySet<string>
  readonly run: (kind: SlashActionKind) => void
} {
  const [rules, setRules] = useState<Awaited<ReturnType<typeof load>> | null>(null)

  useEffect(() => {
    if (open && rules === null) void load().then(setRules, () => undefined)
  }, [open, rules])

  const unavailableIn = useCallback(
    (state: EditorState) => (rules === null ? NOT_LOADED : rules.unavailableSlashActions(state, deps, { suggesting, online, canComment })),
    [rules, deps, suggesting, online, canComment],
  )

  const run = useCallback(
    (kind: SlashActionKind) => {
      const view = viewRef.current
      if (view === null) return
      rules?.runSlashAction(view, kind, {
        deps,
        workspaceId,
        pageId,
        onNotice: (message) => setStatus({ kind: 'notice', message }),
        onComment,
        moveBlocks: { open: (blockIds) => setMoveUi({ key: Date.now(), blockIds }), turnIntoPage: () => {} },
      })
    },
    [viewRef, rules, deps, workspaceId, pageId, setStatus, setMoveUi, onComment],
  )

  return { unavailableIn, run }
}
