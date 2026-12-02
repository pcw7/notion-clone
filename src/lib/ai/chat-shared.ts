/**
 * AI 채팅 — 서버와 화면이 함께 쓰는 모양 · 제목 · 범위 · 인용 · `@` · 피드백 · 빈 결과 · 고정 · 대화 검색 (AI-6 · QA-1 · QA-2 · QA-3 · F-10-17 ·
 * F-10-06 · 순수 · DB · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [보강 QA-0] ④ ⑤ ⑥ · [QA-2] · [QA-3]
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
/** 고정할 수 있는 대화 수 — 한 사람 · 한 워크스페이스(QA-3 · DB 트리거 `tg_ai_chat_session_pin_limit` 와 같다). */
export const CHAT_PIN_MAX = 10
/** 대화 검색어의 최대 글자(QA-3 — 공백을 접은 뒤 자른다). */
export const CHAT_SEARCH_QUERY_MAX = 100
/** 대화 검색이 돌려주는 대화 수(QA-3 — 최근 것부터). */
export const CHAT_SEARCH_LIMIT = 20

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

/**
 * 모델에 준 출처 하나 — 번호(`[n]`) · 페이지 · 그때의 제목 · 그 구절이 걸린 블록(QA-2 — 한 페이지에서 떨어진 구절마다 번호가 따로다 · 글이 없어
 * 제목만 준 페이지와 QA-2 전의 답은 없다). `cited` 는 답이 그 번호를 썼는가.
 */
export type ChatSource = { readonly n: number; readonly pageId: string; readonly title: string; readonly cited: boolean; readonly blockId?: string }

const CITE = /\[(\d{1,2}(?:\s*,\s*\d{1,2})*)\]/g

/** 답이 쓴 출처 번호 — `[1]` · `[1][2]` · `[1, 2]`. */
export function citedNumbers(answer: string): Set<number> {
  const out = new Set<number>()
  for (const m of answer.matchAll(CITE)) {
    for (const part of m[1]!.split(',')) out.add(Number(part.trim()))
  }
  return out
}

/** 출처마다 답이 인용했는가를 적는다 — 없는 번호의 인용은 버린다. */
export function markCited(answer: string, sources: readonly Omit<ChatSource, 'cited'>[]): ChatSource[] {
  const used = citedNumbers(answer)
  return sources.map((s) => ({ n: s.n, pageId: s.pageId, title: s.title, ...(s.blockId === undefined ? {} : { blockId: s.blockId }), cited: used.has(s.n) }))
}

/**
 * 출처의 주소(QA-2) — 블록이 있으면 그 블록으로: `/w/{ws}/{page}#{block}` — 블록 링크(F-01-08 `blockLinkPath`)와 같은 꼴이라 편집기가 그 블록을
 * 골라 보여 준다(접힌 조상을 펼친다 · 그사이 지워졌으면 아무 일 없이 페이지 머리). 없으면(제목만 준 페이지 · QA-2 전의 답) 페이지.
 * 편집기 모듈을 부르지 않는다(이 화면의 첫 JS) — 같은 꼴인지는 단위 시험이 견준다.
 */
export const chatSourceHref = (workspaceId: string, s: Pick<ChatSource, 'pageId' | 'blockId'>): string =>
  `/w/${workspaceId}/${s.pageId}${s.blockId === undefined ? '' : `#${s.blockId}`}`

/** 답의 글 조각 — 글 그대로 · 출처를 가리키는 인용(`text` 는 화면에 그대로 쓸 글 — `[1]` 또는 묶음 `[1, 2]` 안의 번호 하나). */
export type CitationPart<S> = { readonly kind: 'text'; readonly text: string } | { readonly kind: 'cite'; readonly text: string; readonly source: S }

/**
 * 답을 인용과 글로 나눈다(QA-2 — 글 안의 `[n]` 이 그 구절로 간다) — 이어 붙이면 원래 글 그대로다(복사 · 시험이 보는 글이 바뀌지 않는다).
 * 그 턴에 준 출처가 아닌 번호는 글이다. 묶음 `[1, 2]` 은 번호마다 인용이고 괄호 · 쉼표는 글이다.
 */
export function citationParts<S extends Pick<ChatSource, 'n'>>(answer: string, sources: readonly S[]): CitationPart<S>[] {
  const byN = new Map(sources.map((s) => [s.n, s]))
  const out: CitationPart<S>[] = []
  let text = ''
  const flush = () => {
    if (text !== '') out.push({ kind: 'text', text })
    text = ''
  }
  const cite = (shown: string, source: S) => {
    flush()
    out.push({ kind: 'cite', text: shown, source })
  }
  let at = 0
  for (const m of answer.matchAll(CITE)) {
    text += answer.slice(at, m.index)
    at = m.index + m[0].length
    const single = byN.get(Number(m[1]))
    if (/^\d{1,2}$/.test(m[1]!)) {
      if (single === undefined) text += m[0]
      else cite(m[0], single)
      continue
    }
    text += '['
    for (const piece of m[1]!.split(/(\d{1,2})/)) {
      const source = /^\d{1,2}$/.test(piece) ? byN.get(Number(piece)) : undefined
      if (source === undefined) text += piece
      else cite(piece, source)
    }
    text += ']'
  }
  text += answer.slice(at)
  flush()
  return out
}

