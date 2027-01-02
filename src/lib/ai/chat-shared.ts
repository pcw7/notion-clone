/**
 * AI 채팅 — 서버와 화면이 함께 쓰는 모양 · 제목 · 범위 · 인용 · `@` · 피드백 · 빈 결과 · 고정 · 대화 검색 · 출처 여러 개 · 붙인 파일 (AI-6 · QA-1 ·
 * QA-2 · QA-3 · QA-4 · FI-1 · F-10-17 · F-10-06 · F-10-16 · 순수 · DB · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [보강 QA-0] ④ ⑤ ⑥ · [QA-2] · [QA-3] · [QA-4] · [보강 FI-0] · [FI-1] · [FI-2] · [FI-3]
 *
 * 화면(`/w/{id}/ai`)의 첫 JS 에 든다 — 무거운 것(편집기 · 본문 읽기 · 파일 읽기)을 부르지 않는다.
 */

import type { ChatFileFormat } from './file-extract.ts'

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
/**
 * 한 답에 싣고 저장하는 출처의 상한 — 범위의 페이지 1 + `@` 3 + 검색 4 = DB CHECK 8. 출처 여러 개(QA-4)면 범위의 페이지가 넷까지 머리를 받고
 * 검색은 남은 자리(적어도 하나 — `chatFoundMax`)다.
 */
export const CHAT_SOURCES_STORED_MAX = 8
/** 고정할 수 있는 대화 수 — 한 사람 · 한 워크스페이스(QA-3 · DB 트리거 `tg_ai_chat_session_pin_limit` 와 같다). */
export const CHAT_PIN_MAX = 10
/** 대화 검색어의 최대 글자(QA-3 — 공백을 접은 뒤 자른다). */
export const CHAT_SEARCH_QUERY_MAX = 100
/** 대화 검색이 돌려주는 대화 수(QA-3 — 최근 것부터). */
export const CHAT_SEARCH_LIMIT = 20
/** 범위에 고르는 출처(페이지 · 팀스페이스)의 수(QA-4 · DB CHECK 10 — 겹침을 뺀 뒤 · 보낸 그대로도 이것을 넘으면 거부한다). */
export const CHAT_SCOPE_SOURCES_MAX = 10
/**
 * 범위의 페이지 중 머리부터 한 구절을 싣는 수(QA-4) — 고른 차례로 넷까지(출처 번호 여덟의 절반 · `@` 셋과 검색 하나 이상의 자리가 늘 남는다).
 * 넘는 페이지는 찾기로 닿는다(그 페이지 자신도 찾기의 범위다).
 */
export const CHAT_SCOPE_HEADS_MAX = 4
/**
 * 고른 스킬 글에서 싣는 글자(SK-3 · 정본 [보강 SK-3] ④) — 고른 스킬과 그것이 가리킨 스킬을 합쳐서. 기본 입력 상한(6,000)에서 고정 지시를 뺀
 * 자리(≈ 4,000)를 사람이 고른 지시 하나가 다 먹지 않게 · 내 AI 지시(1,500)의 두 배 반.
 */
export const CHAT_SKILL_MAX = 4000
/** 스킬이 길어 앞부분만 썼다는 말(SK-3) — 칩 · 보낸 메시지가 같이 쓴다. */
export const CHAT_SKILL_TRUNCATED_NOTE = '스킬이 길어 앞부분만 썼습니다.'
/** 내 AI 지시에서 싣는 글자(F-10-22 *"길이 상한"*) — 설정 · 페이지 메뉴의 안내도 이 값이다. */
export const CHAT_INSTRUCTIONS_MAX = 1500

/**
 * 검색이 싣는 출처 수(QA-4) — 넷까지 · 범위의 페이지 머리와 `@` 가 번호를 쓴 뒤 남은 자리(합 여덟 — 머리 넷 + `@` 셋이어도 하나는 남는다).
 * 페이지 범위 하나(머리 하나)면 QA-1 그대로 넷.
 */
export const chatFoundMax = (heads: number, mentions: number): number =>
  Math.max(0, Math.min(CHAT_MAX_SOURCES, CHAT_SOURCES_STORED_MAX - Math.min(heads, CHAT_SCOPE_HEADS_MAX) - Math.min(mentions, CHAT_MENTIONS_MAX)))

