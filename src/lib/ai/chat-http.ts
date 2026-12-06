/**
 * AI 채팅의 한 턴 — 게이트 → 문맥 → 공급자 → 저장 · SSE (AI-6 · QA-1 · F-10-17 · F-10-22 · F-10-06 · F-10-12)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · ④ · ⑥ · [보강 QA-0] ③ ⑤ ⑦ · [QA-4]
 *
 * 붙인 파일(FI-1 · 정본 [보강 FI-0]) — 본문 `attachments`(올려 둔 초안 id · 넷까지)는 예약 **전에** 그 사람의 초안인지(아니면 404
 * `attachment_not_found`) · 대화의 스물을 넘지 않는지(409 `chat_files_full`) 본다. 이번에 붙인 것 + 그 대화의 것(넷까지)이 출처가 되고 질문을 적을
 * 때 초안이 그 질문에 묶인다. 출처 `[n]` 은 파일이면 `{ n, attachmentId, title, at, page?, cited }`(`page` 는 PDF 의 쪽 — FI-2).
 *
 * 그림(FI-3 · 정본 [FI-3]) — 이번에 붙인 것에 그림이 있으면 그 턴은 **그림을 읽는 모델**(`AI_VISION_MODEL`)로 간다(없으면 예약 전에 503
 * `vision_unavailable` · 그림의 바이트 합이 2.5 MiB 를 넘으면 413 `images_too_large`). 대화의 모델(AI-7)은 그대로 본다(허용 밖이면 거부)
 * · 대화에 남는 것도 그것이다 · 원장 · `session` · `done` 의 `model` 은 실제로 부른 그림 모델. 그 턴에는 `reasoning_effort` 를 보내지 않는다.
 * 그림은 질문 메시지에 `data:` 주소로 붙고(번호를 받은 것만) 출처는 `{ n, attachmentId, title, at: 0, image: true, cited }`. 앞 턴의 그림은
 * 다시 보내지 않는다(이름만 한 줄로). 응답 하나 = 예약 하나는 그대로.
 *
 * 스킬(SK-3 · 정본 [보강 SK-3]) — 본문 `skill`(페이지 id 하나)은 **이번 질문의 지시**다(`@` 는 글). 예약 **전에** 한 번 읽는다(스냅숏) — 볼 수 없다 ·
 * 없다 · 휴지통이다 404 `skill_not_found` · 스킬이 아니다 400 `not_a_skill` · 글이 없다 400 `skill_empty`(AI 를 부르지 않고 셈에 들지 않는다). 글은
 * `<skill>` 로 실리고(스킬이 가리킨 스킬 포함 · 4,000자까지) 이 턴에만 쓴다. 잘렸으면 `session` 사건에 `skillTruncated: true`. 질문에 `skill_id` 를 남긴다.
 *
 * 페이지의 파일(FI-4 · 정본 [FI-4]) — 이번에 붙인 것 · 그 대화의 것 중 출처 페이지를 이 턴에 볼 수 없는 것은 문맥에서 빠지고(글 · 이름 ·
 * 바이트를 읽지 않는다) `session` 사건에 `droppedFiles: [id …]`(id 뿐 — 있을 때만). 같은 페이지 파일이 그 대화에 이미 있으면 예약 전에 409
 * `already_attached`.
 *
 * `POST /api/workspaces/{id}/ai/chat` 의 몸이다 — 본문 `{ sessionId?, message, scope?, model?, mentions?, attachments? }`(범위 `{kind:'workspace'}` 기본 |
 * `{kind:'teamspace', teamspaceId}` | `{kind:'page', pageId}`(하위 포함) | `{kind:'sources', pageIds, teamspaceIds}`(QA-4 — 10개까지 · 둘
 * 이상) · `@` 페이지 셋까지(QA-1) · 모델은 AI-7 — 없으면 대화의 것 · null 은 자동). 라우트는 세션만 풀고 이것을 부른다(시험이 같은 길을 Next
 * 없이 부른다). 검색 창의 "AI 에게 묻기"(Q&A)도 이 길이다 — 워크스페이스 범위의 새 대화 첫 턴.
 *
 * 출처 여러 개(QA-4) — 고른 것마다 이 턴에 다시 본다. 볼 수 없게 된 것은 **이 턴에서 빼고** `session` 사건에 `dropped: { pageIds, teamspaceIds }`
 * (보낸 id 뿐 · 제목 없음 — 화면이 한 번 말하고 고른 것에서 뺀다) · 대화에는 실제로 쓴 범위를 남긴다. 모두 볼 수 없으면 하나짜리 범위처럼 404.
 * 원장의 `page_id` 는 비운다(여러 페이지 — 하나를 고르지 않는다).
 *
 * 거부는 JSON — AI-2 와 같다(`complete-http.ts` 머리말): 503 `ai_unavailable` · 403 `ai_disabled` · `forbidden`(게스트) · `plan_required`(팀스페이스
 * 범위를 요금제가 허락하지 않는다 · QA-0 ⑤) · 404 `not_found`(남의 대화 · 볼 수 없는 범위의 페이지 · 멤버가 아닌 팀스페이스) · 429
 * `ai_limit_reached` · 400 `invalid_input` · `input_too_long` · `model_not_allowed`(허용 밖의 모델 · AI-7) · 공급자가 처음부터 거절하면 503
 * `ai_busy` · 502 `ai_provider_failed`. **거부면 아무것도 적지 않는다**(대화 · 질문 — 질문은 화면의 입력창에 남는다). `session` · `done` 은 이
 * 턴을 쓴 모델(`model`)을 싣는다.
 *
 * 한 턴 = 응답 하나(기능 `chat` · 호출 전에 예약 — 페이지 범위면 그 페이지로). 공급자가 흐르기 시작하면 대화(첫 턴이면 만든다 · 제목 = 첫
 * 질문) · 질문을 적고 SSE 로:
 *
 *   event: session  data: {"sessionId","title","created":bool,"messageId"}      맨 먼저 — 화면이 새 대화를 목록에 올린다
 *   event: delta    data: {"text":"…"}
 *   event: done     data: {"status":"completed","truncated","usage","remaining","quota","sources":[{n,pageId,title,cited,blockId?}],"messageId"}
 *   event: error    data: {"error":"ai_provider_failed","reason",…}             도중의 실패(셈에서 빠진다 · 답은 failed 로 받은 데까지)
 *
 * 멈추면(연결을 닫는다) 답은 `stopped` 로 받은 데까지 남는다(셈에 든다). 문맥은 `chat-prompt.ts` 가 짓는다 — 범위의 페이지 · `@` 페이지 ·
 * 출처 · 내 AI 지시는 그 사람이 **이 턴에** 볼 수 있는 것만(`chat-store.ts` — 턴마다 다시 찾고 다시 읽는다). 출처는 구절마다 번호 · 블록(QA-2).
 *
 * **빈 결과(QA-2 · 정본 [QA-2])** — 근거가 꼭 있어야 하는 턴(`groundingRequired` — 검색 창에서 물은 것 · 팀스페이스 · 페이지 범위 · `@`)이
 * 찾은 것이 없으면(`hasGrounding`) 공급자를 **부르지 않는다**: 예약을 `failed` 로 닫고(셈에서 빠진다 — 응답을 쓰지 않았다 · 하루 카운터도
 * 돌려놓는다) 대화 · 질문을 적고 답 자리에 "찾은 페이지가 없습니다 …" 를 `no_sources` 로 적는다(0168). SSE 는 같은 모양이다 — `session`
 * (`model` null) → `delta`(그 글) → `done`(`status: 'no_sources'` · 출처 없음). 보통의 채팅(워크스페이스 · `@` 없음)은 ⑪ 대로 부른다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { buildChatMessages, groundingRequired, hasGrounding, parseChatBody, type ChatBuild, type ChatRequest } from './chat-prompt.ts'
import { readChatSkill, type ChatSkill } from './chat-skill-store.ts'
import { checkChatTurnFiles, loadChatTurnFiles } from './chat-files.ts'
import {
  CHAT_IMAGE_MIME,
  RESEARCH_EXPAND_MS,
  RESEARCH_TOTAL_MS,
  chatNoSourcesAnswer,
  markCited,
  type ChatImageFormat,
  type ChatMessageStatus,
  type ChatScope,
  type ResearchStage,
} from './chat-shared.ts'
import {
  checkChatScope,
  findChatSources,
  findOwnChatSession,
  finishChatTurn,
  findResearchSources,
  loadChatHistory,
  readChatInstructions,
  startChatTurn,
} from './chat-store.ts'
import type { AiCompleteOptions } from './complete-http.ts'
import { maxOutputChars, readAiConfig, type AiConfig } from './config.ts'
import { AiProviderError, openChatStream, type ChatStreamEvent } from './provider.ts'
import { aiFailureStatus, aiProviderFailureError, aiProviderFailureStatus } from './request.ts'
import { expandResearchQueries, researchQueries, researchQueryLabels, researchTerms } from './research.ts'
import type { TokenUsage } from './sse.ts'
import { aiQuotaViewFor, canUseAi, finishAiResponse, peekAiLimit, reserveAiResponse, type AiGateRefusal, type AiOutcome } from './usage.ts'

/** 채팅 한 턴의 선택 사항 — 조사(RS-1)의 시간 상한은 시험이 줄인다(진짜는 10초 · 30초). */
export type ChatHttpOptions = AiCompleteOptions & {
  readonly research?: { readonly expandMs?: number; readonly totalMs?: number }
}

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
} as const

