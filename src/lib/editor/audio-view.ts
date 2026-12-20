/**
 * 오디오 블록 노드 뷰 — F-01-15 P1 (AU-1 · 정본 §3.4 [보강 AU-1] ④)
 *
 * 빈 상태 · 올리는 중 · 실패는 파일 · 비디오와 함께 쓰는 몸통이다(`source-view.ts`). 그리는 것은 이름 한 줄(🎵 이름 · 내려받기)과 줄 폭을 채우는
 * `<audio controls preload="metadata">` 하나다 — 폭 · 정렬이 없다.
 *
 *   · **`<audio>` 는 출처가 같은 동안 하나뿐이고 자리도 옮기지 않는다.** 다른 사람의 편집 · 캡션 · 다시 그리기가 올 때 요소를 새로 만들거나 잠깐이라도
 *     문서에서 떼면 브라우저가 재생을 멈춘다. 그래서 비디오 뷰처럼 통째로 다시 그리지 않고, 둘레(캡션 · 단추 줄)만 바꾼다.
 *   · 재생하지 못해도 플레이어를 걷지 않는다 — 그 아래에 까닭과 "원본 열기" 를 단다(비디오와 같다 · 브라우저가 코덱을 모를 수 있다).
 *   · 이름은 블록에 없다 — 올린 파일은 `GET /files/{id}`(파일 카드와 같은 `deps.fileMeta`) · 바깥 주소는 주소의 마지막 조각.
 *   · 올리기는 `kind='audio'` — 서버가 머리 바이트로 가린다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView, NodeView } from '@tiptap/pm/view'

import { AUDIO_TYPE, readAudioSource, type AudioSource } from '../block/audio-block.ts'
import { fileDisplayName } from '../block/file-block.ts'
import { imageDisplayUrl, readCaption } from '../block/image.ts'
import { ALLOWED_AUDIO_MIME } from '../file/limits.ts'
import type { FileMetaSource } from './file-meta.ts'
import { element, fileDownloadPath, smallButton, sourceView, type UploadSource } from './source-view.ts'

export type AudioViewDeps = {
  readonly workspaceId: string
  /** 오디오를 올리고(`kind='audio'`) `file.id` 를 돌려준다. 실패도 값으로 온다. */
  readonly uploadAudio: UploadSource
  /** 올린 파일의 이름 — 파일 카드와 같은 것. 없으면(읽기 전용 미리보기 · 검사) "파일". */
  readonly fileMeta?: FileMetaSource
  /** 캡션 입력을 연다 — 편집기 밖의 입력칸. 읽기 전용 편집기는 아무것도 하지 않는다. */
  readonly openAudioCaption: (blockId: string) => void
}

/** 확장자도 함께 — 같은 형식을 `audio/x-m4a` 처럼 다르게 부르는 운영체제의 고르개에서도 보이게. */
const ACCEPT = [...ALLOWED_AUDIO_MIME, '.mp3', '.m4a', '.wav', '.ogg', '.flac'].join(',')

