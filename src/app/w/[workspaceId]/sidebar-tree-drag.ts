/**
 * 사이드바 페이지 트리 끌어 놓기 — SD-2 (F-02-08)
 *
 * ⚠ **지연 로드 모듈이다.** 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있어(레이아웃) 번들 예산이 빠듯하다(`bundle-budget.ts`).
 * 그래서 포인터 추적 · 놓을 자리 판정 · 서버 호출은 여기에 두고, 사이드바는 줄을 누르거나 올릴 때 `import()` 로 받는다
 * (`use-tree-drag.ts` 의 `loadTreeDrag`). 이 파일을 사이드바에서 정적으로 import 하지 않는다 — 타입만(`import type`) 쓴다.
 *
 * 즐겨찾기 끌기(10n-57)와 같은 방식 — HTML5 DnD 가 아니라 포인터 이벤트다(문턱 · 끌기 뒤의 클릭 삼키기 · Esc 취소). 판정은 순수 함수
 * (`tree-drop.ts`)가 하고, 여기는 DOM 에서 줄의 자리를 읽어 넘기고 결과를 표시 상태로 돌려준다. 권한은 서버가 판정한다 —
 * 거절되면 서버의 오류 코드를 문구로 바꿔 사이드바의 알림 자리에 보인다.
 */

import { TAB_DRAG_THRESHOLD } from '@/lib/database/tab-drag'
import {
  buildDropSections,
  dropKindOf,
  dropZone,
  isReorder,
  isSortedRoot,
  moveBodyForDrop,
  type DropNode,
  type DropZone,
  type MoveBody,
  type SortedSections,
} from '@/lib/block/tree-drop'
import { createSpringOpen } from '@/lib/editor/spring-open'
import { SORTED_ORDER_NOTICE, type SectionKey } from '@/lib/nav/sidebar-sections'
import { startEdgeScroll } from './drag-autoscroll'
import { moveFailureMessage, moveNeedsConfirm, type MoveKind, type MovePreviewView } from './[pageId]/move-messages'

/**
 * 확인을 기다리는 옮기기 — 볼 수 있는 사람이 바뀔 때(7c-13). `into` 는 "안" 으로 놓았을 때 그 대상(성공 뒤 펼친다) · `kind` 는 문구가 부를
 * 이름(페이지 · 데이터베이스 — TI-2).
 */
export type TreeMoveRequest = {
  readonly id: string
  readonly kind: MoveKind
  readonly body: MoveBody
  readonly preview: MovePreviewView
  readonly into: string | null
  readonly env: TreeDragEnv
}

/** 사이드바가 그리는 표시 상태 — 끄는 줄 · 놓일 자리(없으면 null). */
export type TreeDragState = { readonly dragging: string | null; readonly drop: { readonly id: string; readonly zone: DropZone } | null }

export const TREE_DRAG_IDLE: TreeDragState = { dragging: null, drop: null }

/** 사이드바가 건네는 것 — 늘 **지금** 값을 돌려주는 getter 들(끄는 동안 트리가 새로 와도 낡은 값을 쓰지 않는다). */
export type TreeDragEnv = {
  readonly workspaceId: string
  readonly parts: () => {
    readonly tree: readonly DropNode[]
    readonly privatePages: readonly DropNode[]
    readonly teamspaces: readonly { readonly id: string; readonly pages: readonly DropNode[] }[]
    /** 마지막 수정순인 구역(SS-2) — 그 최상위 줄 사이에는 놓지 못한다. */
    readonly sorted: SortedSections
  }
  /** 사이드바가 다른 일(만들기 · 복제)을 하는 중인가 — 그동안은 시작하지 않는다. */
  readonly busy: () => boolean
  readonly isExpanded: (id: string) => boolean
  readonly onState: (state: TreeDragState) => void
  /** 알림 자리 — 문구를 주면 오류로 보이고, null 이면 지운다. */
  readonly onError: (text: string | null) => void
  readonly onExpand: (id: string) => void
  /** 구역을 접고 편다(SS-1) — 접힌 구역의 머리에 머물면 펴고, 놓지 않고 끝나면 다시 접는다. */
  readonly onSection: (key: SectionKey, collapsed: boolean) => void
  /** 볼 수 있는 사람이 바뀌는 옮기기 — 사이드바가 확인을 세운다(`sidebar-move-confirm.tsx`). */
  readonly onConfirm: (request: TreeMoveRequest) => void
  /** 옮긴 뒤 트리를 새로 받는다(`router.refresh()`). */
  readonly onMoved: () => void
  /** 끌기를 마친 놓기 뒤의 클릭은 페이지를 열지 않는다 — 링크의 onClick 이 읽는다. */
  readonly swallowClick: { current: boolean }
}

/** 이 줄에 닿는 호출 중 — 한 번에 하나(차례가 엇갈리지 않게). */
let inflight = false

const HOVER_EXPAND_MS = 700

/** 옮기는 것의 종류 — 지금 트리에서 읽는다(거절 · 확인의 문구). */
const kindOf = (env: TreeDragEnv, id: string): MoveKind => dropKindOf(buildDropSections(env.parts()), id)

