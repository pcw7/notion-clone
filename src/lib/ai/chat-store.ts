/**
 * AI 채팅의 저장 · 문맥 읽기 · 내 AI 지시 · 피드백 · 대화 검색 · 고정 · 답을 페이지로 · 출처 여러 개 — DB (AI-6 · QA-1 · QA-3 · QA-4 · F-10-17 ·
 * F-10-22 · F-10-06)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [보강 QA-0] ③ ⑤ ⑥ · [QA-3] · [QA-4] · [보강 FI-0] ③ · 마이그레이션 0148 · 0167 · 0169 · 0170 ·
 * 0171(붙인 파일 — 저장 · 구절은 `chat-files.ts` · 여기서는 질문에 묶고 다시 열 때 칩을 싣는다)
 *
 * **대화는 그 사람만의 것이다** — 모든 질의가 `workspace_id = ctx.workspaceId AND user_id = ctx.userId` 로 거른다. 남의 대화 id 는 없는 것과
 * 같다(`null` → 404). 부를 수 있는 사람은 AI 를 쓸 수 있는 사람(`canUseAi` — 게스트 · 위임 · API 토큰이 아니다).
 *
 * 문맥은 그 사람이 **지금** 볼 수 있는 것만 — 범위의 페이지 · `@` 페이지 · 출처 · 내 AI 지시 페이지 모두 AI-2 의 읽기(`readAskPage` — `view` ·
 * 살아 있는 페이지 · 제안 마크 밖의 원문)를 턴마다 다시 지난다(캐시하지 않는다). 출처는 앱의 검색(`searchPages` — 권한 필터와 범위 필터가 같은
 * `WHERE` 에 · 휴지통 없음)으로 찾는다. 색인은 페이지 단위다(`search_document` 한 줄 = 페이지 하나) — 블록 단위의 구절(QA-2)은 다시 읽은 원문에서
 * `chat-prompt.ts` 가 고른다. 페이지 안의 블록은 페이지의 `view` 를 따르고(블록 단위 권한은 없다 — 정본 SB-0), 그보다 좁은 것은 읽기가 이미
 * 뺐다: 원본 페이지를 볼 수 없는 동기화 사본(SB-5 · SY10 — `expandSyncedForReader`) · 넣자는 제안 글 · 하위 페이지 · 데이터베이스 참조의 이름.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { entitlement } from '../billing/entitlement.ts'
import { openPageBody } from '../block/body-write.ts'
import { createPageIn, PageError, plainTitleOf, titleFromPlainText } from '../block/page.ts'
import { textRun } from '../contracts/rich-text.ts'
import { withCommandTransaction, withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { wrapUnknownTypes, type EditorBlock } from '../editor/document.ts'
import { docToPm } from '../editor/pm-adapter.ts'
import { asBlockId, isUuid } from '../ids.ts'
import { effectiveCaps, membersWith, readableScopes } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { searchPages } from '../search/search.ts'
import { isMyTeamspaceIn } from '../workspace/teamspace.ts'
import { readAskPage, readAskPageIn, viewableTitleIn } from './ask-context.ts'
import { bindChatFiles, chatFilesByMessage } from './chat-files.ts'
import { chatAnswerBlocks } from './chat-page.ts'
import { CHAT_MAX_HISTORY, chatSearchQueries, chatSearchTerms, instructionsPlainOf, instructionsTextOf, type ChatFoundPage, type ChatTurn } from './chat-prompt.ts'
import {
  CHAT_LIST_LIMIT,
  CHAT_PIN_MAX,
  CHAT_SCOPE_HEADS_MAX,
  CHAT_SEARCH_LIMIT,
  RESEARCH_SOURCES_MAX,
  WORKSPACE_SCOPE,
  chatFoundMax,
  chatScopeItems,
  chatScopeOf,
  chatSearchSnippet,
  chatTitleOf,
  isFileSource,
  normalizeChatSearch,
  normalizeChatTitle,
  parseChatFeedback,
  parseChatScope,
  readChatSources,
  type ChatFeedback,
  type ChatMessageStatus,
  type ChatMessageView,
  type ChatScope,
  type ChatScopeItemView,
  type ChatSearchHit,
  type ChatSessionSummary,
  type ChatSessionView,
  type ChatSource,
} from './chat-shared.ts'
import { mergeResearchPages, researchTerms } from './research.ts'
import type { TokenUsage } from './sse.ts'
import { canUseAi } from './usage.ts'

type Reader = Pick<Tx, 'query' | 'queryMaybe'>

/** 저장하는 답의 최대 글자(DB CHECK 20,000). */
export const CHAT_CONTENT_MAX = 20000
/** 다시 열 때 읽는 메시지 수(최근 것). */
const OPEN_MESSAGES_LIMIT = 400

type SessionRow = { id: string; title: string; scope: unknown; updated_at: Date; model: string | null; pinned_at: Date | null }

const SESSION_COLUMNS = 'id, title, scope, updated_at, model, pinned_at'

/** 저장된 범위(0148 · 0167 · 0170 CHECK 을 지난 것) — 요청과 같은 읽기(QA-4 의 `sources` 도) · 틀리면 워크스페이스 전체. */
const scopeOf = (raw: unknown): ChatScope => parseChatScope(raw) ?? WORKSPACE_SCOPE

const summaryOf = (row: SessionRow): ChatSessionSummary => ({
  id: row.id,
  title: row.title,
  scope: scopeOf(row.scope),
  updatedAt: row.updated_at.toISOString(),
  model: row.model,
  pinnedAt: row.pinned_at === null ? null : row.pinned_at.toISOString(),
})

// ── 대화 ──────────────────────────────────────────────────────────────

/**
 * 내 대화 목록 — 고정한 것(고정한 시각의 내림차순 · 10개까지 · QA-3) 다음에 고정하지 않은 것을 최근 것부터(50). AI 를 쓸 수 없는 사람은 빈 목록.
 */
