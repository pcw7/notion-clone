'use client'

/**
 * 이미지 크게 보기 (IZ-1 · F-01-15) — 편집기와 공개 화면이 함께 쓴다. 처음 열 때 받는다.
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 IZ-1]
 *
 * 열린 동안 키 · 붙여넣기는 **창(window)의 캡처 단계**에서 이 창이 먼저 받고 뒤로 넘기지 않는다 — 포커스가 무슨 까닭으로든 뒤의 편집기로
 * 돌아가도 `Backspace` · `Ctrl+Z` 가 문서를 바꾸지 않는다. 포커스를 돌려주는 것은 부르는 쪽(`onClose`)이 한다(연 자리를 그쪽이 안다).
 * 넘기는 목록은 열 때의 것이다. 움직임(전환 효과)은 두지 않는다.
 */

import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'

import { clampPan, clampScale, fitScale, zoomTo, type Point, type Size, type ZoomView } from '@/lib/ui/image-zoom'

export type ViewerImage = {
  readonly src: string
  readonly alt: string
  readonly caption: string
  /** 바깥 주소 — "원본 열기"(새 탭). 아니면 "내려받기". */
  readonly external: boolean
  /** 내려받기 주소 — 없으면 `src` 에 `download` 만. */
  readonly download?: string
}

const STEP = 1.25
const DRAG_THRESHOLD = 4
const BUTTON = 'flex h-9 min-w-9 items-center justify-center rounded-md px-2 text-sm text-white hover:bg-white/15 disabled:opacity-30'
const SIDE = `${BUTTON} absolute top-1/2 h-11 min-w-11 -translate-y-1/2 bg-black/60 text-xl`