async function postMove(env: TreeDragEnv, id: string, body: MoveBody): Promise<boolean> {
  if (inflight) return false
  inflight = true
  const kind = kindOf(env, id)
  try {
    const res = await fetch(`/api/workspaces/${env.workspaceId}/pages/${id}/move`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      env.onError(moveFailureMessage(data.error, kind))
      return false
    }
    env.onMoved()
    return true
  } catch {
    env.onError(moveFailureMessage(null, kind))
    return false
  } finally {
    inflight = false
  }
}

/** 옮기고(성공이면 "안" 의 대상을 펼친다) — 확인 뒤 · 확인이 필요 없을 때 같이 쓴다. */
export async function commitMove(env: TreeDragEnv, id: string, body: MoveBody, into: string | null): Promise<boolean> {
  const ok = await postMove(env, id, body)
  if (ok && into !== null) env.onExpand(into)
  return ok
}

/**
 * 놓은 자리를 서버에 — 같은 부모 안의 순서 바꾸기면 바로, 아니면 먼저 미리보기(`move/preview` — `position` 은 무시한다)를 받아 볼 수 있는
 * 사람이 바뀔 때만 확인을 세운다(옮기기 고르개와 같은 규칙 · 7c-13). 미리보기가 실패하면 문구만 보인다.
 */