const failureOf = (e: unknown): AiProviderError => (e instanceof AiProviderError ? e : new AiProviderError('network'))

/** 그림의 `data:` 주소(FI-3) — MIME 은 올릴 때 내용으로 가린 형식에서(브라우저가 말한 것이 아니다). */
export const chatImageDataUrl = (format: ChatImageFormat, bytes: Uint8Array): string =>
  `data:${CHAT_IMAGE_MIME[format]};base64,${Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')}`

/** 고른 출처 중 이 턴에서 뺀 것(QA-4) — `session` 사건에 싣는다(보낸 사람이 보낸 id 뿐 · 제목 없음). 없으면 null(사건에 칸이 없다). */
type ChatDropped = { readonly pageIds: readonly string[]; readonly teamspaceIds: readonly string[] }
const droppedOf = (d: ChatDropped): ChatDropped | null => (d.pageIds.length + d.teamspaceIds.length === 0 ? null : { pageIds: [...d.pageIds], teamspaceIds: [...d.teamspaceIds] })
const refuse = (error: string) => Response.json({ ok: false, error }, { status: aiFailureStatus(error) })

/** 이미 정해진 사건들을 SSE 로 — 빈 결과(공급자 없음)의 응답. */
function sseOf(events: readonly (readonly [string, unknown])[]): Response {
  const encoder = new TextEncoder()
  const body = events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(body))
        controller.close()
      },
    }),
    { headers: SSE_HEADERS },
  )
}

