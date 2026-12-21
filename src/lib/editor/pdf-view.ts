/**
 * PDF 블록 노드 뷰 — F-01-15 P1 (PD-1 · 정본 §3.4 [보강 PD-1] ①~③)
 *
 * 빈 상태 · 올리는 중 · 실패는 파일 · 비디오 · 오디오와 함께 쓰는 몸통이다(`source-view.ts`). 그리는 것은 **이름 · 크기 한 줄**(머리 줄 — 블록을 고르는
 * 손잡이다 · 새 탭에서 열기 · 내려받기)과 그 아래 **판**이다.
 *
 *   · 판은 브라우저의 PDF 뷰어를 담은 `<iframe>` 이다(새 의존성 없이). `navigator.pdfViewerEnabled` 가 `true` 가 아니면(휴대폰 · 뷰어를 끈 브라우저 ·
 *     값이 없는 옛 브라우저) 틀 대신 **카드**다. **바깥 주소의 PDF 는 펼치지 않는다** — 카드(주소 · 새 탭에서 열기). 올린 파일만 펼친다.
 *   · 틀의 주소는 `…/content?view=pdf` — 서버가 질의가 있고 행이 PDF 일 때만 inline 으로 준다(`serve.ts`). `sandbox` 는 걸지 않는다(걸면 뷰어가 뜨지 않는다).
 *   · **틀은 화면에 들어올 때 싣는다**(`loading="lazy"`) — 한 페이지에 PDF 가 열 개여도 한꺼번에 받지 않는다.
 *   · **판은 출처 · 모양(틀 · 카드)이 같은 동안 하나뿐이다.** 다른 사람의 편집 · 캡션 · 높이 · 다시 그리기가 와도 iframe 을 새로 만들지 않는다 —
 *     읽던 쪽이 처음으로 돌아가면 안 된다. 그래서 통째로 다시 그리지 않고 둘레(높이 · 캡션 · 단추 줄)만 바꾼다.
 *   · 높이 손잡이는 임베드와 같다(`[보강 EM-3]` — 같은 범위 · 같은 키보드 · 놓을 때 한 번 저장). 끄는 동안 · 블록을 끄는 동안 iframe 이 포인터를 삼키지
 *     않게 한다(편집기 CSS).
 *   · 이름 · 크기는 블록에 없다 — 올린 파일은 `GET /files/{id}`(파일 카드와 같은 `deps.fileMeta`) · 바깥 주소는 주소의 마지막 조각.
 *   · 올리기는 `kind='pdf'` — 서버가 `%PDF-` 로 가린다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'

import { fileDisplayName, formatFileSize } from '../block/file-block.ts'
import { imageContentPath, readCaption } from '../block/image.ts'
import { MAX_PDF_HEIGHT, MIN_PDF_HEIGHT, PDF_TYPE, clampPdfHeight, readPdfHeight, readPdfSource, withPdfHeight, type PdfSource } from '../block/pdf-block.ts'
import type { FileMetaSource } from './file-meta.ts'
import { separateUndoStep } from './code-block.ts'
import { element, fileDownloadPath, smallButton, sourceView, type UploadSource } from './source-view.ts'

export type PdfViewDeps = {
  readonly workspaceId: string
  /** PDF 를 올리고(`kind='pdf'`) `file.id` 를 돌려준다. 실패도 값으로 온다. */
  readonly uploadPdf: UploadSource
  /** 올린 파일의 이름 · 크기 — 파일 카드와 같은 것. 없으면(읽기 전용 미리보기 · 검사) "파일". */
  readonly fileMeta?: FileMetaSource
  /** 캡션 입력을 연다 — 편집기 밖의 입력칸. 읽기 전용 편집기는 아무것도 하지 않는다. */
  readonly openPdfCaption: (blockId: string) => void
}

const ACCEPT = 'application/pdf,.pdf'

/** 브라우저가 PDF 를 틀 안에 펼칠 수 있는가 — `true` 일 때만(값이 없는 옛 브라우저는 카드로 본다). */
export function canEmbedPdf(): boolean {
  return typeof navigator !== 'undefined' && (navigator as Navigator & { pdfViewerEnabled?: boolean }).pdfViewerEnabled === true
}

/** 틀에 넣는 우리 주소 — 서버가 `?view=pdf` 를 보고 inline 으로 준다. */
export function pdfFrameUrl(workspaceId: string, fileId: string): string {
  return `${imageContentPath(workspaceId, fileId)}?view=pdf`
}

