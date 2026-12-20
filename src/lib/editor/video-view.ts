/**
 * 비디오 블록 노드 뷰 — F-01-15 P1 (32번 트랙 F-2 · 정본 §3.4 [보강 F-2] ④)
 *
 * 이미지 노드 뷰(`image-view.ts`)를 본뜬다 — 틀 · 폭 손잡이 · 정렬 단추. 빈 상태(올리기 · 주소) · 올리는 중(진행률 · 취소 · 다시 올리기) · 실패는
 * 파일 · 오디오와 함께 쓰는 몸통이다(`source-view.ts`). 다른 것:
 *
 *   · `<img>` 대신 `<video controls preload="metadata">` — 폭 · 정렬은 이미지의 `format` 키 그대로(`readImageLayout` · `setImageLayoutCommand` 가
 *     이미지와 비디오를 함께 받는다).
 *   · 불러오지 못해도 틀을 걷지 않는다 — 플레이어가 제 실패를 그리고, 그 아래에 "원본 열기" 를 단다(브라우저가 코덱을 모를 수 있다 · 주소는 맞다).
 *   · 대체 텍스트가 없다 — 캡션이 그 말이다(`video_caption` — 이미지 · 파일 · 코드와 같은 편집기 밖 입력칸).
 *   · 올리기는 `kind='video'` — 서버가 mp4 · webm 의 머리 바이트로 가린다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'

import {
  IMAGE_ALIGNS,
  draggedImageWidth,
  imageDisplayUrl,
  readCaption,
  readImageLayout,
  steppedImageWidth,
  type ImageAlign,
  type ImageHandleSide,
} from '../block/image.ts'
import { VIDEO_TYPE, readVideoSource, type VideoSource } from '../block/video-block.ts'
import { ALLOWED_VIDEO_MIME } from '../file/limits.ts'
import { setImageLayoutCommand } from './image-block.ts'
import { containerIdAt, element, smallButton, sourceView, type UploadSource } from './source-view.ts'

export type VideoViewDeps = {
  readonly workspaceId: string
  /** 비디오를 올리고(`kind='video'`) `file.id` 를 돌려준다. 실패도 값으로 온다. */
  readonly uploadVideo: UploadSource
  /** 캡션 입력을 연다 — 편집기 밖의 입력칸. 읽기 전용 편집기는 아무것도 하지 않는다. */
  readonly openVideoCaption: (blockId: string) => void
}

const ALIGN_LABEL: Readonly<Record<ImageAlign, string>> = { left: '왼쪽', center: '가운데', right: '오른쪽' }

