/**
 * AI 채팅에 붙인 파일 — 올리기(읽기는 그때 한 번) · 목록 · 구절 읽기 · 지우기 · 턴에 싣기 · 질문에 묶기 (FI-1 · F-10-16 범위 A · DB)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] ① ~ ⑧ · [FI-1] · [보강 AI-1] ⑪ · 마이그레이션 0171
 *
 * **파일은 그 사람만의 것이다**(대화와 같다 — ⑪) — 모든 질의가 `workspace_id = ctx.workspaceId AND user_id = ctx.userId` 를 **같은 `WHERE`** 에
 * 둔다(찾은 뒤에 거르지 않는다). 남의 파일 id 는 없는 것과 같다(null · false → 404). 부를 수 있는 사람은 AI 를 쓸 수 있는 사람(`canUseAi` —
 * 게스트 · 위임 · API 토큰이 아니다).
 *
 *   · 올리기 — 바이트 상한 → 이름 → **내용으로 형식을 확인하고 글을 읽는다**(`extractChatFile` — 확장자 · 브라우저가 말한 MIME 을 믿지 않는다) →
 *     읽지 못하면 까닭과 함께 거부(줄을 남기지 않는다 · 조용히 빈 글로 가지 않는다). 읽으면 **초안**으로 적는다(대화 · 메시지 NULL). 공급자를
 *     부르지 않고 응답을 쓰지 않는다(FI-0 ⑦). 그 사람의 잠금 안에서 하루 지난 초안을 지우고 초안 수(20)를 센다.
 *   · 턴 — 이번에 붙인 초안(넷까지) + 그 대화에 이미 붙은 것 중 질문의 낱말이 많이 걸린 것 → 최근 것(합 넷 · `CHAT_FILE_SOURCES_MAX`)의 글만
 *     읽는다(스물을 늘 읽지 않는다). 보내면 초안이 그 턴의 질문에 묶인다(`bindChatFiles` — 질문을 적는 트랜잭션 안).
 *   · 구절 읽기 — 출처의 `at` 둘레 1,500자를 SQL 에서 잘라 준다(글 전체를 읽지 않는다).
 *   · **그림(FI-3 · 정본 [FI-3])** — 확장자가 그림이면 글 대신 **바이트를 그 줄에** 둔다(FI-0 ① 의 유일한 예외 · 저장소가 아니라 줄이라 대화 ·
 *     초안 · 계정과 함께 지워진다). 그림을 읽는 모델(`AI_VISION_MODEL`)이 없으면 올리기부터 거부한다(`vision_unavailable` · 닫힌 쪽 · 줄 없음 ·
 *     예약 없음). 가르기는 `chat-image.ts`(SVG · 2.5 MiB · 내용의 머리 · 움직임). 턴은 **이번에 붙인 그림만** 바이트를 읽는다(앞 턴의 그림은
 *     이름만 — 다시 보내지 않는다) · 썸네일은 `readChatImage`(주인만).
 *   · **페이지의 파일(FI-4 · 정본 [FI-4])** — 붙이기는 `chat-page-files.ts`(같은 읽기 `prepareChatFile` · 같은 초안 `insertChatDraft`). 출처
 *     (`source_page_id`)가 있는 줄은 **읽을 때마다** 그 사람이 그 페이지를 지금도 볼 수 있어야 쓴다 — 턴 · 구절 · 썸네일의 질의가 주인 조건과
 *     **같은 `WHERE`** 에 그 술어(`usableSql` — 볼 수 있는 스코프 · 살아 있는 페이지)를 둔다. 볼 수 없게 된 줄은 턴에서 빠지고(id 만 알린다) 목록 ·
 *     칩은 이름 없이 `unavailable: 'unviewable'` 이다. 보낸 그림은 30일 뒤 바이트를 비운다(정리 작업 `chat-file-gc.ts` · 썸네일 410 ·
 *     `unavailable: 'expired'`).
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import { chatImageKindOf, checkChatImage, type ChatImageFailure } from './chat-image.ts'
import {
  CHAT_FILE_DRAFT_HOURS,
  CHAT_FILE_DRAFTS_MAX,
  CHAT_FILE_MAX_BYTES,
  CHAT_FILE_SOURCES_MAX,
  CHAT_FILES_PER_CHAT,
  CHAT_FILES_PER_MESSAGE,
  CHAT_IMAGE_MIME,
  CHAT_IMAGES_TURN_MAX_BYTES,
  type ChatAttachmentView,
  type ChatImageFormat,
} from './chat-shared.ts'
import { readAiConfig } from './config.ts'
import { extractChatFile, type ChatFileFailure, type ChatFileFormat, type ChatTextFormat } from './file-extract.ts'
import { canUseAi } from './usage.ts'

export { CHAT_FILE_DRAFT_HOURS }
/** 구절 읽기가 주는 글자(출처 칩 · `[n]` 을 누를 때). */
export const CHAT_FILE_EXCERPT_MAX = 1500
/** 파일 이름의 최대 글자(DB CHECK 와 같다). */
const NAME_MAX = 255