/** 껍데기(`lazy-block-views.ts`)가 만든 `figure` 에 그린다 — 이 파일은 PDF 블록이 처음 그려질 때 받는다. */
export function mountPdf(dom: HTMLElement, node: PmNode, view: EditorView, getPos: () => number | undefined, deps: PdfViewDeps): Omit<NodeView, 'dom'> {
  let current = node
  const slot = sourceView(
    {
      name: 'pdf', type: PDF_TYPE, label: 'PDF', object: 'PDF 를', urlPlaceholder: 'PDF 주소 붙여넣기(.pdf)',
      accept: ACCEPT, upload: deps.uploadPdf,
    },
    view,
    getPos,
    () => render(),
  )
  const { controls, picker } = slot

  // 높이 손잡이 — 끄는 동안의 화면 높이(저장은 놓을 때 한 번)
  let dragHeight: number | null = null
  const handle = element('div', 'blk-pdf-resize')
  handle.setAttribute('role', 'separator')
  handle.setAttribute('aria-orientation', 'horizontal')
  handle.setAttribute('aria-label', 'PDF 높이')
  handle.setAttribute('aria-valuemin', String(MIN_PDF_HEIGHT))
  handle.setAttribute('aria-valuemax', String(MAX_PDF_HEIGHT))
  handle.setAttribute('data-testid', 'pdf-resize')
  handle.tabIndex = 0

  /** 지금 서 있는 판과 그 열쇠(모양 + 주소) — 같으면 손대지 않는다(머리말). */
  let box: { readonly key: string; readonly root: HTMLElement; readonly stage: HTMLElement } | null = null

  const saveHeight = (height: number): void => {
    if (!view.editable) return
    const pos = getPos()
    if (pos === undefined) return
    const found = view.state.doc.nodeAt(pos)
    if (!found || found.type.name !== PDF_TYPE) return
    const before = found.attrs.props as Record<string, unknown>
    const next = clampPdfHeight(height)
    if (readPdfHeight(before) === next) return
    separateUndoStep(view.state)
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...found.attrs, props: withPdfHeight(before, next) }))
    separateUndoStep(view.state)
  }

  const currentHeight = (): number => dragHeight ?? readPdfHeight(current.attrs.props) ?? Math.round(box?.stage.offsetHeight ?? 600)

  /** 판의 높이와 손잡이 — 틀일 때만 · 편집할 수 있을 때만 손잡이가 선다. 저장한 값이 없으면 600px · 화면이 낮으면 화면의 70%. */
  const applyHeight = (): void => {
    if (box === null) return
    const stage = box.stage
    if (stage.dataset.kind !== 'frame') {
      stage.style.height = ''
      handle.remove()
      return
    }
    const saved = dragHeight ?? readPdfHeight(current.attrs.props)
    stage.style.height = saved === null ? 'min(600px, 70vh)' : `${saved}px`
    if (!view.editable) {
      handle.remove()
      return
    }
    handle.setAttribute('aria-valuenow', String(saved ?? Math.round(stage.offsetHeight)))
    if (handle.parentElement !== stage) stage.append(handle)
  }

  handle.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || !view.editable) return
    event.preventDefault()
    const startY = event.clientY
    const startHeight = currentHeight()
    try {
      handle.setPointerCapture(event.pointerId)
    } catch {
      // 캡처를 못 해도 끌기는 된다
    }
    dom.classList.add('blk-pdf-resizing')
    dragHeight = startHeight
    const move = (e: PointerEvent): void => {
      dragHeight = clampPdfHeight(startHeight + e.clientY - startY)
      applyHeight()
    }
    const done = (e: PointerEvent): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', done)
      handle.removeEventListener('pointercancel', done)
      dom.classList.remove('blk-pdf-resizing')
      const final = dragHeight
      dragHeight = null
      if (e.type === 'pointerup' && final !== null) saveHeight(final)
      applyHeight()
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', done)
    handle.addEventListener('pointercancel', done)
  })

  handle.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    if (!view.editable) return
    event.preventDefault()
    event.stopPropagation()
    const step = event.shiftKey ? 100 : 20
    saveHeight(currentHeight() + (event.key === 'ArrowDown' ? step : -step))
  })

  const link = (className: string, testId: string, text: string, href: string, download?: string): HTMLAnchorElement => {
    const a = element('a', className, text)
    a.href = href
    a.setAttribute('data-testid', testId)
    if (download !== undefined) a.setAttribute('download', download)
    else {
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
    }
    return a
  }

  const createBox = (source: PdfSource, framed: boolean): { root: HTMLElement; stage: HTMLElement } => {
    const root = element('div', 'blk-pdf-box')
    const head = element('div', 'blk-pdf-head')
    const icon = element('span', 'blk-pdf-icon', '📄')
    icon.setAttribute('aria-hidden', 'true')
    const name = element('span', 'blk-pdf-name')
    name.setAttribute('data-testid', 'pdf-name')
    const size = element('span', 'blk-pdf-size')
    size.setAttribute('data-testid', 'pdf-size')
    // 새 탭에서 열기 — 올린 파일은 `?view=pdf`(뷰어로 열린다) · 바깥 주소는 그 주소
    const openHref = source.kind === 'file' ? pdfFrameUrl(deps.workspaceId, source.fileId) : source.url
    const open = link('blk-pdf-open', 'pdf-open', '새 탭에서 열기', openHref)
    head.append(icon, name, size, open)

    const setMeta = (original: string | null, bytes: number | null): void => {
      const shown = fileDisplayName(source, original)
      name.textContent = shown
      name.title = shown
      size.textContent = bytes === null ? '' : formatFileSize(bytes)
    }
    if (source.kind === 'file') {
      // 내려받기는 `?download=1` — 서버가 늘 attachment 로 준다(질의가 없어도 같지만 S3 의 302 에는 이것이 말해야 한다)
      const known = deps.fileMeta?.peek(source.fileId) ?? null
      const shown = known?.name ?? null
      head.append(link('blk-pdf-download', 'pdf-download', '내려받기', fileDownloadPath(deps.workspaceId, source.fileId), shown ?? fileDisplayName(source, null)))
      setMeta(shown, known?.size ?? null)
      // 늦게 온 답은 제 판에만 쓴다 — 그 사이 출처가 바뀌었으면 이 상자는 이미 떼어졌다
      if (known === null) void deps.fileMeta?.get(source.fileId).then((meta) => { if (meta !== null) setMeta(meta.name, meta.size) })
    } else {
      setMeta(null, null)
    }

    const stage = element('div', 'blk-pdf-stage')
    if (framed && source.kind === 'file') {
      stage.dataset.kind = 'frame'
      const frame = document.createElement('iframe')
      frame.className = 'blk-pdf-frame'
      frame.setAttribute('data-testid', 'pdf-frame')
      frame.title = 'PDF'
      // 틀은 화면에 들어올 때 싣는다. `sandbox` 는 걸지 않는다 — 걸면 브라우저의 PDF 뷰어가 뜨지 않는다(정본 [보강 PD-1] ①)
      frame.loading = 'lazy'
      frame.referrerPolicy = 'no-referrer'
      frame.src = openHref
      stage.append(frame)
    } else {
      stage.dataset.kind = 'card'
      const reason = source.kind === 'external' ? '바깥 주소의 PDF 는 이 화면에 펼치지 않습니다.' : '이 브라우저에서는 PDF 를 여기에 펼칠 수 없습니다.'
      const card = element('div', 'blk-pdf-card')
      card.setAttribute('data-testid', 'pdf-card')
      card.append(element('span', 'blk-pdf-card-reason', reason))
      if (source.kind === 'external') card.append(element('span', 'blk-pdf-card-url', source.url))
      stage.append(card)
    }
    root.append(head, stage)
    return { root, stage }
  }

  const caption = element('figcaption', 'blk-pdf-caption')
  // 둘레는 처음에 세우고 다시 떼지 않는다 — 그릴 때는 속만 바꾼다
  dom.append(controls, picker)

  const render = (): void => {
    controls.replaceChildren()
    const props = current.attrs.props as Record<string, unknown>
    const source = readPdfSource(props)
    const uploading = slot.uploading()
    // 판의 열쇠 — 모양(틀 · 카드)과 주소. 같으면 iframe 을 다시 만들지도 떼지도 않는다
    const framed = source !== null && source.kind === 'file' && canEmbedPdf()
    const key = source === null || uploading ? '' : `${framed ? 'frame' : 'card'}|${source.kind === 'file' ? source.fileId : source.url}`
    if (box !== null && box.key !== key) {
      box.root.remove()
      handle.remove()
      box = null
    }
    if (source !== null && key !== '' && box === null) {
      const made = createBox(source, framed)
      box = { key, ...made }
      dom.prepend(made.root)
    }
    const text = key === '' ? '' : readCaption(props)
    caption.textContent = text
    if (text === '') caption.remove()
    else if (caption.parentNode === null) controls.before(caption)
    applyHeight()

    if (uploading) {
      dom.dataset.state = 'uploading'
      slot.drawUploading()
    } else if (key !== '') {
      dom.dataset.state = 'ready'
      controls.append(smallButton('blk-pdf-replace', 'pdf-replace', '교체', slot.pick))
      slot.drawCaptionButton(text, deps.openPdfCaption)
    } else {
      dom.dataset.state = 'empty'
      slot.drawEmpty()
    }
    slot.drawFailure()
  }

  render()
  slot.takeQueued()

  return {
    update: (updated) => {
      if (updated.type.name !== PDF_TYPE) return false
      current = updated
      if (readPdfSource(updated.attrs.props) !== null) slot.clearFailure()
      render()
      return true
    },
    // 단추 줄 · 링크 · 손잡이 · 틀 — 눌림을 편집기가 선택 옮기기로 받지 않게. 머리 줄의 나머지(이름 · 크기)는 편집기의 것이라 눌러서 블록을 고를 수 있다.
    stopEvent: (event) => {
      const target = event.target
      if (!(target instanceof Node)) return false
      return controls.contains(target) || handle.contains(target) || (target instanceof Element && target.closest('iframe, a') !== null)
    },
    ignoreMutation: () => true,
  }
}
