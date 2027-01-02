'use client'

/**
 * AI 답의 출처에 올려놓으면 뜨는 창 — 페이지의 제목과 그 구절 (SC-1 · F-10-06 · 정본 [보강 SC-1])
 *
 * 늦게 받는다(`chat-view.tsx`). 대상은 대화 틀 안의 `data-source-preview={번호}`(페이지의 인용 · 칩) — 답의 `data-message-id` 와 함께 읽는다.
 * 0.3초 두면 서고 떠나면 0.2초 뒤 접는다(시간 · 자리는 본문의 링크 창과 같다 — `hover-card.ts`). 키보드 포커스도 같다 · Esc 로 접는다 · 만지는
 * 화면에서는 서지 않는다 · 포커스를 빼앗지 않는다. 같은 출처는 한 번만 받는다 — 대화가 바뀌면 부르는 쪽이 `key` 로 버린다.
 */
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

import type { PageIcon } from '@/lib/block/page-icon'
import { isFileSource, type ChatMessageView } from '@/lib/ai/chat-shared'
import { HOVER_CLOSE_AFTER_MS, HOVER_OPEN_AFTER_MS, placeHoverCard, rectAt, type HoverAnchor } from '../hover-card'
import { PageIconView } from '../page-icon-view'

type Preview =
  | { readonly state: 'loading' | 'unviewable' | 'failed' }
  | { readonly state: 'ready'; readonly title: string; readonly icon: PageIcon | null; readonly excerpt: string | null; readonly gone: boolean }

type Card = { readonly messageId: string; readonly n: number; readonly at: HoverAnchor }

const ANCHOR = '[data-source-preview]'
const CARD_ID = 'ai-source-preview'

const anchorOf = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>(ANCHOR) : null)
const inCard = (target: EventTarget | null) => target instanceof Element && target.closest(`#${CARD_ID}`) !== null
const titleText = (title: string) => (title.trim() === '' || title === '(untitled)' ? '제목 없음' : title)

async function fetchPreview(workspaceId: string, messageId: string, n: number): Promise<Preview> {
  try {
    const res = await fetch(`/api/workspaces/${workspaceId}/ai/chat/messages/${messageId}/sources/${n}`)
    if (res.status === 404) return { state: 'unviewable' }
    if (!res.ok) return { state: 'failed' }
    const body = (await res.json()) as { title: string; icon: PageIcon | null; excerpt: string | null; gone: boolean }
    return { state: 'ready', title: body.title, icon: body.icon, excerpt: body.excerpt, gone: body.gone }
  } catch {
    return { state: 'failed' }
  }
}

