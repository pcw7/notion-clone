/**
 * 본문 에디터(`body-editor.tsx`)가 쓰는 컴포넌트 밖의 순수 함수와 타입(HC-7) — 화면 좌표를 재고 문서에서 대상을 찾는다.
 * 본문의 훅(`use-*.ts`)도 함께 쓴다.
 */

import type { EditorView } from '@tiptap/pm/view'

import { LINK_TO_PAGE_TYPE, linkedPageIdOf } from '@/lib/block/link-to-page-block'
import type { PageIcon } from '@/lib/block/page-icon'
import { asString } from '@/lib/editor/attr-read'
import { codeBlockInfo, type CodeBlockInfo } from '@/lib/editor/code-block'
import { equationBlockInfo } from '@/lib/editor/equation-block'
import {
  audioCaptionInfo,
  bookmarkCaptionInfo,
  embedCaptionInfo,
  fileCaptionInfo,
  pdfCaptionInfo,
  setAudioCaptionCommand,
  setBookmarkCaptionCommand,
  setEmbedCaptionCommand,
  setFileCaptionCommand,
  setPdfCaptionCommand,
  setVideoCaptionCommand,
  videoCaptionInfo,
} from '@/lib/editor/file-block-commands'
import { imageCaptionInfo, setImageCaptionCommand } from '@/lib/editor/image-block'
import { findInlineEquation } from '@/lib/editor/inline-equation'
import { customEmojiIdOf } from '@/lib/editor/mention-label'
import { isRefNodeName, MENTION_NODE } from '@/lib/editor/schema'
import type { CardSuggestion, SuggestionCardAt } from './suggestion-trigger'

/** 같은 카드인가 — 같은 제안들 · 같은 자리 · 같은 길. 같으면 다시 그리지 않는다. */
export function sameCard(a: SuggestionCardAt | null, b: SuggestionCardAt): boolean {
  const sids = (items: readonly CardSuggestion[]) => items.map((i) => `${i.kind}:${i.sid}`).join(',')
  return a !== null && a.via === b.via && a.top === b.top && a.left === b.left && sids(a.items) === sids(b.items)
}

export type Status =
  | { kind: 'idle' }
  /** 오류가 아닌 안내 — 블록 링크를 복사했다 같은 것. */
  | { kind: 'notice'; message: string }
  /** `unsaved` 는 서버가 받지 못해 버린 편집의 평문이다(F-12-16 "내용 보기"). */
  | { kind: 'error'; message: string; unsaved?: string }

/**
 * 맵에 서버가 준 아이콘을 넣는다(8c-2) — `asked` 의 id 는 먼저 지운다. 서버는 **볼 수 있고 아이콘이 있는 것만** 주므로, 그사이 아이콘을
 * 지웠거나 볼 수 없게 된 페이지의 옛 아이콘이 남지 않게 한다.
 */
export function mergePageIcons(map: Map<string, PageIcon>, asked: Iterable<string>, icons: Readonly<Record<string, PageIcon>> | undefined): void {
  for (const id of asked) map.delete(id)
  for (const [id, icon] of Object.entries(icons ?? {})) map.set(id, icon)
}

/** 본문에 있는 멘션 노드의 대상 id — 이름 맵에 없는 것을 찾을 때. 커스텀 이모지(7c-3a)도 같은 노드다. */
export function mentionIdsIn(view: EditorView): { users: string[]; pages: string[]; groups: string[]; emoji: string[] } {
  const users: string[] = []
  const pages: string[] = []
  const groups: string[] = []
  const emoji: string[] = []
  view.state.doc.descendants((node) => {
    // 페이지 링크(LB-1)의 이름도 멘션의 맵에서 읽는다
    const linked = node.type.name === LINK_TO_PAGE_TYPE ? linkedPageIdOf(node.attrs.props) : null
    if (linked !== null) pages.push(linked)
    if (node.type.name !== MENTION_NODE) return true
    const m = node.attrs.mention as { type?: unknown; user?: { id?: unknown }; page?: { id?: unknown }; group?: { id?: unknown } } | null
    const emojiId = customEmojiIdOf(node.attrs.mention)
    if (emojiId !== null) emoji.push(emojiId)
    else if (m?.type === 'user' && typeof m.user?.id === 'string') users.push(m.user.id)
    else if (m?.type === 'page' && typeof m.page?.id === 'string') pages.push(m.page.id)
    else if (m?.type === 'group' && typeof m.group?.id === 'string') groups.push(m.group.id)
    return false
  })
  return { users, pages, groups, emoji }
}

