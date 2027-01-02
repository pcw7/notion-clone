/**
 * 블록 핸들 — `+` · `⋮⋮` · 드래그 가이드 (F-01-08)
 *
 * ⚠ `'use client'` 를 달지 않는다. 이 컴포넌트는 `body-editor.tsx`(클라이언트
 * 경계)만 렌더하므로 이미 클라이언트 그래프 안에 있다 — Next 문서
 * (01-getting-started/05-server-and-client-components.md): *"Once a file is marked
 * with "use client", all of its imports … are included in the client bundle."*
 * 여기에 경계를 또 두면 ref·함수 props 가 "직렬화 가능해야 한다"는 경계 규칙에
 * 걸린다.
 *
 * 여기서 하는 일은 ① 포인터가 어느 줄 위에 있는지 ② 줄들의 좌표 ③ 그리기
 * 뿐이다. **무엇을 할지는 `lib/editor/block-handle.ts` 가 정하고 거기서 DOM 없이
 * 테스트된다.**
 *
 * ──────────────────────────────────────────────────────────────────────
 * 편집기 DOM 을 건드리지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 핸들·가이드는 에디터 DOM 의 **바깥**(형제)에 절대 위치로 그린다. 드래그 중인
 * 블록을 흐리게 하는 것도 블록 DOM 이 아니라 **프레임**에 속성을 단다.
 *
 * ProseMirror 는 편집기 DOM 의 속성 변경을 문서 변경 후보로 등록해 그 범위를 다시
 * 읽고, 그때 DOM selection 으로 선택을 새로 만든다(`block-selection-plugin.ts` 의
 * `keepBlockSelection` 머리말). 블록 DOM 에 `data-dragging` 을 달면 드래그를
 * 시작하는 순간 블록 선택이 풀릴 수 있다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 좌표는 프레임 기준
 * ──────────────────────────────────────────────────────────────────────
 *
 * 창 전체가 스크롤된다(레이아웃에 스크롤 컨테이너가 없다). 프레임과 블록은 함께
 * 스크롤되므로 **프레임 기준 좌표는 스크롤과 무관하다.** 그래서 줄 좌표를 드래그
 * 시작 때 한 번만 재고, 포인터는 매번 프레임 기준으로 바꾼다 — 프레임 사각형
 * 하나만 읽으면 된다.
 */

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorView } from '@tiptap/pm/view'

import {
  copyBlocksToCommand,
  dropBlocksCommand,
  dropCandidates,
  dropGuide,
  handleTargets,
  insertBlockBelowCommand,
  resolveDrop,
  resolveFileDrop,
  selectHandleTargetsCommand,
  type BlockLine,
  type DropHit,
} from '@/lib/editor/block-handle'
import { isBlockSelection } from '@/lib/editor/block-selection'
import type { CommandDeps } from '@/lib/editor/commands'
import { setFilePlace } from '@/lib/editor/image-drop'
import type { InlineDatabaseHost } from '@/lib/editor/inline-database-host'
import { findContainerById } from '@/lib/editor/pm-blocks'
import { blockIdOf } from '@/lib/editor/attr-read'
import { createSpringOpen, type SpringOpen } from '@/lib/editor/spring-open'
import { isMacPlatform } from '@/lib/shortcuts/platform'
import { formatShortcutKeys } from '@/lib/shortcuts/registry'
// 메뉴는 연 뒤에야 받는다(BD-2) — 편집기가 준비되면 미리 받는다(`prefetchEditorPopups`)
import { HANDLE_HEIGHT_PX } from '@/lib/editor/submenu-place'
import { BlockMenuLazy as BlockMenu } from './body-popups-lazy'
import type { BlockMenuProps } from './block-menu'
import { GripVertical, Plus } from 'lucide-react'

/** 한 단 들여쓰기 = `.blk-group` 의 margin-left(1.5rem). 둘이 어긋나면 자식 드롭 판정이 틀린다. */
const INDENT_PX = 24
/** 이만큼 움직여야 드래그다. 그 전에 놓으면 클릭(= 블록 선택). */
const DRAG_THRESHOLD_PX = 4
/** 컬럼이 세로로 쌓이는 화면 — `editor.css` 의 같은 미디어 쿼리. 여기서는 옆에 놓아 컬럼을 만들지 않는다(1c-3). */
const STACKED_COLUMNS_QUERY = '(max-width: 640px)'
/**
 * `+`(24) 와 끌기(18) 두 단추의 폭 + 블록과의 간격 16px — 노션 실측: 끌기의 오른쪽 끝이 문단 글자보다 18px 왼쪽(디자인-4b). 우리 블록은
 * 글자가 2px 안이라 블록 왼쪽에서 16px 이다. 컬럼 틈(`editor.css` 4rem)이 이것과 폭 손잡이(6px)를 담는다.
 */
const GUTTER_WIDTH_PX = 58
/** `+` 단추의 폭 — 좁은 화면에서 끌기 단추를 화면 안에 둘 때 쓴다(`gutterLeft`). */
const PLUS_WIDTH_PX = 24

