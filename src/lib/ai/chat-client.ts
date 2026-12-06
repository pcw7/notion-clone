/**
 * AI 채팅 — 화면 쪽: 한 턴의 스트림 읽기 · 피드백 보내기 · 대화 찾기 · 고정 · 답을 페이지로 (AI-6 · QA-1 · QA-3 · F-10-17 · F-10-06 · 브라우저 ·
 * DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [보강 QA-0] ⑤ ⑥ · [QA-3]
 *
 * `POST …/ai/chat` 의 SSE(`session` → `delta`… → `done` | `error` — `chat-http.ts` 머리말)를 읽는다. 거부(JSON) · 실패의 말은 AI-2 의
 * 것을 그대로 쓴다(`askFailureOf` · `askFailureMessage`). 던지지 않는다.
 */

import { askFailureMessage, askFailureOf, type AskFailure } from './ask-client.ts'
import {
  CHAT_FILE_DRAFTS_MAX,
  CHAT_FILE_MAX_BYTES,
  CHAT_FILES_PER_CHAT,
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGES_TURN_MAX_BYTES,
  CHAT_PIN_MAX,
  CHAT_SCOPE_SOURCES_MAX,
  fileSizeText,
  readChatSources,
  readResearchStage,
  type ChatMode,
  type ResearchStage,
  type ChatAttachmentView,
  type ChatPageFileView,
  type ChatFeedback,
  type ChatScope,
  type ChatSearchHit,
  type ChatSessionSummary,
  type ChatSource,
} from './chat-shared.ts'
import type { AiQuotaView } from './quota.ts'
import { createSseParser } from './sse.ts'

/**
 * 한 턴의 본문 — `model` 은 고른 모델(AI-7 · null = 자동 · 없으면 대화의 것) · `mentions` 는 `@` 페이지(QA-1 · 셋까지) · `fromSearch` 는 검색
 * 창의 "AI 에게 묻기" 에서 왔다(QA-2 — 찾은 것이 없으면 서버가 공급자를 부르지 않는다).
 */
export type ChatTurnRequest = {
  readonly sessionId: string | null
  readonly message: string
  readonly scope: ChatScope
  readonly model?: string | null
  readonly mentions?: readonly string[]
  readonly fromSearch?: boolean
  /** 이번 질문에 붙이는 파일(FI-1) — 올려 둔 초안의 id · 넷까지. */
  readonly attachments?: readonly string[]
  /** 조사로 보낸다(RS-2 · 없으면 보통 대화) — 서버가 `stage` 사건을 먼저 보낸다. */
  readonly mode?: ChatMode
}

/**
 * 맨 먼저 오는 사건 — 대화가 섰다(첫 턴이면 새로 만들었다) · 이 턴을 쓰는 모델 · 고른 출처 중 지금 볼 수 없어 이 턴에서 뺀 것(QA-4 — 있을 때만 ·
 * 보낸 id 뿐).
 */
export type ChatOpened = {
  readonly sessionId: string
  readonly title: string
  readonly created: boolean
  readonly messageId: string
  readonly model: string | null
  readonly dropped?: { readonly pageIds: readonly string[]; readonly teamspaceIds: readonly string[] }
  /** 이 턴에서 뺀 붙인 파일(FI-4 — 출처 페이지를 이제 볼 수 없다 · id 뿐 · 있을 때만). */
  readonly droppedFiles?: readonly string[]
  /** 고른 스킬이 길어 앞부분만 썼다(SK-3 — 있을 때만). */
  readonly skillTruncated?: true
}

/** 고른 출처 중 볼 수 없는 것을 뺐다는 말(QA-4) — 한 번 · 수만(제목은 말하지 않는다). `turn` 이면 이 턴 · 아니면 다시 연 대화. */
export const chatScopeDroppedNote = (n: number, turn: boolean): string =>
  turn ? `고른 출처 중 ${n}개를 지금 볼 수 없어 이번 답에서 뺐습니다.` : `고른 출처 중 ${n}개를 지금 볼 수 없어 범위에서 뺐습니다.`