// ── 조사(RS-1 · 정본 [보강 RS-1]) ──────────────────────────────────────

/** 대화 요청의 모드 — `research` 는 같은 대화의 한 모드다(없으면 `chat` — 지금과 같다). */
export type ChatMode = 'chat' | 'research'
/** 조사의 답이 싣고 저장하는 출처(구절)의 상한 — 보통의 8 의 두 배(DB CHECK 16 · 0187). 실제로는 `AI_MAX_INPUT_CHARS` 가 먼저 줄일 수 있다. */
export const RESEARCH_SOURCES_MAX = 16
/** 합칠 때 한 질의가 **새로** 보태는 페이지 수 — 첫 질의(원래 질문)가 16을 다 차지해 확장 질의가 쓸모없어지지 않게(질의 순서대로 합치되 몫을 둔다 · 앞 질의와 겹치는 것은 세지 않는다). */
export const RESEARCH_PER_QUERY_MAX = 6
/** 조사의 출처 페이지 하나가 싣는 글자 — 보통의 600 보다 줄인 몫(출처가 두 배라 입력 상한 안에 들게). */
export const RESEARCH_SOURCE_MAX = 400
/** 확장 질의의 수(3~5 를 부탁하고 5 를 넘는 것은 버린다) · 한 질의의 글자. */
export const RESEARCH_QUERIES_MAX = 5
export const RESEARCH_QUERY_CHARS = 100
/** ① 질의 확장의 시간 상한 · 시작부터 ③ 의 첫 글자까지의 상한(ms) · ① 의 출력 토큰 상한. */
export const RESEARCH_EXPAND_MS = 10_000
export const RESEARCH_TOTAL_MS = 30_000
export const RESEARCH_EXPAND_MAX_TOKENS = 300
/** 조사 하나가 쓰는 응답 수 — 시작 전에 이만큼 남았는지 본다(근거가 없으면 하나만 쓴다). */
export const RESEARCH_RESPONSES = 2

/** 조사의 진행 단계 사건(`event: stage`) — 답 글보다 먼저 `expand` → `search` → `write` 순. */
export type ResearchStage =
  | { readonly stage: 'expand' }
  | { readonly stage: 'search'; readonly queries: readonly string[] }
  | { readonly stage: 'write'; readonly pages: number }

/**
 * 조사 한 턴의 화면 쪽 진행(RS-2) — 지금 단계 · 찾은 질의(원래 질문이 맨 앞) · 읽을 페이지 수(`write` 가 온 뒤에만 · 없으면 null).
 * 화면의 그 턴에만 있다(저장하지 않는다).
 */
export type ResearchProgress = {
  readonly phase: 'expand' | 'search' | 'write'
  readonly queries: readonly string[]
  readonly pages: number | null
}

/** 단계 사건의 데이터를 읽는다— 모양이 틀리면 null(화면은 모르는 사건처럼 무시한다). */
export function readResearchStage(data: unknown): ResearchStage | null {
  if (typeof data !== 'object' || data === null) return null
  const d = data as Record<string, unknown>
  if (d.stage === 'expand') return { stage: 'expand' }
  if (d.stage === 'search' && Array.isArray(d.queries) && d.queries.every((q) => typeof q === 'string')) return { stage: 'search', queries: d.queries as string[] }
  if (d.stage === 'write' && typeof d.pages === 'number' && Number.isInteger(d.pages) && d.pages >= 0) return { stage: 'write', pages: d.pages }
  return null
}

// ── 붙인 파일(FI-1 · 정본 [보강 FI-0]) ─────────────────────────────────

