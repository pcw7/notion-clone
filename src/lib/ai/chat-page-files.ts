/**
 * AI 채팅에 페이지에 있는 파일 넣기 — 페이지의 파일 목록 · 그 파일을 초안으로 (FI-4 · F-10-16 범위 A · DB)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-4] · [보강 FI-0] ② ③ ④ · 마이그레이션 0174
 *
 *   · **누가 · 무엇을** — 그 사람이 **지금 볼 수 있는** 살아 있는 페이지(볼 수 있는 스코프 — `viewablePagesIn` 과 같은 술어)가 **지금 가리키는**
 *     파일만. 가리킨다 = 그 페이지의 문서 범위(하위 페이지 · 인라인 데이터베이스에서 멈춘다 — `save-page-body.ts` 의 `readScopeIn` 과 같은 규칙)의
 *     블록이 `properties.source = {type:'file', file_id}`(파일 · 그림 · 비디오 블록이 같은 모양 — `countFileReferences`) 이거나 그 페이지의 파일
 *     속성 칸(지우지 않은 속성)에 그 id 가 있다. 술어 셋(워크스페이스 · 볼 수 있음 · 가리킴)이 **한 질의의 같은 WHERE** 에 있다 — 찾은 뒤에 거르지
 *     않는다. 하나라도 아니면 404 `not_found`(볼 수 없는 페이지 · 남의 파일 id · 휴지통 · 없는 것을 가르지 않는다 — 있는지 새지 않는다) ·
 *     **저장소의 바이트는 그 판정 뒤에만 읽는다**.
 *   · **같은 길** — 읽은 바이트는 올리기와 같은 읽기(`prepareChatFile` — 형식 · 내용 · 상한 · 그림 모델 · PDF 규칙 · 한국어 까닭)와 같은 초안
 *     (`insertChatDraft` — 하루 · 스물 · 잠금)을 지난다. 출처(페이지 · 파일)를 함께 적는다 — 턴 · 구절 · 썸네일이 그때마다 다시 본다(`chat-files.ts`).
 *   · **겹치지 않는다** — 같은 파일이 그 사람의 초안 · 지금 열린 대화에 이미 있으면 409 `already_attached`(바이트를 읽기 전 · 잠금 안에서 한 번 더 ·
 *     부분 UNIQUE 가 마지막 그물).
 *   · 게스트 · API 토큰 · 위임은 쓰지 못한다(`canUseAi` — 403 `forbidden`).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { withReadTransaction } from '../db/tx.ts'
import { fileStorage } from '../file/storage.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import { insertChatDraft, isChatFileAttached, prepareChatFile, type ChatFileSource, type ChatFileUploadResult } from './chat-files.ts'
import { CHAT_FILE_MAX_BYTES, type ChatPageFileView } from './chat-shared.ts'
import { canUseAi } from './usage.ts'

/** 고르개가 보이는 페이지 파일의 최대 수(본문 먼저 · 이름 차례). */
export const CHAT_PAGE_FILES_MAX = 100

/** 이름에 확장자가 없을 때 MIME 으로 붙이는 확장자(읽을 수 있는 형식만 — 내용은 읽기가 다시 본다 · 브라우저가 말한 MIME 을 믿는 것이 아니다). */
const EXTENSION_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'text/tab-separated-values': 'tsv',
  'application/json': 'json',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
}

/**
 * 페이지 파일의 채팅 이름(FI-4) — 올린 이름 그대로(확장자가 있으면) · 이름이 없거나 확장자가 없으면 MIME 으로 확장자를 붙인다(`그림.png` ·
 * `보고서.pdf`) · 모르는 MIME 이면 이름만(읽기가 `unsupported_type` 으로 거부한다 — 조용히 받지 않는다).
 */
export function pageFileChatName(originalName: string | null, mime: string | null): string {
  const name = (originalName ?? '').trim()
  if (/\.[A-Za-z0-9]{1,10}$/.test(name) && name.lastIndexOf('.') > 0) return name
  const type = (mime ?? '').split(';')[0]!.trim().toLowerCase()
  const base = name !== '' ? name : type.startsWith('image/') ? '그림' : '파일'
  const ext = EXTENSION_BY_MIME[type]
  return ext === undefined ? base : `${base}.${ext}`
}