/** `left` 는 블록의 왼쪽 끝 · `gutter` 는 핸들의 왼쪽 끝(프레임 기준 — `gutterLeft`). */
type Hover = { blockId: string; top: number; left: number; gutter: number }
/** 가로 가이드(위 · 아래 · 자식 자리) — `height` 가 있으면 옆에 놓기의 세로 가이드(1c-3). */
type Guide = { top: number; left: number; width?: number; height?: number }
/**
 * 메뉴 자리. 핸들 바로 아래 — 노션도 핸들에서 메뉴가 떨어진다.
 * `view` 를 함께 담는다 — 렌더 중에 `viewRef.current` 를 읽지 않기 위해서다(여는
 * 순간, 즉 이벤트 처리 중에 잡아 둔다).
 */
type MenuAt = { top: number; left: number; view: EditorView }
/** 핸들 한 줄의 높이(`.blk-gutter` 의 height). 메뉴는 그 아래에 뜬다. */
const GUTTER_HEIGHT_PX = HANDLE_HEIGHT_PX
type Drag = {
  ids: string[]
  startX: number
  startY: number
  moved: boolean
  lines: BlockLine[]
  /** 컬럼 차선들의 자리(1c-2) — 끌기를 시작할 때 한 번 잰다. */
  lanes: Map<string, LaneRect>
  /** 옆에 놓기(1c-3)를 볼 것인가 — 컬럼이 세로로 쌓이는 좁은 화면이면 아니다. */
  side: boolean
  hit: DropHit | null
  /** 지금 포인터 자리 — 줄을 다시 잰 뒤 같은 자리로 다시 겨눈다. */
  x: number
  y: number
  /** `Alt` 를 누른 채인가(DC-1) — 놓으면 옮기지 않고 복제한다. */
  copy: boolean
  /** 끄는 동안만 듣는 `Alt` 를 뗀다. */
  release: (() => void) | null
}

/** 손을 먼저 놓고 `Alt` 를 떼는 것이 보통이다 — 그 뗌까지 먹는다(윈도우의 크롬이 창의 메뉴로 가지 않게). 창을 떠나면 그만둔다. */
function swallowAltUntilUp(): void {
  const stop = (): void => {
    window.removeEventListener('keydown', onAlt, true)
    window.removeEventListener('keyup', onAlt, true)
    window.removeEventListener('blur', stop)
  }
  const onAlt = (e: KeyboardEvent): void => {
    if (e.key !== 'Alt') return
    e.preventDefault()
    if (e.type === 'keyup') stop()
  }
  window.addEventListener('keydown', onAlt, true)
  window.addEventListener('keyup', onAlt, true)
  window.addEventListener('blur', stop)
}

/**
 * 이 높이의 줄에 있는 **가장 안쪽** 블록.
 *
 * 포인터 x 대신 **에디터 오른쪽 끝**에서 찾는다. 블록 내용 요소는 가로로 꽉 차
 * 있어서(p·h1·li·div 모두 블록 요소) 오른쪽 끝에서 찾으면 그 줄의 가장 안쪽
 * 블록이 잡힌다. 포인터 x 로 찾으면 핸들이 있는 왼쪽 여백에서는 아무것도 없거나,
 * 들여쓴 블록의 줄인데 부모가 잡힌다.
 *
 * 컬럼(Phase 2 1c)은 나란히 서므로 **컬럼의** 오른쪽 끝에서 찾는다 — 편집기 끝에서 찾으면 늘 마지막 컬럼의 블록이 잡힌다. 포인터가
 * 컬럼 밖이어도 그 높이에 컬럼 목록이 있으면(왼쪽 여백 · 컬럼 사이 틈) **포인터 자리 또는 그 오른쪽의 첫 컬럼**이다 — 블록의 핸들은 그
 * 블록 왼쪽(여백 · 틈)에 서므로, 핸들로 가는 동안 같은 블록을 지켜야 잡을 수 있다(1c-2 의 첫 e2e 는 왼쪽 컬럼의 핸들로 가다 오른쪽
 * 컬럼의 블록을 잡았다). 폭 손잡이 위에서는 핸들을 띄우지 않는다. 컬럼의 틀은 핸들을 받지 않는다 — 틀은 화면의 줄이 아니다.
 */