/**
 * 채팅의 실패 — AI-2 의 것 + 허용 밖의 모델(AI-7 · 400 `model_not_allowed`) + 팀스페이스 범위의 요금제(QA-1 · 403 `plan_required`) + 붙인 파일이
 * 없다(FI-1 · 404 `attachment_not_found`) · 대화의 파일이 스물(FI-1 · 409 `chat_files_full`).
 */
export type ChatFailure =
  | AskFailure
  | { readonly kind: 'model_not_allowed' }
  | { readonly kind: 'plan_required' }
  | { readonly kind: 'skill_unusable'; readonly reason: 'skill_not_found' | 'not_a_skill' | 'skill_empty' }
  | { readonly kind: 'attachment_not_found' }
  | { readonly kind: 'chat_files_full' }
  /** 같은 페이지 파일이 이 대화에 이미 붙었다(FI-4 · 409). */
  | { readonly kind: 'already_attached' }
  /** 그림을 붙였는데 그림을 읽는 모델이 없다(FI-3 · 503 — 올린 뒤 설정이 빠졌다). */
  | { readonly kind: 'vision_unavailable' }
  /** 한 질문의 그림이 합쳐 2.5 MB 를 넘는다(FI-3 · 413). */
  | { readonly kind: 'images_too_large' }

/** 팀스페이스 범위의 요금제 말(검색 필터의 것과 같은 권리 — QA-0 ⑤). */
export const CHAT_TEAMSPACE_PLAN_NOTE = '팀스페이스 범위는 Plus · Business · Enterprise 요금제에서 씁니다.'
/** 출처를 더 고를 수 없다는 말(QA-4). */
export const CHAT_SCOPE_FULL_NOTE = `출처는 ${CHAT_SCOPE_SOURCES_MAX}개까지 고릅니다.`

export type ChatOutcome =
  | {
      readonly kind: 'done'
      /** `no_sources` — 빈 결과(QA-2): 답은 `delta` 로 온 알림 글이고 응답을 쓰지 않았다. */
      readonly status: 'completed' | 'no_sources'
      readonly truncated: boolean
      readonly quota: AiQuotaView | null
      readonly sources: ChatSource[]
      readonly messageId: string | null
      readonly model: string | null
    }
  | { readonly kind: 'failed'; readonly failure: ChatFailure }
  | { readonly kind: 'aborted' }

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

/** 거부의 JSON → 채팅의 실패. */
export function chatFailureOf(body: unknown): ChatFailure {
  const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>
  if (b.error === 'model_not_allowed') return { kind: 'model_not_allowed' }
  if (b.error === 'plan_required') return { kind: 'plan_required' }
  if (b.error === 'skill_not_found' || b.error === 'not_a_skill' || b.error === 'skill_empty') return { kind: 'skill_unusable', reason: b.error }
  if (b.error === 'attachment_not_found') return { kind: 'attachment_not_found' }
  if (b.error === 'chat_files_full') return { kind: 'chat_files_full' }
  if (b.error === 'already_attached') return { kind: 'already_attached' }
  if (b.error === 'vision_unavailable') return { kind: 'vision_unavailable' }
  if (b.error === 'images_too_large') return { kind: 'images_too_large' }
  return askFailureOf(body)
}

/** 그림을 읽는 모델이 없다는 말(FI-3) — 올리기의 칩 · 턴의 거부가 같이 쓴다. */
export const CHAT_VISION_UNAVAILABLE_NOTE = '그림을 읽을 모델이 설정되지 않았습니다 — 운영자에게 문의하세요.'
/** 같은 페이지 파일을 다시 붙였다는 말(FI-4) — 칩 · 턴의 거부가 같이 쓴다. */
export const CHAT_ALREADY_ATTACHED_NOTE = '이 파일은 이미 붙어 있습니다(이 대화 또는 입력창).'