/**
 * 빈 결과(QA-2) — 예약은 부르는 쪽이 이미 `failed` 로 닫았다. 대화(첫 턴이면 만든다) · 질문을 적고 답 자리에 빈 결과의 글을 `no_sources` 로
 * 적는다(원장의 그 응답 — `failed` · 셈에 들지 않는다). 그사이 대화가 지워졌으면 404.
 */
async function noSourcesResponse(
  ctx: SessionContext,
  turn: {
    readonly sessionId: string | null
    readonly question: string
    readonly scope: ChatScope
    readonly model: string | null
    readonly mentions: readonly string[]
    readonly attachments: readonly string[]
    readonly skill?: string | null
  },
  reservationId: string,
  now: Date,
  dropped: ChatDropped | null,
  droppedFiles: readonly string[],
): Promise<Response> {
  const opened = await startChatTurn(ctx, turn)
  if (opened === null) return refuse('not_found')
  const answer = chatNoSourcesAnswer(turn.scope)
  const messageId = await finishChatTurn(ctx, { sessionId: opened.sessionId, usageId: reservationId, status: 'no_sources', content: answer, sources: [], usage: null })
  const quota = await aiQuotaViewFor(ctx.workspaceId, now).catch(() => null)
  return sseOf([
    [
      'session',
      {
        sessionId: opened.sessionId,
        title: opened.title,
        created: opened.created,
        messageId: opened.messageId,
        model: null,
        ...(dropped === null ? {} : { dropped }),
        ...(droppedFiles.length === 0 ? {} : { droppedFiles }),
      },
    ],
    ['delta', { text: answer }],
    ['done', { status: 'no_sources', truncated: false, usage: null, remaining: quota?.remaining ?? null, quota, sources: [], sessionId: opened.sessionId, messageId, model: null }],
  ])
}

/** 예약이 거부됐을 때의 JSON 응답 — 한도면 429 + `Retry-After`. */
function gateRefusal(reserved: AiGateRefusal, clock: () => Date): Response {
  if (reserved.reason !== 'ai_limit_reached') return refuse(reserved.reason)
  const retryAfter = reserved.resetsAt === null ? null : Math.max(1, Math.ceil((Date.parse(reserved.resetsAt) - clock().getTime()) / 1000))
  return Response.json(
    { ok: false, error: 'ai_limit_reached', limit: reserved.limit, resetsAt: reserved.resetsAt },
    { status: 429, headers: retryAfter === null ? undefined : { 'retry-after': String(retryAfter) } },
  )
}

