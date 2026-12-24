/**
 * 사이드바 너비 끌기 · 키보드의 몸 — 손잡이를 처음 누르거나 포커스할 때 받는다 (SW-1 · F-02-03)
 *
 * **React 를 다시 그리지 않는다** — 레이아웃의 틀(`[data-sidebar-root]`)의 CSS 변수 `--nc-sbw` 만 바꾸고(사이드바가 그것으로 선다), 놓을 때
 * 쿠키에 한 번 저장한다. 변수를 틀에 두는 것은 접었다 펴서 `<nav>` 가 다시 서도 남게 하려는 것이다.
 */

import {
  clampSidebarWidth,
  readSidebarWidth,
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  SIDEBAR_WIDTH_STEP,
  sidebarWidthCookie,
} from '@/lib/nav/sidebar-width'

const VAR = '--nc-sbw'
/** 본문에 남기는 최소 폭 — `sidebar.tsx` 의 `calc(100%-360px)` 와 같은 수. */
const MAIN_MIN = 360

function parts(handle: HTMLElement) {
  const root = handle.closest<HTMLElement>('[data-sidebar-root]')
  const nav = root?.querySelector<HTMLElement>(':scope > nav')
  if (!root || !nav) return null
  const raw = root.style.getPropertyValue(VAR)
  return { root, raw, stored: readSidebarWidth(raw.replace('px', '')), rendered: Math.round(nav.getBoundingClientRect().width) }
}

function apply(handle: HTMLElement, root: HTMLElement, px: number): void {
  root.style.setProperty(VAR, `${px}px`)
  handle.setAttribute('aria-valuenow', String(px))
}

function commit(handle: HTMLElement, root: HTMLElement, px: number): void {
  apply(handle, root, px)
  document.cookie = sidebarWidthCookie(px)
  // 창 크기만 듣는 자리(목차의 스크롤 표시 등)가 다시 재게 한다 — `ResizeObserver` 를 쓰는 자리는 이것 없이도 따라온다
  window.dispatchEvent(new Event('resize'))
}

export function startDrag(handle: HTMLElement, pointerId: number, startX: number, latestX: number, released: boolean): void {
  const at = parts(handle)
  if (at === null) return
  const { root, raw, stored, rendered } = at
  const max = clampSidebarWidth(Math.min(SIDEBAR_WIDTH_MAX, root.clientWidth - MAIN_MIN))
  let last = rendered
  /** 끌기 전의 값으로 — 화면이 좁아 줄어 있던 폭을 저장한 값에 덮어쓰지 않는다. */
  const restore = () => {
    if (raw) root.style.setProperty(VAR, raw)
    else root.style.removeProperty(VAR)
    handle.setAttribute('aria-valuenow', String(stored))
  }
  const move = (x: number) => {
    const next = Math.min(clampSidebarWidth(rendered + x - startX), max)
    if (next === last) return
    last = next
    if (next === rendered) restore()
    else apply(handle, root, next)
  }

  const listening = new AbortController()
  const finish = (cancelled: boolean) => {
    if (listening.signal.aborted) return
    listening.abort()
    delete handle.dataset.dragging
    if (cancelled || last === rendered) restore()
    else commit(handle, root, last)
  }

  handle.dataset.dragging = ''
  move(latestX)
  if (released) {
    finish(false)
    return
  }

  const { signal } = listening
  const own = (event: PointerEvent) => event.pointerId === pointerId
  window.addEventListener('pointermove', (e) => own(e) && move(e.clientX), { signal })
  window.addEventListener(
    'pointerup',
    (e) => {
      if (!own(e)) return
      move(e.clientX)
      finish(false)
    },
    { signal },
  )
  // 포인터를 놓치면 마지막 폭으로 끝낸다(그 사건의 좌표는 믿지 않는다)
  window.addEventListener('pointercancel', (e) => own(e) && finish(false), { signal })
  handle.addEventListener('lostpointercapture', (e) => own(e) && finish(false), { signal })
  window.addEventListener('blur', () => finish(false), { signal })
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      finish(true)
    },
    { signal, capture: true },
  )
}

/** ← → Home End Enter — 누를 때마다 저장한다. */
export function pressKey(handle: HTMLElement, key: string): void {
  const at = parts(handle)
  if (at === null) return
  const { root, stored, rendered } = at
  // 좁은 화면에서 줄어 있으면 ← 는 보이는 폭에서 줄인다. → 는 저장한 값에서 — 눌렀는데 저장한 폭이 줄면 안 된다.
  const next =
    key === 'ArrowLeft'
      ? Math.min(stored, rendered) - SIDEBAR_WIDTH_STEP
      : key === 'ArrowRight'
        ? stored + SIDEBAR_WIDTH_STEP
        : key === 'Home'
          ? SIDEBAR_WIDTH_MIN
          : key === 'End'
            ? SIDEBAR_WIDTH_MAX
            : SIDEBAR_WIDTH_DEFAULT
  commit(handle, root, clampSidebarWidth(next))
}
