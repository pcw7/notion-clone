/** 본문에 다는 코멘트(F-05-07 — 글자 범위 · 블록 통째 KM-1)의 화면 상태 — `body-editor.tsx` 에서 나눴다(HC-7). */

import { useCallback, useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { EditorView } from '@tiptap/pm/view'
import type { useRouter } from 'next/navigation'
import type * as Y from 'yjs'

import type { RichTextRun } from '@/lib/contracts/rich-text'
import { acceptAnchor, textRangeAnchor } from '@/lib/comment/anchor'
import { blockCommentMarks, setCommentThreads, type AnchoredThread, type BlockCommentMark } from '@/lib/comment/highlight'
import { containerAt, findContainerById } from '@/lib/editor/pm-blocks'
import { placeOf, type Status } from './body-editor-measure'
import { COMMENTS_CHANGED_EVENT, openCommentThread } from './comment-events'

/** 블록을 부르는 글 · 단축키의 길은 쓸 때에야 받는다(KM-1 — 첫 JS 밖). */
const loadBlockRules = () => import('@/lib/comment/block-comment')

/** 고른 글자에 코멘트를 달 수 있는 자리 — 편집기 기준 좌표까지 들고 있다. */
type CommentTarget = { blockId: string; start: number; end: number; left: number; top: number }

/** 쓰는 창의 폭(`w-72`) — 블록 아래에 열 때 화면 밖으로 나가지 않게 한다. */
const COMPOSER_WIDTH_PX = 288

/** 고른 글자가 한 블록 안이면 그 자리 — 블록을 넘는 선택 · 블록 선택이면 null(글자 앵커가 블록 하나를 가리킨다 · 정본 §3.9). */
function textTargetOf(view: EditorView): CommentTarget | null {
  const { from, to, empty } = view.state.selection
  if (empty) return null
  const container = containerAt(view.state.doc.resolve(from))
  if (container === null) return null
  const first = container.contentPos + 1
  const last = container.contentPos + container.contentNode.nodeSize - 1
  if (from < first || to > last) return null
  const { left, top } = placeOf(view, from)
  return { blockId: container.id, start: from - first, end: to - first, left, top }
}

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
  /** 코멘트를 쓰는 중 — 글자 앵커는 **여는 순간** 만든다(아래). 블록 통째면 `anchor` 가 null 이다. */
  const [composing, setComposing] = useState<{
    blockId: string
    anchor: unknown
    /** 무엇에 다는지 — 따옴표까지 든 글이거나 블록의 종류 이름. */
    quoted: string
    left: number
    top: number
  } | null>(null)
  const [commentDraft, setCommentDraft] = useState<readonly RichTextRun[]>([])
  /** 보내는 중 — `Mod+Enter` 를 거듭 눌러도 스레드가 둘이 되지 않는다(CF-1). */
  const sendingRef = useRef(false)
  /** 이 사람이 코멘트를 쓸 수 있는가 — 목록을 읽을 때 서버가 함께 준다. 편집 권한과 다르다. */
  const [canComment, setCanComment] = useState(false)
  /** 키맵은 한 번 정해지므로 단축키는 이 ref 로 본다. */
  const canCommentRef = useRef(false)
  /** 열린 블록 스레드가 있는 블록 — 말풍선 층이 그린다(KM-1). */
  const [blockMarks, setBlockMarks] = useState<readonly BlockCommentMark[]>([])

  /**
   * 본문의 하이라이트를 다시 그린다 — 열린 스레드 중 본문 블록에 달린 것.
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
        discussions?: { id: string; blockId: string; anchor: unknown; onPage?: boolean; comments?: { deleted?: boolean }[] }[]
      }
      canCommentRef.current = data.canComment === true
      setCanComment(data.canComment === true)
      const threads: AnchoredThread[] = []
      for (const thread of data.discussions ?? []) {
        // **서버가 준 범위를 믿지 않는다**(§3.3-139) — 서버가 읽은 순간의 것이라 그 뒤에 친 글자만큼 어긋난다.
        // 상대 위치만 받아 여기서, 이 편집기가 붙어 있는 Y.Doc 으로 푼다.
        const anchor = thread.anchor === null ? null : acceptAnchor(thread.anchor)
        if (thread.anchor === null ? thread.onPage !== false : anchor === null) continue
        threads.push({ discussionId: thread.id, blockId: thread.blockId, anchor })
      }
      setBlockMarks(blockCommentMarks(data.discussions ?? []))
      const view = viewRef.current
      if (view) setCommentThreads(view, threads)
    } catch {
      // 다음에 다시 청한다 — 하이라이트가 없다고 편집을 막지 않는다.
    }
  }, [workspaceId, pageId, viewRef])

  // 패널에서 해결 · 답글 · 삭제했으면 표시를 다시 읽는다
  useEffect(() => {
    const changed = (event: Event): void => {
      if ((event as CustomEvent<{ pageId: string }>).detail.pageId === pageId) void loadThreads()
    }
    window.addEventListener(COMMENTS_CHANGED_EVENT, changed)
    return () => window.removeEventListener(COMMENTS_CHANGED_EVENT, changed)
  }, [pageId, loadThreads])

  /** 고른 글자가 한 블록 안이면 그 자리에 "코멘트" 버튼을 띄운다. 쓸 수 있는 사람인지는 그릴 때 본다 — 목록을 읽기 전에 고른 글자에도 뒤에 선다(FX-30). */
  const syncCommentTarget = useCallback((view: EditorView) => {
    const next = textTargetOf(view)
    setCommentTarget((prev) => (next === null && prev === null ? prev : next))
  }, [])

  /**
   * 고른 글자에 코멘트를 쓰기 시작한다.
   *
   * **앵커를 여는 순간 만든다**(§3.3-128) — 편집기가 자기 Y.Doc 에서 만들어야 한다. 서버에 오프셋을 보내면, 내가 방금 친
   * 글자를 서버가 아직 모르는 동안 엉뚱한 글자에 코멘트가 붙는다. 상대 위치는 그 뒤의 편집에도 같은 글자를 가리킨다.
   */
  const composeText = useCallback(
    (target: CommentTarget) => {
      const ydoc = boundDocRef.current
      if (ydoc === null) return
      const anchor = textRangeAnchor(ydoc, target.blockId, target.start, target.end)
      if (anchor === null) {
        setStatus({ kind: 'error', message: '고른 글자에는 코멘트를 달 수 없습니다.' })
        return
      }
      setComposing({ blockId: target.blockId, anchor, quoted: `“${anchor.quotedText}”`, left: target.left, top: target.top })
      setCommentDraft([])
    },
    [boundDocRef, setStatus],
  )

  const openComposer = useCallback(() => {
    if (commentTarget !== null) composeText(commentTarget)
  }, [commentTarget, composeText])

  /** 블록 통째에 — 같은 창을 그 블록 아래에 연다. */
  const openBlockComposer = useCallback(
    (blockId: string) => {
      void loadBlockRules().then(({ blockLabelIn }) => {
        const view = viewRef.current
        const info = view ? findContainerById(view.state.doc, blockId) : null
        const dom = view && info ? view.nodeDOM(info.contentPos) : null
        if (!view || !info || !(dom instanceof HTMLElement)) return
        const rect = dom.getBoundingClientRect()
        const box = (view.dom.closest('section') ?? view.dom).getBoundingClientRect()
        setComposing({
          blockId,
          anchor: null,
          quoted: blockLabelIn(view.state.doc, blockId) ?? '블록',
          left: Math.max(0, Math.min(rect.left - box.left, box.width - COMPOSER_WIDTH_PX)),
          // 창은 `top + 24` 에 선다(글자 코멘트의 한 줄 아래) — 블록의 4px 아래가 되게
          top: rect.bottom - box.top - 20,
        })
        setCommentDraft([])
      })
    },
    [viewRef],
  )

  /** `Mod+Shift+M` — 쓸 수 없는 사람이면 키를 넘긴다(false). */
  const commentShortcut = useCallback((): boolean => {
    if (!viewRef.current || !canCommentRef.current) return false
    void loadBlockRules().then(({ commentShortcutTarget }) => {
      const view = viewRef.current
      if (!view) return
      const target = commentShortcutTarget(view.state)
      if (target?.kind === 'block') openBlockComposer(target.blockId)
      else if (target?.kind === 'text') {
        const text = textTargetOf(view)
        if (text !== null) composeText(text)
      }
    })
    return true
  }, [viewRef, openBlockComposer, composeText])

  /** `runs` 는 창이 다듬은 값이다 — 글도 파일도 없으면 부르지 않는다(`comment-composer.tsx`). */
  const submitComment = useCallback(async (runs: readonly RichTextRun[], fileIds: readonly string[]) => {
    if (composing === null || sendingRef.current) return
    sendingRef.current = true
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/discussions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'open',
          blockId: composing.blockId,
          anchor: composing.anchor,
          richText: runs,
          fileIds,
        }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string }
        setStatus({ kind: 'error', message: data.message ?? '코멘트를 남기지 못했습니다.' })
        return
      }
      const data = (await res.json()) as { discussionId?: string }
      setComposing(null)
      setCommentDraft([])
      await loadThreads()
      // 만든 스레드를 패널에서 보여 준다. 서버가 그려 준 개수도 다시 받는다.
      if (data.discussionId !== undefined) openCommentThread(pageId, data.discussionId)
      router.refresh()
    } catch {
      setStatus({ kind: 'error', message: '연결에 실패했습니다.' })
    } finally {
      sendingRef.current = false
    }
  }, [composing, workspaceId, pageId, loadThreads, router, setStatus])

  return {
    commentTarget,
    composing,
    setComposing,
    commentDraft,
    setCommentDraft,
    canComment,
    blockMarks,
    loadThreads,
    syncCommentTarget,
    openComposer,
    openBlockComposer,
    commentShortcut,
    submitComment,
  }
}