/** 빈 결과의 답(QA-2) — 공급자를 부르지 않았고 응답을 쓰지 않았다. */
export const CHAT_NO_SOURCES_ANSWER = '찾은 페이지가 없습니다.'

/** 빈 결과의 답 글 — 좁힌 범위(팀스페이스 · 페이지)면 넓히기를 권한다. */
export function chatNoSourcesAnswer(scope: ChatScope): string {
  return scope.kind === 'workspace'
    ? `${CHAT_NO_SOURCES_ANSWER} 다른 낱말로 다시 물어 보세요.`
    : `${CHAT_NO_SOURCES_ANSWER} 범위를 워크스페이스 전체로 넓히거나 다른 낱말로 다시 물어 보세요.`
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
    // 블록(QA-2) — 없거나(QA-2 전의 답) 모양이 틀리면 페이지로 간다
    const blockId = typeof s.blockId === 'string' && UUID.test(s.blockId) ? { blockId: s.blockId } : {}
    out.push({ n: s.n, pageId: s.pageId, title: s.title, ...blockId, cited: s.cited === true })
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
  /** 고정한 시각(QA-3 · ISO) — null 은 고정하지 않았다. */
  readonly pinnedAt: string | null
}

/** 대화 검색의 결과 하나(QA-3) — 걸린 메시지가 있으면 그 둘레의 한 줄(가장 최근의 걸린 메시지 · 제목만 걸렸으면 null). */
export type ChatSearchHit = ChatSessionSummary & { readonly snippet: string | null }

/** 고정 칸 · 최근 칸으로 가른다 — 고정 칸은 고정한 시각의 내림차순(나중에 고정한 것이 위) · 최근 칸은 받은 차례 그대로. */
export function splitPinned<S extends Pick<ChatSessionSummary, 'pinnedAt'>>(sessions: readonly S[]): { pinned: S[]; recent: S[] } {
  const pinned = sessions.filter((s) => s.pinnedAt !== null).sort((a, b) => (a.pinnedAt! < b.pinnedAt! ? 1 : a.pinnedAt! > b.pinnedAt! ? -1 : 0))
  return { pinned, recent: sessions.filter((s) => s.pinnedAt === null) }
}

/** 대화 검색어 — 공백을 접고 100자까지. 비면 null(찾지 않는다). */
export function normalizeChatSearch(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const folded = [...raw.replace(/\s+/g, ' ').trim()].slice(0, CHAT_SEARCH_QUERY_MAX).join('').trim()
  return folded === '' ? null : folded
}

/**
 * 걸린 메시지의 한 줄(QA-3) — 찾은 말 앞 40자 · 뒤 80자(공백을 접는다 · 잘랐으면 "…"). 대소문자를 가리지 않는다(DB 의 `lower()` 와 같다).
 * 찾지 못하면(`lower()` 가 글자 수를 바꾸는 드문 글자) 머리부터.
 */
export function chatSearchSnippet(content: string, query: string): string {
  const at = Math.max(0, content.toLowerCase().indexOf(query.toLowerCase()))
  const from = Math.max(0, at - 40)
  const to = Math.min(content.length, at + query.length + 80)
  return `${from > 0 ? '…' : ''}${content.slice(from, to).replace(/\s+/g, ' ').trim()}${to < content.length ? '…' : ''}`
}

/** 글을 찾은 말과 아닌 것으로 나눈다(강조 표시 · 대소문자를 가리지 않는다) — 이어 붙이면 원래 글 그대로다. */
export function highlightParts(text: string, query: string): { readonly text: string; readonly hit: boolean }[] {
  if (query === '') return [{ text, hit: false }]
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
  const out: { text: string; hit: boolean }[] = []
  let at = 0
  for (const m of text.matchAll(pattern)) {
    if (m[0] === '') continue
    if (m.index > at) out.push({ text: text.slice(at, m.index), hit: false })
    out.push({ text: m[0], hit: true })
    at = m.index + m[0].length
  }
  if (at < text.length) out.push({ text: text.slice(at), hit: false })
  return out
}

/** 답의 상태 — `no_sources` 는 빈 결과(QA-2 · 공급자를 부르지 않았다 · 0168). */
export type ChatMessageStatus = 'completed' | 'stopped' | 'failed' | 'no_sources'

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