const UUID_TEXT = `'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`

/**
 * 그 페이지(지금 볼 수 있을 때만 — `page` 가 비면 아래가 모두 빈다) · 문서 범위의 블록 · 가리키는 파일 id. 매개변수: $1 워크스페이스 · $2 페이지 ·
 * $3 볼 수 있는 스코프.
 */
const PAGE_FILE_REFS = `
  WITH RECURSIVE page AS (
    SELECT p.id, p.properties FROM block p
     WHERE p.id = $2::uuid AND p.workspace_id = $1 AND p.type = 'page' AND p.lifecycle = 'live' AND p.perm_scope_id = ANY($3::uuid[])
  ), body AS (
    SELECT b.id, b.type, b.properties FROM block b JOIN page ON b.parent_id = page.id WHERE b.workspace_id = $1
    UNION ALL
    SELECT c.id, c.type, c.properties FROM block c JOIN body s ON c.parent_id = s.id
     WHERE s.type <> 'page' AND s.type <> 'database' AND c.workspace_id = $1
  ), raw_refs AS (
    SELECT s.properties -> 'source' ->> 'file_id' AS raw, 'body' AS place
      FROM body s WHERE s.type <> 'page' AND s.properties -> 'source' ->> 'type' = 'file'
    UNION ALL
    SELECT e.x ->> 'id', 'property'
      FROM page
      JOIN page_property_value v ON v.page_id = page.id
      JOIN property pr ON pr.id = v.property_id AND pr.deleted_at IS NULL
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(v.value -> 'files') = 'array' THEN v.value -> 'files' ELSE '[]'::jsonb END) AS e(x)
  ), refs AS (
    SELECT lower(raw)::uuid AS file_id, place FROM raw_refs WHERE raw ~* ${UUID_TEXT}
  )`

type PageFileRow = { id: string; storage_key: string; original_name: string | null; mime: string | null; size_bytes: string | number | null }

export type ChatPageFilesResult =
  | { readonly ok: true; readonly value: { readonly page: { readonly id: string; readonly title: string }; readonly files: ChatPageFileView[] } }
  | { readonly ok: false; readonly reason: 'forbidden' | 'not_found' }

/**
 * 페이지의 파일 목록(FI-4 — 고르개의 둘째 단계) — 그 사람이 지금 볼 수 있는 페이지의 본문 블록 · 파일 속성 칸이 가리키는 이 워크스페이스의
 * 파일(겹치면 하나 · 본문 먼저 · 이름 차례 · 100개까지 · 비디오 · 소리는 읽을 수 없어 뺀다). 볼 수 없거나 없으면 `not_found`.
 */
export async function listChatPageFiles(ctx: SessionContext, pageId: string): Promise<ChatPageFilesResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  if (!isUuid(pageId)) return { ok: false, reason: 'not_found' }
  return withReadTransaction(async (tx): Promise<ChatPageFilesResult> => {
    const scopes = await readableScopes(tx, ctx)
    const params = [ctx.workspaceId, pageId.toLowerCase(), scopes]
    const page = await tx.queryMaybe<{ id: string; properties: { title?: unknown } | null }>(`${PAGE_FILE_REFS} SELECT id, properties FROM page`, params)
    if (page === null) return { ok: false, reason: 'not_found' }
    const rows = await tx.query<PageFileRow & { in_body: boolean }>(
      `${PAGE_FILE_REFS}
       SELECT f.id, f.storage_key, f.original_name, f.mime, f.size_bytes, bool_or(r.place = 'body') AS in_body
         FROM refs r JOIN file f ON f.id = r.file_id AND f.workspace_id = $1
        WHERE coalesce(f.mime, '') NOT LIKE 'video/%' AND coalesce(f.mime, '') NOT LIKE 'audio/%'
        GROUP BY f.id
        ORDER BY bool_or(r.place = 'body') DESC, lower(coalesce(f.original_name, '')), f.id
        LIMIT $4`,
      [...params, CHAT_PAGE_FILES_MAX],
    )
    return {
      ok: true,
      value: {
        page: { id: page.id, title: plainTitleOf(page.properties) },
        files: rows.map((r) => ({
          fileId: r.id,
          name: pageFileChatName(r.original_name, r.mime),
          bytes: Number(r.size_bytes ?? 0),
          where: r.in_body ? 'body' : 'property',
          image: (r.mime ?? '').toLowerCase().startsWith('image/'),
        })),
      },
    }
  })
}

