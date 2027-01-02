/**
 * 편집기를 Y.Doc 에 붙이는 일(`bind`)과 `#{blockId}` 로 들어온 블록을 보여 주는 일(`reveal`). `body-editor.tsx` 에서 나눴다(HC-17).
 *
 * 편집기를 붙이는 효과가 **마운트 때 한 번** 만든다 — 받은 함수는 그때의 것이고, 바뀌는 값은 ref 로 받는다(값으로 풀어 넘기면 낡은 값을 본다).
 * 정리(cleanup)와 창(window)에 거는 것은 효과에 남는다.
 */

import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { useRouter } from 'next/navigation'
import type { EditorView } from '@tiptap/pm/view'
import type * as Y from 'yjs'

import { BODY_FRAGMENT } from '@/lib/collab/ydoc'
import { createCollabEditorState } from '@/lib/collab/collab-editor'
import { commentHighlightPlugin } from '@/lib/comment/highlight'
import { blockIdFromHash, revealBlockCommand } from '@/lib/editor/block-menu'
import { selectedBlockCount } from '@/lib/editor/block-selection'
import type { CommandDeps } from '@/lib/editor/commands'
import { createEditor, type EditorDeps } from '@/lib/editor/create-editor'
import { findCounter, findStateOf } from '@/lib/editor/find-in-page'
import type { createInlineDatabaseHost } from '@/lib/editor/inline-database-host'
import { mentionMenuState } from '@/lib/editor/mention-menu'
import { pasteUrlState } from '@/lib/editor/paste-url'
import { setSuggestionMode } from '@/lib/editor/suggestion-mode'
import { perfEditorReady } from '@/lib/perf/perf-signals'
import type { AiAskUi, AiEditUi, FormatBarUi } from './body-editor-layers'
import { prefetchEditorPopups } from './body-popups-lazy'
import { openCommentThread, openCommentThreadsAt } from './comment-events'
import { suggestionSpansAt } from './suggestion-trigger'
import type { useCodePanel } from './use-code-panel'
import type { useEquationPanel } from './use-equation-panel'
import type { useFindInPage } from './use-find-in-page'
import type { useInlineComments } from './use-inline-comments'
import type { useLinkHover } from './use-link-hover'
import type { useMentionMenus } from './use-mention-menus'
import type { useSuggestionCards } from './use-suggestion-cards'

type Code = ReturnType<typeof useCodePanel>
type Equation = ReturnType<typeof useEquationPanel>
type Comments = ReturnType<typeof useInlineComments>
type LinkHover = ReturnType<typeof useLinkHover>
type Mention = ReturnType<typeof useMentionMenus>
type Suggestion = ReturnType<typeof useSuggestionCards>