/** 껍데기(`lazy-block-views.ts`)가 만든 `figure` 에 그린다 — 이 파일은 오디오 블록이 처음 그려질 때 받는다. */
export function mountAudio(dom: HTMLElement, node: PmNode, view: EditorView, getPos: () => number | undefined, deps: AudioViewDeps): Omit<NodeView, 'dom'> {
  let current = node
  const slot = sourceView(
    {
      name: 'audio', type: AUDIO_TYPE, label: '오디오', object: '오디오를', urlPlaceholder: '오디오 주소 붙여넣기(mp3 · m4a · wav …)',
      accept: ACCEPT, upload: deps.uploadAudio,
    },
    view,
    getPos,
    () => render(),
  )
  const { controls, picker } = slot

  /** 지금 서 있는 플레이어와 그 주소 — 주소가 같으면 손대지 않는다(머리말). */
  let player: { readonly url: string; readonly box: HTMLElement } | null = null

  const createPlayer = (source: AudioSource, url: string): HTMLElement => {
    const box = element('div', 'blk-audio-player')
    const line = element('div', 'blk-audio-line')
    const icon = element('span', 'blk-audio-icon', '🎵')
    icon.setAttribute('aria-hidden', 'true')
    const name = element('span', 'blk-audio-name')
    const link = element('a', 'blk-audio-download', source.kind === 'file' ? '내려받기' : '원본 열기')
    link.setAttribute('data-testid', 'audio-download')
    const audio = document.createElement('audio')
    audio.controls = true
    audio.preload = 'metadata'

    const setName = (original: string | null): void => {
      const shown = fileDisplayName(source, original)
      name.textContent = shown
      name.title = shown
      audio.setAttribute('aria-label', `오디오 ${shown}`)
      if (source.kind === 'file') link.setAttribute('download', shown)
    }
    if (source.kind === 'file') {
      link.href = fileDownloadPath(deps.workspaceId, source.fileId)
      const known = deps.fileMeta?.peek(source.fileId) ?? null
      setName(known?.name ?? null)
      // 늦게 온 답은 제 플레이어에만 쓴다 — 그 사이 출처가 바뀌었으면 이 상자는 이미 떼어졌다
      if (known === null) void deps.fileMeta?.get(source.fileId).then((meta) => { if (meta !== null) setName(meta.name) })
    } else {
      link.href = url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      setName(null)
    }

    audio.addEventListener('error', () => {
      if (box.querySelector('.blk-audio-error') !== null) return
      const error = element('div', 'blk-audio-error', '오디오를 재생할 수 없습니다.')
      // 바깥 주소는 이름 줄에 "원본 열기" 가 이미 있다
      if (source.kind === 'file') {
        const origin = element('a', 'blk-audio-origin', '원본 열기')
        origin.href = url
        origin.target = '_blank'
        origin.rel = 'noopener noreferrer'
        error.append(' ', origin)
      }
      box.append(error)
    })
    audio.src = url
    line.append(icon, name, link)
    box.append(line, audio)
    return box
  }

  const caption = element('figcaption', 'blk-audio-caption')
  // 둘레는 처음에 세우고 다시 떼지 않는다 — 그릴 때는 속만 바꾼다
  dom.append(controls, picker)

  const render = (): void => {
    controls.replaceChildren()
    const props = current.attrs.props as Record<string, unknown>
    const source = readAudioSource(props)
    const url = slot.uploading() ? null : imageDisplayUrl(deps.workspaceId, source)
    if (player !== null && player.url !== url) {
      player.box.remove()
      player = null
    }
    if (source !== null && url !== null && player === null) {
      player = { url, box: createPlayer(source, url) }
      dom.prepend(player.box)
    }
    const text = url === null ? '' : readCaption(props)
    caption.textContent = text
    if (text === '') caption.remove()
    else if (caption.parentNode === null) controls.before(caption)

    if (slot.uploading()) {
      dom.dataset.state = 'uploading'
      slot.drawUploading()
    } else if (url !== null) {
      dom.dataset.state = 'ready'
      controls.append(smallButton('blk-audio-replace', 'audio-replace', '교체', slot.pick))
      slot.drawCaptionButton(text, deps.openAudioCaption)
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
      if (updated.type.name !== AUDIO_TYPE) return false
      current = updated
      if (readAudioSource(updated.attrs.props) !== null) slot.clearFailure()
      render()
      return true
    },
    // 단추 줄 · 플레이어 · 링크 — 재생 · 탐색을 편집기가 선택 옮기기로 받지 않게. 이름 줄의 나머지는 편집기의 것이라 눌러서 블록을 고를 수 있다.
    stopEvent: (event) => {
      const target = event.target
      return target instanceof Node && (controls.contains(target) || (target instanceof Element && target.closest('audio, a') !== null))
    },
    ignoreMutation: () => true,
  }
}