export function ImageViewer({ images, start, onClose }: { images: readonly ViewerImage[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(start)
  const [natural, setNatural] = useState<Size>({ w: 0, h: 0 })
  const [box, setBox] = useState<Size>({ w: 0, h: 0 })
  /** null = 맞춤(칸 크기가 바뀌면 따라간다). */
  const [zoom, setZoom] = useState<ZoomView | null>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pointers = useRef(new Map<number, Point>())
  const moved = useRef(false)

  const image = images[index]!
  const fit = fitScale(natural, box)
  const fitted: ZoomView = { scale: fit, x: 0, y: 0 }
  const view = zoom === null ? fitted : clampPan({ ...zoom, scale: clampScale(zoom.scale, fit) }, natural, box)

  const change = (next: (current: ZoomView) => ZoomView) =>
    setZoom((current) => {
      const to = next(current ?? fitted)
      return to.scale <= fit ? null : to
    })
  const zoomBy = (factor: number, point: Point = { x: 0, y: 0 }) => change((v) => zoomTo(v, v.scale * factor, point, natural, box))
  const go = (step: number) => {
    const next = Math.min(images.length - 1, Math.max(0, index + step))
    if (next === index) return
    setIndex(next)
    setNatural({ w: 0, h: 0 })
    setZoom(null)
  }
  /** 화면의 점 → 보는 칸의 가운데에서 잰 점. */
  const fromCenter = (x: number, y: number): Point => {
    const r = stageRef.current!.getBoundingClientRect()
    return { x: x - r.left - r.width / 2, y: y - r.top - r.height / 2 }
  }

  // 창에 한 번만 거는 듣개가 지금의 값을 보게 한다
  const onKeyNow = (event: KeyboardEvent) => {
    const dialog = dialogRef.current
    if (dialog === null) return
    event.stopPropagation()
    if (event.key === 'Tab') {
      event.preventDefault()
      const items = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]'))
      const at = items.indexOf(document.activeElement as HTMLElement)
      const to = at < 0 ? (event.shiftKey ? items.length - 1 : 0) : (at + (event.shiftKey ? -1 : 1) + items.length) % items.length
      items[to]?.focus()
      return
    }
    const target = event.target as Node
    if (!dialog.contains(target)) {
      event.preventDefault()
      dialog.focus()
    }
    if (event.isComposing) return
    if (event.ctrlKey || event.metaKey) {
      // 브라우저의 되돌리기는 뒤의 편집 칸에 닿을 수 있다
      if (event.code === 'KeyZ' || event.code === 'KeyY') event.preventDefault()
      return
    }
    if (event.altKey) return
    const actions: Record<string, () => void> = {
      Escape: onClose,
      ArrowLeft: () => go(-1),
      ArrowRight: () => go(1),
      '+': () => zoomBy(STEP),
      '=': () => zoomBy(STEP),
      '-': () => zoomBy(1 / STEP),
      '0': () => setZoom(null),
    }
    const action = actions[event.key]
    if (action) {
      event.preventDefault()
      action()
      return
    }
    // 뒤의 화면이 구르지 않게 — 단추 · 링크의 Space 는 그대로 누르기다
    const onControl = target instanceof Element && target.closest('button, a') !== null
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key) || (event.key === ' ' && !onControl)) event.preventDefault()
  }
  const onWheelNow = (event: WheelEvent) => {
    event.preventDefault()
    // `Ctrl`+휠(터치패드의 벌리기도 이렇게 온다)은 확대 · 그냥 휠은 옮기기
    if (event.ctrlKey || event.metaKey) zoomBy(Math.exp(-event.deltaY * 0.002), fromCenter(event.clientX, event.clientY))
    else change((v) => clampPan({ ...v, x: v.x - event.deltaX, y: v.y - event.deltaY }, natural, box))
  }
  const handlers = useRef({ onKey: onKeyNow, onWheel: onWheelNow })
  useLayoutEffect(() => {
    handlers.current = { onKey: onKeyNow, onWheel: onWheelNow }
  })

  useEffect(() => {
    const dialog = dialogRef.current!
    dialog.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => handlers.current.onKey(event)
    const onWheel = (event: WheelEvent) => handlers.current.onWheel(event)
    const block = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const blocked = ['paste', 'cut', 'beforeinput'] as const
    window.addEventListener('keydown', onKey, true)
    for (const type of blocked) window.addEventListener(type, block, true)
    dialog.addEventListener('wheel', onWheel, { passive: false })
    const stage = stageRef.current!
    const observer = new ResizeObserver(() => setBox({ w: stage.clientWidth, h: stage.clientHeight }))
    observer.observe(stage)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      for (const type of blocked) window.removeEventListener(type, block, true)
      dialog.removeEventListener('wheel', onWheel)
      observer.disconnect()
    }
  }, [])

  const onPointerDown = (event: PointerEvent) => {
    event.stopPropagation()
    if (event.button !== 0 || (event.target as Element).closest('button, a, figcaption')) return
    if (event.isPrimary) pointers.current.clear()
    if (pointers.current.size === 0) moved.current = false
    else moved.current = true
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY })
  }
  const onPointerMove = (event: PointerEvent) => {
    const from = pointers.current.get(event.pointerId)
    if (from === undefined) return
    // 창 밖에서 놓은 마우스
    if (event.pointerType === 'mouse' && event.buttons === 0) {
      pointers.current.delete(event.pointerId)
      return
    }
    const to = { x: event.clientX, y: event.clientY }
    if (!moved.current) {
      if (Math.hypot(to.x - from.x, to.y - from.y) < DRAG_THRESHOLD) return
      moved.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    pointers.current.set(event.pointerId, to)
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1]
    if (other === undefined) {
      change((v) => clampPan({ ...v, x: v.x + to.x - from.x, y: v.y + to.y - from.y }, natural, box))
      return
    }
    // 두 손가락 — 벌린 만큼 키우고(가운데 점이 제자리) 가운데 점이 옮겨간 만큼 옮긴다
    const before = fromCenter((from.x + other.x) / 2, (from.y + other.y) / 2)
    const ratio = Math.hypot(to.x - other.x, to.y - other.y) / (Math.hypot(from.x - other.x, from.y - other.y) || 1)
    change((v) => {
      const z = zoomTo(v, v.scale * ratio, before, natural, box)
      return clampPan({ ...z, x: z.x + (to.x - from.x) / 2, y: z.y + (to.y - from.y) / 2 }, natural, box)
    })
  }
  const onPointerEnd = (event: PointerEvent) => void pointers.current.delete(event.pointerId)

  const onClick = (event: MouseEvent) => {
    event.stopPropagation()
    const target = event.target as Element
    if (moved.current) {
      moved.current = false
      return
    }
    if (target instanceof HTMLImageElement) {
      // 맞춤 ↔ 원본 크기(맞춤이 이미 원본이면 그대로)
      if (zoom !== null) setZoom(null)
      else {
        const point = fromCenter(event.clientX, event.clientY)
        change((v) => zoomTo(v, 1, point, natural, box))
      }
      return
    }
    if (!target.closest('button, a, figcaption')) onClose()
  }

  const measured = natural.w > 0

  // 편집기 · 창의 `transform` 안에서도 화면을 덮게 `body` 에 그린다
  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label={image.alt || '이미지'}
      tabIndex={-1}
      data-testid="image-viewer"
      className="fixed inset-0 z-[100] flex touch-none flex-col bg-black/90 text-white outline-none select-none"
      onClick={onClick}
      onDoubleClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => {
        event.stopPropagation()
        if (!(event.target as Element).closest('figcaption')) event.preventDefault()
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
    >
      <div className="flex items-center gap-1 px-2 py-2">
        <span className="px-2 text-sm tabular-nums" aria-live="polite" data-testid="image-viewer-count">
          {images.length > 1 ? `${index + 1} / ${images.length}` : ''}
        </span>
        <span className="flex-1" />
        <button type="button" className={BUTTON} aria-label="축소" disabled={zoom === null} onClick={() => zoomBy(1 / STEP)}>
          −
        </button>
        <button type="button" className={BUTTON} aria-label="확대" disabled={view.scale >= clampScale(Infinity, fit)} onClick={() => zoomBy(STEP)}>
          +
        </button>
        {image.external ? (
          <a className={BUTTON} href={image.src} target="_blank" rel="noopener noreferrer">
            원본 열기
          </a>
        ) : (
          <a className={BUTTON} href={image.download ?? image.src} download target="_blank" rel="noopener noreferrer">
            내려받기
          </a>
        )}
        <button type="button" className={BUTTON} aria-label="닫기" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={stageRef} className="absolute inset-2 flex items-center justify-center overflow-hidden" data-testid="image-viewer-stage">
          {/* eslint-disable-next-line @next/next/no-img-element -- 본문의 `<img>` 가 쓰는 주소 그대로다 */}
          <img
            key={index}
            src={image.src}
            alt={image.alt}
            referrerPolicy="no-referrer"
            draggable={false}
            data-testid="image-viewer-image"
            data-zoomed={zoom !== null || undefined}
            className={measured ? 'absolute top-1/2 left-1/2 max-w-none' : 'max-h-full max-w-full'}
            style={
              measured
                ? {
                    width: natural.w * view.scale,
                    height: natural.h * view.scale,
                    transform: `translate(calc(-50% + ${view.x}px), calc(-50% + ${view.y}px))`,
                    cursor: zoom !== null ? 'grab' : fit < 1 ? 'zoom-in' : 'default',
                  }
                : undefined
            }
            onLoad={(event) => setNatural({ w: event.currentTarget.naturalWidth, h: event.currentTarget.naturalHeight })}
          />
        </div>
        {images.length > 1 && (
          <>
            <button type="button" className={`${SIDE} left-2`} aria-label="이전 이미지" disabled={index === 0} onClick={() => go(-1)}>
              ‹
            </button>
            <button type="button" className={`${SIDE} right-2`} aria-label="다음 이미지" disabled={index === images.length - 1} onClick={() => go(1)}>
              ›
            </button>
          </>
        )}
      </div>
      {image.caption !== '' && (
        <figcaption className="max-h-24 overflow-auto px-4 py-3 text-center text-sm select-text" data-testid="image-viewer-caption">
          {image.caption}
        </figcaption>
      )}
    </div>,
    document.body,
  )
}
