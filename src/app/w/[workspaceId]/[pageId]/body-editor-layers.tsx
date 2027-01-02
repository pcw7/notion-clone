/**
 * 본문 편집기의 프레임 안에 떠 있는 층들 — 서식 툴바 · AI 바 둘 · 고르개와 링크 창 · 블록 설정 · 제안 카드. `body-editor.tsx` 에서 나눴다(HC-17).
 * 상태는 그쪽에 있고 여기는 받아서 그리기만 한다. 지연 조각은 그대로 `body-popups-lazy.tsx` 에서 가져온다(첫 JS 의 경계를 옮기지 않는다).
 */

import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { EditorView } from '@tiptap/pm/view'

import type { AiEntry } from '@/lib/ai/usage'
import type { DatabaseListItem } from '@/lib/database/database'
import type { ImageAlt } from '@/lib/block/image'
import { setButtonLabelCommand } from '@/lib/editor/button-block'
import { setCodeCaptionCommand, setCodeLanguageCommand } from '@/lib/editor/code-block'
import { setEquationExpressionCommand } from '@/lib/editor/equation-block'
import type { FormatToolbarState } from '@/lib/editor/format-toolbar'
import { setImageAltCommand } from '@/lib/editor/image-block'
import { insertInlineEquationCommand, setInlineEquationCommand } from '@/lib/editor/inline-equation'
import { randomEmoji } from '@/lib/emoji/catalog'
import {
  AiAskBarLazy,
  AiEditBarLazy,
  ButtonBlockSettingsLazy,
  CodeCaptionEditorLazy,
  CodeLanguageMenuLazy,
  EditorImageViewerLazy,
  EmojiPickerLazy,
  EquationEditorLazy,
  FormatToolbarLazy as FormatToolbar,
  ImageAltDialogLazy,
  LinkedDatabasePickerLazy,
  LinkHoverCardLazy,
  LinkPagePickerLazy,
  SuggestionCardLazy,
} from './body-popups-lazy'
import { blockCaptionOf, isCodeUiTrigger, isEquationTrigger } from './body-editor-measure'
import { loadEmojiCatalog } from './emoji-catalog-loader'
import type { FormatToolbarAt } from './format-toolbar'
import type { useCodePanel } from './use-code-panel'
import type { useEquationPanel } from './use-equation-panel'
import type { useInlineComments } from './use-inline-comments'
import type { useLinkHover } from './use-link-hover'
import type { useLinkPage } from './use-link-page'
import type { useSuggestionCards } from './use-suggestion-cards'

type Code = ReturnType<typeof useCodePanel>
type Equation = ReturnType<typeof useEquationPanel>
type Comments = ReturnType<typeof useInlineComments>
type LinkPage = ReturnType<typeof useLinkPage>
type Suggestion = ReturnType<typeof useSuggestionCards>

/** 서식 툴바가 서는 자리 — 뷰를 함께 담는다(렌더 중에 `viewRef.current` 를 읽지 않는다). */
export type FormatBarUi = {
  readonly key: string
  readonly at: FormatToolbarAt
  readonly state: FormatToolbarState
  readonly view: EditorView
}
/** AI 에게 묻기의 입력창(AI-2). */
export type AiAskUi = { readonly blockId: string; readonly key: number; readonly view: EditorView; readonly frame: HTMLElement }
/** AI 로 고치기의 창(AI-3). */
export type AiEditUi = {
  readonly key: number
  readonly view: EditorView
  readonly frame: HTMLElement
  /** `/이어쓰기`(KW-1) — 메뉴 없이 곧바로 이어 쓴다. */
  readonly start?: 'continue'
}
/** 연결된 데이터베이스의 원본 고르개(L-2) — 캐럿이 있던 블록(`at`)과 프레임 좌표. */
export type LinkedDatabaseUi = { at: string | null; top: number; left: number }
/** 버튼 블록의 설정 창(자동화 5e-1) — 연 블록과 그때의 라벨. */
export type ButtonUi = { readonly blockId: string; readonly label: string }
/** 콜아웃 아이콘의 고르개(디자인-4c) — 연 블록 · 아이콘 칸의 자리(프레임 좌표) · 연 순간의 저장된 이모지(없으면 null — 화면은 💡). */
export type CalloutIconUi = {
  readonly blockId: string
  readonly top: number
  readonly left: number
  readonly current: string | null
}
/** 이미지의 대체 텍스트 대화상자(10d-1b · F-12-13) — 연 블록과 연 순간의 값. */
export type ImageAltUi = { readonly blockId: string; readonly alt: ImageAlt }
/** 이미지 크게 보기(IZ-1) — 연 그림이 속한 뷰와 블록. */
export type ImageViewerUi = { readonly view: EditorView; readonly blockId: string }

