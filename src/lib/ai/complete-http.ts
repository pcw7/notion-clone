/**
 * AI 응답 하나 — 게이트 → 공급자 → SSE 응답 (AI-1 · F-10-09 · F-10-12 · CLAUDE.md 절대 제약 2)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ① ② ④
 *
 * `POST /api/workspaces/{id}/ai/complete` 의 몸이다 — 라우트는 세션만 풀고 이것을 부른다(시험이 같은 길을 Next 없이 부른다).
 *
 * 거부는 JSON 이다(`{ ok: false, error }`): 공급자 없음 503 `ai_unavailable` · 꺼짐 403 `ai_disabled` · 게스트 403 `forbidden` · 볼 수 없는
 * 페이지 404 `not_found` · 한도 429 `ai_limit_reached` + `limit`(daily · window · month · trial) · `resetsAt`(ISO · 체험이면 null ·
 * `Retry-After` 도) · 모양 400 `invalid_input` · `input_too_long`. 공급자가 처음부터 거절하면 — 429(무료 등급의 요청 수 · 분당 토큰)는
 * 503 `ai_busy` + `retryAfter`(초 · 공급자가 말했으면 · `Retry-After` 도 — 화면: "AI 서비스가 잠시 바쁩니다 — N초 뒤 다시"), 그 밖은 502
 * `ai_provider_failed` + `reason`. 둘 다 예약은 `failed`(셈에서 빠진다 · 하루 카운터도 돌려준다 — 받은 답이 없다).
 *
 * 통과하면 **SSE**(`text/event-stream`) — 편집기는 `fetch` 의 본문을 `sse.ts` 의 같은 읽기로 읽는다(POST 라 EventSource 를 쓰지 않는다):
 *
 *   event: delta   data: {"text":"…"}                         글 조각(차례대로 이어 붙인다)
 *   event: done    data: {"status":"completed","truncated":bool,"usage":{"inputTokens","outputTokens"}|null,"remaining":n|null,"quota":{…}}
 *   event: error   data: {"error":"ai_provider_failed","reason":"rate_limited|provider_error|timeout|network"}   도중의 실패(셈에서 빠진다)
 *
 * 묻기(`ask` · AI-2)는 게이트를 지난 뒤 그 페이지의 원문을 읽어 서버가 프롬프트를 짓는다(`ask-context.ts` · `ask-prompt.ts`) — 읽을 수 없는
 * 페이지면 404 `not_found`(예약은 `failed`). 붙인 페이지(`mentions` · AQ-1)도 같은 읽기(`readAskPage`)로 읽는데, 볼 수 없거나 사라진 것은 404 가
 * 아니라 **빼고** 답한다 — 그 수만 `done` 의 `skippedPages` 로 알린다(0 이면 싣지 않는다 · id · 제목은 싣지 않는다). 읽었지만 글자 자리가 없어
 * 싣지 못한 것은 `droppedPages` 로 같은 꼴.
 *
 * 고치기(`edit` · AI-3)는 요청을 읽을 때 프리셋의 고정 틀로 메시지를 다 짓는다(`edit-prompt.ts` — 고른 글은 편집기의 것). 게이트가 그 페이지를
 * 고칠 수 있는지 본다 — 보기 · 코멘트 · 제안만 · 잠긴 페이지는 403 `cannot_edit`(예약하지 않는다 · 세지 않는다). 이어 쓰기(KW-1)도 같은 길이고
 * 게이트 뒤에 페이지 제목만 읽어 더한다.
 *
 * 출력 상한(`AI_MAX_OUTPUT_TOKENS` — 공급자의 `max_tokens` · 글자 안전망 `maxOutputChars`)에 닿으면 스트림을 끊고 받은 데까지를 남긴다
 * (`truncated: true` · `completed`). 사람이 멈추면(연결을 닫는다 — `request.signal` · 스트림 취소) 공급자 연결도 닫고 `stopped`(셈에 든다).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { attachedPagesExtra } from './ask-attached.ts'
import { readAskPage, readPageTitle } from './ask-context.ts'
import { buildAskMessages, type AskPage } from './ask-prompt.ts'
import { buildEditMessages } from './edit-prompt.ts'
import { maxOutputChars, readAiConfig, type AiConfig } from './config.ts'
import { openChatStream, type ChatStreamEvent } from './provider.ts'
import { aiFailureStatus, aiProviderFailureError, parseAiCompleteBody } from './request.ts'
import { closeOnce, emptyAnswer, failureOf, gateRefusal, linkAbort, providerRefusal, pumpAnswer, sseResponse } from './stream-http.ts'
import { aiQuotaViewFor, reserveAiResponse } from './usage.ts'

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export type AiCompleteOptions = {
  /** 공급자 설정 — 주지 않으면 환경에서 읽는다(시험은 가짜 공급자를 준다). null 이면 `ai_unavailable`. */
  readonly config?: AiConfig | null
  /** 지금 — 시험이 창 · 달 · 날의 경계를 정한다. */
  readonly now?: () => Date
  readonly fetchImpl?: FetchLike
}