export type ChatFileUploadFailure =
  | 'forbidden'
  | 'empty_file'
  | 'too_large'
  | 'too_many_files'
  /** 그림을 읽는 모델(`AI_VISION_MODEL`)이 설정되지 않았다(FI-3 — 닫힌 쪽). */
  | 'vision_unavailable'
  /** 페이지의 파일(FI-4) — 볼 수 없는 페이지 · 그 페이지가 가리키지 않는 파일 · 휴지통 · 없는 것(있는지 새지 않는다). */
  | 'not_found'
  /** 페이지의 파일(FI-4) — 같은 파일이 이미 초안 · 이 대화에 붙었다. */
  | 'already_attached'
  | ChatFileFailure
  | ChatImageFailure
export type ChatFileUploadResult = { readonly ok: true; readonly value: ChatAttachmentView } | { readonly ok: false; readonly reason: ChatFileUploadFailure }

type FileRow = { id: string; name: string; format: ChatFileFormat; bytes: number; chars: number; truncated: boolean; usable?: boolean; purged?: boolean }
// 그림(FI-3)은 글이 없어 글자 수 생성 열이 NULL — 화면에는 0
const FILE_COLUMNS = 'id, name, format, bytes, coalesce(chars, 0) AS chars, truncated'

/**
 * 출처가 있는 줄을 지금 쓸 수 있는가(FI-4) — 올린 파일(출처 없음)이거나 그 사람이 그 페이지를 **지금** 볼 수 있다(살아 있는 페이지 · 볼 수 있는
 * 스코프 — `viewablePagesIn` 과 같은 술어). 별칭 `a` · `scopes` 는 그 자리의 매개변수(`readableScopes`). 주인 조건과 같은 `WHERE` 에 둔다.
 */
const usableSql = (scopes: string) =>
  `(a.source_page_id IS NULL OR EXISTS (SELECT 1 FROM block p WHERE p.id = a.source_page_id AND p.workspace_id = a.workspace_id
      AND p.type = 'page' AND p.lifecycle = 'live' AND p.perm_scope_id = ANY(${scopes}::uuid[])))`
/** 목록 · 칩의 열(FI-4) — 쓸 수 있는가 · 그림의 바이트를 비웠는가까지. */
const viewColumns = (scopes: string) =>
  `a.id, a.name, a.format, a.bytes, coalesce(a.chars, 0) AS chars, a.truncated, ${usableSql(scopes)} AS usable, a.image_purged_at IS NOT NULL AS purged`

/** 칩의 모양 — 볼 수 없게 된 페이지의 파일은 이름 · 크기 없이(FI-4 · 새지 않는다) · 비운 그림은 `expired`. */
const viewOf = (r: FileRow): ChatAttachmentView =>
  r.usable === false
    ? { id: r.id, name: '', format: r.format, bytes: 0, chars: 0, truncated: false, unavailable: 'unviewable' }
    : { id: r.id, name: r.name, format: r.format, bytes: r.bytes, chars: r.chars, truncated: r.truncated, ...(r.purged === true ? { unavailable: 'expired' as const } : {}) }

/**
 * 파일 이름 — 경로의 마지막 조각 · NFC(macOS 의 한글 이름은 풀어 쓴 꼴로 온다) · 제어 문자를 빼고 앞뒤 공백을 지운다 · 255자를 넘으면 확장자를
 * 남기고 줄인다. 비면 null.
 */
export function chatFileName(raw: string): string | null {
  const base = (raw.split(/[\\/]/).at(-1) ?? '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').trim()
  if (base === '') return null
  const chars = [...base]
  if (chars.length <= NAME_MAX) return base
  const dot = base.lastIndexOf('.')
  const ext = dot > 0 && base.length - dot <= 16 ? base.slice(dot) : ''
  return `${chars.slice(0, NAME_MAX - [...ext].length - 1).join('').trimEnd()}…${ext}`
}