/** 글 서식 — 고른 글자 위의 서식 툴바. */
export function FormatBarLayer({
  formatBar,
  editable,
  linkRequest,
  viewRef,
  openInlineEquationUi,
  suggesting,
  openAiEdit,
  canComment,
  commentTarget,
  composing,
  openComposer,
}: {
  formatBar: FormatBarUi | null
  editable: boolean
  linkRequest: number
  viewRef: RefObject<EditorView | null>
  openInlineEquationUi: Equation['openInlineEquationUi']
  suggesting: boolean
  openAiEdit(): boolean
  canComment: Comments['canComment']
  commentTarget: Comments['commentTarget']
  composing: Comments['composing']
  openComposer: Comments['openComposer']
}) {
  return (
    <>
      {/* 서식 툴바(Phase 2 1e-2) — 고른 글자 위. 새 선택이면 처음 모양으로(key). */}
      {formatBar !== null && editable && (
        <FormatToolbar
          key={formatBar.key}
          view={formatBar.view}
          at={formatBar.at}
          state={formatBar.state}
          linkRequest={linkRequest}
          onEquation={() => {
            const view = viewRef.current
            if (!view) return
            insertInlineEquationCommand(openInlineEquationUi)(view.state, view.dispatch.bind(view))
            view.focus()
          }}
          // AI 로 고치기(AI-3) — 맨 앞의 단추. 제안 모드면 없다(답은 그 사람의 편집으로 든다 — 정본 ⑥)
          onAi={suggesting ? undefined : () => void openAiEdit()}
          onComment={canComment && commentTarget !== null && composing === null ? openComposer : undefined}
        />
      )}
    </>
  )
}

/** AI — 고치기(AI-3)와 묻기(AI-2)의 창. */
export function AiBarLayers({
  aiEditOpen,
  aiEditUi,
  aiOpen,
  aiUi,
  workspaceId,
  pageId,
  ai,
  closeAiEdit,
  closeAi,
}: {
  aiEditOpen: boolean
  aiEditUi: AiEditUi | null
  aiOpen: boolean
  aiUi: AiAskUi | null
  workspaceId: string
  pageId: string
  ai: AiEntry
  closeAiEdit(): void
  closeAi(): void
}) {
  return (
    <>
      {/* AI 로 고치기(AI-3) — 고른 글 아래 · 프레임 좌표 · 지연 로드. 결과는 여기에만 흐른다(문서 밖) */}
      {aiEditOpen && aiEditUi !== null && !aiEditUi.view.isDestroyed && (
        <AiEditBarLazy
          key={aiEditUi.key}
          view={aiEditUi.view}
          frame={aiEditUi.frame}
          workspaceId={workspaceId}
          pageId={pageId}
          entry={ai}
          start={aiEditUi.start}
          onClose={closeAiEdit}
        />
      )}

      {/* AI 에게 묻기(AI-2) — 그 줄 아래 · 프레임 좌표 · 지연 로드. 답은 여기에만 흐른다(문서 밖) */}
      {aiOpen && aiUi !== null && !aiUi.view.isDestroyed && (
        <AiAskBarLazy
          key={aiUi.key}
          view={aiUi.view}
          frame={aiUi.frame}
          workspaceId={workspaceId}
          pageId={pageId}
          blockId={aiUi.blockId}
          entry={ai}
          onClose={closeAi}
        />
      )}
    </>
  )
}

/** 고르개와 링크 창 — 연결된 데이터베이스(L-2) · 페이지 링크(LB-1) · 링크에 올려놓는 창(LH-1). */
export function LinkLayers({
  editable,
  workspaceId,
  linkUi,
  loadLinkCandidates,
  closeLinkPicker,
  createRef,
  linkPageUi,
  pickLinkPage,
  closeLinkPage,
  linkCard,
}: {
  editable: boolean
  workspaceId: string
  linkUi: LinkedDatabaseUi | null
  loadLinkCandidates(query: string): Promise<DatabaseListItem[] | null>
  closeLinkPicker(restoreFocus: boolean, outside?: EventTarget | null): void
  createRef(kind: 'database', options: { readonly at?: string | null; readonly linkedDataSourceId?: string }): Promise<void>
  linkPageUi: LinkPage['linkPageUi']
  pickLinkPage: LinkPage['pickLinkPage']
  closeLinkPage: LinkPage['closeLinkPage']
  linkCard: ReturnType<typeof useLinkHover>['linkCard']
}) {
  return (
    <>
      {/* 연결된 데이터베이스의 원본 고르개(27번 트랙 L-2) — 편집기 밖 · 프레임 좌표. 고르면 서버가 원본을 다시 묻고 그 자리에 넣는다 */}
      {editable && linkUi !== null && (
        <LinkedDatabasePickerLazy
          top={linkUi.top}
          left={linkUi.left}
          load={loadLinkCandidates}
          onPick={(item) => {
            const at = linkUi.at
            closeLinkPicker(true)
            void createRef('database', { at, linkedDataSourceId: item.dataSourceId })
          }}
          onClose={closeLinkPicker}
        />
      )}

      {editable && linkPageUi !== null && (
        <LinkPagePickerLazy top={linkPageUi.top} left={linkPageUi.left} workspaceId={workspaceId} onPick={pickLinkPage} onClose={closeLinkPage} />
      )}

      {/* 링크에 올려놓는 창(LH-1) — 읽기 전용에서도 선다(주소 · 복사) */}
      {linkCard !== null && !linkCard.view.isDestroyed && <LinkHoverCardLazy key={linkCard.key} card={linkCard} editable={editable} workspaceId={workspaceId} />}
    </>
  )
}

