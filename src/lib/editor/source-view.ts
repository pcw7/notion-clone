/**
 * 출처(`properties.source`)를 가진 원자 블록 뷰의 함께 쓰는 몸통 — 파일 · 비디오 · 오디오 (AU-1 · F-01-15)
 *
 * 셋은 같은 일을 같은 순서로 한다: 빈 상태(올리기 · 주소) · 올리는 중(진행률 · 취소) · 실패(다시 올리기) · 문서에 출처 쓰기 · 끌어다 놓은 파일
 * 받아 오기 · 캡션 단추. 다른 것은 **무엇을 그리는가**(카드 · 비디오 · 오디오)뿐이라 그것만 각 뷰에 남긴다. 클래스와 testid 는 이름(`file` · `video` ·
 * `audio`)에서 짓는다 — `blk-video-pick` · `video-pick`.
 *
 * 올리는 상태는 뷰 안에만 산다(문서에는 출처만 쓴다). 이미지 뷰(`image-view.ts`)는 첫 번들에 있어 제 것을 쓴다 — 함께 쓰면 이 몸통이
 * 첫 번들로 끌려 들어간다. 이 파일은 그 뷰들과 함께 지연 로드된다(`lazy-block-views.ts`).
 */

import type { EditorView } from '@tiptap/pm/view'

import { imageContentPath, isSafeImageUrl, withImageSource, type ImageSource } from '../block/image.ts'
import type { UploadOutcome } from '../file/upload-client.ts'
import { blockIdOf } from './attr-read.ts'
import { takeQueuedUpload } from './image-drop.ts'
import { containerAt } from './pm-blocks.ts'

export type UploadSource = (file: File, onProgress: (fraction: number) => void, signal?: AbortSignal) => Promise<UploadOutcome>

/** 컨테이너의 blockId — 노드 뷰는 내용 노드만 받으므로 위로 올라간다(`image-view.ts` 와 같다). */
export function containerIdAt(view: EditorView, getPos: () => number | undefined): string {
  const pos = getPos()
  if (pos === undefined) return ''
  const $pos = view.state.doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.type.name === 'blockContainer') return blockIdOf(node)
  }
  return ''
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

/** 블록 안의 작은 단추 — 누르는 순간 편집기의 선택을 옮기지 않는다. */
export function smallButton(className: string, testId: string, text: string, onClick: () => void): HTMLButtonElement {
  const button = element('button', className, text)
  button.type = 'button'
  button.setAttribute('data-testid', testId)
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', onClick)
  return button
}

/** 늘 내려받기로 여는 주소 — 서버가 `attachment` 로 준다(S3 로 302 하면 `<a download>` 가 듣지 않는다 · `serve.ts` 의 `DOWNLOAD_PARAM`). */
export function fileDownloadPath(workspaceId: string, fileId: string): string {
  return `${imageContentPath(workspaceId, fileId)}?download=1`
}

export type SourceViewSpec = {
  readonly name: 'file' | 'video' | 'audio' | 'pdf'
  /** 블록 타입 — 쓰기 직전에 그 자리가 아직 이 블록인지 본다. */
  readonly type: string
  readonly label: string
  /** 목적격 — `비디오를` · `파일을`. */
  readonly object: string
  readonly urlPlaceholder: string
  /** 고르개의 `accept` — 없으면 무엇이든. */
  readonly accept?: string
  readonly upload: UploadSource
}

export type SourceView = {
  /** 단추 줄 — 그리는 쪽이 비우고 채운다. */
  readonly controls: HTMLElement
  /** 숨은 파일 입력 — 블록 안에 있어야 한다. */
  readonly picker: HTMLInputElement
  readonly uploading: () => boolean
  /** 파일 고르개를 연다(읽기 전용이면 아무것도 하지 않는다). */
  readonly pick: () => void
  /** 올리는 중 — 진행률 · 취소. */
  readonly drawUploading: () => void
  /** 빈 상태 — 올리기 단추 · 주소 입력칸. */
  readonly drawEmpty: () => void
  /** 캡션 단추 — 편집기 밖의 입력칸을 연다(`data-code-ui` — 바깥 누르기가 건너뛴다). */
  readonly drawCaptionButton: (caption: string, open: (blockId: string) => void) => void
  /** 실패가 있으면 말하고, 다시 해 볼 만하면 "다시 올리기" 를 단다. */
  readonly drawFailure: () => void
  readonly clearFailure: () => void
  /** 끌어다 놓거나 붙여넣어서 파일이 정해진 채로 만들어진 블록이면 올리기 시작한다(`image-drop.ts` 의 큐) — 첫 그리기 뒤에 한 번. */
  readonly takeQueued: () => void
}

