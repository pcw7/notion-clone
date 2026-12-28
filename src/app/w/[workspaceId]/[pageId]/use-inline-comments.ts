/** 본문의 글자에 다는 코멘트(F-05-07)의 화면 상태 — `body-editor.tsx` 에서 나눴다(HC-7). */

import { useCallback, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { EditorView } from '@tiptap/pm/view'
import type { useRouter } from 'next/navigation'
import type * as Y from 'yjs'

import { textRun } from '@/lib/contracts/rich-text'
import { acceptAnchor, textRangeAnchor } from '@/lib/comment/anchor'
import { setCommentThreads, type AnchoredThread } from '@/lib/comment/highlight'
import { containerAt } from '@/lib/editor/pm-blocks'
import { placeOf, type Status } from './body-editor-measure'
import { openCommentThread } from './comment-events'

/** 고른 글자에 코멘트를 달 수 있는 자리 — 편집기 기준 좌표까지 들고 있다. */
type CommentTarget = { blockId: string; start: number; end: number; left: number; top: number }

export function useInlineComments({
  workspaceId,
  pageId,
  viewRef,
  boundDocRef,
  setStatus,
  router,
}: {
  workspaceId: string
  pageId: string
  viewRef: RefObject<EditorView | null>
  boundDocRef: RefObject<Y.Doc | null>
  setStatus: Dispatch<SetStateAction<Status>>
  router: ReturnType<typeof useRouter>
}) {
  // ── 코멘트 (F-05-07 · 코멘트 4b조각) ────────────────────────────────

  /** 지금 고른 글자에 코멘트를 달 수 있는가 — 있으면 그 자리에 버튼을 띄운다. */
  const [commentTarget, setCommentTarget] = useState<CommentTarget | null>(null)
  /** 코멘트를 쓰는 중 — 앵커는 **여는 순간** 만든다(아래). */
  const [composing, setComposing] = useState<{
    blockId: string
    anchor: unknown
    quoted: string
    left: number
    top: number
  } | null>(null)
  const [commentDraft, setCommentDraft] = useState('')
  /** 이 사람이 코멘트를 쓸 수 있는가 — 목록을 읽을 때 서버가 함께 준다. 편집 권한과 다르다. */
  const [canComment, setCanComment] = useState(false)

  /**
   * 본문의 하이라이트를 다시 그린다 — 열린 스레드 중 **글자 범위에 달린 것**만.
   *
   * 앵커는 여기서 풀지 않는다. 플러그인이 붙어 있는 Y.Doc 으로 풀고, 문서가 바뀌면 스스로 다시 푼다
   * (`lib/comment/highlight.ts` 머리말).
   */
  const loadThreads = useCallback(async () => {
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/discussions?resolved=false`)
      if (!res.ok) return
      const data = (await res.json()) as {
        canComment?: boolean
        discussions?: { id: string; blockId: string; anchor: unknown }[]
      }
      setCanComment(data.canComment === true)
      const threads: AnchoredThread[] = []
      for (const thread of data.discussions ?? []) {
        // **서버가 준 범위를 믿지 않는다**(§3.3-139) — 서버가 읽은 순간의 것이라 그 뒤에 친 글자만큼 어긋난다.
        // 상대 위치만 받아 여기서, 이 편집기가 붙어 있는 Y.Doc 으로 푼다.
        const anchor = acceptAnchor(thread.anchor)
        if (anchor === null) continue
        threads.push({ discussionId: thread.id, blockId: thread.blockId, anchor })
      }
      const view = viewRef.current
      if (view) setCommentThreads(view, threads)
    } catch {
      // 다음에 다시 청한다 — 하이라이트가 없다고 편집을 막지 않는다.
    }
  }, [workspaceId, pageId, viewRef])

  /** 고른 글자가 한 블록 안이면 그 자리에 "코멘트" 버튼을 띄운다. 쓸 수 있는 사람인지는 그릴 때 본다 — 목록을 읽기 전에 고른 글자에도 뒤에 선다(FX-30). */
  const syncCommentTarget = useCallback((view: EditorView) => {
    const { from, to, empty } = view.state.selection
    if (empty) {
      setCommentTarget((prev) => (prev === null ? prev : null))
      return
    }
    const container = containerAt(view.state.doc.resolve(from))
    if (container === null) {
      setCommentTarget(null)
      return
    }
    const first = container.contentPos + 1
    const last = container.contentPos + container.contentNode.nodeSize - 1
    // 블록을 넘는 선택 · 블록 선택에는 달 수 없다 — 앵커가 블록 하나를 가리킨다(정본 §3.9).
    if (from < first || to > last) {
      setCommentTarget(null)
      return
    }
    const { left, top } = placeOf(view, from)
    setCommentTarget({ blockId: container.id, start: from - first, end: to - first, left, top })
  }, [])

  /**
   * 고른 글자에 코멘트를 쓰기 시작한다.
   *
   * **앵커를 여는 순간 만든다**(§3.3-128) — 편집기가 자기 Y.Doc 에서 만들어야 한다. 서버에 오프셋을 보내면, 내가 방금 친
   * 글자를 서버가 아직 모르는 동안 엉뚱한 글자에 코멘트가 붙는다. 상대 위치는 그 뒤의 편집에도 같은 글자를 가리킨다.
   */
  const openComposer = useCallback(() => {
    const target = commentTarget
    const ydoc = boundDocRef.current
    if (target === null || ydoc === null) return
    const anchor = textRangeAnchor(ydoc, target.blockId, target.start, target.end)
    if (anchor === null) {
      setStatus({ kind: 'error', message: '고른 글자에는 코멘트를 달 수 없습니다.' })
      return
    }
    setComposing({ blockId: target.blockId, anchor, quoted: anchor.quotedText, left: target.left, top: target.top })
    setCommentDraft('')
  }, [commentTarget, boundDocRef, setStatus])

  const submitComment = useCallback(async () => {
    if (composing === null) return
    const text = commentDraft.trim()
    if (text === '') return
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/discussions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'open',
          blockId: composing.blockId,
          anchor: composing.anchor,
          richText: [textRun(text)],
        }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string }
        setStatus({ kind: 'error', message: data.message ?? '코멘트를 남기지 못했습니다.' })
        return
      }
      const data = (await res.json()) as { discussionId?: string }
      setComposing(null)
      setCommentDraft('')
      await loadThreads()
      // 만든 스레드를 패널에서 보여 준다. 서버가 그려 준 개수도 다시 받는다.
      if (data.discussionId !== undefined) openCommentThread(pageId, data.discussionId)
      router.refresh()
    } catch {
      setStatus({ kind: 'error', message: '연결에 실패했습니다.' })
    }
  }, [composing, commentDraft, workspaceId, pageId, loadThreads, router, setStatus])

  return {
    commentTarget,
    composing,
    setComposing,
    commentDraft,
    setCommentDraft,
    canComment,
    loadThreads,
    syncCommentTarget,
    openComposer,
    submitComment,
  }
}