/** 블록 설정 — 코드 · 캡션 · 이미지 · 콜아웃 아이콘 · 버튼 · 수식. */
export function BlockSettingLayers({
  editable,
  viewRef,
  workspaceId,
  pageId,
  codeUi,
  closeCodeUi,
  codeUiCloseRef,
  imageAltUi,
  setImageAltUi,
  imageViewerUi,
  setImageViewerUi,
  calloutIconUi,
  applyCalloutIcon,
  closeCalloutIcon,
  buttonUi,
  setButtonUi,
  equationUi,
  closeEquationUi,
  equationCloseRef,
}: {
  editable: boolean
  viewRef: RefObject<EditorView | null>
  workspaceId: string
  pageId: string
  codeUi: Code['codeUi']
  closeCodeUi: Code['closeCodeUi']
  codeUiCloseRef: Code['codeUiCloseRef']
  imageAltUi: ImageAltUi | null
  setImageAltUi: Dispatch<SetStateAction<ImageAltUi | null>>
  imageViewerUi: ImageViewerUi | null
  setImageViewerUi: Dispatch<SetStateAction<ImageViewerUi | null>>
  calloutIconUi: CalloutIconUi | null
  applyCalloutIcon(blockId: string, emoji: string | null): void
  closeCalloutIcon(blockId: string, restoreFocus: boolean): void
  buttonUi: ButtonUi | null
  setButtonUi: Dispatch<SetStateAction<ButtonUi | null>>
  equationUi: Equation['equationUi']
  closeEquationUi: Equation['closeEquationUi']
  equationCloseRef: Equation['equationCloseRef']
}) {
  return (
    <>
      {/* 코드 블록의 오버레이(8a-2) — 편집기 밖 · 프레임 좌표. 읽기 전용이 되면 그리지 않는다(다시 열면 새로 연다). */}
      {editable && codeUi?.kind === 'language' && (
        <CodeLanguageMenuLazy
          current={codeUi.language}
          top={codeUi.top}
          left={codeUi.left}
          onPick={(language) => {
            const view = viewRef.current
            if (view?.editable) setCodeLanguageCommand(codeUi.blockId, language)(view.state, view.dispatch.bind(view))
            closeCodeUi(true)
          }}
          onClose={closeCodeUi}
          closeRef={codeUiCloseRef}
          isTrigger={(target) => isCodeUiTrigger(target, codeUi)}
        />
      )}
      {editable && codeUi && codeUi.kind !== 'language' && (
        <CodeCaptionEditorLazy
          key={`${codeUi.kind}:${codeUi.blockId}`}
          label={blockCaptionOf(codeUi.kind)?.label ?? '코드 캡션'}
          initial={codeUi.caption}
          formatted={codeUi.captionFormatted}
          top={codeUi.top}
          left={codeUi.left}
          width={codeUi.width}
          minHeight={codeUi.minHeight}
          onSave={(text) => {
            const view = viewRef.current
            if (!view?.editable) return
            const save = blockCaptionOf(codeUi.kind)?.save ?? setCodeCaptionCommand
            save(codeUi.blockId, text)(view.state, view.dispatch.bind(view))
          }}
          onClose={closeCodeUi}
          closeRef={codeUiCloseRef}
          isTrigger={(target) => isCodeUiTrigger(target, codeUi)}
        />
      )}
      {/* 이미지의 대체 텍스트(10d-1b · F-12-13) — 편집기 밖. 저장할 때 편집기 명령으로 본문(형식)에 쓴다 · 닫으면 편집기로. */}
      {editable && imageAltUi !== null && (
        <ImageAltDialogLazy
          key={imageAltUi.blockId}
          initial={imageAltUi.alt}
          onSave={(alt) => {
            const view = viewRef.current
            if (view?.editable) setImageAltCommand(imageAltUi.blockId, alt)(view.state, view.dispatch.bind(view))
            setImageAltUi(null)
            view?.focus()
          }}
          onClose={() => {
            setImageAltUi(null)
            viewRef.current?.focus()
          }}
        />
      )}
      {imageViewerUi !== null && <EditorImageViewerLazy {...imageViewerUi} workspaceId={workspaceId} onClose={() => setImageViewerUi(null)} />}
      {/* 콜아웃 아이콘의 고르개(디자인-4c) — 편집기 밖 · 아이콘 칸(24px) 자리의 상자 아래에 선다(고르개는 `top-full`). */}
      {editable && calloutIconUi !== null && (
        <div className="absolute z-30 h-6 w-6" style={{ top: calloutIconUi.top, left: calloutIconUi.left }}>
          <EmojiPickerLazy
            key={calloutIconUi.blockId}
            current={calloutIconUi.current}
            removable={calloutIconUi.current !== null}
            onPick={(emoji) => applyCalloutIcon(calloutIconUi.blockId, emoji)}
            onRandom={() => {
              const { blockId, current } = calloutIconUi
              void loadEmojiCatalog()
                .then((catalog) => {
                  const entry = randomEmoji(catalog, current)
                  if (entry !== null) applyCalloutIcon(blockId, entry.emoji)
                })
                .catch(() => closeCalloutIcon(blockId, true))
            }}
            onRemove={() => applyCalloutIcon(calloutIconUi.blockId, null)}
            onClose={(restoreFocus) => closeCalloutIcon(calloutIconUi.blockId, restoreFocus)}
            isTrigger={(target) => target instanceof Element && target.closest('.blk-callout-icon') !== null}
          />
        </div>
      )}
      {/* 버튼 블록의 설정 창(자동화 5e-1) — 편집기 밖. 라벨은 저장할 때 편집기 명령으로 본문에 쓴다. */}
      {editable && buttonUi !== null && (
        <ButtonBlockSettingsLazy
          key={buttonUi.blockId}
          workspaceId={workspaceId}
          pageId={pageId}
          blockId={buttonUi.blockId}
          initialLabel={buttonUi.label}
          onSaveLabel={(label) => {
            const view = viewRef.current
            if (view?.editable) setButtonLabelCommand(buttonUi.blockId, label)(view.state, view.dispatch.bind(view))
          }}
          onClose={() => setButtonUi(null)}
        />
      )}
      {/* 블록 수식의 입력창(Phase 2 1a) — 편집기 밖 · 프레임 좌표. 같은 블록을 다시 열면 새로 연다(key). */}
      {editable && equationUi !== null && (
        <EquationEditorLazy
          key={`${equationUi.blockId}:${equationUi.index ?? 'block'}`}
          inline={equationUi.index !== null}
          initial={equationUi.initial}
          top={equationUi.top}
          left={equationUi.left}
          width={equationUi.width}
          onSave={(text) => {
            const view = viewRef.current
            if (!view?.editable) return
            const command =
              equationUi.index === null
                ? setEquationExpressionCommand(equationUi.blockId, text)
                : setInlineEquationCommand({ blockId: equationUi.blockId, index: equationUi.index }, text)
            command(view.state, view.dispatch.bind(view))
          }}
          onClose={closeEquationUi}
          closeRef={equationCloseRef}
          isTrigger={(target) => isEquationTrigger(target, viewRef.current, equationUi)}
        />
      )}
    </>
  )
}

