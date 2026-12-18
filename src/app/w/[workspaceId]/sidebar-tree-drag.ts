/**
 * 사이드바 페이지 트리 끌어 놓기 — SD-2 (F-02-08)
 *
 * ⚠ **지연 로드 모듈이다.** 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있어(레이아웃) 번들 예산이 빠듯하다(`bundle-budget.ts`).
 * 그래서 포인터 추적 · 놓을 자리 판정 · 서버 호출은 여기에 두고, 사이드바는 줄을 누르거나 올릴 때 `import()` 로 받는다
 * (`sidebar.tsx` 의 `loadTreeDrag`). 이 파일을 사이드바에서 정적으로 import 하지 않는다 — 타입만(`import type`) 쓴다.
 *
 * 즐겨찾기 끌기(10n-57)와 같은 방식 — HTML5 DnD 가 아니라 포인터 이벤트다(문턱 · 끌기 뒤의 클릭 삼키기 · Esc 취소). 판정은 순수 함수
 * (`tree-drop.ts`)가 하고, 여기는 DOM 에서 줄의 자리를 읽어 넘기고 결과를 표시 상태로 돌려준다. 권한은 서버가 판정한다 —
 * 거절되면 서버의 오류 코드를 문구로 바꿔 사이드바의 알림 자리에 보인다.
 */

import { TAB_DRAG_THRESHOLD } from '@/lib/database/tab-drag'
import { buildDropSections, dropZone, edgeScrollDelta, isReorder, moveBodyForDrop, type DropNode, type DropZone, type MoveBody } from '@/lib/block/tree-drop'
import { moveFailureMessage, moveNeedsConfirm, type MovePreviewView } from './[pageId]/move-messages'

/** 확인을 기다리는 옮기기 — 볼 수 있는 사람이 바뀔 때(7c-13). `into` 는 "안" 으로 놓았을 때 그 대상(성공 뒤 펼친다). */
export type TreeMoveRequest = { readonly id: string; readonly body: MoveBody; readonly preview: MovePreviewView; readonly into: string | null; readonly env: TreeDragEnv }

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
  }
  /** 사이드바가 다른 일(만들기 · 복제)을 하는 중인가 — 그동안은 시작하지 않는다. */
  readonly busy: () => boolean
  readonly isExpanded: (id: string) => boolean
  readonly onState: (state: TreeDragState) => void
  /** 알림 자리 — 문구를 주면 오류로 보이고, null 이면 지운다. */
  readonly onError: (text: string | null) => void
  readonly onExpand: (id: string) => void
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
/** 가장자리 자동 스크롤(SD-3) — 스크롤 상자의 위 · 아래 이 px 안이면 굴리고, 가장자리에서 한 프레임에 이 px(가운데 쪽으로 갈수록 느리다). */
const EDGE_SCROLL_ZONE = 48
const EDGE_SCROLL_MAX = 18

async function postMove(env: TreeDragEnv, id: string, body: MoveBody): Promise<boolean> {
  if (inflight) return false
  inflight = true
  try {
    const res = await fetch(`/api/workspaces/${env.workspaceId}/pages/${id}/move`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      env.onError(moveFailureMessage(data.error))
      return false
    }
    env.onMoved()
    return true
  } catch {
    env.onError(moveFailureMessage(null))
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
  let preview: MovePreviewView
  try {
    const res = await fetch(`/api/workspaces/${env.workspaceId}/pages/${id}/move/preview`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json().catch(() => ({}))) as { error?: unknown; preview?: MovePreviewView }
    if (!res.ok || data.preview === undefined) {
      env.onError(moveFailureMessage(data.error))
      return
    }
    preview = data.preview
  } catch {
    env.onError(moveFailureMessage(null))
    return
  } finally {
    inflight = false
  }
  if (moveNeedsConfirm(preview)) env.onConfirm({ id, body, preview, into, env })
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
  let frame: number | undefined
  let lastX = start.x
  let lastY = start.y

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

  /** 가장자리 자동 스크롤(SD-3) — 끄는 동안 프레임마다 마지막 포인터 위치로 속도를 구해 사이드바 스크롤 상자를 굴린다. */
  const stopScroll = (): void => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  const scrollTick = (): void => {
    frame = undefined
    if (!active || cancelled) return
    const box = document.querySelector<HTMLElement>('[data-testid="sidebar-scroll"]')
    if (box !== null) {
      const rect = box.getBoundingClientRect()
      // 사이드바 위에서만 — 본문 쪽으로 나간 포인터는 굴리지 않는다
      const inside = lastX >= rect.left && lastX <= rect.right
      const delta = inside ? edgeScrollDelta(lastY, rect.top, rect.bottom, { zone: EDGE_SCROLL_ZONE, max: EDGE_SCROLL_MAX }) : 0
      if (delta !== 0) {
        const before = box.scrollTop
        box.scrollTop = before + delta
        // 굴리면 포인터 아래 줄이 바뀐다 — 포인터가 가만해도 놓을 자리를 다시 판정한다. 끝에 닿아 안 굴렸으면 다시 판정하지 않는다
        if (box.scrollTop !== before) update(lastX, lastY)
      }
    }
    frame = requestAnimationFrame(scrollTick)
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
      frame = requestAnimationFrame(scrollTick)
    }
    lastX = event.clientX
    lastY = event.clientY
    update(event.clientX, event.clientY)
  }
  /** 이 자리(포인터)에서 놓으면 어디인가 — 움직였을 때 · 굴린 뒤에 같이 쓴다. */
  function update(clientX: number, clientY: number): void {
    const row = rowAt(clientX, clientY)
    body = null
    zone = null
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
  const item = row.parentElement
  const sibling = direction < 0 ? item?.previousElementSibling : item?.nextElementSibling
  const targetId = sibling?.querySelector<HTMLElement>(':scope > [data-tree-id]')?.dataset.treeId
  if (targetId === undefined) return
  const body = moveBodyForDrop(buildDropSections(env.parts()), id, targetId, direction < 0 ? 'before' : 'after')
  if (body === null) return
  env.onError(null)
  void requestMove(env, id, body, null)
}