export function SourcePreview({
  workspaceId,
  rootRef,
  messages,
}: {
  workspaceId: string
  /** 대화의 글이 담긴 틀 — 여기의 사건을 듣는다. */
  rootRef: RefObject<HTMLElement | null>
  messages: readonly ChatMessageView[]
}) {
  const [card, setCard] = useState<Card | null>(null)
  /** 받은 구절 — 그리기는 이것을 본다. 두 번 받지 않기는 `cacheRef`. */
  const [results, setResults] = useState<ReadonlyMap<string, Preview>>(new Map())
  const cacheRef = useRef(new Map<string, Preview>())
  const holdRef = useRef<(held: boolean) => void>(() => undefined)
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const root = rootRef.current
    if (root === null) return
    const cache = cacheRef.current
    let openTimer = 0
    let closeTimer = 0
    /** 서려는 대상 — 마우스로 온 것인지(굴리면 버린다). */
    let armed: { readonly byMouse: boolean } | null = null
    /** 마우스가 올라 있는 대상. */
    let over: HTMLElement | null = null
    /** 창이 서 있는 대상. */
    let shown: HTMLElement | null = null

    const cancelOpen = () => {
      window.clearTimeout(openTimer)
      armed = null
    }
    const cancelClose = () => window.clearTimeout(closeTimer)
    const close = () => {
      cancelOpen()
      cancelClose()
      shown?.removeAttribute('aria-describedby')
      shown = null
      setCard(null)
    }
    const leave = () => {
      cancelOpen()
      cancelClose()
      if (shown !== null) closeTimer = window.setTimeout(close, HOVER_CLOSE_AFTER_MS)
    }

    const open = (anchor: HTMLElement, point: { readonly x: number; readonly y: number } | null) => {
      armed = null
      const messageId = anchor.closest<HTMLElement>('[data-message-id]')?.dataset.messageId
      const n = Number(anchor.dataset.sourcePreview)
      if (!anchor.isConnected || messageId === undefined || messageId.startsWith('pending-') || !Number.isInteger(n)) return
      const rect = point === null ? anchor.getBoundingClientRect() : rectAt(anchor, point.x, point.y)
      cancelClose()
      shown?.removeAttribute('aria-describedby')
      shown = anchor
      anchor.setAttribute('aria-describedby', CARD_ID)
      setCard({ messageId, n, at: { top: rect.top, bottom: rect.bottom, left: rect.left } })
      const key = `${messageId}:${n}`
      const had = cache.get(key)
      if (had !== undefined && had.state !== 'failed') return
      const keep = (got: Preview) => {
        cache.set(key, got)
        setResults(new Map(cache))
      }
      keep({ state: 'loading' })
      void fetchPreview(workspaceId, messageId, n).then(keep)
    }

    const openLater = (anchor: HTMLElement, point: { readonly x: number; readonly y: number } | null) => {
      cancelOpen()
      if (anchor === shown) return cancelClose()
      leave()
      armed = { byMouse: point !== null }
      openTimer = window.setTimeout(() => open(anchor, point), HOVER_OPEN_AFTER_MS)
    }

    holdRef.current = (held) => (held ? (cancelOpen(), cancelClose()) : leave())

    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') return
      const anchor = anchorOf(event.target)
      if (anchor === over) return
      over = anchor
      if (anchor === null || event.buttons !== 0) return leave()
      openLater(anchor, { x: event.clientX, y: event.clientY })
    }
    const onLeave = (event: PointerEvent) => {
      if (over === null) return
      over = null
      // 대상에서 창으로 바로 건너갔다 — 창의 `onPointerEnter`(React 는 `pointerout` 때 부른다)가 이 사건보다 먼저라 여기서 접기를 걸면 남는다
      if (!inCard(event.relatedTarget)) leave()
    }
    const onFocus = (event: FocusEvent) => {
      const anchor = anchorOf(event.target)
      // 누르거나 만져서 간 포커스에는 서지 않는다
      if (anchor !== null && anchor.matches(':focus-visible')) openLater(anchor, null)
    }
    const onBlur = (event: FocusEvent) => {
      if (anchorOf(event.target) !== null && !inCard(event.relatedTarget)) leave()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      if (shown !== null) {
        // 이 Esc 는 창만 접는다
        event.preventDefault()
        event.stopPropagation()
      }
      close()
    }
    const onPress = (event: Event) => {
      if (!inCard(event.target)) close()
    }
    const onScroll = (event: Event) => {
      if (inCard(event.target)) return
      // 키보드 포커스는 대상을 화면 안으로 굴린다 — 서려던 것은 남기고, 서 있는 창과 마우스로 서려던 것만 접는다
      if (shown !== null || armed?.byMouse === true) close()
    }

    root.addEventListener('pointermove', onMove)
    root.addEventListener('pointerleave', onLeave)
    root.addEventListener('focusin', onFocus)
    root.addEventListener('focusout', onBlur)
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPress, true)
    window.addEventListener('scroll', onScroll, true)
    return () => {
      close()
      root.removeEventListener('pointermove', onMove)
      root.removeEventListener('pointerleave', onLeave)
      root.removeEventListener('focusin', onFocus)
      root.removeEventListener('focusout', onBlur)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPress, true)
      window.removeEventListener('scroll', onScroll, true)
    }
  }, [rootRef, workspaceId])

  useLayoutEffect(() => {
    if (card !== null && cardRef.current !== null) placeHoverCard(cardRef.current, card.at)
  })

  if (card === null) return null
  const source = messages.find((m) => m.id === card.messageId)?.sources.find((s) => s.n === card.n)
  if (source === undefined || isFileSource(source)) return null
  const preview = results.get(`${card.messageId}:${card.n}`) ?? { state: 'loading' as const }
  const title = preview.state === 'ready' ? preview.title : source.title

  return (
    <div
      ref={cardRef}
      id={CARD_ID}
      role="tooltip"
      data-testid="ai-source-preview"
      data-n={card.n}
      data-state={preview.state === 'ready' && preview.gone ? 'gone' : preview.state}
      onPointerEnter={() => holdRef.current(true)}
      onPointerLeave={() => holdRef.current(false)}
      style={{ left: card.at.left }}
      className="fixed z-30 flex w-[min(20rem,calc(100vw-16px))] flex-col gap-1 popover-surface p-2 text-xs"
    >
      <div className="flex h-4 min-w-0 items-center gap-1 font-medium">
        {preview.state === 'ready' && <PageIconView icon={preview.icon} />}
        <span data-testid="ai-source-preview-title" className="min-w-0 truncate">
          {preview.state === 'unviewable' ? '볼 수 없는 페이지' : titleText(title)}
        </span>
      </div>
      {/* 높이를 붙박는다 — 받기 전과 뒤에 창이 튀지 않는다 */}
      <div data-testid="ai-source-preview-text" className="h-24 overflow-y-auto whitespace-pre-wrap break-words text-neutral-600 dark:text-neutral-300">
        {preview.state === 'unviewable' && '이 출처를 지금은 볼 수 없습니다.'}
        {preview.state === 'failed' && <span className="text-danger">구절을 읽지 못했습니다.</span>}
        {preview.state === 'ready' && (preview.excerpt ?? (preview.gone ? '그 구절은 지워졌습니다.' : '이 출처에는 가리키는 구절이 없습니다.'))}
      </div>
    </div>
  )
}