/** 실패의 말 — 모델이 허용 밖 · 팀스페이스 범위의 요금제 · 붙인 파일(FI-1) · 그림(FI-3)이면 그 말 · 나머지는 AI-2 의 것. */
export function chatFailureMessage(f: ChatFailure): string {
  if (f.kind === 'model_not_allowed') return '그 모델은 이 워크스페이스에서 쓸 수 없습니다 — 다른 모델을 고르세요.'
  if (f.kind === 'plan_required') return `${CHAT_TEAMSPACE_PLAN_NOTE} 범위를 바꿔 다시 물어 보세요.`
  if (f.kind === 'skill_unusable') {
    if (f.reason === 'skill_not_found') return '고른 스킬을 찾을 수 없습니다 — 지웠거나 볼 수 없게 됐습니다. 칩을 빼고 다시 고르세요.'
    if (f.reason === 'not_a_skill') return '고른 페이지가 더 이상 스킬이 아닙니다. 칩을 빼고 다시 고르세요.'
    return '고른 스킬에 글이 없습니다 — 지시문을 적은 뒤 다시 고르세요.'
  }
  if (f.kind === 'attachment_not_found') return '붙인 파일을 찾을 수 없습니다 — 지웠거나 하루가 지났습니다. 빼고 다시 올려 주세요.'
  if (f.kind === 'chat_files_full') return `이 대화에는 파일을 ${CHAT_FILES_PER_CHAT}개까지 붙입니다 — 새 대화에서 물어 보세요.`
  if (f.kind === 'already_attached') return `${CHAT_ALREADY_ATTACHED_NOTE} 그 칩을 빼고 다시 물어 보세요.`
  if (f.kind === 'vision_unavailable') return `${CHAT_VISION_UNAVAILABLE_NOTE} 그림을 빼고 다시 물어 보세요.`
  if (f.kind === 'images_too_large') return `이번 질문의 그림이 합쳐 ${fileSizeText(CHAT_IMAGES_TURN_MAX_BYTES)} 를 넘습니다 — 나눠서 물어 보세요.`
  return askFailureMessage(f)
}

// ── 붙인 파일(FI-1 · 정본 [보강 FI-0]) ─────────────────────────────────

/** 파일 올리기의 거부(`…/ai/chat/attachments` 의 오류) · 연결 실패는 `failed`. */
export type ChatFileUploadError =
  | 'forbidden'
  | 'invalid_body'
  | 'empty_file'
  | 'too_large'
  | 'too_many_files'
  | 'unsupported_type'
  | 'legacy_office'
  | 'content_mismatch'
  | 'encrypted'
  | 'corrupt'
  | 'empty'
  | 'too_large_unzipped'
  | 'no_text_layer'
  | 'timeout'
  | 'vision_unavailable'
  | 'svg_image'
  | 'image_too_large'
  | 'animated_image'
  /** 페이지의 파일(FI-4) — 볼 수 없는 페이지 · 그 페이지에 없는 파일 · 휴지통. */
  | 'not_found'
  /** 페이지의 파일(FI-4) — 같은 파일이 이미 붙었다. */
  | 'already_attached'
  | 'failed'

const UPLOAD_ERRORS: readonly ChatFileUploadError[] = [
  'not_found',
  'already_attached',
  'vision_unavailable',
  'svg_image',
  'image_too_large',
  'animated_image',
  'forbidden',
  'invalid_body',
  'empty_file',
  'too_large',
  'too_many_files',
  'unsupported_type',
  'legacy_office',
  'content_mismatch',
  'encrypted',
  'corrupt',
  'empty',
  'too_large_unzipped',
  'no_text_layer',
  'timeout',
]