export async function listChatSessions(ctx: SessionContext): Promise<ChatSessionSummary[]> {
  if (!canUseAi(ctx)) return []
  const rows = await withReadTransaction(async (tx) => [
    ...(await tx.query<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM ai_chat_session
        WHERE workspace_id = $1 AND user_id = $2 AND pinned_at IS NOT NULL
        ORDER BY pinned_at DESC, id DESC LIMIT $3`,
      [ctx.workspaceId, ctx.userId, CHAT_PIN_MAX],
    )),
    ...(await tx.query<SessionRow>(
      `SELECT ${SESSION_COLUMNS} FROM ai_chat_session
        WHERE workspace_id = $1 AND user_id = $2 AND pinned_at IS NULL
        ORDER BY updated_at DESC, id DESC LIMIT $3`,
      [ctx.workspaceId, ctx.userId, CHAT_LIST_LIMIT],
    )),
  ])
  return rows.map(summaryOf)
}

/**
 * 내 대화 찾기(정본 [QA-3]) — 제목 **과** 메시지 글(질문 · 답 — 빈 결과의 알림은 그 사람이 쓴 것도 모델의 답도 아니라 뺀다)에서 찾는 말이 든
 * 대화 · 최근 것부터 20개 · 걸린 메시지가 있으면 가장 최근 것의 둘레 한 줄. **그 사람의 대화만** — 주인 조건이 찾기의 두 갈래 모두 같은
 * `WHERE` 에 있다(찾은 뒤에 거르지 않는다 — 결정 769 ①). 대소문자를 가리지 않는다(`lower`) · pg_bigm 2-gram 이라 한국어 두 글자도 걸린다
 * (마이그레이션 0169 ④ — 인덱스의 식과 같다). 빈 검색어 · AI 를 쓸 수 없는 사람은 빈 목록.
 */
export async function searchChatSessions(ctx: SessionContext, raw: unknown): Promise<ChatSearchHit[]> {
  const q = normalizeChatSearch(raw)
  if (q === null || !canUseAi(ctx)) return []
  const rows = await withReadTransaction((tx) =>
    tx.query<SessionRow & { hit: string | null }>(
      `WITH hits AS (
         SELECT s.id FROM ai_chat_session s
          WHERE s.workspace_id = $1 AND s.user_id = $2 AND lower(s.title) LIKE likequery(lower($3))
         UNION
         SELECT m.session_id FROM ai_chat_message m JOIN ai_chat_session s ON s.id = m.session_id
          WHERE s.workspace_id = $1 AND s.user_id = $2 AND m.status IS DISTINCT FROM 'no_sources' AND lower(m.content) LIKE likequery(lower($3))
       )
       SELECT s.id, s.title, s.scope, s.updated_at, s.model, s.pinned_at,
              (SELECT m.content FROM ai_chat_message m
                WHERE m.session_id = s.id AND m.status IS DISTINCT FROM 'no_sources' AND lower(m.content) LIKE likequery(lower($3))
                ORDER BY m.seq DESC LIMIT 1) AS hit
         FROM hits h JOIN ai_chat_session s ON s.id = h.id
        ORDER BY s.updated_at DESC, s.id DESC LIMIT $4`,
      [ctx.workspaceId, ctx.userId, q, CHAT_SEARCH_LIMIT],
    ),
  )
  return rows.map((r) => ({ ...summaryOf(r), snippet: r.hit === null ? null : chatSearchSnippet(r.hit, q) }))
}

async function ownSessionIn(db: Reader, ctx: SessionContext, sessionId: string): Promise<SessionRow | null> {
  if (!isUuid(sessionId)) return null
  return db.queryMaybe<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM ai_chat_session WHERE id = $1 AND workspace_id = $2 AND user_id = $3`, [
    sessionId,
    ctx.workspaceId,
    ctx.userId,
  ])
}

/** 내 대화 하나(이어 가기 전에 묻는다) — 남의 것 · 없는 것은 null. */
export async function findOwnChatSession(ctx: SessionContext, sessionId: string): Promise<ChatSessionSummary | null> {
  if (!canUseAi(ctx)) return null
  const row = await withReadTransaction((tx) => ownSessionIn(tx, ctx, sessionId))
  return row === null ? null : summaryOf(row)
}

/** 출처 페이지 중 그 사람이 **지금** 볼 수 있는 살아 있는 것(사용량 기록의 페이지도 — AI-7). */
export async function viewablePagesIn(tx: Tx, ctx: SessionContext, pageIds: readonly string[]): Promise<Set<string>> {
  if (pageIds.length === 0) return new Set()
  const scopes = await readableScopes(tx, ctx)
  if (scopes.length === 0) return new Set()
  const rows = await tx.query<{ id: string }>(
    `SELECT id FROM block
      WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live' AND perm_scope_id = ANY($3::uuid[])`,
    [pageIds, ctx.workspaceId, scopes],
  )
  return new Set(rows.map((r) => r.id))
}

/**
 * 내 대화를 연다 — 메시지(차례대로) · 출처 · `@` 페이지마다 지금 볼 수 있는가(못 보면 제목 없이) · 답의 피드백 · 범위의 이름(페이지 제목 ·
 * 내가 멤버인 팀스페이스의 이름 — 아니면 null) · 범위가 고른 출처마다 지금 볼 수 있는가와 그때만 제목(QA-4). 남의 것 · 없는 것은 null.
 */
export async function getChatSession(ctx: SessionContext, sessionId: string): Promise<ChatSessionView | null> {
  if (!canUseAi(ctx)) return null
  return withReadTransaction(async (tx) => {
    const session = await ownSessionIn(tx, ctx, sessionId)
    if (session === null) return null
    const rows = (
      await tx.query<{
        id: string
        role: 'user' | 'assistant'
        content: string
        status: ChatMessageStatus | null
        sources: unknown
        model: string | null
        mentions: string[]
        skill_id: string | null
        feedback: ChatFeedback | null
      }>(
        // 답을 쓴 모델은 원장의 것(AI-7 — 턴마다 다를 수 있다)
        `SELECT m.id, m.role, m.content, m.status, m.sources, u.model, m.mentions, m.skill_id, m.feedback
           FROM ai_chat_message m LEFT JOIN ai_usage u ON u.id = m.usage_id
          WHERE m.session_id = $1 ORDER BY m.seq DESC LIMIT $2`,
        [session.id, OPEN_MESSAGES_LIMIT],
      )
    ).reverse()
    const sourcesOf = rows.map((r) => readChatSources(r.sources))
    const scope = scopeOf(session.scope)
    const scoped = chatScopeItems(scope)
    const mentioned = rows.flatMap((r) => r.mentions)
    const skillIds = rows.flatMap((r) => (r.skill_id === null ? [] : [r.skill_id]))
    const sourcePages = sourcesOf.flat().flatMap((s) => (isFileSource(s) ? [] : [s.pageId]))
    const viewable = await viewablePagesIn(tx, ctx, [...new Set([...sourcePages, ...mentioned, ...skillIds, ...scoped.pageIds])])
    // 붙인 파일(FI-1) — 질문마다의 칩 · 파일 출처는 그 파일이 아직 있을 때만 누를 수 있다(지웠으면 "지운 파일") · 볼 수 없게 된 페이지의
    // 파일 · 바이트를 비운 그림은 그 까닭과 함께 누를 수 없다(FI-4)
    const files = await chatFilesByMessage(tx, ctx, session.id)
    const fileState = new Map([...files.values()].flat().map((f) => [f.id, f.unavailable ?? null] as const))
    // 볼 수 없게 된 페이지의 파일은 이름도 싣지 않는다(답에 적힌 출처의 이름 — 새지 않게)
    const fileSource = (attachmentId: string) => {
      const state = fileState.get(attachmentId)
      if (state === undefined) return { viewable: false }
      if (state === null) return { viewable: true }
      return state === 'unviewable' ? { title: '', viewable: false, gone: state } : { viewable: false, gone: state }
    }
    // 볼 수 있는 `@` 페이지 · 범위의 페이지의 제목(못 보는 것은 묻지 않는다 — 제목이 새지 않게)
    const titled = [...new Set([...mentioned, ...skillIds, ...scoped.pageIds])].filter((id) => viewable.has(id))
    const titles = new Map(
      titled.length === 0
        ? []
        : (await tx.query<{ id: string; properties: { title?: unknown } | null }>(`SELECT id, properties FROM block WHERE id = ANY($1::uuid[])`, [titled])).map((r) => [
            r.id,
            plainTitleOf(r.properties),
          ]),
    )
    // 범위의 팀스페이스 — 내가 멤버인 보관되지 않은 것만 이름을 묻는다(QA-4 — 하나씩 · 아니면 이름 없이)
    const teamNames = new Map<string, string>()
    for (const teamspaceId of scoped.teamspaceIds) {
      if (!(await isMyTeamspaceIn(tx, ctx, teamspaceId))) continue
      const team = await tx.queryMaybe<{ name: string }>(`SELECT name FROM teamspace WHERE id = $1`, [teamspaceId])
      if (team !== null) teamNames.set(teamspaceId, team.name)
    }
    const scopeItems: ChatScopeItemView[] = [
      ...scoped.pageIds.map((id) => ({ kind: 'page' as const, id, title: titles.get(id) ?? null, viewable: viewable.has(id) && titles.has(id) })),
      ...scoped.teamspaceIds.map((id) => ({ kind: 'teamspace' as const, id, title: teamNames.get(id) ?? null, viewable: teamNames.has(id) })),
    ]
    const scopeTitle = scope.kind === 'page' || scope.kind === 'teamspace' ? (scopeItems[0]?.title ?? null) : null
    const messages: ChatMessageView[] = rows.map((r, i) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      status: r.status,
      sources: sourcesOf[i]!.map((s) => ({ ...s, ...(isFileSource(s) ? fileSource(s.attachmentId) : { viewable: viewable.has(s.pageId) }) })),
      ...(r.role === 'assistant'
        ? { model: r.model, feedback: r.feedback }
        : {
            mentions: r.mentions.map((pageId) => ({ pageId, title: titles.get(pageId) ?? null, viewable: viewable.has(pageId) })),
            // 쓴 스킬(SK-3) — 지금 볼 수 있을 때만 제목(아니면 "볼 수 없는 스킬")
            ...(r.skill_id === null ? {} : { skill: { pageId: r.skill_id, title: viewable.has(r.skill_id) ? (titles.get(r.skill_id) ?? null) : null, viewable: viewable.has(r.skill_id) } }),
            ...(files.has(r.id) ? { attachments: files.get(r.id)! } : {}),
          }),
    }))
    return { ...summaryOf(session), messages, scopeTitle, scopeItems }
  })
}