/**
 * 페이지에 있는 파일 하나를 초안으로 붙인다(FI-4). 판정(볼 수 있는 살아 있는 페이지 · 그 페이지가 지금 가리킨다 · 이 워크스페이스의 파일)이
 * 먼저고 아니면 `not_found` — **저장소를 읽지 않는다**. 같은 파일이 초안 · `sessionId` 의 대화에 이미 있으면 `already_attached`. 그 뒤 올리기와
 * 같은 읽기 · 같은 초안(형식 · 내용 · 20 MiB · 그림 모델 · PDF · 초안 스물 · 하루). `sessionId` 가 그 사람의 대화가 아니면 `not_found`.
 *
 * @param options.visionModel 그림을 읽는 모델 — 없으면 환경(`AI_VISION_MODEL`) · null 이면 그림을 받지 않는다
 */
export async function addChatFileFromPage(
  ctx: SessionContext,
  input: { readonly pageId: string; readonly fileId: string; readonly sessionId: string | null },
  options: { readonly visionModel?: string | null } = {},
): Promise<ChatFileUploadResult> {
  if (!canUseAi(ctx)) return { ok: false, reason: 'forbidden' }
  if (!isUuid(input.pageId) || !isUuid(input.fileId) || (input.sessionId !== null && !isUuid(input.sessionId))) return { ok: false, reason: 'not_found' }
  const source: ChatFileSource = { pageId: input.pageId.toLowerCase(), fileId: input.fileId.toLowerCase(), sessionId: input.sessionId?.toLowerCase() ?? null }
  const found = await withReadTransaction(async (tx) => {
    if (source.sessionId !== null) {
      const own = await tx.queryMaybe<{ hit: number }>(`SELECT 1 AS hit FROM ai_chat_session WHERE id = $1 AND workspace_id = $2 AND user_id = $3`, [
        source.sessionId,
        ctx.workspaceId,
        ctx.userId,
      ])
      if (own === null) return null
    }
    const scopes = await readableScopes(tx, ctx)
    const file = await tx.queryMaybe<PageFileRow>(
      `${PAGE_FILE_REFS}
       SELECT f.id, f.storage_key, f.original_name, f.mime, f.size_bytes FROM file f
        WHERE f.id = $4::uuid AND f.workspace_id = $1
          AND EXISTS (SELECT 1 FROM page)
          AND EXISTS (SELECT 1 FROM refs r WHERE r.file_id = $4::uuid)`,
      [ctx.workspaceId, source.pageId, scopes, source.fileId],
    )
    return file === null ? null : { file, attached: await isChatFileAttached(tx, ctx, source) }
  })
  if (found === null) return { ok: false, reason: 'not_found' }
  if (found.attached) return { ok: false, reason: 'already_attached' }
  if (found.file.size_bytes !== null && Number(found.file.size_bytes) > CHAT_FILE_MAX_BYTES) return { ok: false, reason: 'too_large' }
  // 판정을 지난 뒤에만 바이트를 읽는다 — 행은 있는데 객체가 없으면 없는 것과 같다
  const bytes = await fileStorage().read(found.file.storage_key)
  if (bytes === null) return { ok: false, reason: 'not_found' }
  const prepared = await prepareChatFile(pageFileChatName(found.file.original_name, found.file.mime), bytes, options)
  if (!prepared.ok) return prepared
  try {
    return await insertChatDraft(ctx, prepared.value, source)
  } catch (e) {
    // 읽는 사이 페이지 · 파일이 영구히 지워졌다(출처 FK) — 없는 것과 같다
    if ((e as { code?: unknown }).code === '23503') return { ok: false, reason: 'not_found' }
    throw e
  }
}
