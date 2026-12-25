/**
 * 파일 칸의 "이미지 크게 보기" (IZ-2 · F-01-15) — 처음 누를 때 받는다(`cell-view.tsx` 의 `FileChips`). 부품은 `image-viewer.tsx`(본문 · 공개
 * 화면과 함께). 넘기는 목록은 누른 순간의 그 칸의 그림이다. 칸 쪽의 처음 받는 JS 를 줄이려고 그릴 것을 통째로 여기서 만든다.
 */

import type { ReactNode, SyntheticEvent } from 'react'

import { ImageViewer } from '@/app/image-viewer'
import { fileCellImages } from '@/lib/database/file-images'
import type { FileRef } from '@/lib/database/property-types'

const stop = (e: SyntheticEvent) => e.stopPropagation()

export function fileViewer(workspaceId: string, files: readonly FileRef[], fileId: string, onClose: () => void): ReactNode {
  const { images, start } = fileCellImages(workspaceId, files, fileId)
  if (start < 0) return null
  return (
    // 창은 `body` 에 그려지지만 React 의 이벤트는 여기를 거쳐 칸 · 행으로 오른다 — 여기서 멈춘다(행 메뉴 · 칸 고르기 · 편집)
    <span className="contents" onPointerUp={stop} onPointerMove={stop} onMouseUp={stop} onContextMenu={stop} onKeyUp={stop} onFocus={stop} onBlur={stop}>
      <ImageViewer images={images} start={start} onClose={onClose} />
    </span>
  )
}