export type ChatSessionCommand<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: 'not_found' | 'invalid_title' }

/** 이름을 바꾼다 — 그 사람의 대화만 · 1~60자(공백을 접는다). */
export async function renameChatSession(ctx: SessionContext, sessionId: string, raw: unknown): Promise<ChatSessionCommand<ChatSessionSummary>> {
  if (!canUseAi(ctx) || !isUuid(sessionId)) return { ok: false, reason: 'not_found' }
  const title = normalizeChatTitle(raw)
  if (title === null) return { ok: false, reason: 'invalid_title' }
  return withCommandTransaction(async (tx): Promise<ChatSessionCommand<ChatSessionSummary>> => {
    const row = await tx.queryMaybe<SessionRow>(
      `UPDATE ai_chat_session SET title = $4 WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING ${SESSION_COLUMNS}`,
      [sessionId, ctx.workspaceId, ctx.userId, title],
    )
    return row === null ? { ok: false, reason: 'not_found' } : { ok: true, value: summaryOf(row) }
  })
}

/** 지운다 — 대화와 메시지가 없어진다(원장은 남는다). 그 사람의 것이 아니면 false. */
export async function deleteChatSession(ctx: SessionContext, sessionId: string): Promise<boolean> {
  if (!canUseAi(ctx) || !isUuid(sessionId)) return false
  return withTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ id: string }>(
      `DELETE FROM ai_chat_session WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING id`,
      [sessionId, ctx.workspaceId, ctx.userId],
    )
    return row !== null
  })
}

export type ChatPinResult = { readonly ok: true; readonly value: ChatSessionSummary } | { readonly ok: false; readonly reason: 'not_found' | 'pin_limit' }

/**
 * 고정 · 풀기(정본 [QA-3]) — 그 사람의 대화만(아니면 `not_found`). 고정한 것을 다시 고정하면 그대로(시각 · 자리를 바꾸지 않는다). 고정은 대화의
 * 고친 시각을 바꾸지 않는다(대화가 아니다). 한 사람 · 한 워크스페이스에 10개까지 — 넘으면 `pin_limit`. 그 사람의 잠금을 잡고 센다(둘이 함께
 * 11번째를 고정하지 못하게 — DB 트리거 `tg_ai_chat_session_pin_limit` 는 마지막 그물).
 */