function lineAt(view: EditorView, frame: HTMLElement, clientX: number, clientY: number): Hover | null {
  const editor = view.dom.getBoundingClientRect()
  const under = document.elementFromPoint(clientX, clientY)
  // 폭 손잡이 위에서는 핸들을 띄우지 않는다(1c-2) — 손잡이를 잡으려다 블록을 끌지 않게.
  if (under?.closest('.blk-column-resize')) return null
  let column = under?.closest<HTMLElement>('.blk-container:has(> .blk-column)') ?? null
  if (column === null) {
    const list = document.elementFromPoint(editor.right - 2, clientY)?.closest<HTMLElement>('.blk-container:has(> .blk-column_list)')
    if (list && view.dom.contains(list)) {
      const columns = [...list.querySelectorAll<HTMLElement>(':scope > .blk-group > .blk-container')]
      column = columns.find((c) => c.getBoundingClientRect().right >= clientX) ?? columns[columns.length - 1] ?? null
    }
  }
  const right = column && view.dom.contains(column) ? column.getBoundingClientRect().right : editor.right
  // 폭 손잡이는 건너뛴다 — 다음 컬럼의 자식이라 그 위를 찍으면 블록 대신 컬럼의 틀이 잡힌다.
  const el = document.elementsFromPoint(right - 2, clientY).find((e) => !e.closest('.blk-column-resize'))
  const container = el?.closest<HTMLElement>('[data-block-id]')
  if (!container || !view.dom.contains(container)) return null
  // 틀의 첫 자식은 폭 손잡이(위젯)일 수 있다 — 직속 자식 중에 틀의 껍데기가 있는지 본다.
  if (container.querySelector(':scope > .blk-column, :scope > .blk-column_list')) return null
  const blockId = container.getAttribute('data-block-id') ?? ''
  if (blockId === '') return null

  const content = (container.firstElementChild as HTMLElement | null) ?? container
  const rect = content.getBoundingClientRect()
  const box = frame.getBoundingClientRect()
  const left = rect.left - box.left
  return { blockId, top: firstLineTop(content, rect) - box.top, left, gutter: gutterLeft(left, box) }
}

/**
 * 멈춰 있는 포인터 밑의 줄. 이 부품은 늦게 와서(`lazyPart`) 그 전의 움직임을 못 듣는다 — 포인터의 자리는 물을 수 없으니 `:hover` 로
 * 블록을 찾고 그 첫 줄에서 잰다.
 */
function lineUnderRest(view: EditorView, frame: HTMLElement): Hover | null {
  const block = [...view.dom.querySelectorAll<HTMLElement>('[data-block-id]:hover')].at(-1)
  if (!block) return null
  const rect = (block.firstElementChild ?? block).getBoundingClientRect()
  return lineAt(view, frame, rect.left + 1, rect.top + Math.min(rect.height / 2, 12))
}

/**
 * 핸들의 왼쪽 끝(프레임 기준) — 블록 왼쪽 58px. 다만 **끌기 단추는 화면 안에** 둔다: 좁은 화면(폰 — 본문 여백 24px)에서는 58px 이 화면
 * 밖이라, 끌기 단추의 왼쪽 끝이 화면 왼쪽 끝에 닿을 만큼만 물린다(`+` 는 밖으로 나간다 — 폰은 탭한 블록의 끌기로 옮기고 메뉴를 연다 · 10m-1).
 * 디자인-4b 의 첫 전체 판이 찾았다(폰에서 끌기 단추가 x −10).
 */
function gutterLeft(blockLeft: number, box: DOMRect): number {
  return Math.max(blockLeft - GUTTER_WIDTH_PX, -box.left - PLUS_WIDTH_PX)
}

/**
 * 핸들의 위쪽 끝 — 블록의 **첫 줄**과 같은 선(노션 실측 · 디자인-4b). 블록 요소의 위쪽 끝이 아니다: 블록은 안쪽 여백(문단 8px · 제목은 더)을
 * 가지므로 거기에 맞추면 핸들이 글자보다 위에 뜬다. 줄 높이가 핸들(24px)보다 크면(제목) 그 줄의 가운데에 둔다.
 */
function firstLineTop(content: HTMLElement, rect: DOMRect): number {
  const style = getComputedStyle(content)
  const inset = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.borderTopWidth) || 0)
  const line = parseFloat(style.lineHeight)
  return rect.top + inset + (Number.isFinite(line) ? Math.max(0, (line - GUTTER_HEIGHT_PX) / 2) : 0)
}

/**
 * 가로 가이드의 폭 — 폭을 편 블록(FW-1)은 편집기의 오른쪽 끝(프레임)을 넘어 서므로 가이드(`right: 0` — 프레임의 오른쪽 끝까지)가 그 블록 중간에서 끊긴다. 줄의
 * 오른쪽 끝(`contentRight`)이 프레임 폭을 넘으면 그 끝까지 폭을 준다. 프레임 안의 블록은 그대로다.
 */
function wideGuide(guide: Omit<Guide, 'width'>, contentRight: number, frameWidth: number): Guide {
  if (guide.height !== undefined || contentRight <= frameWidth) return guide
  return { ...guide, width: Math.max(0, contentRight - guide.left) }
}

/** 이 높이의 줄이 **접힌** 토글이면 그 id(TG-1 — 머무르면 펼친다). 자식이 없는 토글은 펼칠 것이 없다. */
function collapsedLineAt(doc: PmNode, lines: readonly BlockLine[], y: number, isCollapsed: (id: string) => boolean): string | null {
  const line = lines.find((l) => y >= l.top && y <= l.bottom)
  if (line === undefined || !isCollapsed(line.blockId)) return null
  return (findContainerById(doc, line.blockId)?.node.childCount ?? 0) > 1 ? line.blockId : null
}