/** `render` — 상태가 바뀌었으니 다시 그려라. 문서에 쓴 것은 트랜잭션이 `update` 를 부른다. */
export function sourceView(spec: SourceViewSpec, view: EditorView, getPos: () => number | undefined, render: () => void): SourceView {
  const css = `blk-${spec.name}`
  const controls = element('div', `${css}-controls`)
  let uploading = false
  let failure = ''
  /** 다시 해 볼 만한 실패(연결 · 5xx)에만 남긴다 — 크기 · 형식 거절은 다시 보내도 같다. */
  let retryFile: File | null = null
  let controller: AbortController | null = null

  // ── 문서에 쓰기 ─────────────────────────────────────────────────────
  const setSource = (source: ImageSource): boolean => {
    if (!view.editable) return false
    const pos = getPos()
    if (pos === undefined) return false
    const node = view.state.doc.nodeAt(pos)
    if (!node || node.type.name !== spec.type) return false
    // 출처의 모양은 이미지와 같다 — 같은 쓰기 함수
    const props = withImageSource(node.attrs.props as Record<string, unknown>, source)
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, props }))
    return true
  }
  const notWritten = (): void => {
    failure = view.editable ? `${spec.object} 넣지 못했습니다 — 블록이 바뀌었습니다.` : `읽기 전용이라 ${spec.object} 넣지 못했습니다.`
    render()
  }

  // ── 올리기 ──────────────────────────────────────────────────────────
  const picker = document.createElement('input')
  picker.type = 'file'
  if (spec.accept !== undefined) picker.accept = spec.accept
  picker.className = `${css}-file`
  picker.hidden = true
  const progress = element('progress', `${css}-progress`)
  progress.max = 1
  progress.value = 0
  const startUpload = async (file: File): Promise<void> => {
    uploading = true
    failure = ''
    retryFile = null
    progress.value = 0
    progress.textContent = '0%'
    const mine = new AbortController()
    controller = mine
    render()
    const result = await spec.upload(
      file,
      (fraction) => {
        // 다시 그리지 않는다 — 진행률 막대 하나만 움직인다
        progress.value = fraction
        progress.textContent = `${Math.round(fraction * 100)}%`
      },
      mine.signal,
    )
    if (controller === mine) controller = null
    uploading = false
    if (result.ok) {
      if (!setSource({ kind: 'file', fileId: result.fileId })) notWritten()
      return
    }
    // 끊었으면 앞의 상태로 — 실패가 아니다
    failure = result.cancelled === true ? '' : result.message
    retryFile = result.retryable === true ? file : null
    render()
  }
  picker.addEventListener('change', () => {
    const file = picker.files?.[0]
    // 같은 파일을 다시 고를 수 있게 값을 비운다
    picker.value = ''
    if (file) void startUpload(file)
  })
  const pick = (): void => {
    if (view.editable) picker.click()
  }

  return {
    controls,
    picker,
    uploading: () => uploading,
    pick,

    drawUploading: () => {
      controls.append(
        element('span', `${css}-status`, '올리는 중'),
        progress,
        smallButton(`${css}-upload-cancel`, `${spec.name}-upload-cancel`, '취소', () => controller?.abort()),
      )
    },

    drawEmpty: () => {
      const button = element('button', `${css}-pick`, `${spec.label} 올리기`)
      button.type = 'button'
      button.setAttribute('data-testid', `${spec.name}-pick`)
      button.addEventListener('click', pick)
      const form = element('form', `${css}-url`)
      const input = element('input', `${css}-url-input`)
      input.type = 'url'
      input.placeholder = spec.urlPlaceholder
      input.setAttribute('aria-label', `${spec.label} 주소`)
      const add = element('button', `${css}-url-add`, '추가')
      add.type = 'submit'
      form.addEventListener('submit', (event) => {
        event.preventDefault()
        const url = input.value.trim()
        if (!isSafeImageUrl(url)) {
          failure = 'http 또는 https 로 시작하는 주소만 넣을 수 있습니다.'
          render()
          return
        }
        if (!setSource({ kind: 'external', url })) notWritten()
      })
      form.append(input, add)
      controls.append(button, form)
    },

    drawCaptionButton: (caption, open) => {
      const button = smallButton(`${css}-caption-open`, `${spec.name}-caption-open`, caption === '' ? '캡션 추가' : '캡션 고치기', () => {
        if (!view.editable) return
        const id = containerIdAt(view, getPos)
        if (id !== '') open(id)
      })
      button.setAttribute('data-code-ui', `${spec.name}_caption`)
      controls.append(button)
    },

    drawFailure: () => {
      if (failure === '') return
      const box = element('div', `${css}-failure`, failure)
      box.setAttribute('role', 'alert')
      const again = retryFile
      if (again !== null && view.editable) {
        box.append(' ', smallButton(`${css}-upload-retry`, `${spec.name}-upload-retry`, '다시 올리기', () => void startUpload(again)))
      }
      controls.append(box)
    },

    clearFailure: () => {
      failure = ''
    },

    takeQueued: () => {
      const pos = getPos()
      if (pos === undefined) return
      const info = containerAt(view.state.doc.resolve(pos))
      const file = info === null ? null : takeQueuedUpload(view, info.id)
      if (file !== null) void startUpload(file)
    },
  }
}