/** 한 메시지에 붙이는 파일 수(FI-0 ② — 파일이 받는 번호 넷(여덟의 절반)과 맞물린다 · 이번에 붙인 것은 모두 번호를 받는다 · DB 트리거). */
export const CHAT_FILES_PER_MESSAGE = 4
/** 한 대화에 붙인 파일 수(FI-0 ② · DB 트리거). */
export const CHAT_FILES_PER_CHAT = 20
/** 아직 보내지 않은 파일(초안) 수 — 한 사람 · 한 워크스페이스(FI-0 ② · DB 트리거 · 하루가 지난 초안은 올릴 때 지운다). */
export const CHAT_FILE_DRAFTS_MAX = 20
/** 보내지 않은 초안이 남는 시간 — 지나면 정리 작업(`ai_chat_file_gc` · FI-4)이 모두의 것을 지운다 · 그 사람이 올릴 때도 지운다(FI-0 ⑧). */
export const CHAT_FILE_DRAFT_HOURS = 24
/** 올리는 파일 하나의 바이트 상한(FI-0 ② — 노션 File Upload API 의 20 MiB · DB CHECK). */
export const CHAT_FILE_MAX_BYTES = 20 * 1024 * 1024
/** 한 턴의 출처 번호 중 파일이 쓰는 것(FI-0 ⑤ — 여덟의 절반 · 파일 하나에 적어도 하나). */
export const CHAT_FILE_SOURCES_MAX = 4
/** 파일 고르개의 accept — 확장자로 좁힌다(내용은 서버가 다시 본다 · 믿지 않는다 · PDF 는 FI-2 · 그림은 FI-3 — SVG 는 받지 않는다). */
export const CHAT_FILE_ACCEPT = '.txt,.text,.log,.md,.markdown,.csv,.tsv,.tab,.json,.docx,.pptx,.xlsx,.pdf,.png,.jpg,.jpeg,.gif,.webp'

/** PDF 출처의 쪽 표지(FI-2) — 칩 · 구절 판 · 인용의 제목. */
export const chatFilePageLabel = (page: number): string => `p. ${page}`

// ── 붙인 그림(FI-3 · 정본 [FI-3]) ──────────────────────────────────────