export async function aiCompleteResponse(
  ctx: SessionContext,
  body: unknown,
  signal: AbortSignal,
  options: AiCompleteOptions = {},
): Promise<Response> {
  const config = options.config === undefined ? readAiConfig() : options.config
  const clock = options.now ?? (() => new Date())
  if (config === null) return Response.json({ ok: false, error: 'ai_unavailable' }, { status: aiFailureStatus('ai_unavailable') })

  const parsed = parseAiCompleteBody(body, config.maxInputChars)
  if (!parsed.ok) return Response.json({ ok: false, error: parsed.error }, { status: aiFailureStatus(parsed.error) })

  const reserved = await reserveAiResponse(ctx, { feature: parsed.value.feature, pageId: parsed.value.pageId }, { config, now: clock() })
  if (!reserved.ok) return gateRefusal(reserved, clock)

  // 멈추기 — 사람이 연결을 닫으면(요청의 신호) · 스트림을 취소하면 공급자 연결도 닫는다
  const { stop, unlink } = linkAbort(signal)
  const finish = closeOnce(reserved.reservation.id, clock, unlink)

  // 묻기(AI-2) — 프롬프트는 서버가 짓는다: 그 페이지의 원문(볼 수 있는 것만 · 제안 마크 밖)을 읽어 넣을 자리 둘레를 싣는다. 게이트 뒤에
  // 읽는다(스위치 · 사람 · 권한이 먼저) — 읽지 못하면 그 예약은 셈에서 뺀다(받은 답이 없다)
  let messages = parsed.value.messages
  const ask = parsed.value.ask
  let skippedPages = 0
  // 읽었지만 글자 자리가 없어 싣지 못한 붙인 페이지(FX-41)
  let droppedPages = 0
  if (ask !== null) {
    let page: AskPage | null = null
    try {
      page = parsed.value.pageId === null ? null : await readAskPage(ctx, parsed.value.pageId)
    } catch (e) {
      await finish('failed', null)
      throw e
    }
    if (parsed.value.pageId !== null && page === null) {
      await finish('failed', null)
      return Response.json({ ok: false, error: 'not_found' }, { status: aiFailureStatus('not_found') })
    }
    // 붙인 페이지(AQ-1) — 지금 페이지 자신은 이미 들어간다. 볼 수 없거나 사라진 것은 빼고 수만 센다
    const attached: AskPage[] = []
    try {
      for (const id of ask.mentions ?? []) {
        if (id === parsed.value.pageId) continue
        const found = await readAskPage(ctx, id)
        if (found === null) skippedPages += 1
        else attached.push(found)
      }
    } catch (e) {
      await finish('failed', null)
      throw e
    }
    const extra = attached.length > 0 ? attachedPagesExtra(attached, ask.question) : undefined
    const built = buildAskMessages({ question: ask.question, history: ask.history, anchorBlockId: ask.blockId, page, extra }, config.maxInputChars)
    if (built.ok) {
      messages = built.messages
      droppedPages = attached.length - built.extraPages
    }
  }

  // 이어 쓰기(KW-1) — 페이지 제목을 서버가 읽어 싣는다(게이트 뒤 · 편집기가 보낸 것을 믿지 않는다). 읽다가 실패하면 예약은 셈에서 뺀다
  const continuing = parsed.value.continuing
  if (continuing !== undefined && parsed.value.pageId !== null) {
    let title = ''
    try {
      title = await readPageTitle(ctx, parsed.value.pageId)
    } catch (e) {
      await finish('failed', null)
      throw e
    }
    const built = buildEditMessages({ ...continuing, title }, config.maxInputChars)
    if (built.ok) messages = built.messages
  }

  let events: AsyncGenerator<ChatStreamEvent, void, undefined>
  try {
    // 모델은 게이트가 고른 것(워크스페이스 기본 · AI-7)
    events = await openChatStream({ ...config, model: reserved.reservation.model }, messages, stop.signal, options.fetchImpl)
  } catch (e) {
    const failure = failureOf(e)
    await finish(failure.reason === 'aborted' ? 'stopped' : 'failed', null)
    return providerRefusal(failure)
  }

  const cap = maxOutputChars(config)
  return sseResponse(stop, async (write) => {
    const answer = emptyAnswer()
    try {
      await pumpAnswer(events, cap, answer, write)
      await finish('completed', answer.usage)
      const quota = await aiQuotaViewFor(ctx.workspaceId, clock()).catch(() => null)
      write('done', { status: 'completed', truncated: answer.truncated, usage: answer.usage, remaining: quota?.remaining ?? null, quota, ...(skippedPages > 0 ? { skippedPages } : {}), ...(droppedPages > 0 ? { droppedPages } : {}) })
    } catch (e) {
      const failure = failureOf(e)
      if (failure.reason === 'aborted') {
        await finish('stopped', answer.usage)
      } else {
        await finish('failed', null)
        console.warn(`[ai] 공급자가 도중에 실패했다: ${failure.reason}`)
        write('error', { error: aiProviderFailureError(failure.reason), reason: failure.reason, retryAfter: failure.retryAfterSeconds })
      }
    }
  })
}
