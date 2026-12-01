/**
 * AI 채팅 — 서버와 화면이 함께 쓰는 모양 · 제목 · 범위 · 인용 · `@` · 피드백 (AI-6 · QA-1 · F-10-17 · F-10-06 · 순수 · DB · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [보강 QA-0] ④ ⑤ ⑥
 *
 * 화면(`/w/{id}/ai`)의 첫 JS 에 든다 — 무거운 것(편집기 · 본문 읽기)을 부르지 않는다.
 */

/** 대화 제목의 최대 글자(DB CHECK 와 같다). */
export const CHAT_TITLE_MAX = 60
/** 첫 질문이 비었을 때의 제목. */
export const CHAT_DEFAULT_TITLE = '새 대화'
/** 질문 하나의 최대 글자 — 넘으면 `input_too_long`. */
export const CHAT_QUESTION_MAX = 4000
/** 목록에 싣는 대화 수(F-10-17 *"히스토리는 페이지네이션 없이 최근 50건"*). */
export const CHAT_LIST_LIMIT = 50
/** 검색이 찾아 싣는 출처 수(범위 안 · QA-0 ⑤). */
export const CHAT_MAX_SOURCES = 4
/** 한 턴에 `@` 로 더하는 페이지 수(QA-0 ⑤ · DB CHECK 3). */
export const CHAT_MENTIONS_MAX = 3
/** 한 답에 싣고 저장하는 출처의 상한 — 범위의 페이지 1 + `@` 3 + 검색 4 = DB CHECK 8. */
export const CHAT_SOURCES_STORED_MAX = 8

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** 범위 — 세션의 속성(마지막 턴의 범위). 팀스페이스 · 페이지(하위 포함)는 QA-1(정본 [보강 QA-0] ⑤). */
export type ChatScope =
  | { readonly kind: 'workspace' }
  | { readonly kind: 'teamspace'; readonly teamspaceId: string }
  | { readonly kind: 'page'; readonly pageId: string }

export const WORKSPACE_SCOPE: ChatScope = { kind: 'workspace' }

/** 범위를 읽는다 — 없으면 워크스페이스 전체 · 모양이 틀리면 null. */
export function parseChatScope(raw: unknown): ChatScope | null {
  if (raw === undefined || raw === null) return WORKSPACE_SCOPE
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const keys = Object.keys(r)
  if (r.kind === 'workspace') return keys.every((k) => k === 'kind') ? WORKSPACE_SCOPE : null
  if (r.kind === 'page' && typeof r.pageId === 'string' && UUID.test(r.pageId) && keys.every((k) => k === 'kind' || k === 'pageId')) {
    return { kind: 'page', pageId: r.pageId.toLowerCase() }
  }
  if (r.kind === 'teamspace' && typeof r.teamspaceId === 'string' && UUID.test(r.teamspaceId) && keys.every((k) => k === 'kind' || k === 'teamspaceId')) {
    return { kind: 'teamspace', teamspaceId: r.teamspaceId.toLowerCase() }
  }
  return null
}

/** `@` 페이지를 읽는다 — 없으면 빈 배열 · uuid 셋까지(겹치면 하나) · 모양이 틀리면 null. */
export function parseChatMentions(raw: unknown): string[] | null {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.length > CHAT_MENTIONS_MAX) return null
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string' || !UUID.test(v)) return null
    const id = v.toLowerCase()
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/** 답의 피드백(QA-0 ⑥) — 👍 · 👎. */
export type ChatFeedback = 'up' | 'down'

/** 피드백 본문의 값 — `up` · `down` · null(지운다). 모양이 틀리면 undefined. */
export function parseChatFeedback(raw: unknown): ChatFeedback | null | undefined {
  if (raw === null) return null
  return raw === 'up' || raw === 'down' ? raw : undefined
}

/** 제목 — 첫 질문의 첫 줄(공백을 접고 60자 · 넘으면 59자 + "…"). 비면 "새 대화". */
export function chatTitleOf(question: string): string {
  const line = question.split(/\r\n|\r|\n/).find((l) => l.trim() !== '') ?? ''
  const folded = line.replace(/\s+/g, ' ').trim()
  if (folded === '') return CHAT_DEFAULT_TITLE
  const chars = [...folded]
  return chars.length > CHAT_TITLE_MAX ? `${chars.slice(0, CHAT_TITLE_MAX - 1).join('').trimEnd()}…` : folded
}