/** 그림 형식 — 내용의 머리로 가린 넷(SVG 는 받지 않는다 — 글로 된 그림 · 스크립트를 품을 수 있다). */
export type ChatImageFormat = 'png' | 'jpeg' | 'gif' | 'webp'
export const CHAT_IMAGE_FORMATS: readonly ChatImageFormat[] = ['png', 'jpeg', 'gif', 'webp']
/** 그림의 형식인가(FI-3) — 칩 · 출처가 썸네일을 보인다. */
export const isChatImageFormat = (format: string): format is ChatImageFormat => (CHAT_IMAGE_FORMATS as readonly string[]).includes(format)
/** 그림 형식의 MIME — 공급자에 보내는 data URL · 썸네일 응답의 `Content-Type`(가린 형식에서 정한다 · 브라우저가 말한 것이 아니다). */
export const CHAT_IMAGE_MIME: Readonly<Record<ChatImageFormat, string>> = { png: 'image/png', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' }
/**
 * 그림 하나의 바이트 상한(FI-3 · DB CHECK) — 2.5 MiB. OpenAI 호환 공급자는 base64 그림을 4 MB 안팎에서 막는다(Groq 는 요청 하나에 4 MB) ·
 * base64 는 4/3 배라 2.5 MiB → 3.3 MiB(글 · 대화의 몫을 남긴다). 줄이지 않는다 — 넘으면 까닭과 함께 거부한다.
 */
export const CHAT_IMAGE_MAX_BYTES = 2.5 * 1024 * 1024
/** 한 질문에 붙인 그림의 바이트 합 상한(FI-3) — 한 요청이 공급자의 상한 안에 들게(넘으면 예약 전에 413 `images_too_large`). */
export const CHAT_IMAGES_TURN_MAX_BYTES = CHAT_IMAGE_MAX_BYTES
/** 붙인 그림의 썸네일 주소(FI-3) — 주인만 받는다(공개 주소가 아니다 · `Cache-Control: private, no-store`). */
export const chatImageUrl = (workspaceId: string, attachmentId: string): string => `/api/workspaces/${workspaceId}/ai/chat/attachments/${attachmentId}/image`

/**
 * 붙인 파일을 지금 쓸 수 없는 까닭(FI-4 · 정본 [FI-4]) — `unviewable`: 페이지에서 붙인 파일인데 그 페이지를 이제 볼 수 없다(이름 · 크기를
 * 싣지 않는다 · 턴에서 빠진다) · `expired`: 보낸 그림의 바이트를 보관 기간(30일)이 지나 비웠다(이름 · 인용은 남는다 · 썸네일 410).
 */
export type ChatFileGone = 'unviewable' | 'expired'
/** 칩의 말(FI-4). */
export const CHAT_FILE_UNVIEWABLE = '볼 수 없게 된 파일'
export const CHAT_IMAGE_EXPIRED = '보관 기간이 지난 그림'

/**
 * 붙인 파일 하나(FI-1) — 이름 · 형식 · 올린 바이트 · 읽은 글의 글자 수 · 잘렸는가. 글은 싣지 않는다(구절은 따로 읽는다). 지금 쓸 수 없으면
 * `unavailable`(FI-4 — 볼 수 없게 됐으면 이름이 비어 온다).
 */
export type ChatAttachmentView = {
  readonly id: string
  readonly name: string
  readonly format: ChatFileFormat
  readonly bytes: number
  readonly chars: number
  readonly truncated: boolean
  readonly unavailable?: ChatFileGone
}

/** 페이지에 있는 파일 하나(FI-4 — "페이지의 파일" 고르개의 줄) — 본문 블록(파일 · 그림 · PDF)의 것인지 파일 속성 칸의 것인지. */
export type ChatPageFileView = {
  readonly fileId: string
  readonly name: string
  readonly bytes: number
  readonly where: 'body' | 'property'
  readonly image: boolean
}

/** 파일 크기의 짧은 글 — 1.2 MB · 340 KB · 12 B. */
export function fileSizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 범위 — 세션의 속성(마지막 턴의 범위). 팀스페이스 · 페이지(하위 포함)는 QA-1(정본 [보강 QA-0] ⑤). **출처 여러 개(`sources`)는 QA-4** — 고른
 * 것이 둘 이상일 때만 이 꼴이다(하나면 `page` · `teamspace` · 없으면 `workspace` — 한 뜻에 한 꼴 · `chatScopeOf`). 차례는 고른 차례 · 겹침 없음.
 */
export type ChatScope =
  | { readonly kind: 'workspace' }
  | { readonly kind: 'teamspace'; readonly teamspaceId: string }
  | { readonly kind: 'page'; readonly pageId: string }
  | { readonly kind: 'sources'; readonly pageIds: readonly string[]; readonly teamspaceIds: readonly string[] }

export const WORKSPACE_SCOPE: ChatScope = { kind: 'workspace' }

/** 범위가 고른 출처 — 페이지 · 팀스페이스(고른 차례). 워크스페이스 전체는 둘 다 비었다. */
export function chatScopeItems(scope: ChatScope): { readonly pageIds: readonly string[]; readonly teamspaceIds: readonly string[] } {
  switch (scope.kind) {
    case 'workspace':
      return { pageIds: [], teamspaceIds: [] }
    case 'page':
      return { pageIds: [scope.pageId], teamspaceIds: [] }
    case 'teamspace':
      return { pageIds: [], teamspaceIds: [scope.teamspaceId] }
    case 'sources':
      return { pageIds: scope.pageIds, teamspaceIds: scope.teamspaceIds }
  }
}

/** 범위가 고른 출처의 수(워크스페이스 전체는 0). */
export const chatScopeCount = (scope: ChatScope): number => {
  const items = chatScopeItems(scope)
  return items.pageIds.length + items.teamspaceIds.length
}

/** uuid 글의 목록 → 소문자 · 겹치면 앞의 것 하나 · 차례 그대로. 하나라도 틀리면 null. */
function uuidList(raw: readonly unknown[]): string[] | null {
  const out: string[] = []
  for (const v of raw) {
    if (typeof v !== 'string' || !UUID.test(v)) return null
    const id = v.toLowerCase()
    if (!out.includes(id)) out.push(id)
  }
  return out
}

/**
 * 고른 출처 → 범위(QA-4 — 한 뜻에 한 꼴): 소문자로 · 겹치면 앞의 것 하나 · 고른 차례 그대로. 없으면 워크스페이스 전체 · 하나면 옛 꼴(`page` ·
 * `teamspace` — QA-4 전의 대화와 같은 모양이다) · 둘 이상이면 `sources`. uuid 가 아니거나 겹침을 뺀 뒤 10개를 넘으면 null.
 */
export function chatScopeOf(pageIds: readonly unknown[], teamspaceIds: readonly unknown[]): ChatScope | null {
  const pages = uuidList(pageIds)
  const teams = uuidList(teamspaceIds)
  if (pages === null || teams === null) return null
  const n = pages.length + teams.length
  if (n > CHAT_SCOPE_SOURCES_MAX) return null
  if (n === 0) return WORKSPACE_SCOPE
  if (n === 1) return pages.length === 1 ? { kind: 'page', pageId: pages[0]! } : { kind: 'teamspace', teamspaceId: teams[0]! }
  return { kind: 'sources', pageIds: pages, teamspaceIds: teams }
}

/**
 * 범위를 읽는다 — 없으면 워크스페이스 전체 · 모양이 틀리면 null. 출처 여러 개(QA-4)는 `{kind:'sources', pageIds?, teamspaceIds?}` — 배열 · uuid ·
 * 보낸 그대로 10개까지(겹침을 세기 전 — 일을 묶는다) · 읽은 뒤 `chatScopeOf` 로 맞춘다(하나면 옛 꼴 · 없으면 워크스페이스).
 */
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
  if (r.kind === 'sources' && keys.every((k) => k === 'kind' || k === 'pageIds' || k === 'teamspaceIds')) {
    const pages = r.pageIds ?? []
    const teams = r.teamspaceIds ?? []
    if (!Array.isArray(pages) || !Array.isArray(teams) || pages.length + teams.length > CHAT_SCOPE_SOURCES_MAX) return null
    return chatScopeOf(pages, teams)
  }
  return null
}