/** 그 자리에 놓으면 들어갈 곳의 조상들 — 끌기가 펼친 것 가운데 이것만 펼친 채로 둔다(TG-1). */
function ancestorsOfDrop(doc: PmNode, target: { readonly kind: string; readonly blockId: string }): Set<string> {
  const keep = new Set<string>()
  const info = findContainerById(doc, target.blockId)
  if (info === null) return keep
  if (target.kind === 'child') keep.add(target.blockId)
  const $pos = doc.resolve(info.pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) keep.add(blockIdOf($pos.node(depth)))
  return keep
}

/** 드롭 후보 줄들의 좌표를 잰다. 문서 쪽 정보는 `dropCandidates` 가 준다. */
/** 차선(컬럼)의 자리 — 프레임 기준. */
type LaneRect = { left: number; right: number; top: number; bottom: number }

/** 컬럼 차선들의 자리를 잰다 — 줄에 실린 차선 id 마다 그 컬럼 컨테이너의 자리. */
function measureLanes(view: EditorView, frame: HTMLElement, lines: readonly BlockLine[]): Map<string, LaneRect> {
  const box = frame.getBoundingClientRect()
  const out = new Map<string, LaneRect>()
  for (const lane of new Set(lines.map((l) => l.lane))) {
    if (lane === null) continue
    const info = findContainerById(view.state.doc, lane)
    const dom = info ? view.nodeDOM(info.pos) : null
    if (!(dom instanceof HTMLElement)) continue
    const r = dom.getBoundingClientRect()
    out.set(lane, { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top })
  }
  return out
}

/** 포인터가 있는 차선 — 컬럼 안이면 그 컬럼, 아니면 null(본문의 흐름). */
function laneAt(lanes: ReadonlyMap<string, LaneRect>, x: number, y: number): string | null {
  for (const [id, r] of lanes) if (x >= r.left && x <= r.right && y >= r.top - 8 && y <= r.bottom + 8) return id
  return null
}

function measureLines(
  view: EditorView,
  frame: HTMLElement,
  draggedIds: readonly string[],
  isCollapsed: (id: string) => boolean,
): BlockLine[] {
  const box = frame.getBoundingClientRect()
  const out: BlockLine[] = []
  for (const info of dropCandidates(view.state.doc, isCollapsed, draggedIds)) {
    const dom = view.nodeDOM(info.pos)
    const content = dom instanceof HTMLElement ? (dom.firstElementChild as HTMLElement | null) : null
    if (!content) continue
    const rect = content.getBoundingClientRect()
    // 접힌 조상 밑이라 화면에 없다. `dropCandidates` 가 이미 거르지만 좌표가 0 인 줄이
    // 섞이면 이진 탐색의 전제(top 오름차순)가 깨진다.
    if (rect.height === 0) continue
    out.push({
      ...info,
      top: rect.top - box.top,
      bottom: rect.bottom - box.top,
      contentLeft: rect.left - box.left,
      contentRight: rect.right - box.left,
    })
  }
  return out
}

