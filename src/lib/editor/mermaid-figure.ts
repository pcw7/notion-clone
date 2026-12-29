/**
 * Mermaid 도표 그림 — 편집기의 코드 블록 · 공개 화면이 함께 쓴다 (MM-1 · 정본 §3.4 [보강 MM-1])
 *
 * ⚠ 브라우저에서만, 늘 늦게 받는다(`import()`) — 처음 받는 JS 에 들지 않게.
 *
 *   div.mermaid-figure[data-state=empty|waiting|drawn|error][data-image]
 *     img.mermaid-image      ← SVG 는 data 주소로만 — 그림 안의 스크립트 · 바깥 주소는 듣지 않고, 주소를 새 탭에 열어도 앱 출처가 아니다
 *     p.mermaid-note         ← 빈 글 안내 · 오류 한 줄(영어 전문은 title)
 *
 *   · 화면에 들어온 것만 그린다 · 글이 바뀌면 400ms 멈춘 뒤 · 그리는 동안 앞 그림을 그대로 둔다 · 틀리면 앞 그림을 흐리게
 *   · 테마(`<html data-theme>` · system 이면 OS)가 바뀌면 다시 그린다
 */

import { createMermaidQueue, type MermaidQueue, type MermaidWorkerLike } from './mermaid-queue.ts'
import { failureMessage, type MermaidResult, type MermaidTheme } from './mermaid-result.ts'

const TYPING_MS = 400

let queue: MermaidQueue | null = null
const sharedQueue = (): MermaidQueue =>
  (queue ??= createMermaidQueue({
    createWorker: () => new Worker(new URL('./mermaid-worker.ts', import.meta.url)) as unknown as MermaidWorkerLike,
  }))

/** `globals.css` 의 `dark` 변형과 같은 판정. */
function currentTheme(): MermaidTheme {
  const theme = document.documentElement.dataset.theme
  const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  return dark ? 'dark' : 'default'
}

const themeListeners = new Set<() => void>()
let stopWatching: (() => void) | null = null

function onThemeChange(listener: () => void): () => void {
  themeListeners.add(listener)
  if (stopWatching === null) {
    const notify = (): void => themeListeners.forEach((each) => each())
    const attributes = new MutationObserver(notify)
    attributes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', notify)
    stopWatching = () => {
      attributes.disconnect()
      media.removeEventListener('change', notify)
    }
  }
  return () => {
    themeListeners.delete(listener)
    if (themeListeners.size === 0) {
      stopWatching?.()
      stopWatching = null
    }
  }
}

export type MermaidFigure = {
  readonly element: HTMLElement
  update(text: string): void
  destroy(): void
}

export function createMermaidFigure(): MermaidFigure {
  const element = document.createElement('div')
  element.className = 'mermaid-figure'
  element.dataset.testid = 'mermaid-figure'
  const image = document.createElement('img')
  image.className = 'mermaid-image'
  image.dataset.testid = 'mermaid-image'
  image.alt = 'Mermaid 도표'
  image.draggable = false
  image.hidden = true
  const note = document.createElement('p')
  note.className = 'mermaid-note'
  note.dataset.testid = 'mermaid-note'
  note.setAttribute('role', 'status')
  element.append(image, note)

  let text: string | null = null
  let visible = false
  /** 지금 글 · 테마를 아직 그리지 않았다. */
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let drawnTheme: MermaidTheme | null = null
  let gone = false

  const say = (message: string, detail = ''): void => {
    if (note.textContent !== message) note.textContent = message
    note.title = detail
  }

  const show = (result: MermaidResult, theme: MermaidTheme): void => {
    drawnTheme = theme
    if (result.ok) {
      image.width = Math.ceil(result.width)
      image.height = Math.ceil(result.height)
      const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(result.svg)}`
      if (image.src !== url) image.src = url
      image.hidden = false
      element.dataset.image = ''
      element.dataset.state = 'drawn'
      say('')
      return
    }
    element.dataset.state = 'error'
    say(failureMessage(result.failure), result.failure.kind === 'syntax' ? result.failure.detail : '')
  }

  const draw = (): void => {
    clearTimeout(timer)
    timer = undefined
    if (gone || !visible || !dirty || text === null) return
    dirty = false
    const theme = currentTheme()
    void sharedQueue()
      .render(element, text, theme)
      .then((result) => {
        if (result === null || gone) return
        show(result, theme)
        // 그리는 사이에 테마가 바뀌었다 — 알림은 그려 둔 그림의 테마와 견주므로 그때는 지나갔다(FX-33)
        if (theme !== currentTheme()) request(0)
      })
  }

  const request = (delay: number): void => {
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(draw, delay)
  }

  const intersection = new IntersectionObserver(
    (entries) => {
      visible = entries.at(-1)?.isIntersecting === true
      // 타자를 기다리는 중이면 그 시계가 그린다
      if (visible && timer === undefined) draw()
    },
    { rootMargin: '200px' },
  )
  intersection.observe(element)
  const unwatch = onThemeChange(() => {
    if (drawnTheme !== null && drawnTheme !== currentTheme()) request(0)
  })

  return {
    element,
    update(next) {
      if (next === text) return
      const first = text === null
      text = next
      if (next.trim() === '') {
        clearTimeout(timer)
        timer = undefined
        dirty = false
        drawnTheme = null
        queue?.drop(element)
        image.hidden = true
        image.removeAttribute('src')
        delete element.dataset.image
        element.dataset.state = 'empty'
        say('Mermaid 코드를 적으면 도표가 보입니다')
        return
      }
      if (element.dataset.state !== 'drawn' && element.dataset.state !== 'error') {
        element.dataset.state = 'waiting'
        say('')
      }
      const theme = currentTheme()
      const cached = first ? queue?.peek(next, theme) : undefined
      if (cached !== undefined) show(cached, theme)
      else request(first ? 0 : TYPING_MS)
    },
    destroy() {
      gone = true
      clearTimeout(timer)
      queue?.drop(element)
      intersection.disconnect()
      unwatch()
      element.remove()
    },
  }
}