/** 제안 마크의 카드(SG-3). */
export function SuggestionCardLayer({
  suggestionCard,
  viewRef,
  workspaceId,
  pageId,
  editable,
  suggestOnly,
  holdSuggestionCard,
  closeSuggestionCard,
  showSuggestionError,
}: {
  suggestionCard: Suggestion['suggestionCard']
  viewRef: RefObject<EditorView | null>
  workspaceId: string
  pageId: string
  editable: boolean
  suggestOnly: boolean
  holdSuggestionCard: Suggestion['holdSuggestionCard']
  closeSuggestionCard: Suggestion['closeSuggestionCard']
  showSuggestionError: Suggestion['showSuggestionError']
}) {
  // 카드가 설 때의 편집기를 렌더에서 읽는다(나누기 전 그대로 — `body-editor.tsx` 머리의 주석)
  /* eslint-disable react-hooks/refs */
  return (
    <>
      {/* 제안 마크의 카드(SG-3) — 편집기 밖 · 프레임 좌표. 보는 사람에게도 선다 · 수락 · 거절은 고칠 수 있을 때만 */}
      {suggestionCard !== null && viewRef.current !== null && (
        <SuggestionCardLazy
          key={suggestionCard.items.map((i) => i.sid).join(',')}
          view={viewRef.current}
          workspaceId={workspaceId}
          pageId={pageId}
          at={suggestionCard}
          canResolve={editable && !suggestOnly}
          onHold={holdSuggestionCard}
          onClose={closeSuggestionCard}
          onError={showSuggestionError}
        />
      )}
    </>
  )
  /* eslint-enable react-hooks/refs */
}