export async function setChatPinned(ctx: SessionContext, sessionId: string, pinned: boolean): Promise<ChatPinResult> {
  if (!canUseAi(ctx) || !isUuid(sessionId)) return { ok: false, reason: 'not_found' }
  return withCommandTransaction(async (tx): Promise<ChatPinResult> => {
    await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('ai-chat-pin:' || $1 || ':' || $2, 0))`, [ctx.workspaceId, ctx.userId])
    const own = await ownSessionIn(tx, ctx, sessionId)
    if (own === null) return { ok: false, reason: 'not_found' }
    if (pinned && own.pinned_at === null) {
      const { n } = await tx.queryOne<{ n: number }>(
        `SELECT count(*)::int AS n FROM ai_chat_session WHERE workspace_id = $1 AND user_id = $2 AND pinned_at IS NOT NULL`,
        [ctx.workspaceId, ctx.userId],
      )
      if (n >= CHAT_PIN_MAX) return { ok: false, reason: 'pin_limit' }
    }
    const row = await tx.queryOne<SessionRow>(
      `UPDATE ai_chat_session SET pinned_at = CASE WHEN $2::boolean THEN COALESCE(pinned_at, GREATEST(now(), created_at)) ELSE NULL END
        WHERE id = $1 RETURNING ${SESSION_COLUMNS}`,
      [own.id, pinned],
    )
    return { ok: true, value: summaryOf(row) }
  })
}

export type ChatSavePageResult =
  | { readonly ok: true; readonly value: { readonly pageId: string; readonly linked: number; readonly unlinked: number } }
  | { readonly ok: false; readonly reason: 'forbidden' | 'invalid_input' | 'not_found' | 'parent_not_found' | 'cannot_create' | 'too_deep' }

/** "페이지로 저장" 의 본문 — `{ parentPageId?: uuid | null }`(없거나 null 이면 개인 페이지 최상위). 모양이 틀리면 undefined. */
function parseSaveTarget(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  if (!Object.keys(r).every((k) => k === 'parentPageId')) return undefined
  if (r.parentPageId === undefined || r.parentPageId === null) return null
  return typeof r.parentPageId === 'string' && isUuid(r.parentPageId) ? r.parentPageId.toLowerCase() : undefined
}

/**
 * 답을 새 페이지로 저장한다(정본 [QA-3]) — 그 사람의 대화의 **답**만(남의 것 · 질문 · 빈 결과의 알림 · 글 없는 답 · 없는 것은 `not_found`).
 *
 *   · 자리 — 기본은 **그 사람의 개인 페이지 최상위**(대화가 그 사람만의 것이라 저장한 것도 먼저 그 사람만 본다 · 옮기고 나누는 것은 사람이
 *     정한다). 부모 페이지를 고르면 그 페이지를 지금 볼 수 있어야 하고(아니면 · 휴지통 · 없으면 `parent_not_found` — 있는지 새지 않는다) 그 아래에
 *     만들 수 있어야 한다(`create_child` — 아니면 `cannot_create`). 만드는 것은 앱의 페이지 만들기 그대로(`createPageIn` — 잠근 부모에서
 *     `create_child` 를 다시 본다 · 깊이 상한).
 *   · 제목 = 대화의 제목(첫 질문 · 바꿨으면 바꾼 이름). 본문 = AI-2 와 같은 변환(`chat-page.ts`) · 인용 `[n]` 은 **저장하는 순간** 볼 수 있는
 *     출처만 그 구절의 블록 링크(다시 본다 — 저장된 출처를 믿지 않는다 · 결정 769 ②) · 아니면 글 그대로.
 *   · 보통의 쓰기다 — 그 사람의 명령(본문 출처 `api` — AI 가 서버에서 쓴 `ai` 가 아니다: 사람이 읽고 고른 답이다 · 정본 [보강 AI-1] ⑥) ·
 *     만든 사람 · 활동 · 웹훅 모두 페이지 만들기의 것. AI 가 썼다는 표지는 두지 않는다.
 *   · 공급자를 부르지 않는다 — 응답을 쓰지 않고 스위치를 보지 않는다(지난 대화를 읽는 것과 같다). 게스트 · 위임 · API 토큰은 `forbidden`.
 */
export async function saveChatAnswerAsPage(ctx: SessionContext, messageId: string, raw: unknown): Promise<ChatSavePageResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  const parentPageId = parseSaveTarget(raw)
  if (parentPageId === undefined) return { ok: false, reason: 'invalid_input' }
  if (!isUuid(messageId)) return { ok: false, reason: 'not_found' }
  try {
    return await withCommandTransaction(async (tx): Promise<ChatSavePageResult> => {
      const answer = await tx.queryMaybe<{ content: string; sources: unknown; title: string }>(
        `SELECT m.content, m.sources, s.title FROM ai_chat_message m JOIN ai_chat_session s ON s.id = m.session_id
          WHERE m.id = $1 AND m.role = 'assistant' AND m.status <> 'no_sources' AND s.workspace_id = $2 AND s.user_id = $3`,
        [messageId.toLowerCase(), ctx.workspaceId, ctx.userId],
      )
      if (answer === null || answer.content.trim() === '') return { ok: false, reason: 'not_found' }
      if (parentPageId !== null) {
        const live = await tx.queryMaybe<{ one: number }>(
          `SELECT 1 AS one FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
          [parentPageId, ctx.workspaceId],
        )
        const caps = live === null ? null : await effectiveCaps(tx, ctx, parentPageId)
        if (caps === null || !can(caps, 'view')) return { ok: false, reason: 'parent_not_found' }
        if (!can(caps, 'create_child')) return { ok: false, reason: 'cannot_create' }
      }
      // 파일의 출처(FI-1)는 페이지가 아니다 — 그 `[n]` 은 글 그대로(파일의 글 · 이름을 새 페이지에 싣지 않는다 · FI-0 ⑥)
      const stored = readChatSources(answer.sources).flatMap((s) => (isFileSource(s) ? [] : [s]))
      const viewable = await viewablePagesIn(tx, ctx, [...new Set(stored.map((s) => s.pageId))])
      const converted = chatAnswerBlocks(
        ctx.workspaceId,
        answer.content,
        stored.map((s) => ({ n: s.n, pageId: s.pageId, ...(s.blockId === undefined ? {} : { blockId: s.blockId }), viewable: viewable.has(s.pageId) })),
      )
      const title = titleFromPlainText(answer.title)
      const page = await createPageIn(tx, ctx, parentPageId === null ? { privateTop: true, title } : { parentPageId: asBlockId(parentPageId), title })
      if (converted.blocks.length > 0) {
        const body = await openPageBody(tx, ctx, page.id)
        const next = docToPm(wrapUnknownTypes({ blocks: converted.blocks }))
        body.change((tr) => {
          tr.replaceWith(0, tr.doc.content.size, next.content)
        })
        const written = await body.finish()
        if (!written.ok) throw new Error(`답을 새 페이지의 본문으로 쓰지 못했다(${written.reason})`)
      }
      return { ok: true, value: { pageId: page.id, linked: converted.linked, unlinked: converted.unlinked } }
    })
  } catch (e) {
    // 잠근 부모에서 다시 본 것(그사이 휴지통 · 권한) · 깊이 상한 — 페이지 만들기의 거부
    if (e instanceof PageError) return { ok: false, reason: e.code === 'too_deep' ? 'too_deep' : 'parent_not_found' }
    throw e
  }
}

// ── 턴 ────────────────────────────────────────────────────────────────

/** 앞선 턴 — 질문과 그 답(실패 · 빈 답 · 빈 결과(QA-2 — 모델의 답이 아니다)는 뺀다) · 오래된 것부터 · 최근 `CHAT_MAX_HISTORY` 개. */
export async function loadChatHistory(ctx: SessionContext, sessionId: string): Promise<ChatTurn[]> {
  return withReadTransaction(async (tx) => {
    const session = await ownSessionIn(tx, ctx, sessionId)
    if (session === null) return []
    const rows = (
      await tx.query<{ role: 'user' | 'assistant'; content: string; status: ChatMessageStatus | null }>(
        `SELECT role, content, status FROM ai_chat_message WHERE session_id = $1 ORDER BY seq DESC LIMIT $2`,
        [session.id, CHAT_MAX_HISTORY * 4],
      )
    ).reverse()
    const turns: ChatTurn[] = []
    let question: string | null = null
    for (const r of rows) {
      if (r.role === 'user') {
        question = r.content
        continue
      }
      if (question !== null && r.status !== 'failed' && r.status !== 'no_sources' && r.content.trim() !== '') turns.push({ question, answer: r.content })
      question = null
    }
    return turns.slice(-CHAT_MAX_HISTORY)
  })
}

/**
 * 턴을 연다 — 첫 턴이면 대화를 만들고(제목 = 첫 질문) 아니면 범위 · 모델 · 시각을 고친다 · 질문을 적는다. 그사이 대화가 지워졌으면 null.
 *
 * @param input.scope 이 턴에 실제로 쓴 범위(QA-4 — 볼 수 없어 뺀 출처는 없다) · 한 뜻에 한 꼴로 다시 맞춘다(겹침 · 하나면 옛 꼴). 출처가 10개를
 *   넘으면 **던진다**(아무것도 쓰지 않는다 — 요청은 이미 400 으로 막혔다 · DB CHECK 이 마지막 그물).
 * @param input.model 이 대화에 남길 모델(AI-7) — null 은 자동. 허용인지는 게이트가 이미 봤다.
 * @param input.mentions 질문에 남길 `@` 페이지(QA-1 · 셋까지) — 볼 수 있는지와 상관없이 고른 그대로(다시 열 때 지금 볼 수 있는지 본다).
 * @param input.attachments 이 질문에 붙인 파일(FI-1 · 넷까지) — 그 사람의 초안을 이 질문에 묶는다(같은 트랜잭션 · 그사이 지운 것은 빠진다).
 */