/** 파일을 읽지 못한(올리지 못한) 까닭의 말 — 칩이 그대로 보인다(조용히 빈 글로 가지 않는다 · FI-0 ⑨). */
export function chatFileUploadMessage(error: ChatFileUploadError): string {
  switch (error) {
    case 'unsupported_type':
      return '읽을 수 없는 형식입니다 — TXT · MD · CSV · TSV · JSON · DOCX · PPTX · XLSX · PDF · 그림(PNG · JPEG · GIF · WebP)을 올릴 수 있습니다.'
    case 'legacy_office':
      return '예전 Office 형식(.doc · .xls · .ppt)은 읽지 못합니다 — .docx · .xlsx · .pptx 로 저장해 다시 올려 주세요.'
    case 'content_mismatch':
      return '파일 내용이 확장자와 맞지 않습니다 — 다른 형식의 파일이거나 이름만 바뀌었습니다.'
    case 'encrypted':
      return '암호가 걸린 파일은 읽지 못합니다 — 암호를 풀고 다시 올려 주세요.'
    case 'corrupt':
      return '파일이 손상되어 읽지 못했습니다.'
    case 'empty':
      return '파일에 읽을 글이 없습니다(스캔한 그림 · 빈 문서).'
    case 'empty_file':
      return '빈 파일입니다.'
    case 'too_large':
      return `파일이 너무 큽니다 — ${CHAT_FILE_MAX_BYTES / 1024 / 1024}MB 까지 올릴 수 있습니다.`
    case 'too_large_unzipped':
      return '파일의 내용이 너무 큽니다 — 나눠서 올려 주세요.'
    case 'no_text_layer':
      return '글이 없는 PDF 입니다(스캔한 문서) — PDF 속 그림은 읽지 않습니다. 쪽을 그림(PNG · JPEG)으로 올려 주세요.'
    case 'timeout':
      return 'PDF 를 읽는 데 너무 오래 걸립니다 — 쪽을 나눠서 올려 주세요.'
    case 'vision_unavailable':
      return CHAT_VISION_UNAVAILABLE_NOTE
    case 'svg_image':
      return 'SVG 그림은 읽지 않습니다 — PNG · JPEG 로 바꿔 올려 주세요.'
    case 'image_too_large':
      return `그림이 너무 큽니다 — 한 장에 ${fileSizeText(CHAT_IMAGE_MAX_BYTES)} 까지 올릴 수 있습니다(줄여서 다시 올려 주세요).`
    case 'animated_image':
      return '움직이는 그림(GIF · WebP · APNG)은 읽지 않습니다 — 한 장면을 PNG · JPEG 로 올려 주세요.'
    case 'too_many_files':
      return `보내지 않은 파일이 ${CHAT_FILE_DRAFTS_MAX}개입니다 — 몇 개를 빼고 다시 올려 주세요.`
    case 'forbidden':
      return 'AI 를 쓸 수 없어 파일을 올릴 수 없습니다.'
    case 'not_found':
      return '그 페이지에서 파일을 찾을 수 없습니다 — 볼 수 없게 됐거나 파일이 빠졌습니다.'
    case 'already_attached':
      return CHAT_ALREADY_ATTACHED_NOTE
    default:
      return '파일을 올리지 못했습니다.'
  }
}

const PASTED_EXTENSION: Readonly<Record<string, string>> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' }

/**
 * 붙여 넣은 파일의 이름(FI-3) — 브라우저는 클립보드의 그림에 `image.png` 같은 뭉뚱그린 이름을 준다 → `붙여넣은 그림 143005.png`(시각 · 둘째부터
 * `-2` · 확장자는 MIME 에서 — 서버가 내용으로 다시 본다). 이름이 따로 있으면(탐색기에서 복사한 파일) 그대로.
 */
export function pastedFileName(name: string, type: string, at: Date, index: number): string {
  if (name.trim() !== '' && !/^image\.(png|jpe?g|gif|webp|bmp|tiff?)$/i.test(name.trim())) return name
  const ext = PASTED_EXTENSION[type] ?? (/^image\/([a-z0-9]+)$/.exec(type)?.[1] ?? 'png')
  const two = (n: number) => String(n).padStart(2, '0')
  return `붙여넣은 그림 ${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}${index > 0 ? `-${index + 1}` : ''}.${ext}`
}

