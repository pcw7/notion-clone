'use client'

/**
 * 떠 있는 목차 — 본문 칸의 오른쪽 가장자리 (TOC-1 · F-01-16 · F-02-07)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 TOC-1]. 무엇을 싣는가는 목차 블록과 같다(`toc.ts` · `toc-plugin.ts`).
 *
 * 늦게 받는 조각이다(`body-popups-lazy.tsx`). 편집기는 "문서 · 멘션의 이름이 바뀌었다"만 `changedRef` 로 알린다 — 여기서 200ms 묶어 한 번 모으고,
 * 목록이 그대로면 다시 그리지 않는다. 자리(`.toc-rail`)는 페이지의 몸이 서버에서 세운다(끄기 · 좁은 화면 · 인쇄는 CSS 가 가린다).
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import type { EditorView } from '@tiptap/pm/view'

import { currentTocIndex, TOC_SPY_LINE_MAX_PX, type TocEntry } from '@/lib/block/toc'
import { OUTLINE_MIN_ENTRIES, outlineTabStop, outlineWindow } from '@/lib/block/toc-outline'
import { sameEntries, tocEntriesOfDoc, tocEntryText } from '@/lib/editor/toc-plugin'
import { createTocTargets, type TocViewDeps } from '@/lib/editor/toc-view'
import { nextMenuIndex } from '@/lib/ui/menu-nav'

/** 문서가 바뀐 뒤 헤딩을 다시 모으기까지 묶는 시간. */
const COLLECT_DELAY_MS = 200
/** 마우스가 나간 뒤 접기까지 — 스치면 깜빡이지 않게. */
const CLOSE_DELAY_MS = 150

/** 모은 줄과 그 이름 — 이름은 모을 때 함께 짓는다(멘션의 이름은 편집기가 안다). */
type Outline = { readonly entries: readonly TocEntry[]; readonly labels: readonly string[] }
const NO_OUTLINE: Outline = { entries: [], labels: [] }
const noSubscription = () => () => {}
const noSlot = () => null

type Props = {
  readonly pageId: string
  readonly viewRef: RefObject<EditorView | null>
  readonly depsRef: RefObject<TocViewDeps | null>
  readonly changedRef: RefObject<(() => void) | null>
}