export async function startChatTurn(
  ctx: SessionContext,
  input: {
    readonly sessionId: string | null
    readonly question: string
    readonly scope: ChatScope
    readonly model: string | null
    readonly mentions?: readonly string[]
    readonly attachments?: readonly string[]
    /** 이 질문에서 고른 스킬(SK-3) — 기록(`skill_id` · 곧 skill_invocation_log). 읽고 판정한 것은 부르는 쪽이 이미 했다. */
    readonly skill?: string | null
  },
): Promise<{ readonly sessionId: string; readonly title: string; readonly created: boolean; readonly messageId: string } | null> {
  const items = chatScopeItems(input.scope)
  const scope = chatScopeOf(items.pageIds, items.teamspaceIds)
  if (scope === null) throw new Error(`대화의 범위가 틀렸다(출처 ${items.pageIds.length + items.teamspaceIds.length}개 — 10개까지 · uuid)`)
  return withTransaction(async (tx) => {
    let sessionId = input.sessionId
    let title: string
    const created = sessionId === null
    if (sessionId === null) {
      sessionId = randomUUID()
      title = chatTitleOf(input.question)
      await tx.query(
        `INSERT INTO ai_chat_session (id, workspace_id, user_id, title, scope, model) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
        [sessionId, ctx.workspaceId, ctx.userId, title, JSON.stringify(scope), input.model],
      )
    } else {
      const row = await tx.queryMaybe<{ title: string }>(
        `UPDATE ai_chat_session SET scope = $4::jsonb, model = $5, updated_at = GREATEST(now(), created_at)
          WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING title`,
        [sessionId, ctx.workspaceId, ctx.userId, JSON.stringify(scope), input.model],
      )
      if (row === null) return null
      title = row.title
    }
    const messageId = randomUUID()
    await tx.query(`INSERT INTO ai_chat_message (id, session_id, role, content, mentions, skill_id) VALUES ($1, $2, 'user', $3, $4::uuid[], $5)`, [
      messageId,
      sessionId,
      input.question,
      [...(input.mentions ?? [])],
      input.skill ?? null,
    ])
    await bindChatFiles(tx, ctx, sessionId, messageId, input.attachments ?? [])
    return { sessionId, title, created, messageId }
  })
}

const tokens = (n: number | null | undefined): number | null => (typeof n === 'number' && Number.isInteger(n) && n >= 0 ? Math.min(n, 2_000_000_000) : null)

/** 답을 적는다 — 그 상태 · 받은 데까지 · 출처 · 토큰 · 원장의 응답. 그사이 대화가 지워졌으면 적지 않는다(null). */
export async function finishChatTurn(
  ctx: SessionContext,
  input: {
    readonly sessionId: string
    readonly usageId: string
    readonly status: ChatMessageStatus
    readonly content: string
    readonly sources: readonly ChatSource[]
    readonly usage: TokenUsage | null
  },
): Promise<string | null> {
  return withTransaction(async (tx) => {
    const id = randomUUID()
    const row = await tx.queryMaybe<{ id: string }>(
      `INSERT INTO ai_chat_message (id, session_id, role, content, sources, status, input_tokens, output_tokens, usage_id)
       SELECT $1, s.id, 'assistant', $4, $5::jsonb, $6, $7, $8, $9 FROM ai_chat_session s
        WHERE s.id = $2 AND s.workspace_id = $3 AND s.user_id = $10
       RETURNING id`,
      [
        id,
        input.sessionId,
        ctx.workspaceId,
        input.content.slice(0, CHAT_CONTENT_MAX),
        // 보통의 답은 여덟까지 지었다 · 조사의 답(RS-1)은 열여섯까지 — 지을 때 이미 그 안이다(DB CHECK 16 이 마지막 그물)
        JSON.stringify(input.sources.slice(0, RESEARCH_SOURCES_MAX)),
        input.status,
        tokens(input.usage?.inputTokens),
        tokens(input.usage?.outputTokens),
        input.usageId,
        ctx.userId,
      ],
    )
    if (row === null) return null
    await tx.query(`UPDATE ai_chat_session SET updated_at = GREATEST(now(), created_at) WHERE id = $1`, [input.sessionId])
    return row.id
  })
}

/** 범위 고르개의 페이지 — 그 사람이 지금 볼 수 있는 살아 있는 페이지의 제목. 아니면 null(화면은 워크스페이스 전체로 돌아간다). */
export async function chatScopePageOf(ctx: SessionContext, pageId: string): Promise<{ readonly id: string; readonly title: string } | null> {
  if (!isUuid(pageId)) return null
  return withReadTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ id: string; properties: { title?: unknown } | null }>(
      `SELECT id, properties FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
      [pageId.toLowerCase(), ctx.workspaceId],
    )
    if (row === null || !can(await effectiveCaps(tx, ctx, row.id), 'view')) return null
    return { id: row.id, title: plainTitleOf(row.properties) }
  })
}

// ── 문맥 ──────────────────────────────────────────────────────────────

/**
 * 출처 찾기의 결과 — 범위의 페이지(머리부터 한 구절씩 · 페이지 범위면 [1] 하나 · 출처 여러 개면 고른 차례로 넷까지) · `@` 페이지 · 검색이 범위
 * 안에서 찾은 것. 모두 지금 볼 수 있고 겹치지 않는다.
 */
export type ChatSourcesFound = {
  readonly terms: string[]
  readonly scopePages: ChatFoundPage[]
  readonly mentions: ChatFoundPage[]
  readonly found: ChatFoundPage[]
  /** 이 턴에 실제로 쓴 범위(QA-4 — 고른 출처 중 지금 볼 수 없는 것을 뺐다 · 하나만 남으면 옛 꼴 · 대화에 이것을 남긴다). */
  readonly scope: ChatScope
  /** 고른 출처 중 지금 볼 수 없어 이 턴에서 뺀 것(QA-4) — 보낸 사람이 보낸 id 뿐(제목 · 이름은 싣지 않는다). */
  readonly dropped: { readonly pageIds: readonly string[]; readonly teamspaceIds: readonly string[] }
}

export type ChatSourcesResult = { readonly ok: true; readonly value: ChatSourcesFound } | { readonly ok: false; readonly reason: 'not_found' | 'plan_required' }

const NONE_DROPPED = { pageIds: [], teamspaceIds: [] } as const

export type ScopeCheck =
  | { readonly ok: false; readonly reason: 'not_found' | 'plan_required' }
  | {
      readonly ok: true
      readonly scopePages: ChatFoundPage[]
      readonly scope: ChatScope
      readonly dropped: ChatSourcesFound['dropped']
      readonly filters?: { readonly within?: string; readonly teamspace?: string }
      readonly union?: { readonly pageIds: readonly string[]; readonly teamspaceIds: readonly string[] }
    }

/**
 * 출처 여러 개(정본 [QA-4]) — 고른 것마다 **지금** 다시 본다: 페이지는 볼 수 있는 살아 있는 것(`viewablePagesIn` — 검색과 같은 권한 스코프) ·
 * 팀스페이스는 내가 멤버인 보관되지 않은 것. 못 보는 것은 **이 턴에서 뺀다**(id 만 돌려준다 — 화면이 한 번 말한다). 남은 것이 없으면 하나짜리
 * 범위와 같다(`not_found`). 남은 팀스페이스가 있으면 검색의 팀스페이스 필터와 같은 권리(아니면 `plan_required`). 머리는 남은 페이지의 고른
 * 차례로 넷까지(`readAskPage` 로 다시 읽는다 — 그사이 못 보게 됐으면 그것도 뺀다). 찾기는 남은 것 모두의 합집합(페이지는 자기 · 하위).
 */
async function checkSourcesScope(ctx: SessionContext, scope: Extract<ChatScope, { kind: 'sources' }>): Promise<ScopeCheck> {
  const checked = await withReadTransaction(async (tx) => {
    const viewable = await viewablePagesIn(tx, ctx, scope.pageIds)
    const teams: string[] = []
    for (const id of scope.teamspaceIds) if (await isMyTeamspaceIn(tx, ctx, id)) teams.push(id)
    const planned = teams.length === 0 || (await entitlement(ctx.workspaceId, 'search.teamspace_filter', tx))
    return { pages: scope.pageIds.filter((id) => viewable.has(id)), teams, planned }
  })
  const scopePages: ChatFoundPage[] = []
  const pages: string[] = []
  for (const pageId of checked.pages) {
    if (scopePages.length < CHAT_SCOPE_HEADS_MAX) {
      const page = await readAskPage(ctx, pageId)
      if (page === null) continue
      scopePages.push({ pageId, page })
    }
    pages.push(pageId)
  }
  if (pages.length + checked.teams.length === 0) return { ok: false, reason: 'not_found' }
  if (!checked.planned) return { ok: false, reason: 'plan_required' }
  return {
    ok: true,
    scopePages,
    scope: chatScopeOf(pages, checked.teams) ?? WORKSPACE_SCOPE,
    dropped: { pageIds: scope.pageIds.filter((id) => !pages.includes(id)), teamspaceIds: scope.teamspaceIds.filter((id) => !checked.teams.includes(id)) },
    union: { pageIds: pages, teamspaceIds: checked.teams },
  }
}

/** 범위를 지금 다시 본다 — 하나짜리(QA-1)는 못 보면 거부 · 출처 여러 개(QA-4)는 못 보는 것을 뺀다. 조사(RS-1)가 스트림을 열기 전에 먼저 부른다. */
export async function checkChatScope(ctx: SessionContext, scope: ChatScope): Promise<ScopeCheck> {
  return checkScope(ctx, scope)
}

async function checkScope(ctx: SessionContext, scope: ChatScope): Promise<ScopeCheck> {
  switch (scope.kind) {
    case 'workspace':
      return { ok: true, scopePages: [], scope, dropped: NONE_DROPPED }
    case 'page': {
      const page = await readAskPage(ctx, scope.pageId)
      if (page === null) return { ok: false, reason: 'not_found' }
      return { ok: true, scopePages: [{ pageId: scope.pageId, page }], scope, dropped: NONE_DROPPED, filters: { within: scope.pageId } }
    }
    case 'teamspace': {
      const refused = await withReadTransaction(async (tx) => {
        if (!(await isMyTeamspaceIn(tx, ctx, scope.teamspaceId))) return 'not_found' as const
        if (!(await entitlement(ctx.workspaceId, 'search.teamspace_filter', tx))) return 'plan_required' as const
        return null
      })
      if (refused !== null) return { ok: false, reason: refused }
      return { ok: true, scopePages: [], scope, dropped: NONE_DROPPED, filters: { teamspace: scope.teamspaceId } }
    }
    case 'sources':
      return checkSourcesScope(ctx, scope)
  }
}

/**
 * 출처 찾기(정본 [보강 QA-0] ③ ⑤ · [QA-4]) — 턴마다 처음부터:
 *
 *   ① 범위 — 페이지는 지금 볼 수 있어야(아니면 `not_found`) 출처 [1] · 팀스페이스는 내가 멤버인 보관되지 않은 것(아니면 `not_found`) + 검색의
 *      팀스페이스 필터와 같은 권리(`search.teamspace_filter` — 아니면 `plan_required`) · **출처 여러 개(QA-4)** 는 고른 것마다 다시 보고 못 보는
 *      것을 이 턴에서 뺀다(모두 못 보면 `not_found`) — 남은 페이지가 고른 차례로 넷까지 머리 · 찾기는 남은 것의 합집합
 *   ② `@` 페이지 — 하나씩 지금 볼 수 있는지 다시 읽는다(못 보면 말없이 빠진다 · 범위의 페이지와 겹치면 하나)
 *   ③ 검색 — 질문의 낱말로 먼저 모두(AND) · 모자라면 하나라도(OR) → 페이지만 · 넷까지(머리 · `@` 가 쓴 번호를 뺀 자리 — `chatFoundMax`).
 *      **범위는 검색 필터로 넘긴다** — 권한 술어와 같은 `WHERE` 에 든다(찾은 뒤에 거르지 않는다 — 작은 `LIMIT` 이 범위 밖의 것으로 차면 범위
 *      안의 것을 잃는다). 각 원문을 다시 읽는다.
 *
 * `exclude`(내 AI 지시 페이지)는 검색 결과에서만 뺀다.
 */
export async function findChatSources(
  ctx: SessionContext,
  question: string,
  options: { readonly scope?: ChatScope; readonly mentions?: readonly string[]; readonly exclude?: readonly string[] } = {},
): Promise<ChatSourcesResult> {
  const checked = await checkScope(ctx, options.scope ?? WORKSPACE_SCOPE)
  if (!checked.ok) return checked
  const { scopePages } = checked

  const taken = new Set<string>(scopePages.map((p) => p.pageId))
  const mentions: ChatFoundPage[] = []
  for (const pageId of options.mentions ?? []) {
    if (taken.has(pageId)) continue
    const page = await readAskPage(ctx, pageId)
    if (page === null) continue
    taken.add(pageId)
    mentions.push({ pageId, page })
  }

  const terms = chatSearchTerms(question)
  const skip = new Set([...taken, ...(options.exclude ?? [])])
  const want = chatFoundMax(scopePages.length, mentions.length)
  const ids: string[] = []
  for (const query of chatSearchQueries(terms)) {
    if (ids.length >= want) break
    const result = await searchPages(ctx, { query, kind: 'page', limit: want + skip.size, filters: checked.filters, union: checked.union })
    if (!result.ok) continue
    for (const hit of result.results.results) {
      if (ids.length >= want) break
      if (hit.kind === 'page' && !ids.includes(hit.pageId) && !skip.has(hit.pageId)) ids.push(hit.pageId)
    }
  }
  const found: ChatFoundPage[] = []
  for (const pageId of ids) {
    const page = await readAskPage(ctx, pageId)
    if (page !== null) found.push({ pageId, page })
  }
  return { ok: true, value: { terms, scopePages, mentions, found, scope: checked.scope, dropped: checked.dropped } }
}

/** 마감(`Date.now()` 의 ms)까지만 기다린다 — 넘으면 기다림을 그만두고(일은 계속 돈다) 돌아온다. 마감이 없으면 끝까지. */
async function untilDeadline(work: Promise<unknown>, deadlineAt: number | null): Promise<void> {
  if (deadlineAt === null) {
    await work
    return
  }
  work.catch(() => undefined)
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work.then(() => undefined), new Promise<void>((resolve) => (timer = setTimeout(resolve, Math.max(0, deadlineAt - Date.now()))))])
  clearTimeout(timer)
}