/**
 * 미디어 블록의 캡션 — 이미지(10n-62) · 파일(F-1b) · 비디오(F-2) · 오디오(AU-1) · 북마크(F-3) · 임베드(EM-1). 모두 코드 캡션의 입력칸을 쓰고 다른
 * 것은 이 셋뿐이다: 이름 · 읽기와 쓰기 · 입력칸이 설 자리(`anchor` 바로 아래, 같은 폭). 보이는 캡션은 `.blk-<이름>-caption` 이고, 있으면
 * 입력칸이 그 글자를 다 가린다.
 */
const BLOCK_CAPTIONS = {
  image_caption: { label: '이미지 캡션', info: imageCaptionInfo, save: setImageCaptionCommand, anchor: 'img', shown: '.blk-image-caption' },
  file_caption: { label: '파일 캡션', info: fileCaptionInfo, save: setFileCaptionCommand, anchor: '.blk-file-card', shown: '.blk-file-caption' },
  video_caption: { label: '비디오 캡션', info: videoCaptionInfo, save: setVideoCaptionCommand, anchor: '.blk-video-frame', shown: '.blk-video-caption' },
  audio_caption: { label: '오디오 캡션', info: audioCaptionInfo, save: setAudioCaptionCommand, anchor: '.blk-audio-player', shown: '.blk-audio-caption' },
  pdf_caption: { label: 'PDF 캡션', info: pdfCaptionInfo, save: setPdfCaptionCommand, anchor: '.blk-pdf-stage', shown: '.blk-pdf-caption' },
  bookmark_caption: { label: '북마크 캡션', info: bookmarkCaptionInfo, save: setBookmarkCaptionCommand, anchor: '.blk-bookmark-card', shown: '.blk-bookmark-caption' },
  embed_caption: { label: '임베드 캡션', info: embedCaptionInfo, save: setEmbedCaptionCommand, anchor: '.blk-embed-stage', shown: '.blk-embed-caption' },
} as const
type BlockCaptionKind = keyof typeof BLOCK_CAPTIONS

/** 그 종류가 미디어 블록의 캡션이면 그 줄 · 코드 블록의 것이면 null. */
export const blockCaptionOf = (kind: CodeUi['kind']) => (kind === 'language' || kind === 'caption' ? null : BLOCK_CAPTIONS[kind])

/**
 * 코드 블록의 오버레이(8a-2) — 언어 목록 · 캡션 입력. **편집기 밖**(프레임 안)에 그린다(`code-language-menu.tsx` 머리말). 블록은
 * id 로 들고, 쓸 때마다 지금 문서에서 다시 찾는다 — 편집기가 다시 만들어져도(`bind()`) 붙잡은 위치가 낡지 않게. 여는 순간의 값
 * (언어 · 캡션)을 함께 담는다 — 그리면서 ref 를 읽지 않게. 자리(프레임 좌표)는 트랜잭션 · 크기 변화마다 다시 잰다 — 다른 참여자가
 * 코드를 늘리거나 위에 블록을 넣으면 블록이 움직인다.
 */
export type CodeUi = CodeUiGeometry & {
  /** 코드 블록의 언어 · 캡션, 그리고 미디어 블록의 캡션(`BLOCK_CAPTIONS` · 같은 입력칸 · 같은 열고 닫기 · 자리 다시 재기). */
  kind: 'language' | 'caption' | BlockCaptionKind
  blockId: string
  language: string | null
  caption: string
  captionFormatted: boolean
  /** 열 때 편집기에 포커스가 있었는가 — 있었으면 닫을 때 그 선택(친 자리)을 그대로 돌려준다. */
  hadFocus: boolean
}

/** 오버레이의 자리 — 프레임 기준. `minHeight` 는 캡션 입력이 가려야 할 지금 캡션의 높이. */
type CodeUiGeometry = { top: number; left: number; width: number; minHeight: number }

/** 언어 목록의 폭(`code-language-menu.tsx` 의 w-64). */
const CODE_MENU_WIDTH = 256

