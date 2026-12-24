/**
 * 여백을 끌어 블록 고르기 — 누르기를 듣는 쪽 (MQ-1 · F-01-09 · 정본 [보강 MQ-1])
 *
 * 처음 화면에 싣는 것은 이 파일뿐이다. 사각형 · 재기 · 대신 하는 누르기(`marquee-drag.ts`)는 **마우스가 처음 움직일 때** 받는다 — 누를 때 받으면 느린
 * 회선에서 마지막 블록 아래를 누르고 바로 친 글자가 갈 데가 없다. 그래도 받는 중에 끌면 그동안의 움직임은 마지막 자리를 들고 있다가
 * 이어 그린다(놓은 뒤에 도착해도 고른다).
 *
 * 시작해도 되는 자리에서 `mousedown` 의 기본 동작을 막는다 — 글자 선택과 편집기(PM)의 누르기 처리가 서지 않는다. 그래서 **끌지 않고 누르기만 한
 * 것**은 여기서 원래의 일을 대신 한다: 편집기 안(마지막 블록 아래)은 그 자리에 캐럿 · 밖은 포커스를 내려놓고 고른 블록을 푼다.
 *
 * 터치 · 펜에서는 끌어 고르지 않는다 — 끌기는 스크롤이다. 본문 아래 빈 자리를 **누르는 것**(BE-1 — 이어 쓰기)만 `click` 으로 받는다.
 */

import type { EditorView } from '@tiptap/pm/view'

import { canStartMarquee } from '@/lib/editor/marquee-start'
import type { MarqueeDrag } from './marquee-drag'

/** 이만큼 움직여야 끌기다(블록 끌기와 같은 값). */
const THRESHOLD_PX = 4
/** 본문 둘레의 빈 자리로 치는 상자 — 페이지의 본문 칸 · 옆 보기 창 · 템플릿은 `main` 이 768px 로 좁아 그 바깥 칸(사이드바 옆 전부). */
function zoneOf(editor: HTMLElement): HTMLElement | null {
  const box = editor.closest<HTMLElement>('[data-wide-scope], main, [role="dialog"]')
  return box?.tagName === 'MAIN' ? box.parentElement : box
}

type Body = typeof import('./marquee-drag')
let loaded: Body | null = null
const load = () => import('./marquee-drag').then((body) => (loaded = body))

export function listenMarquee({
  frame,
  view: currentView,
  isCollapsed,
  onActive,
}: {
  frame: HTMLElement
  view: () => EditorView | null
  isCollapsed: (blockId: string) => boolean
  /** 끄는 중인가 — 끝나면 고른 수를 한 번 읽어 주게. */
  onActive: (active: boolean) => void
}): () => void {
  let pointerType = 'mouse'
  let abort: (() => void) | null = null

  const warm = (event: PointerEvent): void => {
    if (event.pointerType === 'mouse') void load().catch(() => undefined)
  }
  const onPointerDown = (event: PointerEvent): void => {
    pointerType = event.pointerType
    if (pointerType !== 'mouse') void load().catch(() => undefined)
  }
  /** 그 자리에서 시작해도 되면 편집기. */
  const editorFor = (target: EventTarget | null): EditorView | null => {
    const view = currentView()
    if (!view || !(target instanceof HTMLElement)) return null
    const zone = zoneOf(view.dom)
    const section = frame.parentElement
    return zone && section && canStartMarquee(target, zone, view.dom, section) ? view : null
  }
  const onClick = (event: MouseEvent): void => {
    if (pointerType === 'mouse') return
    const view = editorFor(event.target)
    if (!view) return
    const at = { x: event.clientX, y: event.clientY }
    // 받아 두었으면 그 자리에서 — 휴대폰의 자판은 누른 순간의 포커스에만 열린다
    if (loaded) loaded.clickTail(view, at)
    else void load().then((body) => body.clickTail(view, at), () => undefined)
  }

  const onMouseDown = (event: MouseEvent): void => {
    if (event.button !== 0 || pointerType !== 'mouse' || event.defaultPrevented) return
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const target = event.target as HTMLElement
    const view = editorFor(target)
    if (!view) return
    // 스크롤 막대를 누른 것
    const own = target.getBoundingClientRect()
    if (target.scrollHeight > target.clientHeight && event.clientX > own.left + target.clientLeft + target.clientWidth) return

    abort?.()
    event.preventDefault()
    const origin = frame.getBoundingClientRect()
    const start = { x: event.clientX - origin.left, y: event.clientY - origin.top }
    const down = { x: event.clientX, y: event.clientY }
    const inside = view.dom.contains(target)
    const add = event.shiftKey
    const code = load()
    let last = down
    let drag: MarqueeDrag | null = null
    let dragging = false
    let released = false
    let cancelled = false

    const detach = (): void => {
      window.removeEventListener('mousemove', onMove, true)
      window.removeEventListener('mouseup', onUp, true)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', finish)
      abort = null
    }
    const settle = (): void => {
      drag?.finish()
      onActive(false)
    }
    const finish = (): void => {
      detach()
      if (!dragging) return
      released = true
      if (drag) settle()
    }
    const onMove = (move: MouseEvent): void => {
      // 창 밖에서 놓았다
      if ((move.buttons & 1) === 0) return finish()
      last = { x: move.clientX, y: move.clientY }
      if (!dragging) {
        if (Math.hypot(last.x - down.x, last.y - down.y) < THRESHOLD_PX) return
        dragging = true
        onActive(true)
        void code.then(({ startMarqueeDrag }) => {
          if (cancelled || view.isDestroyed) return onActive(false)
          drag = startMarqueeDrag({ view, frame, start, add, isCollapsed })
          drag.move(last.x, last.y)
          if (released) settle()
        }, () => onActive(false))
      }
      drag?.move(last.x, last.y)
    }
    const onUp = (): void => {
      if (dragging) return finish()
      detach()
      // 받지 못했으면(오프라인) 캐럿 자리는 못 정해도 칠 수는 있게
      void code.then(({ clickThrough }) => clickThrough(view, inside, down, add), () => inside && view.editable && view.focus())
    }
    const onKey = (key: KeyboardEvent): void => {
      if (key.key !== 'Escape' || !dragging) return
      key.preventDefault()
      key.stopPropagation()
      cancelled = true
      detach()
      drag?.cancel()
      onActive(false)
    }
    window.addEventListener('mousemove', onMove, true)
    window.addEventListener('mouseup', onUp, true)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', finish)
    abort = () => {
      cancelled = true
      detach()
      drag?.cancel()
    }
  }

  window.addEventListener('pointermove', warm, { once: true })
  window.addEventListener('pointerdown', onPointerDown, true)
  window.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('click', onClick, true)
  return () => {
    abort?.()
    window.removeEventListener('pointermove', warm)
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('mousedown', onMouseDown, true)
    window.removeEventListener('click', onClick, true)
  }
}