/** 껍데기(`lazy-block-views.ts`)가 만든 `figure` 에 그린다 — 이 파일은 비디오 블록이 처음 그려질 때 받는다. */
export function mountVideo(dom: HTMLElement, node: PmNode, view: EditorView, getPos: () => number | undefined, deps: VideoViewDeps): Omit<NodeView, 'dom'> {
  let current = node
  const slot = sourceView(
    {
      name: 'video', type: VIDEO_TYPE, label: '비디오', object: '비디오를', urlPlaceholder: '비디오 주소 붙여넣기(mp4 · webm)',
      accept: ALLOWED_VIDEO_MIME.join(','), upload: deps.uploadVideo,
    },
    view,
    getPos,
    () => render(),
  )
  const { controls, picker } = slot

  /** 폭 손잡이 — 이미지의 것과 같은 규칙(`image-view.ts` · 정본 [보강 10n-63] ④): 끄는 동안은 CSS 변수로만 · 놓을 때 한 번 쓴다 · 키 · 두 번 누르기. */
  const resizeHandle = (side: ImageHandleSide, frame: HTMLElement): HTMLElement => {
    const handle = element('span', 'blk-video-handle')
    handle.dataset.side = side
    handle.setAttribute('data-testid', `video-resize-${side}`)
    handle.setAttribute('role', 'slider')
    handle.setAttribute('aria-label', side === 'left' ? '비디오 폭(왼쪽 손잡이)' : '비디오 폭')
    handle.setAttribute('aria-valuemin', '10')
    handle.setAttribute('aria-valuemax', '100')
    handle.tabIndex = 0
    const ratioNow = (): number => {
      const column = dom.getBoundingClientRect().width
      return column > 0 ? Math.min(1, frame.getBoundingClientRect().width / column) : 1
    }
    const syncValue = (): void => handle.setAttribute('aria-valuenow', String(Math.round(ratioNow() * 100)))
    queueMicrotask(syncValue)
    frame.querySelector('video')?.addEventListener('loadedmetadata', syncValue)
    const commit = (width: number | null): void => {
      const id = containerIdAt(view, getPos)
      if (id === '' || !view.editable) return
      const refocus = document.activeElement === handle
      if (!setImageLayoutCommand(id, { width })(view.state, view.dispatch.bind(view))) render()
      if (refocus) dom.querySelector<HTMLElement>(`.blk-video-handle[data-side="${side}"]`)?.focus()
    }
    let drag: { startX: number; startPx: number; column: number; align: ImageAlign; width: number } | null = null
    handle.addEventListener('mousedown', (event) => event.preventDefault())
    handle.addEventListener('pointerdown', (event) => {
      if (!view.editable || event.button !== 0) return
      event.preventDefault()
      handle.setPointerCapture(event.pointerId)
      const align = readImageLayout(current.attrs.format).align
      drag = { startX: event.clientX, startPx: frame.getBoundingClientRect().width, column: dom.getBoundingClientRect().width, align, width: ratioNow() }
      dom.dataset.resizing = 'true'
    })
    handle.addEventListener('pointermove', (event) => {
      if (drag === null) return
      drag.width = draggedImageWidth(drag.startPx, event.clientX - drag.startX, drag.column, side, drag.align)
      dom.dataset.width = String(drag.width)
      dom.style.setProperty('--blk-video-width', `${drag.width * 100}%`)
      handle.setAttribute('aria-valuenow', String(Math.round(drag.width * 100)))
    })
    const finish = (event: PointerEvent): void => {
      if (drag === null) return
      const moved = Math.abs(event.clientX - drag.startX) > 2
      const width = drag.width
      drag = null
      delete dom.dataset.resizing
      if (moved) commit(width)
    }
    handle.addEventListener('pointerup', finish)
    handle.addEventListener('pointercancel', () => {
      drag = null
      delete dom.dataset.resizing
      render()
    })
    handle.addEventListener('dblclick', (event) => {
      event.preventDefault()
      commit(null)
    })
    handle.addEventListener('keydown', (event) => {
      const next = steppedImageWidth(ratioNow(), event.key)
      if (next === null) return
      event.preventDefault()
      commit(next)
    })
    return handle
  }

  const renderVideo = (source: VideoSource, caption: string): void => {
    const url = imageDisplayUrl(deps.workspaceId, source)
    if (url === null) return
    const frame = element('span', 'blk-video-frame')
    const video = document.createElement('video')
    video.controls = true
    video.preload = 'metadata'
    video.src = url
    video.addEventListener('error', () => {
      // 틀은 걷지 않는다 — 플레이어가 제 실패를 그린다(머리말). "원본 열기" 를 아래에 한 번만 단다.
      if (dom.querySelector('.blk-video-error') !== null) return
      const box = element('div', 'blk-video-error', '비디오를 재생할 수 없습니다. ')
      const link = element('a', 'blk-video-origin', '원본 열기')
      link.href = url
      link.target = '_blank'
      link.rel = 'noreferrer noopener'
      box.append(link)
      frame.after(box)
    })
    frame.append(video)
    for (const side of ['left', 'right'] as const) frame.append(resizeHandle(side, frame))
    dom.prepend(frame)
    if (caption !== '') dom.append(element('figcaption', 'blk-video-caption', caption))
  }

  const render = (): void => {
    dom.replaceChildren()
    controls.replaceChildren()
    const props = current.attrs.props as Record<string, unknown>
    const source = readVideoSource(props)
    const layout = readImageLayout(current.attrs.format)
    if (source !== null && layout.width !== null) {
      dom.dataset.width = String(layout.width)
      dom.style.setProperty('--blk-video-width', `${layout.width * 100}%`)
    } else {
      delete dom.dataset.width
      dom.style.removeProperty('--blk-video-width')
    }
    if (source !== null && layout.align !== 'left') dom.dataset.align = layout.align
    else delete dom.dataset.align
    if (slot.uploading()) {
      dom.dataset.state = 'uploading'
      slot.drawUploading()
    } else if (source !== null) {
      dom.dataset.state = 'ready'
      const caption = readCaption(props)
      renderVideo(source, caption)
      slot.drawCaptionButton(caption, deps.openVideoCaption)
      const alignGroup = element('span', 'blk-video-align')
      alignGroup.setAttribute('role', 'group')
      alignGroup.setAttribute('aria-label', '비디오 정렬')
      for (const align of IMAGE_ALIGNS) {
        const button = smallButton('blk-video-align-button', `video-align-${align}`, ALIGN_LABEL[align], () => {
          if (!view.editable) return
          const id = containerIdAt(view, getPos)
          if (id !== '') setImageLayoutCommand(id, { align })(view.state, view.dispatch.bind(view))
        })
        button.setAttribute('aria-pressed', String(layout.align === align))
        alignGroup.append(button)
      }
      controls.append(alignGroup)
    } else {
      dom.dataset.state = 'empty'
      slot.drawEmpty()
    }
    slot.drawFailure()
    if (controls.childElementCount > 0) dom.append(controls)
    dom.append(picker)
  }

  render()
  slot.takeQueued()

  return {
    update: (updated) => {
      if (updated.type.name !== VIDEO_TYPE) return false
      current = updated
      if (readVideoSource(updated.attrs.props) !== null) slot.clearFailure()
      render()
      return true
    },
    // 단추 줄 · 폭 손잡이 · 플레이어(재생 · 탐색을 편집기가 선택 옮기기로 받지 않게)
    stopEvent: (event) => {
      const target = event.target
      return (
        target instanceof Node &&
        (controls.contains(target) || (target instanceof Element && (target.closest('.blk-video-handle') !== null || target.closest('video') !== null)))
      )
    },
    ignoreMutation: () => true,
  }
}