/** 화면이 고른 출처 하나(QA-4) — 종류 · id · 고를 때의 제목(팀스페이스면 이름). */
export type ChatScopePick = { readonly kind: 'page' | 'teamspace'; readonly id: string; readonly title: string }

/** 고른 출처들 → 범위(고른 차례 · 페이지와 팀스페이스를 갈라 적는다). 넘치면 워크스페이스(화면이 10개에서 막는다 — 서버가 다시 본다). */
export const chatScopeOfPicks = (picks: readonly ChatScopePick[]): ChatScope =>
  chatScopeOf(
    picks.filter((p) => p.kind === 'page').map((p) => p.id),
    picks.filter((p) => p.kind === 'teamspace').map((p) => p.id),
  ) ?? WORKSPACE_SCOPE

/** 이전 대화 · 찾은 대화의 행에 붙는 범위의 짧은 표지(QA-4) — 고른 출처의 수만(제목은 싣지 않는다). 워크스페이스 전체는 없다. */
export function chatScopeBadge(scope: ChatScope): string | null {
  const n = chatScopeCount(scope)
  return n === 0 ? null : `출처 ${n}개`
}

/**
 * 입력칸에 방금 친 `@`(낱말 머리 · 끝에 친 것)인가 — 그러면 그 글자를 뺀 글, 아니면 null. 대화와 묻기 창(AQ-1)이 `@` 페이지 고르개를 여는 판정.
 */