/**
 * 이 오버레이를 연 트리거인가 — 같은 블록의 같은 종류(`data-code-ui` · `code-view.ts`). 오버레이의 바깥 누르기는 트리거를 건너뛴다 —
 * 먼저 닫으면 이어지는 click 이 다시 열어, 트리거로는 닫을 수 없었다(8a-2 리뷰). 트리거의 click 이 `openCodeUi` 에서 닫는다.
 */
export function isCodeUiTrigger(target: EventTarget | null, ui: Pick<CodeUi, 'kind' | 'blockId'>): boolean {
  if (!(target instanceof Element)) return false
  const trigger = target.closest<HTMLElement>('[data-code-ui]')
  return trigger?.dataset.codeUi === ui.kind && trigger.closest<HTMLElement>('[data-block-id]')?.dataset.blockId === ui.blockId
}

/**
 * 오버레이가 붙는 블록의 지금 값 — 코드 블록(언어 · 캡션) 또는 미디어 블록(캡션). 없거나 그 종류의 블록이 아니면(타입이 바뀌었다)
 * null. 미디어 블록에는 언어가 없다.
 */
export function codeUiTarget(
  state: EditorView['state'],
  kind: CodeUi['kind'],
  blockId: string,
): Pick<CodeBlockInfo, 'pos' | 'node' | 'language' | 'caption' | 'captionFormatted'> | null {
  const media = blockCaptionOf(kind)
  if (media === null) return codeBlockInfo(state, blockId)
  const info = media.info(state, blockId)
  return info === null ? null : { pos: info.pos, node: info.node, language: null, caption: info.caption, captionFormatted: info.captionFormatted }
}

/** 코드 블록 오버레이의 자리를 잰다 — 그 블록의 노드 뷰가 없으면 null. */
export function measureCodeUi(view: EditorView, frame: HTMLElement, kind: CodeUi['kind'], contentPos: number): CodeUiGeometry | null {
  const box = view.nodeDOM(contentPos)
  if (!(box instanceof HTMLElement)) return null
  const media = blockCaptionOf(kind)
  if (media !== null) {
    const anchor = box.querySelector<HTMLElement>(media.anchor)
    if (!anchor) return null
    const fr = frame.getBoundingClientRect()
    const a = anchor.getBoundingClientRect()
    const c = box.querySelector<HTMLElement>(media.shown)?.getBoundingClientRect()
    return { top: (c?.top ?? a.bottom + 4) - fr.top, left: a.left - fr.left, width: a.width, minHeight: c?.height ?? 0 }
  }
  const pre = box.querySelector<HTMLElement>('pre.blk-code')
  if (!pre) return null
  const f = frame.getBoundingClientRect()
  if (kind === 'language') {
    // 오른쪽 위의 언어 버튼 밑 — 목록 폭만큼 왼쪽으로. 프레임 밖으로 나가지 않게.
    const b = box.getBoundingClientRect()
    const left = Math.max(0, Math.min(b.right - f.left - CODE_MENU_WIDTH, f.width - CODE_MENU_WIDTH))
    return { top: b.top - f.top + 32, left, width: CODE_MENU_WIDTH, minHeight: 0 }
  }
  // 캡션 자리 — 코드 상자 바로 아래, 같은 폭. 캡션이 있으면 그 글자를 다 가린다.
  const p = pre.getBoundingClientRect()
  const caption = box.querySelector<HTMLElement>('.blk-code-caption')
  const shown = caption !== null && !caption.hidden
  const c = shown ? caption.getBoundingClientRect() : null
  return { top: (c?.top ?? p.bottom + 4) - f.top, left: p.left - f.left, width: p.width, minHeight: c?.height ?? 0 }
}

export const sameGeometry = (a: CodeUiGeometry, b: CodeUiGeometry): boolean =>
  Math.abs(a.top - b.top) < 0.5 &&
  Math.abs(a.left - b.left) < 0.5 &&
  Math.abs(a.width - b.width) < 0.5 &&
  Math.abs(a.minHeight - b.minHeight) < 0.5

/**
 * 수식의 입력창 — 블록 수식(Phase 2 1a)과 인라인 수식(1b)이 한 입력창을 쓴다. 코드 블록의 오버레이와 같은 규칙: 블록은 id 로 들고
 * 쓸 때마다 지금 문서에서 찾는다 · 자리는 트랜잭션 · 크기 변화마다 다시 잰다. 인라인 수식은 id 가 없어 **그 블록 안의 순번**으로
 * 든다(`inline-equation.ts` 머리말). 연 순간의 식을 담는다.
 */