/** 파일 하나를 올린다(FI-1) — 20 MiB 를 넘으면 보내지 않는다(서버가 다시 본다). 던지지 않는다. */
export async function uploadChatFile(
  workspaceId: string,
  file: File,
  fetchImpl: FetchLike = fetch,
): Promise<{ readonly ok: true; readonly attachment: ChatAttachmentView } | { readonly ok: false; readonly error: ChatFileUploadError }> {
  if (file.size > CHAT_FILE_MAX_BYTES) return { ok: false, error: 'too_large' }
  try {
    const form = new FormData()
    form.append('file', file)
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/attachments`, { method: 'POST', body: form })
    return await attachmentResult(res)
  } catch {
    return { ok: false, error: 'failed' }
  }
}

/** 올리기 · 페이지 파일 붙이기의 응답 → 칩의 결과(FI-1 · FI-4). */
async function attachmentResult(res: Response): Promise<{ readonly ok: true; readonly attachment: ChatAttachmentView } | { readonly ok: false; readonly error: ChatFileUploadError }> {
  const body = (await res.json().catch(() => null)) as { attachment?: ChatAttachmentView; error?: unknown } | null
  if (res.ok && body?.attachment !== undefined) return { ok: true, attachment: body.attachment }
  return { ok: false, error: UPLOAD_ERRORS.find((e) => e === body?.error) ?? 'failed' }
}

/**
 * 페이지에 있는 파일을 붙인다(FI-4) — 서버가 그 페이지를 지금 볼 수 있는지 · 그 파일을 가리키는지 다시 보고 올리기와 같은 길로 읽는다.
 * `sessionId` 는 지금 열린 대화(같은 파일이 이미 있으면 거부). 던지지 않는다.
 */
export async function attachPageFile(
  workspaceId: string,
  from: { readonly pageId: string; readonly fileId: string },
  sessionId: string | null,
  fetchImpl: FetchLike = fetch,
): Promise<{ readonly ok: true; readonly attachment: ChatAttachmentView } | { readonly ok: false; readonly error: ChatFileUploadError }> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/attachments`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ from, sessionId }),
    })
    return await attachmentResult(res)
  } catch {
    return { ok: false, error: 'failed' }
  }
}

/** 페이지의 파일 목록(FI-4 — 고르개). 볼 수 없거나 없으면 `not_found` · 연결 실패면 null. 던지지 않는다. */
export async function fetchPageFiles(
  workspaceId: string,
  pageId: string,
  signal?: AbortSignal,
  fetchImpl: FetchLike = fetch,
): Promise<{ readonly title: string; readonly files: readonly ChatPageFileView[] } | 'not_found' | null> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/page-files?pageId=${encodeURIComponent(pageId)}`, signal === undefined ? {} : { signal })
    if (res.status === 404 || res.status === 403) return 'not_found'
    const body = (await res.json().catch(() => null)) as { page?: { title?: unknown }; files?: ChatPageFileView[] } | null
    if (!res.ok || !Array.isArray(body?.files)) return null
    return { title: typeof body.page?.title === 'string' ? body.page.title : '', files: body.files }
  } catch {
    return null
  }
}

/** 붙인 파일 하나를 지운다(FI-1) — 지웠거나 이미 없으면 true. 던지지 않는다. */
export async function removeChatFile(workspaceId: string, attachmentId: string, fetchImpl: FetchLike = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/attachments/${attachmentId}`, { method: 'DELETE' })
    return res.ok || res.status === 404
  } catch {
    return false
  }
}

/** 파일 출처의 구절(FI-1) — `at` 자리부터. 파일이 없으면 `gone` · 연결 실패면 null. 던지지 않는다. */
export async function readChatFilePassage(
  workspaceId: string,
  attachmentId: string,
  at: number,
  fetchImpl: FetchLike = fetch,
): Promise<{ readonly excerpt: string; readonly more: boolean; readonly name: string } | 'gone' | null> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/attachments/${attachmentId}?at=${at}`, {})
    if (res.status === 404) return 'gone'
    const body = (await res.json().catch(() => null)) as { excerpt?: unknown; more?: unknown; attachment?: { name?: unknown } } | null
    if (!res.ok || typeof body?.excerpt !== 'string') return null
    return { excerpt: body.excerpt, more: body.more === true, name: typeof body.attachment?.name === 'string' ? body.attachment.name : '' }
  } catch {
    return null
  }
}

/**
 * 답의 피드백을 보낸다(QA-0 ⑥) — `up` · `down` · null(지운다). 서버가 적은 값을 돌려준다 · 실패면 `undefined`(화면이 되돌린다). 던지지 않는다.
 */
export async function sendChatFeedback(
  workspaceId: string,
  messageId: string,
  feedback: ChatFeedback | null,
  fetchImpl: FetchLike = fetch,
): Promise<ChatFeedback | null | undefined> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/messages/${messageId}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ feedback }),
    })
    if (!res.ok) return undefined
    const body = (await res.json().catch(() => null)) as { feedback?: unknown } | null
    return body?.feedback === 'up' || body?.feedback === 'down' ? body.feedback : body?.feedback === null ? null : undefined
  } catch {
    return undefined
  }
}

/** 대화 찾기(QA-3) — 제목 · 메시지 글 · 그 사람의 것만. 실패면 null(화면이 말한다). 던지지 않는다. */
export async function searchChats(workspaceId: string, q: string, signal?: AbortSignal, fetchImpl: FetchLike = fetch): Promise<ChatSearchHit[] | null> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/sessions?q=${encodeURIComponent(q)}`, { signal })
    if (!res.ok) return null
    const body = (await res.json().catch(() => null)) as { sessions?: ChatSearchHit[] } | null
    return Array.isArray(body?.sessions) ? body.sessions : null
  } catch {
    return null
  }
}