export function FloatingOutline({ pageId, viewRef, depsRef, changedRef }: Props) {
  const slot = useSyncExternalStore(noSubscription, () => document.querySelector(`[data-outline-slot="${CSS.escape(pageId)}"]`), noSlot)
  const [{ entries, labels }, setOutline] = useState<Outline>(NO_OUTLINE)
  const [current, setCurrent] = useState(-1)
  const [open, setOpen] = useState(false)
  const [focused, setFocused] = useState<number | null>(null)
  const navRef = useRef<HTMLElement | null>(null)
  const cardRef = useRef<HTMLUListElement | null>(null)
  const hoverRef = useRef(false)
  const closeTimer = useRef(0)

  useEffect(() => {
    let timer = 0
    const collect = (): void => {
      timer = 0
      const view = viewRef.current
      if (!view || view.isDestroyed) return
      const next = tocEntriesOfDoc(view.state.doc)
      const names = next.map((entry) => tocEntryText(entry.title, (kind, id) => depsRef.current?.mentionLabel(kind, id)))
      // 이름은 문서 밖(이름 맵)에서도 바뀐다 — 줄이 같아도 이름이 다르면 글자만 간다(줄이 같으면 옛 배열을 지켜 스파이를 다시 걸지 않는다)
      setOutline((prev) => {
        const same = sameEntries(next, prev.entries)
        if (same && names.every((name, i) => name === prev.labels[i])) return prev
        return { entries: same ? prev.entries : next, labels: names }
      })
    }
    changedRef.current = () => {
      if (timer === 0) timer = window.setTimeout(collect, COLLECT_DELAY_MS)
    }
    changedRef.current()
    return () => {
      changedRef.current = null
      window.clearTimeout(timer)
    }
  }, [viewRef, depsRef, changedRef])

  const shown = entries.length >= OUTLINE_MIN_ENTRIES

  // 지금 위치 — 굴림 · 창 크기 바꿈을 한 프레임에 한 번(목차 블록의 스파이와 같은 판정)
  useEffect(() => {
    if (!shown) return
    const ids = entries.map((entry) => entry.id)
    let frame = 0
    let root: HTMLElement | null = null
    let targets: ReturnType<typeof createTocTargets> | null = null
    const spy = (): void => {
      frame = 0
      const view = viewRef.current
      // 가려진 동안(좁은 화면 · 껐다)은 재지 않는다
      if (!view || view.isDestroyed || navRef.current === null || navRef.current.getClientRects().length === 0) return
      // 편집기가 다시 붙었으면 옛 DOM 의 요소를 버린다
      if (root !== view.dom || targets === null) {
        root = view.dom
        targets = createTocTargets(view.dom)
      }
      setCurrent(currentTocIndex(targets.tops(ids), Math.min(TOC_SPY_LINE_MAX_PX, window.innerHeight * 0.3)))
    }
    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(spy)
    }
    document.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule, { passive: true })
    // 가려졌던 것이 다시 보이면(토글 · 탭) 굴림 없이도 센다 — 크기가 0 에서 바뀐다
    const observer = new ResizeObserver(schedule)
    if (navRef.current !== null) observer.observe(navRef.current)
    schedule()
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
      document.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
    }
  }, [entries, shown, viewRef, slot])

  const cancelClose = (): void => window.clearTimeout(closeTimer.current)
  const scheduleClose = (): void => {
    cancelClose()
    closeTimer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS)
  }
  const show = (): void => {
    cancelClose()
    setOpen(true)
  }
  useEffect(() => () => window.clearTimeout(closeTimer.current), [])

  // 터치로 연 것은 바깥을 누르면 접는다(마우스는 나가면 접힌다)
  useEffect(() => {
    if (!open) return
    const onDown = (event: Event): void => {
      if (event.target instanceof Node && !navRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open])

  // 마우스로 연 것은 포커스가 밖이라 아래 `onKeyDown` 에 닿지 않는다(FX-41) — 열린 동안 문서에서 듣는다. 카드만 닫고 편집기로 넘기지 않으며
  // 포커스는 두는 그대로다. 위에 뜬 것(메뉴 · 대화 상자)이 있거나 누가 이미 썼으면 그쪽이 먼저다. 다시 열리는 것은 나갔다 들어올 때다
  useEffect(() => {
    if (!open) return
    const onDocumentKey = (event: globalThis.KeyboardEvent): void => {
      const nav = navRef.current
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || nav === null) return
      // 안에서 누른 것은 `onKeyDown` 의 몫(편집기로 돌아간다)
      if (event.target instanceof Node && nav.contains(event.target)) return
      // 가려진 목차(좁은 화면 · 껐다)는 키를 가져가지 않는다
      if (nav.getClientRects().length === 0) return
      // `popover-surface` 는 "···" 같이 역할이 없는 떠 있는 층
      for (const layer of document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], .popover-surface')) {
        if (!layer.contains(nav) && !nav.contains(layer) && layer.getClientRects().length > 0 && getComputedStyle(layer).visibility !== 'hidden') return
      }
      event.preventDefault()
      event.stopPropagation()
      window.clearTimeout(closeTimer.current)
      setOpen(false)
    }
    document.addEventListener('keydown', onDocumentKey, true)
    return () => document.removeEventListener('keydown', onDocumentKey, true)
  }, [open])

  // 펼칠 때 지금 위치의 줄이 카드 안에 보이게 — 카드만 굴린다(`scrollIntoView` 는 창도 굴린다)
  useLayoutEffect(() => {
    const card = cardRef.current
    const link = card?.querySelector<HTMLElement>('a[aria-current]')
    if (!open || !card || !link) return
    card.scrollTop = link.offsetTop - (card.clientHeight - link.offsetHeight) / 2
  }, [open])

  // 로빙 포커스 — 옮긴 자리로
  useLayoutEffect(() => {
    if (focused === null) return
    cardRef.current?.querySelectorAll('a')[focused]?.focus()
  }, [focused])

  if (slot === null || !shown) return null

  const tabStop = outlineTabStop(focused, current, entries.length)
  const lines = outlineWindow(entries.length, current)
  const onPointerEnter = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') return
    hoverRef.current = true
    show()
  }
  const onPointerLeave = (event: PointerEvent): void => {
    if (event.pointerType === 'touch') return
    hoverRef.current = false
    if (!navRef.current?.contains(document.activeElement)) scheduleClose()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelClose()
      setOpen(false)
      setFocused(null)
      viewRef.current?.focus()
      // 읽기 전용이면 편집기가 포커스를 받지 않는다 — 접힌 카드 안에 남기지 않는다
      if (navRef.current?.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
      return
    }
    const at = Number((event.target as HTMLElement).dataset.index ?? -1)
    const next = nextMenuIndex(at, entries.length, event.key)
    if (next === null) return
    event.preventDefault()
    event.stopPropagation()
    setFocused(next)
  }

  return createPortal(
    <nav
      ref={navRef}
      aria-label="페이지 목차"
      className="toc-float"
      data-testid="floating-outline"
      data-open={open ? '' : undefined}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocus={show}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        setFocused(null)
        if (!hoverRef.current) scheduleClose()
      }}
      onKeyDown={onKeyDown}
    >
      {/* 접힌 모양 — 눈에만 보인다(읽는 것은 아래 링크). 터치로 누르면 펼친다 */}
      <div className="toc-float-lines" aria-hidden="true" onClick={show}>
        {entries.slice(lines.start, lines.end).map((entry, i) => (
          <span key={entry.id} data-depth={entry.depth} data-current={lines.start + i === current ? '' : undefined} />
        ))}
      </div>
      <ul ref={cardRef} className="toc-float-card">
        {entries.map((entry, index) => {
          const label = labels[index]
          return (
            <li key={entry.id}>
              <a
                href={`#${entry.id}`}
                title={label}
                data-index={index}
                data-depth={entry.depth}
                tabIndex={index === tabStop ? 0 : -1}
                aria-current={index === current ? 'location' : undefined}
                onFocus={() => setFocused(index)}
                // 마우스로 누를 때 포커스 · 캐럿을 옮기지 않는다(목차 블록과 같다)
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.preventDefault()
                  depsRef.current?.revealBlock(entry.id)
                }}
              >
                {label}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>,
    slot,
  )
}
