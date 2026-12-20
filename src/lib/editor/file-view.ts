/**
 * 파일 블록 노드 뷰 — F-01-15 P1 (32번 트랙 F-1b · 정본 §3.4 [보강 F-1] ⑧)
 *
 * 이미지 노드 뷰(`image-view.ts`)를 본뜬다 — DOM 은 우리 것이고(`ignoreMutation`), 올리는 상태는 뷰 안에만 산다(문서에는 출처만 쓴다),
 * 위치는 `getPos()` 로 다시 묻는다. 빈 상태 · 올리는 중 · 실패는 비디오 · 오디오와 함께 쓰는 몸통이다(`source-view.ts`). 다른 것:
 *
 *   · 그림이 아니라 **카드**다 — 📎 이름 · 크기 · 누르면 내려받기(앱의 파일 경로 — `?download=1` 이라 이미지 · 비디오 · 오디오여도 attachment 다 ·
 *     정본 ③) · 바깥 주소는 새 탭. 이름 · 크기는 블록에 없다(정본 ①) — `deps.fileMeta` 가 `GET /files/{id}` 를 읽어 기억한다(없으면 "파일").
 *   · 폭 · 정렬 · 대체 텍스트가 없다. 캡션은 이미지와 같은 편집기 밖의 입력칸(`data-code-ui="file_caption"`).
 *   · 올리기는 `kind='file'` — MIME 을 가리지 않는다(크기 · 빈 파일은 서버가 거절하고 여기서 말한다).
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'

import { FILE_TYPE, fileDisplayName, formatFileSize, readFileSource, type FileSource } from '../block/file-block.ts'
import { readCaption } from '../block/image.ts'
import type { FileMetaSource } from './file-meta.ts'
import { element, fileDownloadPath, smallButton, sourceView, type UploadSource } from './source-view.ts'

export type FileViewDeps = {
  readonly workspaceId: string
  /** 파일을 올리고(`kind='file'`) `file.id` 를 돌려준다. 실패도 값으로 온다. */
  readonly uploadFile: UploadSource
  /** 올린 파일의 이름 · 크기(정본 ⑧). 없으면(읽기 전용 미리보기 · 검사) 이름 없이 그린다. */
  readonly fileMeta?: FileMetaSource
  /** 캡션 입력을 연다 — 편집기 밖의 입력칸(이미지 · 코드와 같다). 읽기 전용 편집기는 아무것도 하지 않는다. */
  readonly openFileCaption: (blockId: string) => void
}

/** 껍데기(`lazy-block-views.ts`)가 만든 `figure` 에 그린다 — 이 파일은 파일 블록이 처음 그려질 때 받는다. */
export function mountFile(dom: HTMLElement, node: PmNode, view: EditorView, getPos: () => number | undefined, deps: FileViewDeps): Omit<NodeView, 'dom'> {
  let current = node
  const slot = sourceView(
    { name: 'file', type: FILE_TYPE, label: '파일', object: '파일을', urlPlaceholder: '파일 주소 붙여넣기', upload: deps.uploadFile },
    view,
    getPos,
    () => render(),
  )
  const { controls, picker } = slot

  /** 카드 — 이름 · 크기는 메타가 오면 그 자리에서 바꾼다(다시 그리지 않는다 · 깜빡이지 않게). */
  const renderCard = (source: FileSource): void => {
    const card = element('a', 'blk-file-card')
    card.setAttribute('data-testid', 'file-card')
    const name = element('span', 'blk-file-name')
    const size = element('span', 'blk-file-size')
    const known = source.kind === 'file' ? (deps.fileMeta?.peek(source.fileId) ?? null) : null
    name.textContent = fileDisplayName(source, known?.name ?? null)
    size.textContent = known === null ? '' : formatFileSize(known.size)
    if (source.kind === 'file') {
      card.href = fileDownloadPath(deps.workspaceId, source.fileId)
      card.setAttribute('download', name.textContent ?? '')
      if (known === null && deps.fileMeta !== undefined) {
        void deps.fileMeta.get(source.fileId).then((meta) => {
          // 그 사이에 출처가 바뀌었으면 낡은 답이다
          const now = readFileSource(current.attrs.props)
          if (meta === null || now === null || now.kind !== 'file' || now.fileId !== source.fileId) return
          name.textContent = fileDisplayName(source, meta.name)
          size.textContent = formatFileSize(meta.size)
          card.setAttribute('download', name.textContent ?? '')
        })
      }
    } else {
      card.href = source.url
      card.target = '_blank'
      card.rel = 'noopener noreferrer'
    }
    const icon = element('span', 'blk-file-icon', '📎')
    icon.setAttribute('aria-hidden', 'true')
    card.append(icon, name, size)
    dom.prepend(card)
  }

  const render = (): void => {
    dom.replaceChildren()
    controls.replaceChildren()
    const props = current.attrs.props as Record<string, unknown>
    const source = readFileSource(props)
    if (slot.uploading()) {
      dom.dataset.state = 'uploading'
      slot.drawUploading()
    } else if (source !== null) {
      dom.dataset.state = 'ready'
      renderCard(source)
      const caption = readCaption(props)
      if (caption !== '') dom.append(element('figcaption', 'blk-file-caption', caption))
      // 교체 — 다시 고르면 새 파일을 올려 출처를 바꾼다(옛 파일의 참조는 투영이 내린다)
      controls.append(smallButton('blk-file-replace', 'file-replace', '교체', slot.pick))
      slot.drawCaptionButton(caption, deps.openFileCaption)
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
      if (updated.type.name !== FILE_TYPE) return false
      current = updated
      if (readFileSource(updated.attrs.props) !== null) slot.clearFailure()
      render()
      return true
    },
    // 단추 · 입력칸 · 카드 링크의 이벤트는 우리 것이다 — 편집기가 선택 옮기기로 받지 않게.
    stopEvent: (event) => {
      const target = event.target
      return target instanceof Node && (controls.contains(target) || (target instanceof Element && target.closest('.blk-file-card') !== null))
    },
    ignoreMutation: () => true,
  }
}