async function requestMove(env: TreeDragEnv, id: string, body: MoveBody, into: string | null): Promise<void> {
  if (isReorder(buildDropSections(env.parts()), id, body)) {
    await commitMove(env, id, body, into)
    return
  }
  if (inflight) return
  inflight = true
  const kind = kindOf(env, id)
  let preview: MovePreviewView
  try {
    const res = await fetch(`/api/workspaces/${env.workspaceId}/pages/${id}/move/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: unknown; preview?: MovePreviewView }
    if (!res.ok || data.preview === undefined) {
      env.onError(moveFailureMessage(data.error, kind))
      return
    }
    preview = data.preview
  } catch {
    env.onError(moveFailureMessage(null, kind))
    return
  } finally {
    inflight = false
  }
  if (moveNeedsConfirm(preview)) env.onConfirm({ id, kind, body, preview, into, env })
  else await commitMove(env, id, body, into)
}

function rowAt(x: number, y: number): HTMLElement | null {
  return document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-tree-id]') ?? null
}

/**
 * 줄을 누른 자리에서 끌기를 지켜본다 — 문턱을 넘으면 시작하고, 놓으면 옮긴다. 줄이 "공유됨" 이면(`data-tree-id` 가 없다) 아무것도 안 한다.
 * 로드가 끝나기 전에 이미 손을 뗐으면(`buttons` 가 0) 첫 움직임에서 그만둔다.
 */
export function startTreeDrag(env: TreeDragEnv, start: { readonly x: number; readonly y: number }, id: string): void {
  if (inflight || env.busy()) return
  let active = false
  let cancelled = false
  let state = TREE_DRAG_IDLE
  let body: MoveBody | null = null
  let zone: DropZone | null = null
  let hoverTimer: ReturnType<typeof setTimeout> | undefined
  let stopLoop: (() => void) | undefined
  let lastX = start.x
  let lastY = start.y
  // 접힌 구역의 머리에 600ms 머물면 편다(SS-1) — 토글과 같은 셈(`spring-open.ts`)
  const spring = createSpringOpen({
    expand: (key) => env.onSection(key as SectionKey, false),
    collapse: (key) => env.onSection(key as SectionKey, true),
    onOpened: () => undefined,
  })
  /** 놓을 자리가 선 구역 — 놓으면 그 구역만 펴 둔다. */
  let dropSection: string | null = null

  const emit = (next: TreeDragState): void => {
    if (next.dragging === state.dragging && next.drop?.id === state.drop?.id && next.drop?.zone === state.drop?.zone) return
    state = next
    env.onState(next)
  }
  const clearHover = (): void => {
    if (hoverTimer !== undefined) clearTimeout(hoverTimer)
    hoverTimer = undefined
  }
  const finish = (): void => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('keydown', onKey, true)
    clearHover()
    stopScroll()
    spring.cancel() // 놓기가 `drop` 을 먼저 불렀으면 할 일이 없다
    if (active) document.body.style.userSelect = ''
    emit(TREE_DRAG_IDLE)
  }
  // 놓기 직후의 클릭만 막는다 — 다른 줄 위에서 놓으면 클릭이 공통 조상에 떨어진다(즐겨찾기와 같다)
  const swallow = (): void => {
    env.swallowClick.current = true
    setTimeout(() => {
      env.swallowClick.current = false
    }, 0)
  }

  /**
   * 가장자리 자동 스크롤(SD-3) — 공용 프레임 루프(`drag-autoscroll.ts` · AS-1)에 사이드바 스크롤 상자를 맡긴다. 사이드바 위에서만 굴리고(본문 쪽으로
   * 나간 포인터는 굴리지 않는다) · 굴리면 포인터 아래 줄이 바뀌니 포인터가 가만해도 놓을 자리를 다시 판정한다(끝에 닿아 안 굴렸으면 하지 않는다).
   */
  const stopScroll = (): void => {
    stopLoop?.()
    stopLoop = undefined
  }
  const startScroll = (): void => {
    stopLoop = startEdgeScroll({
      targets: () => {
        const box = document.querySelector<HTMLElement>('[data-testid="sidebar-scroll"]')
        return box === null ? [] : [{ element: box, axis: 'y' }]
      },
      point: () => ({ x: lastX, y: lastY }),
      scrolled: () => {
        if (active && !cancelled) update(lastX, lastY)
      },
    })
  }

  function onMove(event: PointerEvent): void {
    if ((event.buttons & 1) === 0) return finish()
    if (cancelled) return
    if (!active) {
      if (Math.hypot(event.clientX - start.x, event.clientY - start.y) <= TAB_DRAG_THRESHOLD) return
      active = true
      env.onError(null)
      document.body.style.userSelect = 'none'
      document.getSelection()?.removeAllRanges()
      startScroll()
    }
    lastX = event.clientX
    lastY = event.clientY
    update(event.clientX, event.clientY)
  }
  /** 이 자리(포인터)에서 놓으면 어디인가 — 움직였을 때 · 굴린 뒤에 같이 쓴다. */
  function update(clientX: number, clientY: number): void {
    const row = rowAt(clientX, clientY)
    spring.hover(document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-section-spring]')?.dataset.sectionSpring ?? null)
    body = null
    zone = null
    dropSection = null
    let drop: TreeDragState['drop'] = null
    if (row !== null) {
      const targetId = row.dataset.treeId ?? ''
      const rect = row.getBoundingClientRect()
      const at = dropZone(clientY - rect.top, rect.height, row.dataset.treeKind === 'database' ? 'database' : 'page')
      const next = moveBodyForDrop(buildDropSections(env.parts()), id, targetId, at)
      if (next !== null) {
        body = next
        zone = at
        drop = { id: targetId, zone: at }
        dropSection = row.closest<HTMLElement>('[data-section-key]')?.dataset.sectionKey ?? null
      }
      // 접힌 페이지의 가운데에 머물면 펼친다 — 그 안의 자리를 보여 주려는 것
      const hovering = at === 'inside' && next !== null && row.dataset.treeHasChildren === 'true' && !env.isExpanded(targetId)
      if (!hovering) clearHover()
      else if (hoverTimer === undefined || state.drop?.id !== targetId) {
        clearHover()
        hoverTimer = setTimeout(() => env.onExpand(targetId), HOVER_EXPAND_MS)
      }
    } else {
      clearHover()
    }
    emit({ dragging: id, drop })
  }
  function onUp(): void {
    const move = active && !cancelled ? body : null
    const into = zone === 'inside' ? state.drop?.id : undefined
    const wasActive = active
    // 놓았으면 놓은 구역만 펴 둔다 — 놓을 자리가 없었으면 `finish` 가 끌기가 편 구역을 모두 되접는다(SS-1)
    if (move !== null) spring.drop(new Set(dropSection === null ? [] : [dropSection]))
    finish()
    if (!wasActive) return
    swallow()
    if (move === null) return
    void requestMove(env, id, move, into ?? null)
  }
  function onCancel(): void {
    const wasActive = active
    finish()
    if (wasActive) swallow()
  }
  function onKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !active) return
    event.preventDefault()
    // 취소 — 표시는 지우되 손을 뗄 때까지 지켜본다(그 놓기의 클릭을 삼켜야 한다)
    cancelled = true
    body = null
    zone = null
    clearHover()
    stopScroll()
    spring.cancel()
    emit(TREE_DRAG_IDLE)
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('keydown', onKey, true)
}

/**
 * Alt+↑ / Alt+↓ — 보이는 형제 안에서 한 칸. 위는 이전 형제의 앞 · 아래는 다음 형제의 뒤. 맨 위 · 맨 아래면 아무것도 안 한다.
 * 부모를 바꾸는 것은 페이지의 옮기기 고르개가 한다. 초점은 따로 돌려주지 않는다 — 줄이 DOM 에서 옮겨지며 잠깐 빠져도 React 가 커밋 뒤에
 * 원래 초점으로 돌려준다(즐겨찾기와 같다 · e2e 가 본다).
 */
export function moveByKey(env: TreeDragEnv, id: string, row: HTMLElement, direction: -1 | 1): void {
  if (inflight || env.busy()) return
  // 마지막 수정순 구역의 맨 위 줄(SS-2) — 까닭을 말한다
  if (isSortedRoot(buildDropSections(env.parts()), id)) {
    env.onError(SORTED_ORDER_NOTICE)
    return
  }
  const item = row.parentElement
  const sibling = direction < 0 ? item?.previousElementSibling : item?.nextElementSibling
  const targetId = sibling?.querySelector<HTMLElement>(':scope > [data-tree-id]')?.dataset.treeId
  if (targetId === undefined) return
  const body = moveBodyForDrop(buildDropSections(env.parts()), id, targetId, direction < 0 ? 'before' : 'after')
  if (body === null) return
  env.onError(null)
  void requestMove(env, id, body, null)
}
