/**
 * 편집기에 넘기는 `deps`(`EditorDeps`) — 노드 뷰 · 플러그인이 바깥(서버 · 화면)에 청하는 길. `body-editor.tsx` 에서 나눴다(HC-17).
 *
 * 편집기를 붙이는 효과가 **마운트 때 한 번** 부른다 — 받은 함수는 그때의 것이고, 바뀌는 값은 ref 로 받는다(값으로 풀어 넘기면 낡은 값을 본다).
 */

import type { Dispatch, RefObject, SetStateAction } from 'react'
import type { useRouter } from 'next/navigation'
import { EditorView } from '@tiptap/pm/view'
import type * as Y from 'yjs'

import type { BreadcrumbTrail } from '@/lib/block/breadcrumb'
import type { PageIcon } from '@/lib/block/page-icon'
import { memoryPendingEditStore, openCollabConnection, type CollabConnection } from '@/lib/collab/collab-connection'
import { sameLocalPresence, type LocalPresence } from '@/lib/collab/presence'
import { INLINE_PREVIEW_ROWS, inlinePreviewSource } from '@/lib/database/inline-preview'
import { revealBlockCommand } from '@/lib/editor/block-menu'
import type { bookmarkMetaSourceOf } from '@/lib/editor/bookmark-meta'
import { buttonBlockInfo } from '@/lib/editor/button-block'
import { calloutIconAt } from '@/lib/editor/callout-block'
import type { CommandDeps } from '@/lib/editor/commands'
import type { EditorDeps } from '@/lib/editor/create-editor'
import { fileMetaOfResponse, fileMetaSource } from '@/lib/editor/file-meta'
import { imageBlockInfo } from '@/lib/editor/image-block'
import type { createInlineDatabaseHost } from '@/lib/editor/inline-database-host'
import { copyKeyHandler, createCopyEditorState, watchSyncedGroup } from '@/lib/editor/synced-copy-binding'
import { uploadFileOf, uploadImageFile } from '@/lib/file/upload-client'
import type { AiEntry } from '@/lib/ai/usage'
import { replaceHash } from '@/lib/nav/replace-hash'
import type { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import type { ButtonUi, CalloutIconUi, ImageAltUi, ImageViewerUi } from './body-editor-layers'
import type { Status } from './body-editor-measure'
import type { useCodePanel } from './use-code-panel'
import type { useEquationPanel } from './use-equation-panel'
import type { useInlineComments } from './use-inline-comments'
import type { useLinkHover } from './use-link-hover'
import type { useMentionMenus } from './use-mention-menus'

/** 동기화 블록 사본의 묶기(SB-2 · SB-3) — 이 편집기가 이미 가진 y-prosemirror · 편집 규칙으로 사본의 지연 구현에 넘긴다(`synced-block-view.ts` `CopyBinding`). */
const SYNCED_COPY_BINDING = { createCopyEditorState, watchSyncedGroup, copyKeyHandler, EditorView }

export function createBodyEditorDeps({
  workspaceId,
  pageId,
  collabUrl,
  router,
  pushRef,
  viewRef,
  frameRef,
  connectionRef,
  boundDocRef,
  editorDepsRef,
  openMenuRef,
  collapsedRef,
  breadcrumbRef,
  viewerTimeZoneRef,
  pageRefTitlesRef,
  databaseInlineRef,
  pageIconsRef,
  pageVerifiedRef,
  mentionDatabasesRef,
  mentionLabelsRef,
  lastPresenceRef,
  editableRef,
  suggestingRef,
  templateRef,
  aiRef,
  aiHintRef,
  aiBlockListenersRef,
  aiBlockFocusRef,
  syncedCopyListenersRef,
  inlineHost,
  bookmarkMeta,
  gutterDeps,
  expandBlock,
  rememberCollapsed,
  setStatus,
  setCalloutIconUi,
  setButtonUi,
  setImageAltUi,
  setImageViewerUi,
  setLinkRequest,
  commentShortcut,
  openCodeUi,
  openEquationUi,
  openInlineEquationUi,
  openLinkEdit,
  openAi,
  openAiEdit,
}: {
  workspaceId: string
  pageId: string
  collabUrl: string
  router: ReturnType<typeof useRouter>
  pushRef: RefObject<(href: string) => void>
  viewRef: RefObject<EditorView | null>
  frameRef: RefObject<HTMLDivElement | null>
  connectionRef: RefObject<CollabConnection | null>
  boundDocRef: RefObject<Y.Doc | null>
  editorDepsRef: RefObject<EditorDeps | null>
  openMenuRef: RefObject<(() => void) | null>
  collapsedRef: RefObject<Set<string>>
  breadcrumbRef: RefObject<BreadcrumbTrail>
  viewerTimeZoneRef: RefObject<ReturnType<typeof useViewerTimeZone>>
  pageRefTitlesRef: RefObject<Map<string, string | null>>
  databaseInlineRef: RefObject<Map<string, boolean>>
  pageIconsRef: RefObject<Map<string, PageIcon>>
  pageVerifiedRef: RefObject<Set<string>>
  mentionDatabasesRef: RefObject<Set<string>>
  mentionLabelsRef: Parameters<typeof useMentionMenus>[0]['mentionLabelsRef']
  lastPresenceRef: RefObject<LocalPresence | null>
  editableRef: RefObject<boolean>
  suggestingRef: RefObject<boolean>
  templateRef: RefObject<boolean>
  aiRef: RefObject<AiEntry>
  aiHintRef: RefObject<boolean>
  aiBlockListenersRef: RefObject<Set<() => void>>
  aiBlockFocusRef: RefObject<Set<string>>
  syncedCopyListenersRef: RefObject<Set<() => void>>
  inlineHost: ReturnType<typeof createInlineDatabaseHost>
  bookmarkMeta: ReturnType<typeof bookmarkMetaSourceOf>
  gutterDeps: CommandDeps
  expandBlock(id: string): void
  rememberCollapsed(): void
  setStatus: Dispatch<SetStateAction<Status>>
  setCalloutIconUi: Dispatch<SetStateAction<CalloutIconUi | null>>
  setButtonUi: Dispatch<SetStateAction<ButtonUi | null>>
  setImageAltUi: Dispatch<SetStateAction<ImageAltUi | null>>
  setImageViewerUi: Dispatch<SetStateAction<ImageViewerUi | null>>
  setLinkRequest: Dispatch<SetStateAction<number>>
  commentShortcut: ReturnType<typeof useInlineComments>['commentShortcut']
  openCodeUi: ReturnType<typeof useCodePanel>['openCodeUi']
  openEquationUi: ReturnType<typeof useEquationPanel>['openEquationUi']
  openInlineEquationUi: ReturnType<typeof useEquationPanel>['openInlineEquationUi']
  openLinkEdit: ReturnType<typeof useLinkHover>['openLinkEdit']
  openAi(blockId: string, from: 'space' | 'slash'): boolean
  openAiEdit(): boolean
}): EditorDeps {
  return {
    workspaceId,
    // 업로드는 XHR 로 한다(진행률). 자세한 이유는 `upload-client.ts`.
    uploadImage: (file, onProgress, signal) => uploadImageFile(workspaceId, file, { onProgress, signal }),
    // 파일 블록(F-1b) — kind=file(MIME 을 가리지 않는다) · 이름 · 크기는 `GET /files/{id}` 로(블록에는 id 만 있다 · 정본 [보강 F-1] ⑧)
    uploadFile: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'file'),
    // 비디오(F-2) — kind=video(서버가 mp4 · webm 의 머리 바이트로 가린다)
    uploadVideo: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'video'),
    // 오디오(AU-1) — kind=audio(서버가 mp3 · m4a · wav · ogg · flac 의 머리 바이트로 가린다)
    uploadAudio: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'audio'),
    // PDF(PD-1) — kind=pdf(서버가 `%PDF-` 머리 바이트로 가린다)
    uploadPdf: (file, onProgress, signal) => uploadFileOf(workspaceId, file, { onProgress, signal }, 'pdf'),
    fileMeta: fileMetaSource(async (fileId) => {
      const res = await fetch(`/api/workspaces/${workspaceId}/files/${fileId}`)
      return res.ok ? fileMetaOfResponse(await res.json()) : null
    }),
    isCollapsed: (id) => collapsedRef.current.has(id),
    expand: expandBlock,
    toggleCollapsed: (id) => {
      if (collapsedRef.current.has(id)) collapsedRef.current.delete(id)
      else collapsedRef.current.add(id)
      viewRef.current?.dispatch(viewRef.current.state.tr)
      rememberCollapsed()
    },
    // 이 페이지의 토글을 모두 열기 · 닫기(KS-2 · Mod+Alt+T) — 접힘 집합을 한 번에 고치고 한 번 다시 그린다
    setCollapsedAll: (ids, collapsed) => {
      for (const id of ids) {
        if (collapsed) collapsedRef.current.add(id)
        else collapsedRef.current.delete(id)
      }
      viewRef.current?.dispatch(viewRef.current.state.tr)
      rememberCollapsed()
    },
    openPage: (id) => router.push(`/w/${workspaceId}/${id}`),
    // 인라인 데이터베이스(I-2) — 데이터베이스 화면으로
    openDatabase: (id) => router.push(`/w/${workspaceId}/db/${id}`),
    // 노드 뷰의 링크가 진짜 `<a href>` 가 되는 주소(NV-3) — 위의 두 길과 같은 주소 · Ctrl/Cmd · 가운데 클릭은 브라우저의 새 탭
    linkHref: (kind, id) => (kind === 'database' ? `/w/${workspaceId}/db/${id}` : `/w/${workspaceId}/${id}`),
    // 본문 안의 표(I-3) — 그 데이터베이스의 첫 뷰(탭 순서 · 탭에서 골랐으면 그 뷰 — IB-2a)의 처음 몇 행. 권한은 그 읽기가 묻는다(볼 수 없으면 null)
    inlineDatabasePreview: inlinePreviewSource(async (id, picked) => {
      try {
        let view = picked
        if (view === null) {
          const views = await fetch(`/api/workspaces/${workspaceId}/databases/${id}/views`)
          if (!views.ok) return null
          view = ((await views.json()).views as { id: string }[] | undefined)?.[0]?.id ?? null
          if (view === null) return null
        }
        const [res, lockRes] = await Promise.all([
          fetch(`/api/workspaces/${workspaceId}/views/${view}/rows?limit=${INLINE_PREVIEW_ROWS}`),
          // 데이터베이스의 구조 잠금(LO-1) — 못 읽으면 단추를 세우지 않는다. 고른 뷰의 것이면 탭 줄 위에 이미 서 있다(`inline-database.tsx`)
          picked === null ? fetch(`/api/workspaces/${workspaceId}/databases/${id}/lock`) : null,
        ])
        if (!res.ok) return null
        const page = await res.json()
        // 칸 서식 · 속성 종류를 끌어오는 모듈은 처음 읽을 때 받는다(BD-4 — 인라인 데이터베이스가 없는 페이지의 첫 JS 에 싣지 않는다)
        const { inlinePreviewOf } = await import('@/lib/database/inline-preview-rows')
        const preview = inlinePreviewOf(page.columns ?? [], page.rows ?? [], page.hasMore === true, viewerTimeZoneRef.current)
        const state = lockRes?.ok ? ((await lockRes.json()) as { locked?: boolean; canToggle?: boolean; note?: string | null }) : null
        return state === null
          ? preview
          : { ...preview, lock: { locked: state.locked === true, canToggle: state.canToggle === true, note: state.note ?? null } }
      } catch {
        return null
      }
    }),
    // 그 자리에 바로 쓰는 표를 세운다(IB-1b) — 골라서 Enter 를 치면 첫 칸으로
    inlineDatabase: inlineHost,
    enterInlineDatabase: inlineHost.enter,
    // 인라인 데이터베이스의 구조 잠금(LO-1) — 잠그기 · 풀기. 판정은 서버(구조를 고칠 수 있는 사람) · 끝나면 true
    setDatabaseLock: async (id, locked) => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/databases/${id}/lock`, { method: locked ? 'PUT' : 'DELETE' })
        return res.ok
      } catch {
        return false
      }
    },
    pageRefTitle: (id) => pageRefTitlesRef.current.get(id),
    databaseInline: (id) => databaseInlineRef.current.get(id),
    pageIcon: (id) => pageIconsRef.current.get(id) ?? null,
    pageVerified: (id) => pageVerifiedRef.current.has(id),
    mentionIsDatabase: (id) => mentionDatabasesRef.current.has(id),
    mentionLabel: (kind, id) =>
      (kind === 'user' ? mentionLabelsRef.current.users : kind === 'group' ? mentionLabelsRef.current.groups : mentionLabelsRef.current.pages).get(id),
    // 날짜 칩의 고르개(RM-1) — 편집할 수 있고 제안 모드가 아닐 때만(직접 고치기는 제안이 아니다)
    dateEditable: () => editableRef.current && !suggestingRef.current,
    emojiLabel: (id) => mentionLabelsRef.current.emoji.get(id),
    onBlocked: (plan) => setStatus({ kind: 'error', message: plan.detail }),
    onRefused: (detail) => setStatus({ kind: 'error', message: detail }),
    // 제안 모드(SG-1)가 막은 편집(블록 나누기 · 서식 …)의 까닭 — 오류가 아니라 안내다
    onNotice: (message) => setStatus({ kind: 'notice', message }),
    openBlockMenu: () => openMenuRef.current?.(),
    openComment: commentShortcut,
    // 코드 블록의 크롬 버튼(8a-2) — 목록 · 입력칸은 편집기 밖의 오버레이다.
    openCodeLanguageMenu: (id) => openCodeUi('language', id),
    openCodeCaption: (id) => openCodeUi('caption', id),
    // 이미지의 캡션(10n-62) — 코드 캡션과 같은 입력칸 · 같은 열고 닫기
    openImageCaption: (id) => openCodeUi('image_caption', id),
    // 파일의 캡션(F-1b) — 같은 입력칸
    openFileCaption: (id) => openCodeUi('file_caption', id),
    openVideoCaption: (id) => openCodeUi('video_caption', id),
    openAudioCaption: (id) => openCodeUi('audio_caption', id),
    openPdfCaption: (id) => openCodeUi('pdf_caption', id),
    openBookmarkCaption: (id) => openCodeUi('bookmark_caption', id),
    openEmbedCaption: (id) => openCodeUi('embed_caption', id),
    // 접속자 표시(AW-1) — 내 자리가 바뀌면 싣는다(같은 자리면 보내지 않는다 · 연결 전이면 붙을 때 싣는다)
    onLocalPresence: (local) => {
      if (sameLocalPresence(lastPresenceRef.current, local)) return
      lastPresenceRef.current = local
      connectionRef.current?.setPresence(local)
    },
    // 북마크 카드의 메타(F-4b) — 서버가 전역 캐시에서 주거나 가져와 적는다(SSRF 방어 · 속도 제한은 서버의 일)
    bookmarkMeta,
    // 블록 수식(Phase 2 1a) — 누르거나 골라서 Enter 를 치면 입력창.
    openEquation: (id) => openEquationUi(id),
    // 콜아웃 아이콘(디자인-4c) — 누르면 이모지 고르개(편집기 밖 · 아이콘 칸 아래). 같은 콜아웃을 다시 누르면 닫는다.
    openCalloutIcon: (blockId) => {
      const current = viewRef.current
      const frame = frameRef.current
      const at = current ? calloutIconAt(current.state, blockId) : undefined
      const button = frame?.querySelector<HTMLElement>(`[data-block-id="${blockId}"] > .blk-callout > .blk-callout-icon`)
      if (!current?.editable || !frame || at === undefined || !button) return
      const r = button.getBoundingClientRect()
      const box = frame.getBoundingClientRect()
      setCalloutIconUi((prev) => (prev?.blockId === blockId ? null : { blockId, top: r.top - box.top, left: r.left - box.left, current: at.emoji }))
    },
    // 버튼 블록(자동화 5e-1) — 누르면 서버가 실행하고 결과를 한 줄로(버튼 속성과 같은 말). ⚙ 는 설정 창.
    pressButtonBlock: async (id, host) => {
      try {
        // 누르는 일 · 문구 · 여는 일(BO-1) · 확인 창(CQ-1)은 단추를 누른 뒤에야 받는다(BD-4)
        const { pressBlockButton } = await import('./button-block-press')
        return await pressBlockButton(workspaceId, pageId, id, (href) => pushRef.current(href), host)
      } catch {
        return { text: '연결에 실패했습니다.', tone: 'error' }
      }
    },
    openButtonBlock: (id) => {
      const current = viewRef.current
      const info = current ? buttonBlockInfo(current.state, id) : null
      setButtonUi({ blockId: id, label: info?.label ?? '' })
    },
    // 이미지의 대체 텍스트(10d-1b) — 편집기 밖의 대화상자. 저장할 때 편집기 명령으로 형식에 쓴다.
    openImageAlt: (id) => {
      const current = viewRef.current
      const info = current ? imageBlockInfo(current.state, id) : null
      if (info !== null) setImageAltUi({ blockId: id, alt: info.alt })
    },
    openImageViewer: (view, blockId) => setImageViewerUi({ view, blockId }),
    // 인라인 수식(Phase 2 1b) — 누르거나 골라서 Enter · Ctrl/Cmd+Shift+E 로 넣은 빈 수식.
    openInlineEquation: (ref) => openInlineEquationUi(ref),
    // 링크(Ctrl/Cmd+K · 1e-2) — 서식 툴바의 링크 입력칸을 연다. 고른 글자가 없으면 툴바가 없어 아무 일도 없다.
    promptLink: () => setLinkRequest((n) => n + 1),
    openLinkEdit,
    // AI 에게 묻기(AI-2) — 빈 문단의 스페이스 · 빈 줄의 안내
    openAi: (id) => openAi(id, 'space'),
    aiHint: () => aiHintRef.current,
    // AI 로 고치기(AI-3) — 글을 고른 Ctrl/Cmd+J
    openAiEdit: () => openAiEdit(),
    // AI 블록(AI-5) — 머리 줄이 묻는 지금의 맥락 · 바뀌면 부를 것
    aiBlockHost: () => ({
      workspaceId,
      pageId,
      ai: aiRef.current,
      editable: editableRef.current,
      suggesting: suggestingRef.current,
      template: templateRef.current,
    }),
    subscribeAiBlock: (listener) => {
      aiBlockListenersRef.current.add(listener)
      return () => aiBlockListenersRef.current.delete(listener)
    },
    takeAiBlockFocus: (id) => aiBlockFocusRef.current.delete(id),
    // 클립보드 v2(SB-2) — 복사할 때 싣고 붙일 때 견준다(동기화 블록의 붙여넣기 ⑪ⓑ~ⓔ)
    clipboardPlace: () => ({ workspaceId, pageId }),
    // 동기화 블록의 사본(SB-2 · SB-3) — 같은 페이지면 이 문서에, 다른 페이지면 embed 연결로 원본에 붙는다(노드 뷰가 화면에 들 때 묻는다).
    // 고칠 수 있는지는 A 쪽(서버가 정한 연결의 모드)과 이 편집기(편집 가능 · 제안 모드 아님)가 함께 정한다(SY7)
    syncedCopyHost: () => ({
      workspaceId,
      pageId,
      collabUrl,
      doc: boundDocRef.current,
      editable: () => editableRef.current,
      suggesting: () => suggestingRef.current,
      subscribe: (listener) => {
        syncedCopyListenersRef.current.add(listener)
        return () => syncedCopyListenersRef.current.delete(listener)
      },
      editorDeps: () => editorDepsRef.current,
      // embed 갈래 — presence · 보존본이 없고 읽기 전용이면 보내지 않는다(`collab-connection.ts`)
      openEmbed: (target, onChange) =>
        openCollabConnection({ url: collabUrl, workspaceId, pageId: target, store: memoryPendingEditStore(), storeKey: '', embed: true, onChange }),
      // 묶기는 이 편집기가 준다 — 지연 청크 · 노드 뷰가 y-prosemirror 를 가져오지 않게(`synced-block-view.ts` `CopyBinding`)
      binding: SYNCED_COPY_BINDING,
    }),
    // breadcrumb 블록의 링크(8b-2) — 앱 안에서 옮겨 간다.
    navigate: (href) => router.push(href),
    breadcrumbTrail: () => breadcrumbRef.current,
    // 목차의 항목(8b-1) — 그 블록을 보여 주고(접힌 조상을 펼친다) 화면 위쪽으로 굴린다. 주소의 해시도 그 블록으로.
    revealBlock: (id) => {
      const current = viewRef.current
      if (!current) return
      replaceHash(id)
      revealBlockCommand(id, gutterDeps, { align: 'start' })(current.state, current.dispatch.bind(current), current)
    },
  }
}
