/**
 * 비디오 · 오디오 · 파일 · 북마크 블록 노드 뷰의 얇은 껍데기 — 번들 줄이기 4(BD-4)
 *
 * 구현(`video-view.ts` · `audio-view.ts` · `file-view.ts` · `bookmark-view.ts` — 올리기 · 폭 손잡이 · 카드 · 입력칸)은 그 블록이 처음 그려질 때 받는다.
 * 껍데기는 임베드(`embed-view.ts`)와 같다 — 틀(`figure`)만 먼저 서고, 청크가 오면 구현이 그 틀에 그린다. 그 전의 갱신은 받아 두었다가
 * 마운트할 때 쓴다. 편집기가 준비되면 `prefetchBlockViews` 가 넷을 미리 받아 두므로 대개 첫 그림에 이미 와 있다.
 * DOM 은 우리 것이다(`ignoreMutation`).
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'

import { AUDIO_TYPE } from '../block/audio-block.ts'
import { PDF_TYPE } from '../block/pdf-block.ts'
import { BOOKMARK_TYPE } from '../block/bookmark-block.ts'
import { FILE_TYPE } from '../block/file-block.ts'
import { VIDEO_TYPE } from '../block/video-block.ts'
import type { AudioViewDeps } from './audio-view.ts'
import type { PdfViewDeps } from './pdf-view.ts'
import type { BookmarkViewDeps } from './bookmark-view.ts'
import type { FileViewDeps } from './file-view.ts'
import type { VideoViewDeps } from './video-view.ts'

type Mounted = Omit<NodeView, 'dom'>

function shell<Deps>(
  className: string,
  type: string,
  load: () => Promise<(dom: HTMLElement, node: PmNode, view: EditorView, getPos: () => number | undefined, deps: Deps) => Mounted>,
  node: PmNode,
  view: EditorView,
  getPos: () => number | undefined,
  deps: Deps,
): NodeView {
  const dom = document.createElement('figure')
  dom.className = className
  dom.contentEditable = 'false'
  let latest = node
  let mounted: Mounted | null = null
  let gone = false
  void load().then((mount) => {
    if (!gone) mounted = mount(dom, latest, view, getPos, deps)
  })
  return {
    dom,
    update: (updated, decorations, innerDecorations) => {
      if (updated.type.name !== type) return false
      latest = updated
      mounted?.update?.(updated, decorations, innerDecorations)
      return true
    },
    stopEvent: (event) => mounted?.stopEvent?.(event) ?? false,
    ignoreMutation: () => true,
    destroy: () => {
      gone = true
      mounted?.destroy?.()
    },
  }
}

const loadVideo = () => import('./video-view.ts').then((impl) => impl.mountVideo)
const loadAudio = () => import('./audio-view.ts').then((impl) => impl.mountAudio)
const loadPdf = () => import('./pdf-view.ts').then((impl) => impl.mountPdf)
const loadFile = () => import('./file-view.ts').then((impl) => impl.mountFile)
const loadBookmark = () => import('./bookmark-view.ts').then((impl) => impl.mountBookmark)

export function videoNodeView(node: PmNode, view: EditorView, getPos: () => number | undefined, deps: VideoViewDeps): NodeView {
  return shell('blk blk-video', VIDEO_TYPE, loadVideo, node, view, getPos, deps)
}

export function audioNodeView(node: PmNode, view: EditorView, getPos: () => number | undefined, deps: AudioViewDeps): NodeView {
  return shell('blk blk-audio', AUDIO_TYPE, loadAudio, node, view, getPos, deps)
}

export function pdfNodeView(node: PmNode, view: EditorView, getPos: () => number | undefined, deps: PdfViewDeps): NodeView {
  return shell('blk blk-pdf', PDF_TYPE, loadPdf, node, view, getPos, deps)
}

export function fileNodeView(node: PmNode, view: EditorView, getPos: () => number | undefined, deps: FileViewDeps): NodeView {
  return shell('blk blk-file', FILE_TYPE, loadFile, node, view, getPos, deps)
}

export function bookmarkNodeView(node: PmNode, view: EditorView, getPos: () => number | undefined, deps: BookmarkViewDeps): NodeView {
  return shell('blk blk-bookmark', BOOKMARK_TYPE, loadBookmark, node, view, getPos, deps)
}

/** 넷을 미리 받는다 — 편집기가 준비된 순간(`prefetchEditorPopups`). 이 블록이 없는 문서에선 낭비지만 처음 받는 JS 에는 들지 않는다. */
export function prefetchBlockViews(): void {
  void loadVideo()
  void loadAudio()
  void loadPdf()
  void loadFile()
  void loadBookmark()
}