export async function aiChatResponse(ctx: SessionContext, body: unknown, signal: AbortSignal, options: ChatHttpOptions = {}): Promise<Response> {
  const config = options.config === undefined ? readAiConfig() : options.config
  const clock = options.now ?? (() => new Date())
  if (config === null) return refuse('ai_unavailable')

  const parsed = parseChatBody(body, config.maxInputChars)
  if (!parsed.ok) return refuse(parsed.error)
  const { sessionId, question, scope, model, mentions, attachments, skill: skillId, mode } = parsed.value
  const strict = groundingRequired(parsed.value)

  // 이어 가는 대화 — 그 사람의 것만(남의 것은 없는 것과 같다 · 예약 전). 게스트는 게이트가 `forbidden` 으로 말한다
  let storedModel: string | null = null
  if (sessionId !== null && canUseAi(ctx)) {
    const own = await findOwnChatSession(ctx, sessionId)
    if (own === null) return refuse('not_found')
    storedModel = own.model
  }
  // 붙인 파일(FI-1 · 정본 [보강 FI-0] ② ⑦) — 그 사람의 보내지 않은 초안이어야 하고(404 `attachment_not_found`) 대화의 스물을 넘지 않아야 한다
  // (409 `chat_files_full`) · 그림의 바이트 합(413 `images_too_large` · FI-3) · 예약 전(셈에 들지 않는다)
  let images = 0
  if (attachments.length > 0 && canUseAi(ctx)) {
    const checked = await checkChatTurnFiles(ctx, sessionId, attachments)
    if (!checked.ok) return refuse(checked.reason)
    images = checked.images
  }
  // 고른 스킬(SK-3 · 정본 [보강 SK-3] ②) — **보낼 때 한 번** 읽는다(실행 시점 스냅숏 — 이 턴 안에서 다시 읽지 않는다). 볼 수 없거나 · 없거나 · 휴지통이면
  // 404 `skill_not_found` · 스킬이 아니면 400 `not_a_skill` · 글이 없으면 400 `skill_empty` — 예약 전이라 응답에 들지 않고 AI 를 부르지 않는다
  let skill: ChatSkill | null = null
  if (skillId !== null && canUseAi(ctx)) {
    const read = await readChatSkill(ctx, skillId)
    if (!read.ok) return refuse(read.reason)
    skill = read.skill
  }
  // 그림 턴(FI-3) — 그림을 읽는 모델이 없으면 닫힌 쪽(예약 전 · 올린 뒤 설정을 지웠을 때)
  const vision = images > 0
  if (vision && config.visionModel === null) return refuse('vision_unavailable')
  // 조사(RS-1) — 그림을 읽는 모델로는 가지 않는다(① 질의 확장 · ③ 종합이 글 모델 하나) · 그림이 붙은 조사는 거부(예약 전)
  if (mode === 'research') {
    if (vision) return refuse('invalid_input')
    return researchResponse(ctx, { config, clock, signal, options, request: parsed.value, skill, storedModel })
  }

  // 모델(AI-7) — 본문의 것(null = 자동 · 허용 밖이면 400 model_not_allowed) · 없으면 대화의 것(회수됐으면 기본으로) · 그림 턴이면 부르는 것은
  // 그림을 읽는 모델(FI-3 — 고른 것은 그대로 본다)
  const requested = model !== undefined ? model : storedModel
  const pageId = scope.kind === 'page' ? scope.pageId : null
  const reserved = await reserveAiResponse(ctx, { feature: 'chat', pageId, model: requested, modelFallback: model === undefined, vision }, { config, now: clock() })
  if (!reserved.ok) return gateRefusal(reserved, clock)
  const reservationId = reserved.reservation.id
  const usedModel = reserved.reservation.model
  // 대화에 남길 모델 — 고른 것 · 아니면 대화의 것(기본으로 돌아갔으면 자동) · 그림 턴이어도 고른 것으로 센다(그림 모델은 남기지 않는다 — FI-3)
  const sessionModel = model !== undefined ? model : reserved.reservation.picked === requested ? storedModel : null

  const stop = new AbortController()
  const onAbort = () => stop.abort()
  if (signal.aborted) stop.abort()
  else signal.addEventListener('abort', onAbort, { once: true })

  let finished = false
  const finish = async (outcome: AiOutcome, usage: TokenUsage | null) => {
    if (finished) return
    finished = true
    signal.removeEventListener('abort', onAbort)
    try {
      await finishAiResponse(reservationId, outcome, usage, clock())
    } catch (e) {
      console.error(`[ai] 예약 ${reservationId} 을 닫지 못했다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  // 문맥 — 게이트 뒤에(스위치 · 사람 · 권한이 먼저). 읽지 못하면 그 예약은 셈에서 뺀다(받은 답이 없다). 범위를 볼 수 없거나(404 — 출처 여러
  // 개면 모두 못 볼 때) 요금제가 팀스페이스 범위를 허락하지 않으면(403) 그 예약도 `failed` 다
  let build: ChatBuild
  // 이 턴에 실제로 쓴 범위 · 뺀 출처(QA-4 — 고른 것 중 지금 볼 수 없는 것 · 대화에는 쓴 범위를 남긴다)
  let turnScope: ChatScope = scope
  let dropped: ChatDropped | null = null
  // 이 턴에서 뺀 파일(FI-4 — 출처 페이지를 이제 볼 수 없다 · id 뿐)
  let droppedFiles: readonly string[] = []
  try {
    const instructions = await readChatInstructions(ctx)
    const sources = await findChatSources(ctx, question, { scope, mentions, exclude: instructions === null ? [] : [instructions.pageId] })
    if (!sources.ok) {
      await finish('failed', null)
      return refuse(sources.reason)
    }
    turnScope = sources.value.scope
    dropped = droppedOf(sources.value.dropped)
    // 붙인 파일(FI-1) — 이번에 붙인 것 → 그 대화의 것(낱말이 걸린 것 → 최근 것) · 넷까지 · 올릴 때 읽은 글(공급자 · 응답 없이)
    // 그림(FI-3) — 이번에 붙인 것만 바이트를 `data:` 주소로 · 앞 턴의 그림은 이름만
    const turnFiles = await loadChatTurnFiles(ctx, sessionId, attachments, sources.value.terms)
    droppedFiles = turnFiles.dropped
    const context = {
      ...sources.value,
      files: turnFiles.files.map((f) => ({ attachmentId: f.attachmentId, name: f.name, text: f.text, paged: f.format === 'pdf' })),
      images: turnFiles.images.map((i) => ({ attachmentId: i.attachmentId, name: i.name, url: chatImageDataUrl(i.format, i.bytes) })),
      earlierImages: turnFiles.earlierImages,
    }
    // 빈 결과(QA-2) — 근거가 꼭 있어야 하는 턴이 찾은 것이 없으면 부르지 않는다(붙인 파일도 근거다 — FI-0 ⑦). 예약을 먼저 닫는다(셈에서 빠진다 —
    // 적다가 실패해도)
    if (strict && !hasGrounding(context)) {
      await finish('failed', null)
      return await noSourcesResponse(ctx, { sessionId, question, scope: turnScope, model: sessionModel, mentions, attachments, skill: skill?.pageId ?? null }, reservationId, clock(), dropped, droppedFiles)
    }
    const history = sessionId === null ? [] : await loadChatHistory(ctx, sessionId)
    build = buildChatMessages(
      {
        question,
        instructions: instructions === null ? null : { title: instructions.title, text: instructions.text },
        skill: skill === null ? null : { title: skill.title, text: skill.text, truncated: skill.truncated },
        context,
        history,
      },
      config.maxInputChars,
    )
  } catch (e) {
    await finish('failed', null)
    throw e
  }
  if (!build.ok) {
    await finish('failed', null)
    return refuse(build.error)
  }

  // 공급자를 연다 — 처음부터 거절하면 아무것도 적지 않는다
  let events: AsyncGenerator<ChatStreamEvent, void, undefined>
  try {
    // 그림 턴(FI-3)은 `reasoning_effort` 를 보내지 않는다 — 비전 모델은 대개 추론 모델이 아니다(받지 않는 공급자가 400)
    events = await openChatStream({ ...config, model: usedModel, ...(vision ? { reasoningEffort: null } : {}) }, build.messages, stop.signal, options.fetchImpl)
  } catch (e) {
    const failure = failureOf(e)
    await finish(failure.reason === 'aborted' ? 'stopped' : 'failed', null)
    if (failure.reason !== 'aborted') console.warn(`[ai] 공급자가 거절했다: ${failure.reason}${failure.status === null ? '' : ` (${failure.status})`}`)
    const error = aiProviderFailureError(failure.reason)
    const retryAfter = failure.retryAfterSeconds
    return Response.json(
      error === 'ai_busy' ? { ok: false, error, retryAfter } : { ok: false, error, reason: failure.reason },
      { status: aiProviderFailureStatus(failure.reason), headers: retryAfter === null ? undefined : { 'retry-after': String(retryAfter) } },
    )
  }

  // 턴을 연다 — 대화(첫 턴이면 만든다) · 질문. 그사이 대화가 지워졌으면 404(그 응답은 셈에서 뺀다)
  let turn: Awaited<ReturnType<typeof startChatTurn>>
  try {
    turn = await startChatTurn(ctx, { sessionId, question, scope: turnScope, model: sessionModel, mentions, attachments, skill: skill?.pageId ?? null })
  } catch (e) {
    stop.abort()
    await finish('failed', null)
    throw e
  }
  if (turn === null) {
    stop.abort()
    await finish('failed', null)
    return refuse('not_found')
  }
  const opened = turn

  const encoder = new TextEncoder()
  const cap = maxOutputChars(config)
  const sources = build.sources
  const skillTruncated = build.skillTruncated
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true
      const write = (event: string, data: unknown) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        } catch {
          open = false
        }
      }
      let answer = ''
      let truncated = false
      let usage: TokenUsage | null = null
      /** 답을 적는다 — 실패해도 스트림은 닫는다(원장은 이미 닫혔다). */
      const store = async (status: ChatMessageStatus) => {
        try {
          return await finishChatTurn(ctx, { sessionId: opened.sessionId, usageId: reservationId, status, content: answer, sources: markCited(answer, sources), usage })
        } catch (e) {
          console.error(`[ai] 채팅 답을 적지 못했다(${opened.sessionId}): ${e instanceof Error ? e.message : String(e)}`)
          return null
        }
      }
      write('session', {
        sessionId: opened.sessionId,
        title: opened.title,
        created: opened.created,
        messageId: opened.messageId,
        model: usedModel,
        ...(dropped === null ? {} : { dropped }),
        ...(droppedFiles.length === 0 ? {} : { droppedFiles }),
        ...(skillTruncated ? { skillTruncated: true } : {}),
      })
      try {
        for await (const event of events) {
          if (event.type === 'end') {
            usage = event.usage
            if (event.finishReason === 'length') truncated = true
            break
          }
          const room = cap - answer.length
          const text = event.text.length > room ? event.text.slice(0, room) : event.text
          if (text !== '') {
            write('delta', { text })
            answer += text
          }
          if (event.text.length > room) {
            truncated = true
            break
          }
        }
        await finish('completed', usage)
        const messageId = await store('completed')
        const quota = await aiQuotaViewFor(ctx.workspaceId, clock()).catch(() => null)
        write('done', {
          status: 'completed',
          truncated,
          usage,
          remaining: quota?.remaining ?? null,
          quota,
          sources: markCited(answer, sources),
          sessionId: opened.sessionId,
          messageId,
          model: usedModel,
        })
      } catch (e) {
        const failure = failureOf(e)
        if (failure.reason === 'aborted') {
          await finish('stopped', usage)
          await store('stopped')
        } else {
          await finish('failed', null)
          await store('failed')
          console.warn(`[ai] 공급자가 도중에 실패했다: ${failure.reason}`)
          write('error', { error: aiProviderFailureError(failure.reason), reason: failure.reason, retryAfter: failure.retryAfterSeconds })
        }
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

// ── 조사(RS-1 · 정본 [보강 RS-1]) ───────────────────────────────────────

type ResearchTurn = {
  readonly config: AiConfig
  readonly clock: () => Date
  readonly signal: AbortSignal
  readonly options: ChatHttpOptions
  readonly request: ChatRequest
  readonly skill: ChatSkill | null
  readonly storedModel: string | null
}

/**
 * 조사 한 턴(`mode: 'research'`) — 고정 3단계(① 질의 확장 → ② 병렬 검색 → ③ 종합). 응답 **둘**을 쓴다 — 단계마다 예약 → 호출 → 마감.
 *
 *   시작 전(JSON 거부) — 첫 응답을 예약하고 **바로 하나 더 되는지**(`peekAiLimit`) 본다. 모자라면 공급자를 하나도 부르지 않고 한도 오류(429)로 닫는다(첫
 *   예약은 `failed` — 셈에서 빠진다). 범위(404 · `plan_required`)도 여기서 본다. 그다음 대화 · 질문을 적고 SSE:
 *
 *     event: session  data: {sessionId,title,created,messageId,model,dropped?,droppedFiles?,skillTruncated?}   — 보통의 대화와 같다
 *     event: stage    data: {"stage":"expand"}                                  ① 시작
 *     event: stage    data: {"stage":"search","queries":["…"]}                  ② 질의 목록(원래 질문이 맨 앞 · 각 100자 안)
 *     event: stage    data: {"stage":"write","pages":N}                         ③ 시작 — 근거가 있을 때만(없으면 건너뛴다)
 *     event: delta · done · error                                                보통의 대화와 같다(done 의 sources 는 16까지)
 *
 *   ① 실패(공급자 · 10초 넘김 · JSON 아님)는 조사를 끝내지 않는다 — 원래 질문 하나로 ② 로 간다(공급자 실패는 셈에서 빠지고 · 시간 넘김은 부른 것으로 센다).
 *   ② 에서 볼 수 있는 구절이 하나도 없으면 ③ 을 부르지 않는다 — 예약도 하지 않는다(응답 하나만 쓴다) · Q&A 의 "근거 없음" 과 같은 답(`no_sources`).
 *   ③ 은 둘째 예약이 되어야 부른다 — 경합으로 안 되면 거기서 멈추고 `error: ai_limit_reached`(부분 보고서 없음 · 답은 빈 `failed`). 답 메시지의 원장 응답은 ③ 의
 *   것(없으면 ① 의 것). 멈추면(연결을 닫는다) 그 단계의 예약은 `stopped` · 답은 받은 데까지.
 */
async function researchResponse(ctx: SessionContext, a: ResearchTurn): Promise<Response> {
  const { config, clock, signal, options, request, skill, storedModel } = a
  const { sessionId, question, scope, model, mentions, attachments } = request
  const requested = model !== undefined ? model : storedModel
  const pageId = scope.kind === 'page' ? scope.pageId : null
  const reserve = () => reserveAiResponse(ctx, { feature: 'research', pageId, model: requested, modelFallback: model === undefined }, { config, now: clock() })
  const close = async (id: string, outcome: AiOutcome, usage: TokenUsage | null): Promise<void> => {
    try {
      await finishAiResponse(id, outcome, usage, clock())
    } catch (e) {
      console.error(`[ai] 조사 예약 ${id} 을 닫지 못했다: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const first = await reserve()
  if (!first.ok) return gateRefusal(first, clock)
  const expandId = first.reservation.id
  const usedModel = first.reservation.model
  const sessionModel = model !== undefined ? model : first.reservation.picked === requested ? storedModel : null

  // 시작 전 — 응답 하나가 더 되는가 · 범위 · 붙인 파일 · 앞선 턴 · 대화 열기. 하나라도 거부면 첫 예약을 `failed` 로 닫는다(셈에서 빠진다)
  let checked: Extract<Awaited<ReturnType<typeof checkChatScope>>, { ok: true }>
  let turnFiles: Awaited<ReturnType<typeof loadChatTurnFiles>>
  let history: Awaited<ReturnType<typeof loadChatHistory>>
  let opened: NonNullable<Awaited<ReturnType<typeof startChatTurn>>>
  try {
    const peek = await peekAiLimit(ctx.workspaceId, { config, now: clock() })
    if (!peek.ok) {
      await close(expandId, 'failed', null)
      return gateRefusal({ ok: false, reason: 'ai_limit_reached', limit: peek.limit, resetsAt: peek.resetsAt }, clock)
    }
    const scoped = await checkChatScope(ctx, scope)
    if (!scoped.ok) {
      await close(expandId, 'failed', null)
      return refuse(scoped.reason)
    }
    checked = scoped
    turnFiles = await loadChatTurnFiles(ctx, sessionId, attachments, researchTerms([question]))
    history = sessionId === null ? [] : await loadChatHistory(ctx, sessionId)
    const turn = await startChatTurn(ctx, { sessionId, question, scope: checked.scope, model: sessionModel, mentions, attachments, skill: skill?.pageId ?? null })
    if (turn === null) {
      await close(expandId, 'failed', null)
      return refuse('not_found')
    }
    opened = turn
  } catch (e) {
    await close(expandId, 'failed', null)
    throw e
  }
  const dropped = droppedOf(checked.dropped)
  const droppedFiles = turnFiles.dropped

  const stop = new AbortController()
  const onAbort = () => stop.abort()
  if (signal.aborted) stop.abort()
  else signal.addEventListener('abort', onAbort, { once: true })

  const encoder = new TextEncoder()
  const cap = maxOutputChars(config)
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true
      const write = (event: string, data: unknown) => {
        if (!open) return
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`))
        } catch {
          open = false
        }
      }
      const stage = (s: ResearchStage) => write('stage', s)
      // 지금 열려 있는 예약(마감할 것) · 답에 묶을 원장의 응답 · 모델에 준 출처
      let pending: string | null = expandId
      let ledgerId = expandId
      let sources: Parameters<typeof markCited>[1] = []
      let answer = ''
      let truncated = false
      let usage: TokenUsage | null = null
      const store = async (status: ChatMessageStatus) => {
        try {
          return await finishChatTurn(ctx, {
            sessionId: opened.sessionId,
            usageId: ledgerId,
            status,
            content: answer,
            sources: status === 'no_sources' ? [] : markCited(answer, sources),
            usage: status === 'completed' || status === 'stopped' ? usage : null,
          })
        } catch (e) {
          console.error(`[ai] 조사 답을 적지 못했다(${opened.sessionId}): ${e instanceof Error ? e.message : String(e)}`)
          return null
        }
      }
      const closePending = async (outcome: AiOutcome, u: TokenUsage | null) => {
        if (pending === null) return
        const id = pending
        pending = null
        await close(id, outcome, u)
      }
      write('session', {
        sessionId: opened.sessionId,
        title: opened.title,
        created: opened.created,
        messageId: opened.messageId,
        model: usedModel,
        ...(dropped === null ? {} : { dropped }),
        ...(droppedFiles.length === 0 ? {} : { droppedFiles }),
        ...(skill !== null && skill.truncated ? { skillTruncated: true } : {}),
      })
      try {
        const startedAt = Date.now()
        // ① 질의 확장 — 원래 질문으로 이어 가는 길이 늘 있다
        stage({ stage: 'expand' })
        const expandSignal = AbortSignal.timeout(options.research?.expandMs ?? RESEARCH_EXPAND_MS)
        const expanded = await expandResearchQueries(config, usedModel, question, AbortSignal.any([stop.signal, expandSignal]), options.fetchImpl)
        let more: string[] = []
        if (expanded.ok) {
          more = expanded.queries
          await closePending('completed', expanded.usage)
        } else if (stop.signal.aborted) {
          await closePending('stopped', null)
          await store('stopped')
          return
        } else if (expandSignal.aborted) {
          // 시간 상한을 넘겼다 — 공급자가 일했을 수 있다(부른 것으로 센다) · 원래 질문 하나로
          await closePending('stopped', null)
        } else {
          console.warn(`[ai] 조사의 질의 확장이 실패했다: ${expanded.failure.reason} — 원래 질문으로 계속한다`)
          await closePending('failed', null)
        }

        // ② 병렬 검색 — 같은 범위 · 같은 권한(검색의 필터 + 다시 읽기). 시작부터 30초 안
        const queries = researchQueries(question, more)
        stage({ stage: 'search', queries: researchQueryLabels(queries) })
        const instructions = await readChatInstructions(ctx)
        const gathered = await findResearchSources(ctx, checked, queries, {
          mentions,
          exclude: instructions === null ? [] : [instructions.pageId],
          deadlineAt: startedAt + (options.research?.totalMs ?? RESEARCH_TOTAL_MS),
        })
        if (stop.signal.aborted) {
          await store('stopped')
          return
        }
        const context = {
          ...gathered,
          files: turnFiles.files.map((f) => ({ attachmentId: f.attachmentId, name: f.name, text: f.text, paged: f.format === 'pdf' })),
          images: [],
          earlierImages: turnFiles.earlierImages,
        }

        // 근거가 없으면 종합하지 않는다 — 일반 지식으로 채우지 않는다(응답은 ① 하나만 썼다)
        if (!hasGrounding(context)) {
          answer = chatNoSourcesAnswer(checked.scope)
          write('delta', { text: answer })
          const messageId = await store('no_sources')
          const quota = await aiQuotaViewFor(ctx.workspaceId, clock()).catch(() => null)
          write('done', { status: 'no_sources', truncated: false, usage: null, remaining: quota?.remaining ?? null, quota, sources: [], sessionId: opened.sessionId, messageId, model: null })
          return
        }
        const built: ChatBuild = buildChatMessages(
          {
            question,
            instructions: instructions === null ? null : { title: instructions.title, text: instructions.text },
            skill: skill === null ? null : { title: skill.title, text: skill.text, truncated: skill.truncated },
            context,
            history,
          },
          config.maxInputChars,
          'research',
        )
        if (!built.ok) {
          await store('failed')
          write('error', { error: built.error })
          return
        }

        // ③ 종합 — 둘째 응답을 예약해야 부른다(모자라면 여기서 멈춘다 · 부분 보고서 없음)
        const second = await reserve()
        if (!second.ok) {
          await store('failed')
          write('error', second.reason === 'ai_limit_reached' ? { error: 'ai_limit_reached', limit: second.limit, resetsAt: second.resetsAt } : { error: second.reason })
          return
        }
        pending = second.reservation.id
        ledgerId = second.reservation.id
        sources = built.sources
        stage({ stage: 'write', pages: new Set([...gathered.scopePages, ...gathered.mentions, ...gathered.found].map((p) => p.pageId)).size })
        let events: AsyncGenerator<ChatStreamEvent, void, undefined>
        try {
          events = await openChatStream({ ...config, model: second.reservation.model }, built.messages, stop.signal, options.fetchImpl)
        } catch (e) {
          const failure = failureOf(e)
          const aborted = failure.reason === 'aborted'
          await closePending(aborted ? 'stopped' : 'failed', null)
          await store(aborted ? 'stopped' : 'failed')
          if (!aborted) {
            console.warn(`[ai] 조사의 종합을 공급자가 거절했다: ${failure.reason}`)
            write('error', { error: aiProviderFailureError(failure.reason), reason: failure.reason, retryAfter: failure.retryAfterSeconds })
          }
          return
        }
        try {
          for await (const event of events) {
            if (event.type === 'end') {
              usage = event.usage
              if (event.finishReason === 'length') truncated = true
              break
            }
            const room = cap - answer.length
            const text = event.text.length > room ? event.text.slice(0, room) : event.text
            if (text !== '') {
              write('delta', { text })
              answer += text
            }
            if (event.text.length > room) {
              truncated = true
              break
            }
          }
          await closePending('completed', usage)
          const messageId = await store('completed')
          const quota = await aiQuotaViewFor(ctx.workspaceId, clock()).catch(() => null)
          write('done', {
            status: 'completed',
            truncated,
            usage,
            remaining: quota?.remaining ?? null,
            quota,
            sources: markCited(answer, sources),
            sessionId: opened.sessionId,
            messageId,
            model: second.reservation.model,
          })
        } catch (e) {
          const failure = failureOf(e)
          if (failure.reason === 'aborted') {
            await closePending('stopped', usage)
            await store('stopped')
          } else {
            await closePending('failed', null)
            await store('failed')
            console.warn(`[ai] 조사의 종합이 도중에 실패했다: ${failure.reason}`)
            write('error', { error: aiProviderFailureError(failure.reason), reason: failure.reason, retryAfter: failure.retryAfterSeconds })
          }
        }
      } catch (e) {
        // 뜻밖의 오류(DB 따위) — 열린 예약은 셈에서 빼고 답은 failed 로(받은 것이 없다)
        console.error(`[ai] 조사가 중간에 실패했다: ${e instanceof Error ? e.message : String(e)}`)
        await closePending('failed', null)
        answer = ''
        await store('failed')
        write('error', { error: 'ai_provider_failed', reason: 'network', retryAfter: null })
      } finally {
        signal.removeEventListener('abort', onAbort)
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