export type EquationUi = {
  blockId: string
  /** 인라인 수식이면 그 블록 안의 순번 — 블록 수식이면 null. */
  index: number | null
  initial: string
  top: number
  left: number
  width: number
  hadFocus: boolean
}

/** 지금 문서에서 그 수식의 위치 · 식 — 없으면(지워짐 · 타입이 바뀜) null. */
export function locateEquation(state: EditorView['state'], ui: Pick<EquationUi, 'blockId' | 'index'>): { pos: number; expression: string } | null {
  if (ui.index === null) {
    const info = equationBlockInfo(state, ui.blockId)
    return info === null ? null : { pos: info.pos, expression: info.expression }
  }
  const found = findInlineEquation(state, { blockId: ui.blockId, index: ui.index })
  return found === null ? null : { pos: found.pos, expression: found.expression }
}

/** 인라인 수식의 입력창 폭 — 글자 사이의 수식은 좁아 그 폭을 따르면 쓸 수 없다. */
const INLINE_EQUATION_EDITOR_WIDTH = 360

/** 입력창 자리 — 수식 바로 아래, 같은 왼쪽. 노드 뷰가 없으면 null. */
export function measureEquationUi(view: EditorView, frame: HTMLElement, pos: number, inline: boolean): Pick<EquationUi, 'top' | 'left' | 'width'> | null {
  const box = view.nodeDOM(pos)
  if (!(box instanceof HTMLElement)) return null
  const f = frame.getBoundingClientRect()
  const b = box.getBoundingClientRect()
  const left = Math.max(0, Math.min(b.left - f.left, f.width - (inline ? INLINE_EQUATION_EDITOR_WIDTH : 0)))
  return { top: b.bottom - f.top + 4, left, width: inline ? INLINE_EQUATION_EDITOR_WIDTH : b.width }
}

/** 이 입력창을 연 수식을 눌렀는가 — 바깥 누르기가 건너뛴다(수식의 click 이 닫는다). */
export function isEquationTrigger(target: EventTarget | null, view: EditorView | null, ui: Pick<EquationUi, 'blockId' | 'index'>): boolean {
  if (!(target instanceof Element) || view === null) return false
  if (ui.index === null) {
    if (target.closest('div.blk-equation') === null) return false
    return target.closest<HTMLElement>('[data-block-id]')?.dataset.blockId === ui.blockId
  }
  const span = target.closest('span[data-inline-equation]')
  const at = locateEquation(view.state, ui)
  return span !== null && at !== null && view.nodeDOM(at.pos) === span
}

/**
 * 그 글자의 자리 — 메뉴와 코멘트 단추가 놓이는 상자(본문 에디터의 `<section>`) 기준. 편집기 기준으로 재면 본문 위에 안내 줄(읽기 전용 · 알림)이
 * 서 있는 동안 그 높이만큼 위로 어긋난다(FX-30).
 */
export function placeOf(view: EditorView, pos: number): { left: number; top: number; bottom: number } {
  const at = view.coordsAtPos(pos)
  const box = (view.dom.closest('section') ?? view.dom).getBoundingClientRect()
  return { left: at.left - box.left, top: at.top - box.top, bottom: at.bottom - box.top }
}

/** 캐럿 옆 메뉴(`/` · 멘션 · `:`)의 폭 — 셋의 `w-64`. */
const CARET_MENU_WIDTH = 256

/** 캐럿 옆 메뉴의 자리 — 긴 줄의 끝에서는 오른쪽을 넘지 않게 안으로 민다. */
export function caretMenuPlace(view: EditorView): { left: number; top: number } {
  const { left, bottom } = placeOf(view, view.state.selection.head)
  const width = (view.dom.closest('section') ?? view.dom).getBoundingClientRect().width
  return { left: Math.max(0, Math.min(left, width - CARET_MENU_WIDTH)), top: bottom }
}

/** 문서에 있는 참조(하위 페이지 · 인라인 데이터베이스 — I-2)의 blockId. 모르는 것이 오면 이름 맵을 다시 읽는다. */
export function pageRefIds(view: EditorView): string[] {
  const ids: string[] = []
  view.state.doc.descendants((node, _pos, parent) => {
    if (!isRefNodeName(node.type.name)) return true
    const id = asString(parent?.attrs.blockId)
    if (id !== '') ids.push(id)
    return false
  })
  return ids
}
