/**
 * AI 끝점 하나를 부르고 SSE 를 읽는다(화면 쪽) — 묻기(`ask-client`) · 대화(`chat-client`) · 번역(`translate-client`)이 함께 쓴다.
 * 거부(HTTP) · 끊김 · JSON 이 아닌 사건의 처리가 같고, 사건의 뜻만 부르는 쪽이 정한다. 던지지 않는다.
 */

import { createSseParser } from './sse.ts'

export async function readAiStream<Outcome, Failure>(request: {
  readonly fetchImpl: (input: string, init: RequestInit) => Promise<Response>
  readonly url: string
  readonly json: unknown
  readonly signal: AbortSignal
  /** 거부의 JSON 몸을 읽는다. */
  readonly failureOf: (json: unknown) => Failure
  /** 사건 하나 — 끝이면 결과를 준다(`undefined` 는 계속 읽는다). */
  readonly onEvent: (event: string, data: Record<string, unknown>) => Outcome | undefined
}): Promise<Outcome | { readonly kind: 'aborted' } | { readonly kind: 'failed'; readonly failure: Failure | { readonly kind: 'network' } | { readonly kind: 'provider' } }> {
  const { fetchImpl, url, json, signal, failureOf, onEvent } = request
  const lost = () => (signal.aborted ? { kind: 'aborted' as const } : { kind: 'failed' as const, failure: { kind: 'network' as const } })
  let res: Response
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(json),
      signal,
    })
  } catch {
    return lost()
  }
  if (!res.ok || res.body === null) {
    const refused: unknown = await res.json().catch(() => null)
    return { kind: 'failed', failure: refused === null ? { kind: res.status >= 500 ? ('provider' as const) : ('network' as const) } : failureOf(refused) }
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const parser = createSseParser()
  try {
    for (;;) {
      const chunk = await reader.read()
      const events = chunk.done ? [...parser.push(decoder.decode()), ...parser.end()] : parser.push(decoder.decode(chunk.value, { stream: true }))
      for (const event of events) {
        let data: Record<string, unknown>
        try {
          data = JSON.parse(event.data) as Record<string, unknown>
        } catch {
          continue
        }
        const outcome = onEvent(event.event, data)
        if (outcome !== undefined) return outcome
      }
      if (chunk.done) return lost()
    }
  } catch {
    return lost()
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
