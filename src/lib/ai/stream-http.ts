/**
 * AI 응답을 흘려 보내는 라우트들(채팅 · 조사 · 이어 쓰기/묻기/고치기 · AI 블록 · 번역)의 공용 몸 (HC-13)
 *
 * 한도 초과 · 멈춤 · 부분 저장의 규칙(CLAUDE.md 절대 제약 2)이 라우트마다 갈라지지 않게 여기 한 벌만 둔다. 예약 · 마감 · 저장의 **차례**는
 * 부르는 쪽이 정한다(라우트마다 쓰는 것이 다르다).
 */

import { AiProviderError, type ChatStreamEvent } from './provider.ts'
import { aiFailureStatus, aiProviderFailureError, aiProviderFailureStatus } from './request.ts'
import type { TokenUsage } from './sse.ts'
import { finishAiResponse, type AiGateRefusal, type AiOutcome } from './usage.ts'

export const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
} as const

export const failureOf = (e: unknown): AiProviderError => (e instanceof AiProviderError ? e : new AiProviderError('network'))

/** 예약이 거부됐을 때의 JSON 응답 — 한도면 429 + `Retry-After`. */
export function gateRefusal(reserved: AiGateRefusal, clock: () => Date): Response {
  if (reserved.reason !== 'ai_limit_reached') return Response.json({ ok: false, error: reserved.reason }, { status: aiFailureStatus(reserved.reason) })
  const retryAfter = reserved.resetsAt === null ? null : Math.max(1, Math.ceil((Date.parse(reserved.resetsAt) - clock().getTime()) / 1000))
  return Response.json(
    { ok: false, error: 'ai_limit_reached', limit: reserved.limit, resetsAt: reserved.resetsAt },
    { status: 429, headers: retryAfter === null ? undefined : { 'retry-after': String(retryAfter) } },
  )
}

/** 공급자가 처음부터 거절했을 때의 JSON 응답 — 예약을 닫는 것은 부르는 쪽이 먼저 한다. `who` 는 기록에 붙는 꼬리. */
export function providerRefusal(failure: AiProviderError, who = ''): Response {
  if (failure.reason !== 'aborted') console.warn(`[ai] 공급자가 거절했다${who}: ${failure.reason}${failure.status === null ? '' : ` (${failure.status})`}`)
  const error = aiProviderFailureError(failure.reason)
  const retryAfter = failure.retryAfterSeconds
  return Response.json(
    error === 'ai_busy' ? { ok: false, error, retryAfter } : { ok: false, error, reason: failure.reason },
    { status: aiProviderFailureStatus(failure.reason), headers: retryAfter === null ? undefined : { 'retry-after': String(retryAfter) } },
  )
}

/** 멈추기 — 사람이 연결을 닫으면(요청의 신호) 공급자 연결도 닫는다(`stop`). `unlink` 는 끝난 뒤 귀를 뗀다. */
export function linkAbort(signal: AbortSignal): { readonly stop: AbortController; readonly unlink: () => void } {
  const stop = new AbortController()
  const onAbort = () => stop.abort()
  if (signal.aborted) stop.abort()
  else signal.addEventListener('abort', onAbort, { once: true })
  return { stop, unlink: () => signal.removeEventListener('abort', onAbort) }
}

/** 예약 하나를 한 번만 닫는다 — 두 번째부터는 아무것도 하지 않는다. `what` 은 기록의 이름. */
export function closeOnce(reservationId: string, clock: () => Date, unlink: () => void, what = '예약') {
  let finished = false
  return async (outcome: AiOutcome, usage: TokenUsage | null): Promise<void> => {
    if (finished) return
    finished = true
    unlink()
    try {
      await finishAiResponse(reservationId, outcome, usage, clock())
    } catch (e) {
      // 닫지 못한 예약은 `reserved` 로 남아 셈에 든다(닫힌 쪽으로 실패한다)
      console.error(`[ai] ${what} ${reservationId} 을 닫지 못했다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
}

export type WriteEvent = (event: string, data: unknown) => void

/** SSE 응답 — `run` 이 끝나면(던져도) 닫는다. 받는 쪽이 끊으면 `stop`. */
export function sseResponse(stop: AbortController, run: (write: WriteEvent) => Promise<void>): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true
      const write: WriteEvent = (event, data) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        } catch {
          open = false
        }
      }
      try {
        await run(write)
      } finally {
        open = false
        try {
          controller.close()
        } catch {
          // 이미 닫혔다(받는 쪽이 끊었다)
        }
      }
    },
    cancel() {
      stop.abort()
    },
  })
  return new Response(stream, { headers: SSE_HEADERS })
}

/** 지금까지 받은 답 — 도중에 멈추거나 실패해도 남아 부분을 저장할 수 있게 부르는 쪽이 들고 있는다. */
export type Answer = { text: string; truncated: boolean; usage: TokenUsage | null }

export const emptyAnswer = (): Answer => ({ text: '', truncated: false, usage: null })

/**
 * 공급자의 흐름을 `delta` 로 보내며 `answer` 에 쌓는다. 출력 상한(`cap` 글자)에 닿으면 남은 자리만 받고 끊는다(받은 데까지가 답이다 ·
 * `truncated`). 공급자의 실패는 그대로 던진다.
 */
export async function pumpAnswer(events: AsyncIterable<ChatStreamEvent>, cap: number, answer: Answer, write: WriteEvent): Promise<void> {
  for await (const event of events) {
    if (event.type === 'end') {
      answer.usage = event.usage
      if (event.finishReason === 'length') answer.truncated = true
      break
    }
    const room = cap - answer.text.length
    const text = event.text.length > room ? event.text.slice(0, room) : event.text
    if (text !== '') {
      write('delta', { text })
      answer.text += text
    }
    if (event.text.length > room) {
      answer.truncated = true
      break
    }
  }
}