/**
 * 조사의 출처 찾기(RS-1 · 정본 [보강 RS-1] ②) — 원래 질문 + 확장 질의마다 Q&A 의 근거 찾기(`findChatSources` 의 ③)를 **같은 범위 · 같은 권한 필터**로
 * 병렬로 돌려 페이지를 합친다(`mergeResearchPages` — 질의 순서 · 한 질의 6 · 같은 페이지는 한 번 · 전체 16). 범위는 미리 본 것(`checkChatScope` — 스트림을 열기
 * 전에 못 보면 거부했다)을 받는다. `@` 페이지는 Q&A 와 같다(턴마다 다시 읽는다). 찾은 페이지는 모두 `readAskPage` 로 **다시 읽는다**(`view` · 살아 있는
 * 페이지 — 검색의 필터와 겹겹).
 *
 * `deadlineAt`(ms) — 넘으면 그때까지 끝난 질의 · 읽은 페이지로 돌아온다(③ 종합이 그것으로 간다).
 */
export async function findResearchSources(
  ctx: SessionContext,
  checked: Extract<ScopeCheck, { ok: true }>,
  queries: readonly string[],
  options: { readonly mentions?: readonly string[]; readonly exclude?: readonly string[]; readonly deadlineAt?: number | null } = {},
): Promise<ChatSourcesFound> {
  const deadlineAt = options.deadlineAt ?? null
  const { scopePages } = checked
  const taken = new Set<string>(scopePages.map((p) => p.pageId))
  const mentions: ChatFoundPage[] = []
  for (const pageId of options.mentions ?? []) {
    if (taken.has(pageId)) continue
    const page = await readAskPage(ctx, pageId)
    if (page === null) continue
    taken.add(pageId)
    mentions.push({ pageId, page })
  }
  const skip = new Set([...taken, ...(options.exclude ?? [])])

  // 질의마다 병렬 — 각자 자기 칸에 적는다(마감에 걸려도 끝난 칸은 쓴다)
  const slots: string[][] = queries.map(() => [])
  const searches = Promise.all(
    queries.map(async (query, i) => {
      const ids: string[] = []
      // 질의마다 순위대로 16까지 가져온다 — 합칠 때 한 질의가 **새로** 보태는 수를 6 으로 자른다(앞 질의와 겹치는 위쪽 순위를 건너뛰고 아래쪽을 보태게)
      for (const q of chatSearchQueries(chatSearchTerms(query))) {
        if (ids.length >= RESEARCH_SOURCES_MAX) break
        const result = await searchPages(ctx, { query: q, kind: 'page', limit: RESEARCH_SOURCES_MAX + skip.size, filters: checked.filters, union: checked.union })
        if (!result.ok) continue
        for (const hit of result.results.results) {
          if (ids.length >= RESEARCH_SOURCES_MAX) break
          if (hit.kind === 'page' && !ids.includes(hit.pageId) && !skip.has(hit.pageId)) ids.push(hit.pageId)
        }
      }
      slots[i] = ids
    }),
  )
  await untilDeadline(searches, deadlineAt)

  // 합친 페이지를 병렬로 다시 읽는다(차례는 합친 차례) — 마감에 걸리면 읽은 것까지
  const want = Math.max(0, RESEARCH_SOURCES_MAX - scopePages.length - mentions.length)
  const ids = mergeResearchPages(slots.map((s) => [...s]), { skip, max: want })
  const read: (ChatFoundPage | null)[] = ids.map(() => null)
  const reading = Promise.all(
    ids.map(async (pageId, i) => {
      const page = await readAskPage(ctx, pageId)
      read[i] = page === null ? null : { pageId, page }
    }),
  )
  await untilDeadline(reading, deadlineAt)
  const found = read.filter((p): p is ChatFoundPage => p !== null)
  return { terms: researchTerms(queries), scopePages, mentions, found, scope: checked.scope, dropped: checked.dropped }
}