export function createBodyBinding({
  mount,
  deps,
  workspaceId,
  pageId,
  userId,
  router,
  gutterDeps,
  inlineHost,
  viewRef,
  boundDocRef,
  editorDepsRef,
  editableRef,
  suggestingRef,
  marqueeRef,
  selectingRef,
  redrawPendingRef,
  outlineChangedRef,
  aiBlockListenersRef,
  setSelectedBlocks,
  setFormatBar,
  syncFormatToolbar,
  redrawNodeViews,
  codeUiRef,
  setCodeUi,
  remeasureCodeUi,
  equationUiRef,
  setEquationUi,
  remeasureEquationUi,
  setSuggestionCard,
  lastDocRef,
  syncSuggestionUi,
  hoverSuggestion,
  scheduleCardClose,
  setAiUi,
  setAiEditUi,
  syncMenu,
  syncMentionMenu,
  setPasteRange,
  syncEmojiMenu,
  checkUnknownMentions,
  composingIme,
  fetchMentionCandidates,
  syncCommentTarget,
  loadThreads,
  bindLinkHover,
  syncLinkHover,
  checkUnknownRefs,
  setFindInfo,
}: {
  /** 편집기를 세우는 자리 — 효과가 읽은 `mountRef.current`. */
  mount: HTMLDivElement
  deps: EditorDeps
  workspaceId: string
  pageId: string
  userId: string
  router: ReturnType<typeof useRouter>
  gutterDeps: CommandDeps
  inlineHost: ReturnType<typeof createInlineDatabaseHost>
  viewRef: RefObject<EditorView | null>
  boundDocRef: RefObject<Y.Doc | null>
  editorDepsRef: RefObject<EditorDeps | null>
  editableRef: RefObject<boolean>
  suggestingRef: RefObject<boolean>
  marqueeRef: RefObject<boolean>
  selectingRef: RefObject<boolean>
  redrawPendingRef: RefObject<boolean>
  outlineChangedRef: RefObject<(() => void) | null>
  aiBlockListenersRef: RefObject<Set<() => void>>
  setSelectedBlocks: Dispatch<SetStateAction<number>>
  setFormatBar: Dispatch<SetStateAction<FormatBarUi | null>>
  syncFormatToolbar(view: EditorView): void
  redrawNodeViews(): void
  codeUiRef: Code['codeUiRef']
  setCodeUi: Code['setCodeUi']
  remeasureCodeUi: Code['remeasureCodeUi']
  equationUiRef: Equation['equationUiRef']
  setEquationUi: Equation['setEquationUi']
  remeasureEquationUi: Equation['remeasureEquationUi']
  setSuggestionCard: Suggestion['setSuggestionCard']
  lastDocRef: Suggestion['lastDocRef']
  syncSuggestionUi: Suggestion['syncSuggestionUi']
  hoverSuggestion: Suggestion['hoverSuggestion']
  scheduleCardClose: Suggestion['scheduleCardClose']
  setAiUi: Dispatch<SetStateAction<AiAskUi | null>>
  setAiEditUi: Dispatch<SetStateAction<AiEditUi | null>>
  syncMenu: Mention['syncMenu']
  syncMentionMenu: Mention['syncMentionMenu']
  setPasteRange: Mention['setPasteRange']
  syncEmojiMenu: Mention['syncEmojiMenu']
  checkUnknownMentions: Mention['checkUnknownMentions']
  composingIme: Mention['composingIme']
  fetchMentionCandidates: Mention['fetchMentionCandidates']
  syncCommentTarget: Comments['syncCommentTarget']
  loadThreads: Comments['loadThreads']
  bindLinkHover: LinkHover['bindLinkHover']
  syncLinkHover: LinkHover['syncLinkHover']
  checkUnknownRefs(view: EditorView): void
  setFindInfo: ReturnType<typeof useFindInPage>['setFindInfo']
}): { readonly reveal: () => void; readonly bind: (ydoc: Y.Doc) => void } {
  /**
   * `#{blockId}` 로 들어왔으면 그 블록을 보여준다(F-01-08 의 받는 쪽 · AI Q&A 의 출처 — QA-2). 굴리기는 목차와 같은 길(`align: 'start'` — 블록의
   * DOM 을 화면 위쪽으로)이다 — PM 의 `scrollIntoView` 는 DOM 선택이 편집기 밖이면(링크로 막 들어와 포커스가 없다) 굴리지 않아 긴 페이지의 아래
   * 블록은 골라지기만 하고 화면 밖에 남았다. 없는 블록(그사이 지워졌다)이면 아무 일 없이 페이지 머리다.
   */
  const reveal = (): void => {
    const id = blockIdFromHash(window.location.hash)
    const current = viewRef.current
    if (!id || !current) return
    if (revealBlockCommand(id, gutterDeps, { align: 'start' })(current.state, current.dispatch.bind(current), current)) return
    // 여기에 없다 — 다른 페이지로 옮겨 갔으면(MV-1) 옛 링크가 따라간다
    void fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/move-blocks?block=${id}`)
      .then((res) => (res.ok ? (res.json() as Promise<{ pageId: string | null }>) : null))
      .then((body) => {
        if (body?.pageId && body.pageId !== pageId && window.location.hash === `#${id}`) router.replace(`/w/${workspaceId}/${body.pageId}#${id}`)
      })
      .catch(() => {})
  }

  /** 이 Y.Doc 에 편집기를 붙인다 — 연결이 문서를 버리고 다시 열면 다시 부른다. */
  const bind = (ydoc: Y.Doc): void => {
    inlineHost.parkAll()
    viewRef.current?.destroy()
    // 코드 블록의 오버레이는 옛 편집기의 화면 좌표로 떠 있다 — 닫는다(쓰는 중이던 캡션은 사라진다 · 드문 경우).
    codeUiRef.current = null
    setCodeUi(null)
    equationUiRef.current = null
    setEquationUi(null)
    // 제안 카드도 옛 편집기의 것이다 — 접는다(목록은 새 편집기로 다시 그린다)
    setSuggestionCard(null)
    // AI 입력창도 옛 편집기에 매였다 — 접는다(흐르던 응답은 내려가며 멈춘다 · AI-2 · 고치기 창도 · AI-3)
    setAiUi(null)
    setAiEditUi(null)
    lastDocRef.current = null
    // 하이라이트 플러그인은 **이 Y.Doc** 으로 앵커를 푼다 — 연결이 문서를 버리고 다시 열면 여기서 새 문서로 다시 붙는다.
    const collab = createCollabEditorState(ydoc.getXmlFragment(BODY_FRAGMENT), deps, [
      commentHighlightPlugin({ ydoc, onOpen: (id) => openCommentThread(pageId, id), onOpenMany: (ids) => openCommentThreadsAt(pageId, ids) }),
    ])
    editorDepsRef.current = collab.deps
    boundDocRef.current = ydoc
    const view = createEditor({
      mount,
      state: collab.state,
      editable: () => editableRef.current,
      // ★ 협업 편집기가 돌려준 deps 를 넘긴다 — 받은 것을 그대로 넘기면 Mod-z 가 아무것도 되돌리지 않는다(§3.3-117).
      deps: collab.deps,
      onTransaction: (v, tr) => {
        // AI 블록(AI-5)의 바뀜 표시 — 노드 뷰가 조금 기다렸다 다시 센다
        if (tr.docChanged) for (const listener of aiBlockListenersRef.current) listener()
        if (tr.docChanged) outlineChangedRef.current?.()
        syncMenu(v)
        syncMentionMenu(v)
        setPasteRange(pasteUrlState(v.state))
        syncEmojiMenu(v)
        syncCommentTarget(v)
        syncSuggestionUi(v)
        remeasureCodeUi(v)
        remeasureEquationUi(v)
        syncFormatToolbar(v)
        syncLinkHover(tr)
        checkUnknownMentions(v)
        // 같은 값이면 리렌더하지 않는다 — 트랜잭션마다 불리는 자리다.
        const count = selectedBlockCount(v.state)
        if (!marqueeRef.current) setSelectedBlocks((prev) => (prev === count ? prev : count))
        checkUnknownRefs(v)
        // 페이지 안 찾기(10b) — 카운터 · 0건. 같은 값이면 리렌더하지 않는다
        const found = findStateOf(v.state)
        const counter = findCounter(found)
        const empty = found.query !== '' && found.matches.length === 0
        setFindInfo((prev) => (prev.counter === counter && prev.empty === empty ? prev : { counter, empty }))
      },
    })
    viewRef.current = view
    bindLinkHover(view)
    outlineChangedRef.current?.()
    // 제안 모드(SG-1)는 편집기 상태에 산다 — 새 편집기에 다시 싣는다
    if (suggestingRef.current) view.dispatch(setSuggestionMode(view.state.tr, userId))
    // 성능 계측(10e-1b) — 쓸 수 있게 됐다(첫 편집기만 뜻이 있다 — 수집기가 거른다)
    perfEditorReady()
    // 서식 툴바 · 찾기 · 블록 메뉴의 청크(BD-2) — 단축키로 열고 곧바로 치는 것이라 지금 받아 둔다
    prefetchEditorPopups()
    // 한글 IME — 조합 중에는 후보를 묻지 않고, 조합이 끝나면 그때의 쿼리로 묻는다.
    // 서식 툴바(1e-2) — 끄는 동안은 접고 놓을 때 잰다 · 편집기 밖으로 포커스가 나가면 접는다(툴바 자신은 빼고).
    view.dom.addEventListener('mousedown', () => {
      selectingRef.current = true
      setFormatBar(null)
    })
    const redrawPending = (): void => {
      if (redrawPendingRef.current) setTimeout(redrawNodeViews, 0)
    }
    view.dom.addEventListener('focusout', (event) => {
      redrawPending()
      const next = event.relatedTarget
      if (next instanceof Element && next.closest('.blk-format-toolbar')) return
      setFormatBar(null)
    })
    view.dom.addEventListener('focusin', () => {
      redrawPending()
      syncFormatToolbar(view)
    })
    // 되돌리기가 본문으로 번지지 않게(IB-1b) — 본문 안의 표에 포커스를 두고 Ctrl/Cmd+Z 를 누르면 브라우저는 **편집 호스트를** 되돌린다(칸은
    // 입력칸이 아니다 · 입력칸은 되돌릴 것이 떨어진 뒤). 편집기에 포커스가 있을 때의 되돌리기는 키맵이 받는다.
    view.dom.addEventListener(
      'beforeinput',
      (event) => {
        if (event.target === view.dom && event.inputType.startsWith('history') && !view.hasFocus()) event.preventDefault()
      },
      true,
    )
    // 제안 카드(SG-3) — 마크에 올리면 서고 · 마크를 떠나면 잠깐 뒤 접는다(카드로 옮겨 가는 길 · 다른 마크면 그 카드)
    view.dom.addEventListener('mouseover', (event) => hoverSuggestion(view, event))
    view.dom.addEventListener('mouseout', (event) => {
      if (suggestionSpansAt(view.dom, event.relatedTarget) === null) scheduleCardClose()
    })
    // 주소를 붙여넣었다 — 넣는 쪽(링크 걸기 · 메뉴 열기)은 지연 로드한다.
    view.dom.addEventListener('compositionstart', () => {
      composingIme.current = true
    })
    view.dom.addEventListener('compositionend', () => {
      composingIme.current = false
      const state = mentionMenuState(view.state)
      if (state.active) fetchMentionCandidates(state.query, state.trigger)
    })
    reveal()
    // 이 문서에 달린 스레드를 그린다. 다시 붙을 때마다 읽는다 — 그 사이에 남이 단 코멘트가 있을 수 있다.
    void loadThreads()
  }

  return { reveal, bind }
}