/** 이름 바꾸기 — 공백을 접고 1~60자. 틀리면 null. */
export function normalizeChatTitle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const folded = raw.replace(/\s+/g, ' ').trim()
  return folded === '' || [...folded].length > CHAT_TITLE_MAX ? null : folded
}

/** 모델에 준 출처 하나 — 번호(`[n]`) · 페이지 · 그때의 제목. `cited` 는 답이 그 번호를 썼는가. */
export type ChatSource = { readonly n: number; readonly pageId: string; readonly title: string; readonly cited: boolean }

/** 답이 쓴 출처 번호 — `[1]` · `[1][2]` · `[1, 2]`. */
export function citedNumbers(answer: string): Set<number> {
  const out = new Set<number>()
  for (const m of answer.matchAll(/\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g)) {
    for (const part of m[1]!.split(',')) out.add(Number(part.trim()))
  }
  return out
}

/** 출처마다 답이 인용했는가를 적는다 — 없는 번호의 인용은 버린다. */
export function markCited(answer: string, sources: readonly Omit<ChatSource, 'cited'>[]): ChatSource[] {
  const used = citedNumbers(answer)
  return sources.map((s) => ({ n: s.n, pageId: s.pageId, title: s.title, cited: used.has(s.n) }))
}

/**
 * 근거가 있는 답인가(정본 [보강 QA-0] ④) — 그 턴에 준 출처 중 하나라도 인용했다(`markCited` 가 없는 번호를 이미 버렸다). 아니면 "근거 없음"
 * (찾은 페이지가 없었던 답도). 화면 표시 — 답을 숨기거나 다시 부르지 않는다.
 */
export const isGrounded = (sources: readonly Pick<ChatSource, 'cited'>[]): boolean => sources.some((s) => s.cited)

/** 저장된 출처(jsonb)를 읽는다 — 모양이 틀린 것은 버린다. */
export function readChatSources(raw: unknown): ChatSource[] {
  if (!Array.isArray(raw)) return []
  const out: ChatSource[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const s = item as Record<string, unknown>
    if (typeof s.n !== 'number' || !Number.isInteger(s.n) || typeof s.pageId !== 'string' || !UUID.test(s.pageId) || typeof s.title !== 'string') continue
    out.push({ n: s.n, pageId: s.pageId, title: s.title, cited: s.cited === true })
  }
  return out
}

// ── 화면에 보내는 모양 ────────────────────────────────────────────────

export type ChatSessionSummary = {
  readonly id: string
  readonly title: string
  readonly scope: ChatScope
  /** ISO. */
  readonly updatedAt: string
  /** 이 대화에서 고른 모델(AI-7) — null 은 자동(워크스페이스 기본). */
  readonly model: string | null
}

export type ChatMessageStatus = 'completed' | 'stopped' | 'failed'

/** 화면의 출처 칩 — 지금 그 사람이 볼 수 있는가(다시 열 때 다시 본다 · 볼 수 없으면 링크 없이). */
export type ChatSourceView = ChatSource & { readonly viewable: boolean }

/** 질문에 `@` 로 더한 페이지(QA-1) — 지금 볼 수 없으면 제목 없이(`title` null · 있는지 새지 않는다). */
export type ChatMentionView = { readonly pageId: string; readonly title: string | null; readonly viewable: boolean }

export type ChatMessageView = {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly content: string
  /** 사람의 말은 null. */
  readonly status: ChatMessageStatus | null
  readonly sources: readonly ChatSourceView[]
  /** AI 의 답을 쓴 모델(원장의 것 · AI-7) — 사람의 말 · 아직 모르면 없다. */
  readonly model?: string | null
  /** 질문의 `@` 페이지(QA-1) — 사람의 말만. */
  readonly mentions?: readonly ChatMentionView[]
  /** 답의 👍 · 👎(QA-1) — AI 의 답만 · 없으면 null. */
  readonly feedback?: ChatFeedback | null
}

export type ChatSessionView = ChatSessionSummary & {
  readonly messages: readonly ChatMessageView[]
  /** 범위가 페이지면 그 제목 · 팀스페이스면 그 이름 — 지금 볼 수 없으면(멤버가 아니면) null(화면은 워크스페이스 전체로 돌아간다). */
  readonly scopeTitle: string | null
}