export type ChatFeedbackResult =
  | { readonly ok: true; readonly value: ChatFeedback | null }
  | { readonly ok: false; readonly reason: 'forbidden' | 'not_found' | 'invalid_input' }

/**
 * 답의 피드백을 바꾼다(정본 [보강 QA-0] ⑥) — `up` · `down` · null(지운다). 그 사람의 대화의 **답**만(남의 것 · 질문 · 빈 결과의 알림(QA-2 —
 * 모델의 답이 아니다) · 없는 것은 `not_found` — 있는지 새지 않는다). 대화가 그 사람만의 것이라 칸 하나가 "한 사람에 하나" 다. 스위치는 보지
 * 않는다(지난 대화를 읽는 것과 같다).
 */
export async function setChatFeedback(ctx: SessionContext, messageId: string, raw: unknown): Promise<ChatFeedbackResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  const feedback = parseChatFeedback(raw)
  if (feedback === undefined) return { ok: false, reason: 'invalid_input' }
  if (!isUuid(messageId)) return { ok: false, reason: 'not_found' }
  return withTransaction(async (tx): Promise<ChatFeedbackResult> => {
    const row = await tx.queryMaybe<{ feedback: ChatFeedback | null }>(
      `UPDATE ai_chat_message m
          SET feedback = $4::text, feedback_at = CASE WHEN $4::text IS NULL THEN NULL ELSE now() END
         FROM ai_chat_session s
        WHERE m.id = $1 AND m.role = 'assistant' AND m.status <> 'no_sources' AND s.id = m.session_id AND s.workspace_id = $2 AND s.user_id = $3
       RETURNING m.feedback`,
      [messageId.toLowerCase(), ctx.workspaceId, ctx.userId, feedback],
    )
    return row === null ? { ok: false, reason: 'not_found' } : { ok: true, value: row.feedback }
  })
}