/** 고정 · 풀기(QA-3) — 고친 대화 · 상한(`pin_limit`) · 그 밖의 실패. 던지지 않는다. */
export async function sendChatPin(
  workspaceId: string,
  sessionId: string,
  pinned: boolean,
  fetchImpl: FetchLike = fetch,
): Promise<{ readonly ok: true; readonly session: ChatSessionSummary } | { readonly ok: false; readonly error: 'pin_limit' | 'not_found' | 'failed' }> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/sessions/${sessionId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ pinned }),
    })
    const body = (await res.json().catch(() => null)) as { session?: ChatSessionSummary } | null
    if (res.ok && body?.session !== undefined) return { ok: true, session: body.session }
    return { ok: false, error: res.status === 409 ? 'pin_limit' : res.status === 404 ? 'not_found' : 'failed' }
  } catch {
    return { ok: false, error: 'failed' }
  }
}

/** 고정 상한의 말(QA-3). */
export const CHAT_PIN_LIMIT_NOTE = `고정은 ${CHAT_PIN_MAX}개까지입니다 — 다른 대화의 고정을 풀고 다시 하세요.`

/** "페이지로 저장" 의 거부(QA-3 — `messages/{id}/page` 의 오류) · 연결 실패는 `failed`. */
export type ChatSavePageError = 'forbidden' | 'invalid_input' | 'not_found' | 'parent_not_found' | 'cannot_create' | 'too_deep' | 'failed'

