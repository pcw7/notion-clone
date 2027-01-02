'use client'

/**
 * 본문 편집기 밖 팝업의 지연 로드 (BX-2) — 열 때만 받는다. 페이지의 첫 JS 예산을 쓰지 않는다.
 * 모두 `editable && …Ui !== null` 처럼 사용자가 연 뒤에야 그려진다(서버 렌더에는 나오지 않는다).
 * 저절로 서는 것(손잡이 · 서식 툴바 · 제안의 카드)은 `lazyPart` 다 — 받는 동안 제목 · 코멘트에 친 글이 되돌아가지 않게(FX-24).
 */

import dynamic from 'next/dynamic'

import { prefetchBlockViews } from '@/lib/editor/lazy-block-views'

import { lazyPart } from '../lazy-part'

export const ButtonBlockSettingsLazy = dynamic(() => import('./button-block-settings').then((m) => m.ButtonBlockSettings))
export const EquationEditorLazy = dynamic(() => import('./equation-editor').then((m) => m.EquationEditor))
export const LinkedDatabasePickerLazy = dynamic(() => import('./linked-database-picker').then((m) => m.LinkedDatabasePicker))
export const LinkPagePickerLazy = dynamic(() => import('./link-page-picker').then((m) => m.LinkPagePicker))
export const EmojiPickerLazy = dynamic(() => import('./emoji-picker').then((m) => m.EmojiPicker))
// 블록 코멘트의 말풍선(KM-1) — 열린 블록 스레드가 있을 때만 받는다
export const BlockCommentMarksLazy = lazyPart(() => import('./block-comment-marks').then((m) => m.BlockCommentMarks))
// 코멘트 쓰는 창 — 단축키로 열고 곧바로 치므로 편집기가 준비되면 미리 받는다
export const CommentComposerLazy = lazyPart(() => import('./comment-composer').then((m) => m.CommentComposer))
export const CodeLanguageMenuLazy = dynamic(() => import('./code-language-menu').then((m) => m.CodeLanguageMenu))
export const CodeCaptionEditorLazy = dynamic(() => import('./code-caption-editor').then((m) => m.CodeCaptionEditor))
export const ImageAltDialogLazy = dynamic(() => import('./image-alt-dialog').then((m) => m.ImageAltDialog))
// 이미지 크게 보기(IZ-1) — 처음 열 때 받는다
// 블록을 다른 페이지로 옮기기(MV-1) — 블록 메뉴에서 고른 뒤에야 받는다
export const MoveBlocksFlowLazy = dynamic(() => import('./move-blocks-flow').then((m) => m.MoveBlocksFlow))
// 블록을 페이지로 바꾸기(MV-2) — 블록 메뉴 "변환 → 페이지"를 고른 뒤에야 받는다
export const TurnIntoPageFlowLazy = dynamic(() => import('./turn-into-page-flow').then((m) => m.TurnIntoPageFlow))
export const EditorImageViewerLazy = dynamic(() => import('./editor-image-viewer').then((m) => m.EditorImageViewer))
// 제안의 카드 · 목록(SG-3) — 마크에 올리거나 "제안 n개" 를 누른 뒤에야 선다
export const SuggestionCardLazy = lazyPart(() => import('./suggestion-card').then((m) => m.SuggestionCard))
export const SuggestionPanelLazy = dynamic(() => import('./suggestion-panel').then((m) => m.SuggestionPanel))
// 멘션 목록(`@` · `[[` · `+`) — 치는 동안 서는 것. 조각은 편집기가 서자마자 미리 받는다(`prefetchEditorPopups`) — 첫 `@` 에 비지 않게
export const MentionMenuListLazy = lazyPart(() => import('./mention-menu-list').then((m) => m.MentionMenuList))
// 링크에 올려놓는 창(LH-1) — 링크에 마우스를 둔 뒤에야 선다(저절로 서는 것이라 `lazyPart`)
export const LinkHoverCardLazy = lazyPart(() => import('./link-hover-card').then((m) => m.LinkHoverCard))
// AI 에게 묻기(AI-2) — 빈 줄의 스페이스 · `/ai` 로 연 뒤에야 받는다(입력창 · 스트림 · 마크다운 변환 · 넣기)
export const AiAskBarLazy = dynamic(() => import('./ai-ask-bar').then((m) => m.AiAskBar))
// AI 로 고치기(AI-3) — 같은 모듈(묻기 창과 한 덩이) · 툴바의 AI 단추 · 글을 고른 Ctrl/Cmd+J 로 연 뒤에야 받는다
export const AiEditBarLazy = dynamic(() => import('./ai-ask-bar').then((m) => m.AiEditBar))

// BD-2 — 서식 툴바(글을 고른 뒤) · 찾기 막대(Ctrl/Cmd+F) · 블록 메뉴(핸들 · 우클릭 · Mod+/). 단축키로 열고 곧바로 치는 것이 있어
// 편집기가 준비되면 곧바로 받는다(`prefetchEditorPopups`) — 처음 받는 JS 에서만 빠지고, 열 때는 대개 이미 와 있다.
export const FormatToolbarLazy = lazyPart(() => import('./format-toolbar').then((m) => m.FormatToolbar))
export const FindBarLazy = dynamic(() => import('./find-bar').then((m) => m.FindBar))
export const BlockMenuLazy = dynamic(() => import('./block-menu').then((m) => m.BlockMenu))
// BD-3 — 표의 손잡이(포인터가 표 위에 올 때에야 그려진다) — 표가 없는 문서도 첫 JS 에 싣지 않는다. 편집기가 준비되면 함께 받는다.
export const TableControlsLazy = lazyPart(() => import('./table-controls').then((m) => m.TableControls))
// BD-5 — 블록 핸들 · 드래그 가이드(`+` · `⋮⋮` — 포인터가 블록 위에 올 때에야 그려진다 · `Mod+/` 로 메뉴를 열 통로도 이것이 채운다). 편집기가 준비되면 함께 받는다.
export const BlockGutterLazy = lazyPart(() => import('./block-gutter').then((m) => m.BlockGutter))

// TOC-1 — 떠 있는 목차(페이지 화면에서만 · 저절로 선다)
export const FloatingOutlineLazy = lazyPart(() => import('./floating-outline').then((m) => m.FloatingOutline))

let prefetched = false
/**
 * 편집기가 쓸 수 있게 된 순간 위 셋을 받는다(한 번만). 한가할 때(`requestIdleCallback`)로 미루지 않는다 — 막 연 화면은 한가하지 않아
 * 2초까지 밀렸고, 그 사이 핸들을 누르면 메뉴가 늦게 서며 포커스를 가져갔다(e2e 복사 · 붙여넣기 절이 겪었다).
 */
export function prefetchEditorPopups(): void {
  if (prefetched || typeof window === 'undefined') return
  prefetched = true
  // BD-4 — 비디오 · 파일 · 북마크 블록의 구현도 함께(그 블록이 처음 그려질 때 틀만 서고 비어 보이는 틈을 줄인다)
  prefetchBlockViews()
  void Promise.all([import('./format-toolbar'), import('./find-bar'), import('./block-menu'), import('./table-controls'), import('./block-gutter'), import('./comment-composer'), import('@/lib/comment/block-comment'), import('@/lib/editor/slash-actions'), import('./mention-menu-list'), import('./mention-new-page')]).catch(() => {
    prefetched = false
  })
}