export function BlockGutter({
  viewRef,
  frameRef,
  deps,
  collapseBlock,
  workspaceId,
  pageId,
  openMenuRef,
  onNotice,
  onCodeMenu,
  onLinkPage,
  onTableToDatabase,
  onComment,
  moveBlocks,
  inlineHost,
  databaseShape,
  bookmarkMeta,
}: {
  viewRef: RefObject<EditorView | null>
  /** 에디터를 감싼 프레임. 좌표의 기준이고, 드래그 중 흐림 표시를 다는 곳이다. */
  frameRef: RefObject<HTMLDivElement | null>
  deps: CommandDeps
  /** 끌기가 잠깐 펼친 토글을 다시 접는다(TG-1) — 펼치기는 `deps.expand`. */
  collapseBlock: (blockId: string) => void
  workspaceId: string
  pageId: string
  /**
   * `Mod+/` 로 메뉴를 열 통로. 키맵은 에디터가 만들 때 한 번 정해지므로 함수를
   * 직접 넘길 수 없다 — 이 ref 에 여는 함수를 채워 두면 키맵이 그것을 부른다.
   */
  openMenuRef: MutableRefObject<(() => void) | null>
  onNotice: (message: string) => void
  /** 코드 블록의 언어 목록 · 캡션 입력을 연다(8a-2 · 블록 메뉴의 코드 항목). */
  onCodeMenu?: (kind: 'language' | 'caption', blockId: string) => void
  /** 페이지 링크 블록의 "페이지 바꾸기"(LB-1) — 고르개를 다시 연다. */
  onLinkPage?: BlockMenuProps['onLinkPage']
  /** 표를 데이터베이스로 바꾼다(TD-1 · 블록 메뉴의 '표' 항목). */
  onTableToDatabase?: (blockId: string) => void
  /** 블록 통째에 코멘트(KM-1 · 블록 메뉴) — 쓸 수 없으면 없다. */
  onComment?: BlockMenuProps['onComment']
  /** 다른 페이지로 옮기기(MV-1 · 블록 메뉴). */
  moveBlocks?: BlockMenuProps['moveBlocks']
  /** 본문 안의 표의 자리(IB-1b) — 블록 메뉴의 "전체 폭"(FW-1)이 읽고 바꾼다. */
  inlineHost?: Pick<InlineDatabaseHost, 'wideOf'>
  /** 본문 안의 데이터베이스의 모양(TI-1) — 블록 메뉴의 "페이지로 바꾸기" · "펼친 표로 바꾸기". 자세한 것은 `BlockMenuProps.databaseShape`. */
  databaseShape?: BlockMenuProps['databaseShape']
  /** 북마크의 미리보기 다시 가져오기(BK-1 · 블록 메뉴). */
  bookmarkMeta?: BlockMenuProps['bookmarkMeta']
}) {
  const [hover, setHover] = useState<Hover | null>(null)
  const [guide, setGuide] = useState<Guide | null>(null)
  const [menu, setMenu] = useState<MenuAt | null>(null)
  // 리스너 안에서 최신 값을 봐야 한다. state 는 리스너가 붙던 순간의 값에 갇힌다.
  const hoverRef = useRef<Hover | null>(null)
  const dragRef = useRef<Drag | null>(null)

  const show = (next: Hover | null): void => {
    hoverRef.current = next
    setHover(next)
  }

  // ── 머무르면 펼치기(TG-1) ───────────────────────────────────────────
  // 블록 끌기와 파일 끌기가 같은 셈을 쓴다. 펼친 뒤에는 그 끌기가 줄의 자리를 다시 잰다.
  const springRef = useRef<SpringOpen | null>(null)
  const afterBlockOpenRef = useRef<() => void>(() => undefined)
  const afterFileOpenRef = useRef<() => void>(() => undefined)
  const spring = useCallback((): SpringOpen => {
    springRef.current ??= createSpringOpen({
      expand: (id) => deps.expand?.(id),
      collapse: collapseBlock,
      onOpened: () => {
        afterBlockOpenRef.current()
        afterFileOpenRef.current()
      },
    })
    return springRef.current
  }, [deps, collapseBlock])
  useEffect(() => () => springRef.current?.cancel(), [])

  // ── hover ───────────────────────────────────────────────────────────

  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return

    const onMove = (event: MouseEvent): void => {
      if (dragRef.current) return
      const view = viewRef.current
      // 정본: "권한 없음 → 핸들 자체를 노출하지 않음".
      if (!view || !view.editable) return
      const next = lineAt(view, frame, event.clientX, event.clientY)
      // 줄 사이 틈 — 직전 줄을 유지한다. 없애면 핸들로 가는 도중에 사라진다.
      if (next === null) return
      const cur = hoverRef.current
      if (cur && cur.blockId === next.blockId && cur.top === next.top && cur.left === next.left && cur.gutter === next.gutter) return
      show(next)
    }
    const onLeave = (): void => {
      if (!dragRef.current) show(null)
    }
    // 타이핑하는 동안은 치운다. 글 옆에 떠 있으면 거슬린다 — 노션도 그렇게 한다.
    const onKey = (): void => {
      if (!dragRef.current) show(null)
    }

    if (viewRef.current?.editable) show(lineUnderRest(viewRef.current, frame))
    frame.addEventListener('mousemove', onMove)
    frame.addEventListener('mouseleave', onLeave)
    frame.addEventListener('keydown', onKey)
    return () => {
      frame.removeEventListener('mousemove', onMove)
      frame.removeEventListener('mouseleave', onLeave)
      frame.removeEventListener('keydown', onKey)
    }
  }, [frameRef, viewRef])

  // ── 드래그 ──────────────────────────────────────────────────────────

  const endDrag = (): Drag | null => {
    const d = dragRef.current
    dragRef.current = null
    d?.release?.()
    setGuide(null)
    frameRef.current?.removeAttribute('data-dragging')
    frameRef.current?.removeAttribute('data-drag-copy')
    return d
  }
  // 끄는 도중에 편집기가 사라져도 창의 리스너가 남지 않게.
  useEffect(() => () => dragRef.current?.release?.(), [])

  // Esc 로 취소. capture 로 받아야 ProseMirror 의 Esc(블록 선택 전환)보다 먼저 본다.
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || !dragRef.current) return
      event.preventDefault()
      event.stopPropagation()
      endDrag()
      springRef.current?.cancel()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
    // endDrag 는 ref 와 setter 만 쓴다 — 렌더마다 새로 붙일 이유가 없다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── 파일 끌기 가이드(FD-1 · F-01-15) ────────────────────────────────
  // 파일을 끌고 들어오면 블록 끌기와 같은 판정(`resolveFileDrop` — 앞 · 뒤 · 첫 자식, 옆 · 들여쓴 자리는 없다)으로 자리를 골라 같은 파란
  // 가이드를 그린다. 고른 자리는 에디터에 적어 두고(`setFilePlace`) 놓을 때 `image-drop` 이 거기에 넣는다.
  useEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    let measured: { lines: BlockLine[]; lanes: Map<string, LaneRect> } | null = null
    let active = false
    // 지금 가이드의 자리에 놓으면 펼친 채로 둘 토글들(TG-1) — 놓기 전의 문서로 셈한다
    let keep: ReadonlySet<string> = new Set()
    afterFileOpenRef.current = () => {
      measured = null
    }

    const clear = (): void => {
      measured = null
      if (!active) return
      active = false
      // 놓지 않고 끝났다(Esc · 밖으로 나감) — 놓았으면 `onDrop` 이 먼저 거둬 여기서는 할 것이 없다
      spring().cancel()
      setGuide(null)
      const view = viewRef.current
      if (view) setFilePlace(view, null)
    }
    const hasFiles = (event: DragEvent): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files')

    const onDragOver = (event: DragEvent): void => {
      if (dragRef.current || !hasFiles(event)) return
      const view = viewRef.current
      if (!view || !view.editable) return
      if (measured === null) {
        const lines = measureLines(view, frame, [], deps.isCollapsed)
        measured = { lines, lanes: measureLanes(view, frame, lines) }
      }
      const box = frame.getBoundingClientRect()
      const x = event.clientX - box.left
      const y = event.clientY - box.top
      const lane = laneAt(measured.lanes, x, y)
      const laneLines = measured.lines.filter((l) => l.lane === lane)
      const hit = resolveFileDrop(laneLines, x, y)
      active = true
      spring().hover(collapsedLineAt(view.state.doc, laneLines, y, deps.isCollapsed))
      keep = !hit || hit.target.kind === 'side' ? new Set() : ancestorsOfDrop(view.state.doc, hit.target)
      if (!hit || hit.target.kind === 'side') {
        setFilePlace(view, null)
        setGuide(null)
        return
      }
      setFilePlace(view, { kind: hit.target.kind, blockId: hit.target.blockId })
      const laneRect = lane === null ? undefined : measured.lanes.get(lane)
      const g = wideGuide(dropGuide(hit, INDENT_PX), hit.line.contentRight, box.width)
      setGuide(laneRect ? { ...g, width: Math.max(0, laneRect.right - g.left) } : g)
    }
    const onDragLeave = (event: DragEvent): void => {
      if (event.relatedTarget instanceof Node && frame.contains(event.relatedTarget)) return
      clear()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') clear()
    }

    const onDrop = (): void => {
      if (active) spring().drop(keep)
      clear()
    }

    frame.addEventListener('dragover', onDragOver)
    frame.addEventListener('dragleave', onDragLeave)
    // 놓기는 에디터(PM 의 handleDrop)가 먼저 읽는다 — 프레임은 그 뒤(버블)에 지운다. 프레임 밖에 놓거나 끌기가 끝나도 지운다.
    frame.addEventListener('drop', onDrop)
    window.addEventListener('drop', clear)
    window.addEventListener('dragend', clear)
    window.addEventListener('keydown', onKey, true)
    return () => {
      frame.removeEventListener('dragover', onDragOver)
      frame.removeEventListener('dragleave', onDragLeave)
      frame.removeEventListener('drop', onDrop)
      window.removeEventListener('drop', clear)
      window.removeEventListener('dragend', clear)
      window.removeEventListener('keydown', onKey, true)
      clear()
    }
    // deps.isCollapsed 는 ref 처럼 쓴다(렌더마다 새로 붙이지 않는다) — 블록 끌기의 Esc 효과와 같다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameRef, viewRef])

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    if (event.button !== 0) return
    const view = viewRef.current
    const current = hoverRef.current
    if (!view || !current) return
    const info = findContainerById(view.state.doc, current.blockId)
    if (!info) return

    // 에디터의 선택·포커스를 흔들지 않는다.
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      ids: handleTargets(view.state, info.pos),
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lines: [],
      lanes: new Map(),
      side: true,
      hit: null,
      x: event.clientX,
      y: event.clientY,
      copy: false,
      release: null,
    }
  }

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    const d = dragRef.current
    const view = viewRef.current
    const frame = frameRef.current
    if (!d || !view || !frame) return
    d.x = event.clientX
    d.y = event.clientY

    if (!d.moved) {
      if (Math.hypot(event.clientX - d.startX, event.clientY - d.startY) < DRAG_THRESHOLD_PX) return
      d.moved = true
      // 끄는 블록을 블록 선택으로 만든다 — 무엇을 끌고 있는지 하이라이트로 보인다.
      // 흐림은 프레임 속성으로(머리말: 편집기 DOM 을 건드리지 않는다).
      selectHandleTargetsCommand(d.ids)(view.state, view.dispatch.bind(view))
      frame.setAttribute('data-dragging', 'true')
      d.side = !window.matchMedia(STACKED_COLUMNS_QUERY).matches
      // 머물러 펼친 뒤(TG-1) — 줄의 자리를 다시 재고 같은 포인터 자리로 다시 겨눈다(가만히 있으면 pointermove 가 오지 않는다)
      afterBlockOpenRef.current = () => {
        if (dragRef.current?.moved) remeasure(dragRef.current)
      }
      // `Alt` 는 포인터가 가만히 있어도 모양을 바꾼다. 누름도 뗌도 먹는다 — 윈도우의 크롬은 `Alt` 를 눌렀다 떼면 창의 메뉴로 간다.
      const onAlt = (e: KeyboardEvent): void => {
        if (e.key !== 'Alt') return
        e.preventDefault()
        setCopy(d, e.type === 'keydown')
      }
      window.addEventListener('keydown', onAlt, true)
      window.addEventListener('keyup', onAlt, true)
      d.release = () => {
        window.removeEventListener('keydown', onAlt, true)
        window.removeEventListener('keyup', onAlt, true)
        if (d.copy) swallowAltUntilUp()
      }
      d.copy = event.altKey
      frame.toggleAttribute('data-drag-copy', d.copy)
      remeasure(d)
      return
    }

    if (d.copy !== event.altKey) setCopy(d, event.altKey)
    else aim(d, view, frame)
  }

  /** 복사 ↔ 옮기기(DC-1). 원본의 자리가 후보에 들고 빠지므로 줄부터 다시 잰다. */
  const setCopy = (d: Drag, copy: boolean): void => {
    if (d.copy === copy) return
    d.copy = copy
    frameRef.current?.toggleAttribute('data-drag-copy', copy)
    remeasure(d)
  }

  /** 줄의 자리를 다시 재고 지금 포인터 자리로 겨눈다. 복사는 원본이 남으므로 아무 줄도 빼지 않는다. */
  const remeasure = (d: Drag): void => {
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame) return
    d.lines = measureLines(view, frame, d.copy ? [] : d.ids, deps.isCollapsed)
    d.lanes = measureLanes(view, frame, d.lines)
    aim(d, view, frame)
  }

  /** 끌기의 지금 자리를 겨눈다 — 놓을 자리 · 가이드 · 머무름. */
  const aim = (d: Drag, view: EditorView, frame: HTMLElement): void => {
    // 포인터가 있는 차선(컬럼 · 본문)의 줄만으로 찾는다 — 나란한 컬럼은 줄의 위치가 문서 순서로 오르지 않는다(Phase 2 1c-2).
    const box = frame.getBoundingClientRect()
    const x = d.x - box.left
    const y = d.y - box.top
    const lane = laneAt(d.lanes, x, y)
    const laneLines = d.lines.filter((l) => l.lane === lane)
    d.hit = resolveDrop(laneLines, x, y, INDENT_PX, d.side)
    spring().hover(collapsedLineAt(view.state.doc, laneLines, y, deps.isCollapsed))
    const laneRect = lane === null ? undefined : d.lanes.get(lane)
    const guide = d.hit ? wideGuide(dropGuide(d.hit, INDENT_PX), d.hit.line.contentRight, box.width) : null
    // 가로 가이드는 그 컬럼의 폭만큼 — 세로 가이드(옆 · 1c-3)는 줄의 높이만큼이라 폭을 덮어쓰지 않는다.
    setGuide(guide && laneRect && guide.height === undefined ? { ...guide, width: Math.max(0, laneRect.right - guide.left) } : guide)
  }

  const onPointerUp = (event: ReactPointerEvent<HTMLButtonElement>): void => {
    // 놓는 순간의 `Alt` 가 정한다(DC-1) — 달라졌으면 그 모양으로 다시 겨눈 뒤에 놓는다.
    if (dragRef.current?.moved) setCopy(dragRef.current, event.altKey)
    const d = endDrag()
    const view = viewRef.current
    if (!d || !view) return

    if (!d.moved) {
      // 클릭 — 잡은 것을 블록 선택으로 만들고 메뉴를 연다(정본 시나리오 4).
      // 포커스는 메뉴가 가져간다. 닫히면 에디터로 돌아온다.
      selectHandleTargetsCommand(d.ids)(view.state, view.dispatch.bind(view))
      openAtHandle()
      return
    }
    // 머물러 펼친 것(TG-1)은 놓은 자리의 조상만 남긴다 — 놓기 전의 문서로 셈한다. 놓지 못했으면 모두 다시 접는다
    const keep = d.hit ? ancestorsOfDrop(view.state.doc, d.hit.target) : new Set<string>()
    const command = d.copy ? copyBlocksToCommand : dropBlocksCommand
    const dropped = d.hit ? command(d.ids, d.hit.target, deps)(view.state, view.dispatch.bind(view)) : false
    spring().drop(dropped ? keep : new Set())
    view.focus()
  }

  /** 핸들 아래에 메뉴를 연다. */
  const openAtHandle = (): void => {
    const current = hoverRef.current
    const view = viewRef.current
    if (!current || !view) return
    setMenu({ top: current.top + GUTTER_HEIGHT_PX, left: current.gutter, view })
  }

  /** 우클릭 — 정본 F-12-01: "우클릭 또는 cmd/ctrl + / 로 블록 컨텍스트 메뉴." */
  const onContextMenu = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    const view = viewRef.current
    const current = hoverRef.current
    if (!view || !current) return
    const info = findContainerById(view.state.doc, current.blockId)
    if (!info) return
    selectHandleTargetsCommand(handleTargets(view.state, info.pos))(view.state, view.dispatch.bind(view))
    openAtHandle()
  }

  /**
   * `Mod+/` — 지금 블록 선택의 첫 블록 옆에 연다. 키보드로 열었으니 핸들 hover 가
   * 없을 수 있다. 블록의 줄 좌표를 직접 잰다.
   */
  const openForSelection = useCallback((): void => {
    const view = viewRef.current
    const frame = frameRef.current
    if (!view || !frame) return
    const sel = view.state.selection
    if (!isBlockSelection(sel)) return
    const dom = view.nodeDOM(sel.rootPositions[0])
    const content = dom instanceof HTMLElement ? (dom.firstElementChild as HTMLElement | null) : null
    if (!content) return
    const rect = content.getBoundingClientRect()
    const box = frame.getBoundingClientRect()
    setMenu({ top: firstLineTop(content, rect) - box.top + GUTTER_HEIGHT_PX, left: gutterLeft(rect.left - box.left, box), view })
  }, [viewRef, frameRef])

  useEffect(() => {
    openMenuRef.current = openForSelection
    return () => {
      openMenuRef.current = null
    }
  }, [openMenuRef, openForSelection])

  const closeMenu = useCallback(
    (restoreFocus: boolean): void => {
      setMenu(null)
      if (restoreFocus) viewRef.current?.focus()
    },
    [viewRef],
  )

  const onAdd = (): void => {
    const view = viewRef.current
    const current = hoverRef.current
    if (!view || !current) return
    insertBlockBelowCommand(current.blockId, deps)(view.state, view.dispatch.bind(view))
    view.focus()
  }

  return (
    <>
      {hover && (
        <div
          className="blk-gutter"
          style={{ top: hover.top, left: hover.gutter }}
        >
          {/*
            tabIndex -1: 핸들은 hover 로만 나타나는 마우스용 보조 UI 다. 키보드에는
            같은 일을 하는 경로가 따로 있다(Esc 로 선택 → Mod+Shift+↑↓ 로 이동,
            F-12-13 의 WCAG 2.1 SC 2.1.1 대체 경로). 탭 순서에 끼우면 블록마다
            탭 정지가 생긴다.
          */}
          <button
            type="button"
            tabIndex={-1}
            aria-label="아래에 블록 추가"
            className="blk-gutter-button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={onAdd}
          >
            <Plus aria-hidden strokeWidth={1.75} />
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-label="블록 옮기기 — 끌어서 옮기거나 눌러서 메뉴 열기"
            aria-haspopup="menu"
            title={`끌어서 옮기기 · ${formatShortcutKeys('Alt', isMacPlatform())} 를 누르고 끌면 복제 · 눌러서 메뉴`}
            className="blk-gutter-button blk-gutter-grip"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => {
              endDrag()
              springRef.current?.cancel()
            }}
            onContextMenu={onContextMenu}
          >
            <GripVertical aria-hidden strokeWidth={1.75} />
          </button>
        </div>
      )}

      {menu && (
        <BlockMenu
          view={menu.view}
          deps={deps}
          top={menu.top}
          left={menu.left}
          workspaceId={workspaceId}
          pageId={pageId}
          onClose={closeMenu}
          onNotice={onNotice}
          onCodeMenu={onCodeMenu}
          onLinkPage={onLinkPage}
          onTableToDatabase={onTableToDatabase}
          onComment={onComment}
          moveBlocks={moveBlocks}
          inlineHost={inlineHost}
          databaseShape={databaseShape}
          bookmarkMeta={bookmarkMeta}
        />
      )}

      {guide && (
        <div
          aria-hidden
          className="blk-drop-guide"
          data-orientation={guide.height === undefined ? 'horizontal' : 'vertical'}
          style={
            guide.height !== undefined
              ? { top: guide.top, left: guide.left, width: 3, height: guide.height, right: 'auto' }
              : guide.width === undefined
                ? { top: guide.top - 1, left: guide.left }
                : { top: guide.top - 1, left: guide.left, width: guide.width, right: 'auto' }
          }
        />
      )}
    </>
  )
}