const lockFiles = (tx: Tx, ctx: SessionContext) =>
  tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('ai-chat-files:' || $1 || ':' || $2, 0))`, [ctx.workspaceId, ctx.userId])

/**
 * 파일을 올린다(FI-1) — 읽은 글을 초안으로 적는다. 거부: AI 를 쓸 수 없다(`forbidden`) · 0바이트(`empty_file`) · 20 MiB 초과(`too_large`) · 이름 ·
 * 확장자가 받는 것이 아니다(`unsupported_type` · `legacy_office`) · 내용이 확장자와 다르다(`content_mismatch`) · 암호(`encrypted`) · 손상
 * (`corrupt`) · 읽을 글이 없다(`empty`) · 풀면 너무 크다(`too_large_unzipped`) · PDF 에 글 층이 없다(`no_text_layer` — 스캔 · FI-2) · PDF 읽기가
 * 시간을 넘었다(`timeout` · FI-2) · 초안이 스물(`too_many_files`). 읽기는 트랜잭션 밖에서 한다(PDF 는 오래 걸릴 수 있다 — 잠금을 쥐고 읽지 않는다).
 *
 * 그림(FI-3) — 확장자가 그림이면 그림을 읽는 모델이 있어야 하고(없으면 `vision_unavailable` — 무엇도 적지 않는다) `checkChatImage` 를 지나야
 * 한다(SVG `svg_image` · 2.5 MiB `image_too_large` · 머리 `content_mismatch` · 움직임 `animated_image` · 손상 `corrupt`). 지나면 바이트를 그 줄에
 * 둔다(글 없음).
 *
 * @param options.visionModel 그림을 읽는 모델 — 없으면 환경(`AI_VISION_MODEL`)에서 읽는다 · null 이면 그림을 받지 않는다
 */
export async function addChatFile(
  ctx: SessionContext,
  input: { readonly name: string; readonly bytes: Uint8Array },
  options: { readonly visionModel?: string | null } = {},
): Promise<ChatFileUploadResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  const prepared = await prepareChatFile(input.name, input.bytes, options)
  if (!prepared.ok) return prepared
  return insertChatDraft(ctx, prepared.value, null)
}

/** 읽은 파일 — 초안으로 적을 것(이름 · 형식 · 글 또는 그림 바이트). */
export type PreparedChatFile = {
  readonly name: string
  readonly bytes: number
  readonly format: ChatFileFormat
  readonly content: string | null
  readonly truncated: boolean
  readonly image: Buffer | null
}

/**
 * 올리기와 페이지의 파일(FI-4)이 **함께 지나는 읽기** — 0바이트 · 20 MiB · 이름 → 그림이면 그림 모델 · `checkChatImage` / 아니면
 * `extractChatFile`(확장자 + 내용). 거부는 까닭과 함께(무엇도 적지 않는다). 트랜잭션 밖에서 부른다(PDF 는 오래 걸릴 수 있다).
 */
export async function prepareChatFile(
  rawName: string,
  bytes: Uint8Array,
  options: { readonly visionModel?: string | null } = {},
): Promise<{ readonly ok: true; readonly value: PreparedChatFile } | { readonly ok: false; readonly reason: ChatFileUploadFailure }> {
  if (bytes.byteLength === 0) return { ok: false, reason: 'empty_file' }
  if (bytes.byteLength > CHAT_FILE_MAX_BYTES) return { ok: false, reason: 'too_large' }
  const name = chatFileName(rawName)
  if (name === null) return { ok: false, reason: 'unsupported_type' }
  const imageKind = chatImageKindOf(name)
  if (imageKind !== null) {
    // 그림(FI-3) — 읽을 모델이 없으면 닫힌 쪽(SVG 는 모델과 상관없이 받지 않는다 — 그 까닭이 먼저다)
    const visionModel = options.visionModel === undefined ? (readAiConfig()?.visionModel ?? null) : options.visionModel
    if (imageKind === 'image' && visionModel === null) return { ok: false, reason: 'vision_unavailable' }
    const checked = checkChatImage(name, bytes)
    if (!checked.ok) return { ok: false, reason: checked.reason }
    const image = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return { ok: true, value: { name, bytes: bytes.byteLength, format: checked.format, content: null, truncated: false, image } }
  }
  const extracted = await extractChatFile(name, bytes)
  if (!extracted.ok) return { ok: false, reason: extracted.reason }
  return { ok: true, value: { name, bytes: bytes.byteLength, format: extracted.format, content: extracted.text, truncated: extracted.truncated, image: null } }
}

/** 페이지의 파일의 출처(FI-4) — 붙인 페이지 · 그 파일 · 지금 열린 대화(같은 파일이 이미 붙었는지 본다 · 없으면 초안만). */
export type ChatFileSource = { readonly pageId: string; readonly fileId: string; readonly sessionId: string | null }

/** 같은 페이지 파일이 그 사람의 초안 · 그 대화에 이미 있는가(FI-4 — 주인 조건과 같은 WHERE). */
export async function isChatFileAttached(db: Pick<Tx, 'queryMaybe'>, ctx: SessionContext, source: ChatFileSource): Promise<boolean> {
  const hit = await db.queryMaybe<{ hit: number }>(
    `SELECT 1 AS hit FROM ai_chat_attachment
      WHERE workspace_id = $1 AND user_id = $2 AND source_file_id = $3 AND (session_id IS NULL OR session_id = $4::uuid) LIMIT 1`,
    [ctx.workspaceId, ctx.userId, source.fileId, source.sessionId],
  )
  return hit !== null
}

/**
 * 읽은 파일을 초안으로 적는다 — 그 사람의 잠금 안에서 하루 지난 초안을 지우고(FI-0 ⑧) · 같은 페이지 파일이 있으면 `already_attached`(FI-4) ·
 * 초안 수(20)를 센다. 출처가 있으면 함께 적는다.
 */
export async function insertChatDraft(ctx: SessionContext, file: PreparedChatFile, source: ChatFileSource | null): Promise<ChatFileUploadResult> {
  return withTransaction(async (tx): Promise<ChatFileUploadResult> => {
    await lockFiles(tx, ctx)
    await tx.query(
      `DELETE FROM ai_chat_attachment
        WHERE workspace_id = $1 AND user_id = $2 AND session_id IS NULL AND created_at < now() - make_interval(hours => $3)`,
      [ctx.workspaceId, ctx.userId, CHAT_FILE_DRAFT_HOURS],
    )
    if (source !== null && (await isChatFileAttached(tx, ctx, source))) return { ok: false, reason: 'already_attached' }
    const { n } = await tx.queryOne<{ n: number }>(
      `SELECT count(*)::int AS n FROM ai_chat_attachment WHERE workspace_id = $1 AND user_id = $2 AND session_id IS NULL`,
      [ctx.workspaceId, ctx.userId],
    )
    if (n >= CHAT_FILE_DRAFTS_MAX) return { ok: false, reason: 'too_many_files' }
    const row = await tx.queryOne<FileRow>(
      `INSERT INTO ai_chat_attachment (id, workspace_id, user_id, name, format, bytes, content, truncated, image, source_page_id, source_file_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${FILE_COLUMNS}`,
      [
        randomUUID(),
        ctx.workspaceId,
        ctx.userId,
        file.name,
        file.format,
        file.bytes,
        file.content,
        file.truncated,
        file.image,
        source?.pageId ?? null,
        source?.fileId ?? null,
      ],
    )
    return { ok: true, value: viewOf(row) }
  })
}

/**
 * 파일 목록 — 대화 하나의 것(붙인 차례) · `null` 이면 그 사람의 보내지 않은 초안(하루 안의 것). 그 사람의 대화가 아니면(남의 것 · 없다) null.
 * 볼 수 없게 된 페이지의 파일은 이름 없이 `unviewable` · 비운 그림은 `expired`(FI-4).
 */
export async function listChatFiles(ctx: SessionContext, sessionId: string | null): Promise<ChatAttachmentView[] | null> {
  if (!canUseAi(ctx)) return sessionId === null ? [] : null
  if (sessionId !== null && !isUuid(sessionId)) return null
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (sessionId === null) {
      const rows = await tx.query<FileRow>(
        `SELECT ${viewColumns('$4')} FROM ai_chat_attachment a
          WHERE a.workspace_id = $1 AND a.user_id = $2 AND a.session_id IS NULL AND a.created_at >= now() - make_interval(hours => $3)
          ORDER BY a.created_at, a.id`,
        [ctx.workspaceId, ctx.userId, CHAT_FILE_DRAFT_HOURS, scopes],
      )
      return rows.map(viewOf)
    }
    const own = await tx.queryMaybe<{ id: string }>(`SELECT id FROM ai_chat_session WHERE id = $1 AND workspace_id = $2 AND user_id = $3`, [
      sessionId.toLowerCase(),
      ctx.workspaceId,
      ctx.userId,
    ])
    if (own === null) return null
    const rows = await tx.query<FileRow>(
      `SELECT ${viewColumns('$4')} FROM ai_chat_attachment a WHERE a.session_id = $1 AND a.workspace_id = $2 AND a.user_id = $3 ORDER BY a.created_at, a.id`,
      [own.id, ctx.workspaceId, ctx.userId, scopes],
    )
    return rows.map(viewOf)
  })
}

export type ChatFileExcerpt = { readonly attachment: ChatAttachmentView; readonly at: number; readonly excerpt: string; readonly more: boolean }

/**
 * 구절 읽기(출처 칩 · 인용을 누를 때 · FI-0 ⑥) — `at` 자리부터 1,500자(뒤에 더 있으면 `more`). **그 사람의 파일만** — 주인 조건이 같은 `WHERE`
 * 에 있다(남의 것 · 없는 것은 null — 있는지 새지 않는다). 그림(FI-3)은 글이 없어 빈 구절이다(화면은 썸네일을 보인다). 페이지의 파일(FI-4)은 그
 * 페이지를 지금도 볼 수 있어야 한다(같은 `WHERE` — 아니면 null · 404).
 */
export async function readChatFile(ctx: SessionContext, attachmentId: string, at: number): Promise<ChatFileExcerpt | null> {
  if (!canUseAi(ctx) || !isUuid(attachmentId)) return null
  const from = Number.isInteger(at) && at > 0 ? at : 0
  const row = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    return tx.queryMaybe<FileRow & { excerpt: string }>(
      `SELECT ${viewColumns('$6')}, coalesce(substr(a.content, $4 + 1, $5 + 1), '') AS excerpt FROM ai_chat_attachment a
        WHERE a.id = $1 AND a.workspace_id = $2 AND a.user_id = $3 AND ${usableSql('$6')}`,
      [attachmentId.toLowerCase(), ctx.workspaceId, ctx.userId, from, CHAT_FILE_EXCERPT_MAX, scopes],
    )
  })
  if (row === null) return null
  const start = Math.min(from, row.chars)
  return { attachment: viewOf(row), at: start, excerpt: row.excerpt.slice(0, CHAT_FILE_EXCERPT_MAX), more: row.excerpt.length > CHAT_FILE_EXCERPT_MAX }
}

/**
 * 붙인 그림의 바이트(FI-3 · 썸네일 라우트) — **그 사람의 그림만**(주인 조건이 같은 `WHERE` · 남의 것 · 없는 것 · 글 파일은 null — 있는지 새지
 * 않는다). 형식은 올릴 때 내용으로 가린 것(응답의 `Content-Type` 은 이것으로 정한다). 페이지의 그림(FI-4)은 그 페이지를 지금도 볼 수 있어야
 * 한다(같은 `WHERE`). 보관 기간이 지나 바이트를 비웠으면 `expired`(FI-4).
 */
export async function readChatImage(
  ctx: SessionContext,
  attachmentId: string,
): Promise<{ readonly format: ChatImageFormat; readonly bytes: Buffer } | 'expired' | null> {
  if (!canUseAi(ctx) || !isUuid(attachmentId)) return null
  const row = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    return tx.queryMaybe<{ format: ChatImageFormat; image: Buffer | null }>(
      `SELECT a.format, a.image FROM ai_chat_attachment a
        WHERE a.id = $1 AND a.workspace_id = $2 AND a.user_id = $3 AND (a.image IS NOT NULL OR a.image_purged_at IS NOT NULL) AND ${usableSql('$4')}`,
      [attachmentId.toLowerCase(), ctx.workspaceId, ctx.userId, scopes],
    )
  })
  if (row === null) return null
  return row.image === null ? 'expired' : { format: row.format, bytes: row.image }
}

/**
 * 썸네일 응답(FI-3 · `GET …/attachments/{id}/image` 의 몸 — 라우트는 세션만 풀고 이것을 부른다 · 시험이 같은 길을 Next 없이 부른다). 그 사람의
 * 그림이 아니면 404(있는지 새지 않는다) · 보관 기간이 지나 바이트를 비웠으면 410 `expired`(FI-4). 머리: 가린 형식의 `Content-Type` ·
 * `private, no-store` · `nosniff` · `inline` · 문서로 열어도 아무것도 돌지 않는 CSP · 같은 출처만 끼워 넣는다.
 */
export async function chatImageResponse(ctx: SessionContext, attachmentId: string): Promise<Response> {
  const found = await readChatImage(ctx, attachmentId)
  if (found === null) return Response.json({ ok: false, error: 'not_found' }, { status: 404, headers: { 'cache-control': 'private, no-store' } })
  if (found === 'expired') return Response.json({ ok: false, error: 'expired' }, { status: 410, headers: { 'cache-control': 'private, no-store' } })
  return new Response(new Uint8Array(found.bytes), {
    status: 200,
    headers: {
      'content-type': CHAT_IMAGE_MIME[found.format],
      'content-length': String(found.bytes.byteLength),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-disposition': 'inline',
      'content-security-policy': "default-src 'none'; sandbox",
      'cross-origin-resource-policy': 'same-origin',
    },
  })
}

/** 파일 하나를 지운다(초안 · 보낸 것 — 다음 턴부터 싣지 않는다 · 지난 답의 그 출처는 "지운 파일"). 그 사람의 것이 아니면 false. */
export async function deleteChatFile(ctx: SessionContext, attachmentId: string): Promise<boolean> {
  if (!canUseAi(ctx) || !isUuid(attachmentId)) return false
  return withTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ id: string }>(
      `DELETE FROM ai_chat_attachment WHERE id = $1 AND workspace_id = $2 AND user_id = $3 RETURNING id`,
      [attachmentId.toLowerCase(), ctx.workspaceId, ctx.userId],
    )
    return row !== null
  })
}

// ── 턴 ────────────────────────────────────────────────────────────────

export type ChatTurnFilesCheck =
  | { readonly ok: true; readonly images: number }
  | { readonly ok: false; readonly reason: 'attachment_not_found' | 'chat_files_full' | 'images_too_large' | 'already_attached' }

/**
 * 이번 턴에 붙인 초안을 예약 **전에** 본다(FI-0 ② ⑦) — 모두 그 사람의 보내지 않은 초안이어야 하고(아니면 `attachment_not_found` — 지웠다 ·
 * 하루가 지났다 · 남의 것 · 이미 보냈다) 그 대화에 이미 붙은 것과 합해 스물을 넘지 않아야 한다(`chat_files_full`). 넷까지는 요청의 모양이 이미 봤다.
 * 그림(FI-3)은 몇 장인지 돌려준다(부르는 쪽이 그림을 읽는 모델로 보낸다) · 바이트 합이 `CHAT_IMAGES_TURN_MAX_BYTES` 를 넘으면 `images_too_large`
 * (한 요청이 공급자의 상한 안에 들게). 페이지의 파일(FI-4) — 같은 파일이 그 대화에 이미 있으면 `already_attached`(409 · 묶다가 UNIQUE 에 걸리지
 * 않게) · 볼 수 없게 된 페이지의 그림은 세지 않는다(그 턴에서 빠진다 — 그림 모델로 가지 않는다).
 */
export async function checkChatTurnFiles(ctx: SessionContext, sessionId: string | null, ids: readonly string[]): Promise<ChatTurnFilesCheck> {
  if (ids.length === 0) return { ok: true, images: 0 }
  const row = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    return tx.queryOne<{ drafts: number; bound: number; repeated: number; images: number; image_bytes: number }>(
      `SELECT count(*) FILTER (WHERE a.id = ANY($3::uuid[]) AND a.session_id IS NULL)::int AS drafts,
              count(*) FILTER (WHERE a.session_id = $4::uuid)::int AS bound,
              count(*) FILTER (WHERE a.id = ANY($3::uuid[]) AND a.session_id IS NULL AND a.source_file_id IS NOT NULL
                                 AND EXISTS (SELECT 1 FROM ai_chat_attachment o WHERE o.session_id = $4::uuid AND o.source_file_id = a.source_file_id))::int AS repeated,
              count(*) FILTER (WHERE a.id = ANY($3::uuid[]) AND a.session_id IS NULL AND a.image IS NOT NULL AND ${usableSql('$5')})::int AS images,
              coalesce(sum(a.bytes) FILTER (WHERE a.id = ANY($3::uuid[]) AND a.session_id IS NULL AND a.image IS NOT NULL AND ${usableSql('$5')}), 0)::int AS image_bytes
         FROM ai_chat_attachment a
        WHERE a.workspace_id = $1 AND a.user_id = $2 AND (a.id = ANY($3::uuid[]) OR a.session_id = $4::uuid)`,
      [ctx.workspaceId, ctx.userId, [...ids], sessionId, scopes],
    )
  })
  if (row.drafts !== ids.length) return { ok: false, reason: 'attachment_not_found' }
  if (row.bound + ids.length > CHAT_FILES_PER_CHAT) return { ok: false, reason: 'chat_files_full' }
  if (row.repeated > 0) return { ok: false, reason: 'already_attached' }
  if (row.image_bytes > CHAT_IMAGES_TURN_MAX_BYTES) return { ok: false, reason: 'images_too_large' }
  return { ok: true, images: row.images }
}

/** 턴에 싣는 글 파일 하나 — 다시 읽은 글(이번에 붙인 것인가 · 형식 함께 — PDF 면 출처가 쪽을 단다 · FI-2). */
export type ChatTurnFile = {
  readonly attachmentId: string
  readonly name: string
  readonly format: ChatTextFormat
  readonly text: string
  readonly current: boolean
}

/** 이번 턴에 붙인 그림 하나(FI-3) — 공급자에 보낼 바이트(이번에 붙인 것만). */
export type ChatTurnImage = { readonly attachmentId: string; readonly name: string; readonly format: ChatImageFormat; readonly bytes: Uint8Array }

export type ChatTurnFiles = {
  readonly files: ChatTurnFile[]
  readonly images: ChatTurnImage[]
  /** 그 대화의 앞 턴에 붙인 그림의 이름(붙인 차례) — 이번에는 보내지 않는다(모델에 그렇다고 한 줄로 알린다 · FI-3). */
  readonly earlierImages: string[]
  /**
   * 이 턴에서 뺀 파일의 id(FI-4) — 이번에 붙인 것 · 그 대화의 것 중 출처 페이지를 이제 볼 수 없는 것. **id 뿐**(이름 · 글은 싣지 않는다) — 화면이
   * 그 칩을 "볼 수 없게 된 파일" 로 바꾼다.
   */
  readonly dropped: string[]
}

type TurnRow = { id: string; name: string; format: ChatFileFormat; content: string | null; image: Buffer | null }

/**
 * 이번 턴의 파일(FI-0 ⑤) — 이번에 붙인 초안(보낸 차례) → 그 대화에 이미 붙은 글 파일 중 질문의 낱말이 많이 걸린 것 · 같으면 최근 것 — 합 넷까지.
 * 모두 그 사람의 것(주인 조건이 같은 `WHERE`). 넷 밖의 것은 글을 읽지 않는다. 그림(FI-3)은 **이번에 붙인 것만** 바이트를 읽는다(넷에 든다) —
 * 앞 턴의 그림은 이름만(다시 보내지 않는다 · 값을 묶는다).
 *
 * **페이지의 파일은 이 턴에 다시 본다(FI-4)** — 세 질의 모두 주인 조건과 같은 `WHERE` 에 `usableSql`(그 페이지를 지금 볼 수 있다)을 둔다. 볼 수
 * 없게 된 것은 글 · 바이트 · 이름 무엇도 읽지 않고 id 만 `dropped` 로 돌려준다.
 */
export async function loadChatTurnFiles(
  ctx: SessionContext,
  sessionId: string | null,
  ids: readonly string[],
  terms: readonly string[],
): Promise<ChatTurnFiles> {
  if (!canUseAi(ctx) || (ids.length === 0 && sessionId === null)) return { files: [], images: [], earlierImages: [], dropped: [] }
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    const current =
      ids.length === 0
        ? []
        : await tx.query<TurnRow>(
            `SELECT a.id, a.name, a.format, a.content, a.image FROM ai_chat_attachment a
              WHERE a.id = ANY($3::uuid[]) AND a.workspace_id = $1 AND a.user_id = $2 AND a.session_id IS NULL AND ${usableSql('$4')}`,
            [ctx.workspaceId, ctx.userId, [...ids], scopes],
          )
    const ordered = ids.flatMap((id) => current.filter((r) => r.id === id))
    const room = CHAT_FILE_SOURCES_MAX - ordered.length
    const earlier =
      sessionId === null || room <= 0
        ? []
        : await tx.query<TurnRow>(
            `SELECT a.id, a.name, a.format, a.content, NULL::bytea AS image FROM ai_chat_attachment a
              WHERE a.session_id = $3 AND a.workspace_id = $1 AND a.user_id = $2 AND a.image IS NULL AND a.image_purged_at IS NULL AND ${usableSql('$6')}
              ORDER BY (SELECT count(*) FROM unnest($4::text[]) t WHERE t <> '' AND strpos(lower(a.content), lower(t)) > 0) DESC,
                       a.created_at DESC, a.id
              LIMIT $5`,
            [ctx.workspaceId, ctx.userId, sessionId, [...terms], room, scopes],
          )
    const earlierImages =
      sessionId === null
        ? []
        : await tx.query<{ name: string }>(
            `SELECT a.name FROM ai_chat_attachment a
              WHERE a.session_id = $3 AND a.workspace_id = $1 AND a.user_id = $2 AND (a.image IS NOT NULL OR a.image_purged_at IS NOT NULL) AND ${usableSql('$5')}
              ORDER BY a.created_at, a.id LIMIT $4`,
            [ctx.workspaceId, ctx.userId, sessionId, CHAT_FILES_PER_CHAT, scopes],
          )
    // 뺀 것 — 출처가 있는데 지금 볼 수 없다(id 만 · 같은 주인 조건)
    const dropped = await tx.query<{ id: string }>(
      `SELECT a.id FROM ai_chat_attachment a
        WHERE a.workspace_id = $1 AND a.user_id = $2 AND ((a.id = ANY($3::uuid[]) AND a.session_id IS NULL) OR a.session_id = $4::uuid)
          AND a.source_page_id IS NOT NULL AND NOT ${usableSql('$5')}
        ORDER BY a.created_at, a.id`,
      [ctx.workspaceId, ctx.userId, [...ids], sessionId, scopes],
    )
    const textOf = (r: TurnRow, current: boolean): ChatTurnFile[] =>
      r.image !== null || r.content === null ? [] : [{ attachmentId: r.id, name: r.name, format: r.format as ChatTextFormat, text: r.content, current }]
    return {
      files: [...ordered.flatMap((r) => textOf(r, true)), ...earlier.flatMap((r) => textOf(r, false))],
      images: ordered.flatMap((r) => (r.image === null ? [] : [{ attachmentId: r.id, name: r.name, format: r.format as ChatImageFormat, bytes: r.image }])),
      earlierImages: earlierImages.map((r) => r.name),
      dropped: dropped.map((r) => r.id),
    }
  })
}

/**
 * 이번 턴의 초안을 그 질문에 묶는다(질문을 적는 트랜잭션 안 · FI-0 ③) — 그 사람의 보내지 않은 초안만. 그사이 지운 것은 빠진다(이미 문맥에
 * 실렸다 — 다음 턴부터 없다). 넷 · 스물은 제약 트리거가 마지막 그물이다.
 */
export async function bindChatFiles(tx: Tx, ctx: SessionContext, sessionId: string, messageId: string, ids: readonly string[]): Promise<number> {
  if (ids.length === 0) return 0
  if (ids.length > CHAT_FILES_PER_MESSAGE) throw new Error(`한 메시지에 파일은 ${CHAT_FILES_PER_MESSAGE}개까지다(${ids.length})`)
  const rows = await tx.query<{ id: string }>(
    `UPDATE ai_chat_attachment SET session_id = $3, message_id = $4
      WHERE id = ANY($5::uuid[]) AND workspace_id = $1 AND user_id = $2 AND session_id IS NULL RETURNING id`,
    [ctx.workspaceId, ctx.userId, sessionId, messageId, [...ids]],
  )
  return rows.length
}

/**
 * 대화의 파일을 메시지마다(다시 열 때 — 질문 밑의 칩 · 파일 출처가 아직 있는가). 볼 수 없게 된 페이지의 파일은 이름 없이 `unviewable` · 비운
 * 그림은 `expired`(FI-4). 대화는 부르는 쪽이 그 사람의 것으로 찾았다 — 주인 조건도 같은 `WHERE` 에 둔다.
 */
export async function chatFilesByMessage(tx: Tx, ctx: SessionContext, sessionId: string): Promise<Map<string, ChatAttachmentView[]>> {
  const scopes = await readableScopes(tx, ctx)
  const rows = await tx.query<FileRow & { message_id: string }>(
    `SELECT ${viewColumns('$4')}, a.message_id FROM ai_chat_attachment a
      WHERE a.session_id = $1 AND a.workspace_id = $2 AND a.user_id = $3 ORDER BY a.created_at, a.id`,
    [sessionId, ctx.workspaceId, ctx.userId, scopes],
  )
  const out = new Map<string, ChatAttachmentView[]>()
  for (const r of rows) out.set(r.message_id, [...(out.get(r.message_id) ?? []), viewOf(r)])
  return out
}
