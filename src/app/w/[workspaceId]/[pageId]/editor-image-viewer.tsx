'use client'

/**
 * 편집기의 "이미지 크게 보기" (IZ-1) — 연 순간의 본문에서 이미지를 문서 순서로 모은다(접힌 토글 안의 것도 문서에 있다). 닫으면 **연** 이미지
 * 블록을 고른 채 편집기로 돌아간다. 부품은 `image-viewer.tsx`(공개 화면과 함께).
 */

import type { EditorView } from '@tiptap/pm/view'
import { useState } from 'react'

import { ImageViewer, type ViewerImage } from '@/app/image-viewer'
import { IMAGE_TYPE, imageAltText, imageDisplayUrl, readCaption, readImageSource } from '@/lib/block/image'
import { blockIdOf } from '@/lib/editor/attr-read'
import { BlockSelection } from '@/lib/editor/block-selection'
import { findContainerById } from '@/lib/editor/pm-blocks'

function collect(view: EditorView, workspaceId: string): { ids: string[]; images: ViewerImage[] } {
  const ids: string[] = []
  const images: ViewerImage[] = []
  view.state.doc.descendants((node, _pos, parent) => {
    if (node.type.name !== IMAGE_TYPE || parent === null) return true
    const source = readImageSource(node.attrs.props)
    const src = imageDisplayUrl(workspaceId, source)
    if (source === null || src === null) return false
    ids.push(blockIdOf(parent))
    images.push({
      src,
      alt: imageAltText(node.attrs.format, node.attrs.props),
      caption: readCaption(node.attrs.props).trim(),
      external: source.kind === 'external',
      ...(source.kind === 'file' ? { download: `${src}?download=1` } : {}),
    })
    return false
  })
  return { ids, images }
}

export function EditorImageViewer({ view, blockId, workspaceId, onClose }: { view: EditorView; blockId: string; workspaceId: string; onClose: () => void }) {
  const [{ ids, images }] = useState(() => collect(view, workspaceId))
  const start = ids.indexOf(blockId)
  if (start < 0) return null
  const close = () => {
    onClose()
    if (view.isDestroyed) return
    // 그 사이 다른 사람이 지웠으면 고를 것이 없다
    const found = findContainerById(view.state.doc, blockId)
    if (found !== null) view.dispatch(view.state.tr.setSelection(BlockSelection.create(view.state.doc, found.pos)))
    view.focus()
  }
  return <ImageViewer images={images} start={start} onClose={close} />
}