/** 답을 새 페이지로 저장한다(QA-3) — 부모 null 은 개인 페이지 최상위. 던지지 않는다. */
export async function saveChatAnswerPage(
  workspaceId: string,
  messageId: string,
  parentPageId: string | null,
  fetchImpl: FetchLike = fetch,
): Promise<{ readonly ok: true; readonly pageId: string } | { readonly ok: false; readonly error: ChatSavePageError }> {
  try {
    const res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat/messages/${messageId}/page`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parentPageId }),
    })
    const body = (await res.json().catch(() => null)) as { pageId?: unknown; error?: unknown } | null
    if (res.ok && typeof body?.pageId === 'string') return { ok: true, pageId: body.pageId }
    const known: readonly ChatSavePageError[] = ['forbidden', 'invalid_input', 'not_found', 'parent_not_found', 'cannot_create', 'too_deep']
    return { ok: false, error: known.find((e) => e === body?.error) ?? 'failed' }
  } catch {
    return { ok: false, error: 'failed' }
  }
}

/** "페이지로 저장" 이 거부된 까닭의 말. */
export function chatSavePageMessage(error: ChatSavePageError): string {
  switch (error) {
    case 'cannot_create':
      return '그 페이지 아래에 만들 권한이 없습니다 — 다른 페이지를 고르세요.'
    case 'parent_not_found':
      return '그 페이지를 찾을 수 없습니다 — 휴지통에 있거나 볼 수 없습니다.'
    case 'too_deep':
      return '그 페이지 아래로는 더 깊이 만들 수 없습니다.'
    case 'not_found':
      return '그 답이 없습니다 — 대화가 지워졌습니다.'
    default:
      return '페이지로 저장하지 못했습니다.'
  }
}

/** 사건 하나를 읽는다 — `session` 이면 그 모양 · 아니면 null. */
export function chatOpenedOf(data: unknown): ChatOpened | null {
  if (typeof data !== 'object' || data === null) return null
  const d = data as Record<string, unknown>
  if (typeof d.sessionId !== 'string' || typeof d.title !== 'string' || typeof d.messageId !== 'string') return null
  const opened = { sessionId: d.sessionId, title: d.title, created: d.created === true, messageId: d.messageId, model: typeof d.model === 'string' ? d.model : null }
  const raw = (typeof d.dropped === 'object' && d.dropped !== null ? d.dropped : null) as Record<string, unknown> | null
  const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
  const dropped = raw === null ? null : { pageIds: ids(raw.pageIds), teamspaceIds: ids(raw.teamspaceIds) }
  // 뺀 파일(FI-4) — id 뿐 · 있을 때만
  const droppedFiles = ids(d.droppedFiles)
  const withSkill = d.skillTruncated === true ? { ...opened, skillTruncated: true as const } : opened
  const withFiles = droppedFiles.length === 0 ? withSkill : { ...withSkill, droppedFiles }
  return dropped === null || dropped.pageIds.length + dropped.teamspaceIds.length === 0 ? withFiles : { ...withFiles, dropped }
}

/**
 * 한 턴을 보내고 답을 읽는다 — `session` 이면 `onOpened` · 조각마다 `onDelta`. 멈추면(`signal`) 연결을 닫는다(서버가 stopped 로 적는다).
 */
export async function streamChat(
  workspaceId: string,
  body: ChatTurnRequest,
  signal: AbortSignal,
  handlers: {
    readonly onOpened: (opened: ChatOpened) => void
    readonly onDelta: (text: string) => void
    /** 조사의 진행 단계(RS-2) — 조사 모드에서만 온다 · 모양이 틀린 것은 무시한다. */
    readonly onStage?: (stage: ResearchStage) => void
  },
  fetchImpl: FetchLike = fetch,
): Promise<ChatOutcome> {
  let res: Response
  try {
    res = await fetchImpl(`/api/workspaces/${workspaceId}/ai/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal,
    })
  } catch {
    return signal.aborted ? { kind: 'aborted' } : { kind: 'failed', failure: { kind: 'network' } }
  }
  if (!res.ok || res.body === null) {
    const json = await res.json().catch(() => null)
    return { kind: 'failed', failure: json === null ? { kind: res.status >= 500 ? 'provider' : 'network' } : chatFailureOf(json) }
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
        if (event.event === 'session') {
          const opened = chatOpenedOf(data)
          if (opened !== null) handlers.onOpened(opened)
        } else if (event.event === 'delta' && typeof data.text === 'string') handlers.onDelta(data.text)
        else if (event.event === 'stage') {
          const stage = readResearchStage(data)
          if (stage !== null) handlers.onStage?.(stage)
        } else if (event.event === 'done') {
          return {
            kind: 'done',
            status: data.status === 'no_sources' ? 'no_sources' : 'completed',
            truncated: data.truncated === true,
            quota: (data.quota as AiQuotaView | null | undefined) ?? null,
            sources: readChatSources(data.sources),
            messageId: typeof data.messageId === 'string' ? data.messageId : null,
            model: typeof data.model === 'string' ? data.model : null,
          }
        } else if (event.event === 'error') return { kind: 'failed', failure: askFailureOf(data) }
      }
      if (chunk.done) return signal.aborted ? { kind: 'aborted' } : { kind: 'failed', failure: { kind: 'network' } }
    }
  } catch {
    return signal.aborted ? { kind: 'aborted' } : { kind: 'failed', failure: { kind: 'network' } }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/** 출처 칩의 글 — `[n] 제목`(비면 "제목 없음"). */
export const sourceChipText = (s: Pick<ChatSource, 'n' | 'title'>): string => `[${s.n}] ${s.title.trim() === '' || s.title === '(untitled)' ? '제목 없음' : s.title}`
