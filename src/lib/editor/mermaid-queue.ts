/**
 * Mermaid 워커의 차례와 시간 상한 (MM-1 · DOM 없음 — 워커는 만들어 주는 것을 받는다)
 *
 *   · 워커는 하나, 차례로 그린다. 같은 주인(블록의 그림 하나)의 새 요청은 앞 요청을 버린다(버린 것은 null)
 *   · 워커가 `start` 를 알린 뒤 `timeoutMs` 를 넘으면 워커를 끝내고 'too-big' — 다음 요청은 새 워커. `start` 전(라이브러리를 받는 중)은
 *     따로 긴 상한이다(느린 네트워크를 '너무 커서'로 말하지 않는다)
 *   · 같은 글 · 테마의 결과는 조금 들고 있는다 — 노드 뷰가 다시 만들어져도 그림이 깜빡이지 않는다. 'failed' 는 들지 않는다(다시 해 본다)
 */

import type { MermaidResult, MermaidTheme } from './mermaid-result.ts'

export type MermaidRequest = { readonly id: number; readonly text: string; readonly theme: MermaidTheme }
export type MermaidReply =
  | { readonly id: number; readonly type: 'start' }
  | { readonly id: number; readonly type: 'done'; readonly result: MermaidResult }

export type MermaidWorkerLike = {
  postMessage(message: MermaidRequest): void
  terminate(): void
  onmessage: ((event: { data: MermaidReply }) => void) | null
  onerror: ((event: unknown) => void) | null
}

export type MermaidQueue = {
  /** 그린다 — 그 사이 같은 주인이 새로 물었거나 `drop` 했으면 null. */
  render(owner: object, text: string, theme: MermaidTheme): Promise<MermaidResult | null>
  /** 들고 있는 결과(있으면 곧바로 그린다). */
  peek(text: string, theme: MermaidTheme): MermaidResult | undefined
  drop(owner: object): void
}

type Job = MermaidRequest & { readonly owner: object; readonly resolve: (result: MermaidResult | null) => void }

const CACHE_SIZE = 20
const FAILED: MermaidResult = { ok: false, failure: { kind: 'failed' } }
const TOO_BIG: MermaidResult = { ok: false, failure: { kind: 'too-big' } }

export function createMermaidQueue(options: {
  readonly createWorker: () => MermaidWorkerLike
  readonly timeoutMs?: number
  readonly loadTimeoutMs?: number
}): MermaidQueue {
  const { createWorker, timeoutMs = 5000, loadTimeoutMs = 30000 } = options
  const waiting: Job[] = []
  const cache = new Map<string, MermaidResult>()
  const keyOf = (text: string, theme: MermaidTheme): string => `${theme}\n${text}`
  let current: Job | null = null
  let worker: MermaidWorkerLike | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let nextId = 0

  const finish = (result: MermaidResult, restart: boolean): void => {
    const job = current
    if (job === null) return
    clearTimeout(timer)
    current = null
    if (restart) {
      worker?.terminate()
      worker = null
    }
    if (result.ok || result.failure.kind !== 'failed') {
      cache.set(keyOf(job.text, job.theme), result)
      if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string)
    }
    job.resolve(result)
    pump()
  }

  const spawn = (): MermaidWorkerLike => {
    const made = createWorker()
    made.onmessage = ({ data }) => {
      if (made !== worker || current === null || data.id !== current.id) return
      if (data.type === 'done') {
        finish(data.result, !data.result.ok && data.result.failure.kind === 'failed')
        return
      }
      clearTimeout(timer)
      timer = setTimeout(() => finish(TOO_BIG, true), timeoutMs)
    }
    made.onerror = () => {
      if (made === worker) finish(FAILED, true)
    }
    return made
  }

  const pump = (): void => {
    if (current !== null) return
    const job = waiting.shift()
    if (job === undefined) return
    current = job
    const hit = cache.get(keyOf(job.text, job.theme))
    if (hit !== undefined) {
      finish(hit, false)
      return
    }
    try {
      worker ??= spawn()
      timer = setTimeout(() => finish(FAILED, true), loadTimeoutMs)
      worker.postMessage({ id: job.id, text: job.text, theme: job.theme })
    } catch {
      finish(FAILED, true)
    }
  }

  const drop = (owner: object): void => {
    for (let i = waiting.length - 1; i >= 0; i -= 1) {
      if (waiting[i]?.owner === owner) waiting.splice(i, 1)[0]?.resolve(null)
    }
    // 그리는 중인 것은 끝까지 두고 답만 버린다 — 워커를 끝내면 라이브러리를 다시 받아 읽어야 한다
    if (current?.owner === owner) current.resolve(null)
  }

  return {
    render(owner, text, theme) {
      drop(owner)
      return new Promise((resolve) => {
        nextId += 1
        waiting.push({ id: nextId, owner, text, theme, resolve })
        pump()
      })
    },
    peek: (text, theme) => cache.get(keyOf(text, theme)),
    drop,
  }
}