/** 채팅에 싣는 내 AI 지시 — 가리킨 페이지를 지금 볼 수 있고 글이 있을 때만. */
export async function readChatInstructions(ctx: SessionContext): Promise<{ readonly pageId: string; readonly title: string; readonly text: string } | null> {
  const row = await withReadTransaction((tx) =>
    tx.queryMaybe<{ instructions_page_id: string | null }>(
      `SELECT instructions_page_id FROM ai_user_setting WHERE workspace_id = $1 AND user_id = $2`,
      [ctx.workspaceId, ctx.userId],
    ),
  )
  const pageId = row?.instructions_page_id ?? null
  if (pageId === null) return null
  const page = await readAskPage(ctx, pageId)
  if (page === null) return null
  const text = instructionsTextOf(page)
  return text.trim() === '' ? null : { pageId, title: page.title, text }
}

// ── 내 AI 지시(설정) ──────────────────────────────────────────────────

/** 설정 · 페이지 메뉴의 "내 AI 지시" — 가리킨 페이지 · 지금 볼 수 있는가 · 그 페이지를 고칠 수 있는 다른 사람 수(경고) · 글의 길이(안내). */
export type AiInstructionsView = {
  readonly pageId: string | null
  readonly title: string | null
  /** `none` 정하지 않았다 · `ok` · `unavailable` 정했지만 지금 볼 수 없다(권한 · 휴지통 · 지워짐 — 채팅에 싣지 않는다). */
  readonly state: 'none' | 'ok' | 'unavailable'
  /** 그 페이지를 고칠 수 있는 다른 사람(활성 멤버 · 게스트) 수 — 0 보다 크면 경고. */
  readonly otherEditors: number
  /** 실릴 글의 자르기 전 글자 수 — `CHAT_INSTRUCTIONS_MAX` 보다 크면 안내. 볼 수 없거나 없으면 0 · 세지 않은 읽기(`countChars: false`)도 0. */
  readonly chars: number
}

const NO_INSTRUCTIONS: AiInstructionsView = { pageId: null, title: null, state: 'none', otherEditors: 0, chars: 0 }

/** `countChars` — 본문을 읽어 글자를 센다(설정 · 페이지 메뉴). 채팅 화면의 표지는 제목뿐이라 읽지 않는다. */
async function instructionsViewIn(tx: Tx, ctx: SessionContext, countChars = true): Promise<AiInstructionsView> {
  const row = await tx.queryMaybe<{ instructions_page_id: string | null }>(
    `SELECT instructions_page_id FROM ai_user_setting WHERE workspace_id = $1 AND user_id = $2`,
    [ctx.workspaceId, ctx.userId],
  )
  const pageId = row?.instructions_page_id ?? null
  if (pageId === null) return NO_INSTRUCTIONS
  const page = countChars ? await readAskPageIn(tx, ctx, pageId) : null
  const title = countChars ? (page?.title ?? null) : await viewableTitleIn(tx, ctx, pageId)
  if (title === null) return { pageId, title: null, state: 'unavailable', otherEditors: 0, chars: 0 }
  const editors = (await membersWith(tx, ctx.workspaceId, [pageId], 'edit_content')).get(pageId) ?? new Set<string>()
  const otherEditors = [...editors].filter((id) => id !== ctx.userId).length
  return { pageId, title, state: 'ok', otherEditors, chars: page === null ? 0 : instructionsPlainOf(page).length }
}

/** 지금의 내 AI 지시 — AI 를 쓸 수 없는 사람은 null(설정에 서지 않는다). */
export async function aiInstructionsViewFor(ctx: SessionContext, options: { readonly countChars?: boolean } = {}): Promise<AiInstructionsView | null> {
  if (!canUseAi(ctx)) return null
  return withReadTransaction((tx) => instructionsViewIn(tx, ctx, options.countChars ?? true))
}

export type AiInstructionsResult = { readonly ok: true; readonly value: AiInstructionsView } | { readonly ok: false; readonly reason: 'forbidden' | 'not_found' | 'invalid_input' }

async function pointTo(tx: Tx, ctx: SessionContext, pageId: string | null): Promise<void> {
  await tx.query(
    `INSERT INTO ai_user_setting (workspace_id, user_id, instructions_page_id, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (workspace_id, user_id) DO UPDATE SET instructions_page_id = EXCLUDED.instructions_page_id, updated_at = EXCLUDED.updated_at`,
    [ctx.workspaceId, ctx.userId, pageId],
  )
}

/** 내 AI 지시 페이지를 정한다(볼 수 있는 살아 있는 페이지만) · null 이면 해제. */
export async function setAiInstructionsPage(ctx: SessionContext, raw: unknown): Promise<AiInstructionsResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  if (raw !== null && (typeof raw !== 'string' || !isUuid(raw))) return { ok: false, reason: 'invalid_input' }
  const pageId = raw === null ? null : raw.toLowerCase()
  return withCommandTransaction(async (tx): Promise<AiInstructionsResult> => {
    if (pageId !== null) {
      const live = await tx.queryMaybe<{ one: number }>(
        `SELECT 1 AS one FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
        [pageId, ctx.workspaceId],
      )
      if (live === null || !can(await effectiveCaps(tx, ctx, pageId), 'view')) return { ok: false, reason: 'not_found' }
    }
    await pointTo(tx, ctx, pageId)
    return { ok: true, value: await instructionsViewIn(tx, ctx) }
  })
}

/** "새 페이지로 만들기"의 이름과 틀 — 그 사람의 개인 페이지. */
export const AI_INSTRUCTIONS_PAGE_TITLE = '내 AI 지시'
export const AI_INSTRUCTIONS_TEMPLATE = [
  'AI 채팅이 대화마다 이 페이지를 함께 읽습니다(앞 1,500자). 바라는 말투 · 형식 · 나와 팀에 대한 맥락을 적어 두세요.',
  '답은 짧고 분명하게 써 주세요.',
  '모르는 것은 모른다고 말해 주세요.',
] as const

const templateBlock = (type: EditorBlock['type'], text: string): EditorBlock => ({
  id: randomUUID(),
  type,
  title: [textRun(text)],
  properties: {},
  format: {},
  children: [],
})

/** 새 개인 페이지 "내 AI 지시"(짧은 틀)를 만들어 가리킨다. */
export async function createAiInstructionsPage(ctx: SessionContext): Promise<AiInstructionsResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  return withCommandTransaction(async (tx): Promise<AiInstructionsResult> => {
    const page = await createPageIn(tx, ctx, { privateTop: true, title: titleFromPlainText(AI_INSTRUCTIONS_PAGE_TITLE) })
    const body = await openPageBody(tx, ctx, page.id)
    const [lead, ...items] = AI_INSTRUCTIONS_TEMPLATE
    const doc = wrapUnknownTypes({ blocks: [templateBlock('paragraph', lead), ...items.map((t) => templateBlock('bulleted_list_item', t))] })
    const next = docToPm(doc)
    body.change((tr) => {
      tr.replaceWith(0, tr.doc.content.size, next.content)
    })
    const written = await body.finish()
    if (!written.ok) throw new Error(`내 AI 지시 페이지의 틀을 쓰지 못했다(${written.reason})`)
    await pointTo(tx, ctx, page.id)
    return { ok: true, value: await instructionsViewIn(tx, ctx) }
  })
}