export function textBeforeTypedAt(previous: string, next: string): string | null {
  const typed = next.length === previous.length + 1 && next.endsWith('@') && (next.length === 1 || /\s/.test(next.at(-2)!))
  return typed ? next.slice(0, -1) : null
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
 * 모델에 준 출처 하나(페이지) — 번호(`[n]`) · 페이지 · 그때의 제목 · 그 구절이 걸린 블록(QA-2 — 한 페이지에서 떨어진 구절마다 번호가 따로다 · 글이
 * 없어 제목만 준 페이지와 QA-2 전의 답은 없다). `cited` 는 답이 그 번호를 썼는가.
 */
export type ChatSourcePage = { readonly n: number; readonly pageId: string; readonly title: string; readonly cited: boolean; readonly blockId?: string }
/**
 * 모델에 준 출처 하나(붙인 파일 · FI-1 · 정본 [보강 FI-0] ⑥) — 번호 · 파일 · 그때의 이름 · 구절이 시작하는 자리(`at` — 저장된 글의 글자 자리 ·
 * 누르면 그 둘레를 주인만 읽는다) · PDF 면 그 자리의 쪽(`page` — FI-2 · 읽은 글의 쪽 머리 줄에서 센다 · 다른 형식과 FI-2 전의 답은 없다).
 * 그림이면 `image: true`(FI-3 — 구절이 없다 · `at` 은 0 · 누르면 그 그림) · 다른 형식과 FI-3 전의 답은 없다. 페이지 링크는 없다.
 */
export type ChatSourceFile = {
  readonly n: number
  readonly attachmentId: string
  readonly title: string
  readonly cited: boolean
  readonly at: number
  readonly page?: number
  readonly image?: true
}
export type ChatSource = ChatSourcePage | ChatSourceFile
/** 인용을 적기 전의 출처(모델에 준 차례) — 꼴마다 `cited` 를 뺀다. */
export type ChatSourceInput = ChatSource extends infer S ? (S extends ChatSource ? Omit<S, 'cited'> : never) : never

/** 파일의 출처인가(FI-1). */
export const isFileSource = <S extends { readonly n: number }>(s: S): s is Extract<S, { readonly attachmentId: string }> => 'attachmentId' in s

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
export function markCited(answer: string, sources: readonly ChatSourceInput[]): ChatSource[] {
  const used = citedNumbers(answer)
  return sources.map((s): ChatSource =>
    'attachmentId' in s
      ? {
          n: s.n,
          attachmentId: s.attachmentId,
          title: s.title,
          at: s.at,
          ...(s.page === undefined ? {} : { page: s.page }),
          ...(s.image === true ? { image: true as const } : {}),
          cited: used.has(s.n),
        }
      : { n: s.n, pageId: s.pageId, title: s.title, ...(s.blockId === undefined ? {} : { blockId: s.blockId }), cited: used.has(s.n) },
  )
}

/**
 * 출처의 주소(QA-2) — 블록이 있으면 그 블록으로: `/w/{ws}/{page}#{block}` — 블록 링크(F-01-08 `blockLinkPath`)와 같은 꼴이라 편집기가 그 블록을
 * 골라 보여 준다(접힌 조상을 펼친다 · 그사이 지워졌으면 아무 일 없이 페이지 머리). 없으면(제목만 준 페이지 · QA-2 전의 답) 페이지.
 * 편집기 모듈을 부르지 않는다(이 화면의 첫 JS) — 같은 꼴인지는 단위 시험이 견준다.
 */
export const chatSourceHref = (workspaceId: string, s: Pick<ChatSourcePage, 'pageId' | 'blockId'>): string =>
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

/**
 * 빈 결과의 답 글 — 좁힌 범위(팀스페이스 · 페이지)면 넓히기를 권한다 · 출처 여러 개(QA-4)면 고른 수와 함께 출처를 더하거나 넓히기를(그 턴에 실제로
 * 쓴 범위 — 볼 수 없어 뺀 것은 세지 않는다).
 */
export function chatNoSourcesAnswer(scope: ChatScope): string {
  if (scope.kind === 'workspace') return `${CHAT_NO_SOURCES_ANSWER} 다른 낱말로 다시 물어 보세요.`
  if (scope.kind === 'sources') {
    return `${CHAT_NO_SOURCES_ANSWER} 고른 출처 ${chatScopeCount(scope)}개에서 찾지 못했습니다 — 출처를 더하거나 워크스페이스 전체로 넓히거나 다른 낱말로 다시 물어 보세요.`
  }
  return `${CHAT_NO_SOURCES_ANSWER} 범위를 워크스페이스 전체로 넓히거나 다른 낱말로 다시 물어 보세요.`
}

/**
 * 근거가 있는 답인가(정본 [보강 QA-0] ④) — 그 턴에 준 출처 중 하나라도 인용했다(`markCited` 가 없는 번호를 이미 버렸다). 아니면 "근거 없음"
 * (찾은 페이지가 없었던 답도). 화면 표시 — 답을 숨기거나 다시 부르지 않는다.
 */
export const isGrounded = (sources: readonly Pick<ChatSource, 'cited'>[]): boolean => sources.some((s) => s.cited)

/** 저장된 출처(jsonb)를 읽는다 — 페이지 · 파일(FI-1) · 모양이 틀린 것은 버린다. */
export function readChatSources(raw: unknown): ChatSource[] {
  if (!Array.isArray(raw)) return []
  const out: ChatSource[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const s = item as Record<string, unknown>
    if (typeof s.n !== 'number' || !Number.isInteger(s.n) || typeof s.title !== 'string') continue
    if (typeof s.attachmentId === 'string') {
      if (!UUID.test(s.attachmentId) || typeof s.at !== 'number' || !Number.isInteger(s.at) || s.at < 0) continue
      // PDF 의 쪽(FI-2) — 없거나 모양이 틀리면 쪽 없이
      const page = typeof s.page === 'number' && Number.isInteger(s.page) && s.page > 0 ? { page: s.page } : {}
      // 그림(FI-3) — `true` 일 때만
      const image = s.image === true ? { image: true as const } : {}
      out.push({ n: s.n, attachmentId: s.attachmentId, title: s.title, at: s.at, ...page, ...image, cited: s.cited === true })
      continue
    }
    if (typeof s.pageId !== 'string' || !UUID.test(s.pageId)) continue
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

/**
 * 화면의 출처 칩 — 지금 그 사람이 볼 수 있는가(다시 열 때 다시 본다 · 볼 수 없으면 링크 없이). 파일의 출처가 남아 있는데 쓸 수 없으면 그
 * 까닭(`gone` — FI-4: 볼 수 없게 된 페이지의 파일 · 보관 기간이 지난 그림 · 없으면 지운 파일).
 */
export type ChatSourceView = ChatSource & { readonly viewable: boolean; readonly gone?: ChatFileGone }

/** 질문에 `@` 로 더한 페이지(QA-1) — 지금 볼 수 없으면 제목 없이(`title` null · 있는지 새지 않는다). */
export type ChatMentionView = { readonly pageId: string; readonly title: string | null; readonly viewable: boolean }

/** 질문에 쓴 스킬(SK-3) — 지금 볼 수 있을 때만 제목(못 보면 null · "볼 수 없는 스킬"). */
export type ChatSkillView = { readonly pageId: string; readonly title: string | null; readonly viewable: boolean; readonly truncated?: boolean }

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
  /** 그 질문에서 고른 스킬(SK-3) — 사람의 말만 · 없으면 없다. */
  readonly skill?: ChatSkillView
  /** 그 질문과 함께 붙인 파일(FI-1) — 사람의 말만 · 그사이 지운 것은 없다. */
  readonly attachments?: readonly ChatAttachmentView[]
  /** 답의 👍 · 👎(QA-1) — AI 의 답만 · 없으면 null. */
  readonly feedback?: ChatFeedback | null
  /** 조사의 진행(RS-2) — 이 화면에서 조사로 보낸 턴의 답만 · 저장하지 않는다. */
  readonly research?: ResearchProgress
}

/**
 * 범위가 고른 출처 하나(QA-4 · 다시 열 때) — 지금 볼 수 있는가(페이지는 `view` · 팀스페이스는 내가 멤버인 보관되지 않은 것)와 그때만 제목 ·
 * 이름(볼 수 없으면 null — 있는지 · 이름이 새지 않는다). 차례는 범위의 차례(페이지 다음 팀스페이스).
 */
export type ChatScopeItemView = { readonly kind: 'page' | 'teamspace'; readonly id: string; readonly title: string | null; readonly viewable: boolean }

/** 다시 연 대화의 범위 → 화면이 고른 것(지금 볼 수 있는 것만)과 뺀 수(QA-4 — 화면이 한 번 말한다 · 남은 것이 없으면 워크스페이스 전체). */
export function viewableScopePicks(items: readonly ChatScopeItemView[]): { readonly picks: ChatScopePick[]; readonly dropped: number } {
  const picks = items.filter((i) => i.viewable && i.title !== null).map((i) => ({ kind: i.kind, id: i.id, title: i.title! }))
  return { picks, dropped: items.length - picks.length }
}

export type ChatSessionView = ChatSessionSummary & {
  readonly messages: readonly ChatMessageView[]
  /** 범위가 페이지면 그 제목 · 팀스페이스면 그 이름 — 지금 볼 수 없으면(멤버가 아니면) null(화면은 워크스페이스 전체로 돌아간다). 출처 여러 개는 null. */
  readonly scopeTitle: string | null
  /** 범위가 고른 출처마다 지금 볼 수 있는가 · 제목(QA-4 — 하나짜리 범위도 하나 · 워크스페이스 전체는 빈 배열). */
  readonly scopeItems: readonly ChatScopeItemView[]
}
