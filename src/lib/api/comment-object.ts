/**
 * 공개 API 의 코멘트 — 노션의 코멘트 객체 · 요청 다듬기 (API-5 · F-09-07 · F-09-03 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ③ ⑩ · §3.9 `discussion` · `comment` · 09-api-integrations.md F-09-07
 *
 * 객체(노션 `2025-09-03`): `object:'comment'` · `id` · `parent`(페이지 스레드 · 가리키던 블록이 사라진 스레드는 `page_id` — 앱이 페이지
 * 코멘트로 보여 준다 · 블록 스레드는 `block_id`) · `discussion_id` · `created_time` · `last_edited_time`(고친 적이 없으면 만든 때) ·
 * `created_by` · `rich_text`(파일만 있는 댓글은 빈 배열) · `attachments`(붙은 파일 — `category` · `file.url` · `expiry_time` · CA-1) · `display_name`(`{type:'user', resolved_name}` — 개인 토큰은 그 사람으로
 * 쓴다).
 *
 * 요청 — 만들기는 `parent.page_id` · `parent.block_id` · `discussion_id` 중 **정확히 하나**와 `rich_text`(글 · 링크 · 서식 · 수식 · 사람 ·
 * 페이지 멘션 — `parseApiRichText` 가 페이지 · 블록 쓰기와 같은 규칙으로). `display_name` 은 `user` 만(통합 · 임의 이름은 400 — 사람의 토큰은
 * 그 사람으로 쓴다) · `attachments` 는 파일 업로드 API 로 올린 파일(AP-1) — `{type?:'file_upload', file_upload_id}` 또는
 * `{type?:'file_upload', file_upload:{id}}` · 상한과 겹침은 화면의 규칙(`comment-files.ts`) · 파일이 있으면 `rich_text` 는 빈 배열이어도 된다.
 * 고치기는 `rich_text` 하나(붙은 파일은 그대로다).
 */

import { MAX_COMMENT_FILES, parseCommentFileIds, type CommentFile } from '../comment/comment-files.ts'
import type { RichTextRun } from '../contracts/rich-text.ts'
import { parseApiRichText, toApiRichText, type ApiLinks, type ApiRichText } from './rich-text.ts'
import type { UploadClaim } from './upload-claim.ts'
import { encodeBoundCursor, decodeBoundCursor, parseApiId, shownValue } from './v1-protocol.ts'

/** 객체로 옮길 코멘트 하나 — 앱의 스레드 읽기(`listDiscussions`)에서 모은 것. */
export type CommentSource = {
  readonly id: string
  readonly discussionId: string
  /** 페이지 스레드(또는 가리키던 블록이 사라진 스레드)면 페이지, 아니면 그 블록. */
  readonly parent: { readonly kind: 'page' | 'block'; readonly id: string }
  readonly authorId: string
  readonly authorName: string | null
  readonly richText: readonly RichTextRun[]
  readonly files: readonly CommentFile[]
  readonly createdAt: Date
  readonly editedAt: Date | null
}

/** 노션의 첨부 갈래 — MIME 의 앞머리로. 문서 · 압축 같은 그 밖은 `productivity`. */
type AttachmentCategory = 'image' | 'audio' | 'video' | 'pdf' | 'productivity'

type ApiAttachment = { readonly category: AttachmentCategory; readonly file: ReturnType<ApiLinks['fileUrl']> }

function categoryOf(mime: string): AttachmentCategory {
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('audio/')) return 'audio'
  if (mime.startsWith('video/')) return 'video'
  return mime === 'application/pdf' ? 'pdf' : 'productivity'
}

export type ApiComment = {
  readonly object: 'comment'
  readonly id: string
  readonly parent: { readonly type: 'page_id'; readonly page_id: string } | { readonly type: 'block_id'; readonly block_id: string }
  readonly discussion_id: string
  readonly created_time: string
  readonly last_edited_time: string
  readonly created_by: { readonly object: 'user'; readonly id: string }
  readonly rich_text: ApiRichText[]
  readonly attachments: ApiAttachment[]
  readonly display_name: { readonly type: 'user'; readonly resolved_name: string }
}

/** 노션의 코멘트 객체. */
export function commentToApi(c: CommentSource, links: ApiLinks): ApiComment {
  return {
    object: 'comment',
    id: c.id,
    parent: c.parent.kind === 'page' ? { type: 'page_id', page_id: c.parent.id } : { type: 'block_id', block_id: c.parent.id },
    discussion_id: c.discussionId,
    created_time: c.createdAt.toISOString(),
    last_edited_time: (c.editedAt ?? c.createdAt).toISOString(),
    created_by: { object: 'user', id: c.authorId },
    rich_text: toApiRichText(c.richText, links),
    attachments: c.files.map((f) => ({ category: categoryOf(f.mime), file: links.fileUrl(f.id) })),
    display_name: { type: 'user', resolved_name: c.authorName ?? '' },
  }
}

/** 노션의 코멘트 목록 봉투. */
export function commentListEnvelope(results: readonly ApiComment[], next: string | null): Record<string, unknown> {
  return { object: 'list', results, next_cursor: next, has_more: next !== null, type: 'comment', comment: {} }
}

/** 코멘트 목록의 커서 — 그 `block_id` 에 묶인다(다른 블록의 커서는 400). */
export const encodeCommentCursor = (blockId: string, offset: number): string => encodeBoundCursor(`comments:${blockId}`, offset)
export const decodeCommentCursor = (blockId: string, raw: string | null): number | null => decodeBoundCursor(`comments:${blockId}`, raw)

// ── 요청 ──────────────────────────────────────────────────────────────

export type CommentTarget =
  | { readonly kind: 'page'; readonly id: string }
  | { readonly kind: 'block'; readonly id: string }
  | { readonly kind: 'discussion'; readonly id: string }

/** `attachments` 는 붙일 업로드들 — 준 차례 · 자리(`path`)는 오류 글에 쓴다. */
export type CommentCreate = { readonly target: CommentTarget; readonly runs: RichTextRun[]; readonly attachments: readonly UploadClaim[] }

export type CommentParse<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly message: string }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const bad = <T>(clause: string): CommentParse<T> => ({ ok: false, message: `body failed validation: ${clause}` })

const CREATE_KEYS = ['parent', 'discussion_id', 'rich_text', 'attachments', 'display_name']

/** 받지 않는 키 — `markdown` 은 노션의 다음 판의 것이라 따로 말한다. */
function extraKey<T>(input: Record<string, unknown>, allowed: readonly string[]): CommentParse<T> | null {
  const extra = Object.keys(input).find((k) => !allowed.includes(k))
  if (extra === undefined) return null
  if (extra === 'markdown' || extra === 'markdown_version') {
    return bad(`body.${extra} is not supported in Notion-Version 2025-09-03. Use body.rich_text.`)
  }
  return bad(`body.${extra} should be not present, instead was ${shownValue(input[extra])}.`)
}

function parseRuns(raw: unknown, allowEmpty = false): CommentParse<RichTextRun[]> {
  if (raw === undefined) return bad('body.rich_text should be defined, instead was `undefined`.')
  const parsed = parseApiRichText(raw, 'body.rich_text')
  if (!parsed.ok) return bad(parsed.message)
  if (parsed.runs.length === 0 && !allowEmpty) return bad('body.rich_text should not be empty.')
  return { ok: true, value: parsed.runs }
}

/** `body.attachments[i]` 하나 — 노션의 `file_upload_id` 와 이 저장소의 다른 자리의 `file_upload.id` 둘 중 하나. */
function parseAttachment(raw: unknown, at: string): CommentParse<UploadClaim> {
  if (!isObject(raw)) return bad(`${at} should be an object, instead was ${shownValue(raw)}.`)
  const extra = Object.keys(raw).find((k) => !['type', 'file_upload_id', 'file_upload'].includes(k))
  if (extra !== undefined) return bad(`${at}.${extra} should be not present, instead was ${shownValue(raw[extra])}.`)
  if (raw.type !== undefined && raw.type !== 'file_upload') return bad(`${at}.type should be "file_upload", instead was ${shownValue(raw.type)}.`)
  const nested = raw.file_upload
  if (nested !== undefined && raw.file_upload_id !== undefined) return bad(`exactly one of ${at}.file_upload_id or ${at}.file_upload should be defined.`)

  let value = raw.file_upload_id
  let path = `${at}.file_upload_id`
  if (nested !== undefined) {
    if (!isObject(nested)) return bad(`${at}.file_upload should be an object, instead was ${shownValue(nested)}.`)
    const nx = Object.keys(nested).find((k) => k !== 'id')
    if (nx !== undefined) return bad(`${at}.file_upload.${nx} should be not present, instead was ${shownValue(nested[nx])}.`)
    value = nested.id
    path = `${at}.file_upload.id`
  }
  const id = parseApiId(value)
  if (id === null) return bad(`${path} should be a valid uuid, instead was ${shownValue(value)}.`)
  return { ok: true, value: { id, path } }
}

function parseAttachments(raw: unknown): CommentParse<UploadClaim[]> {
  if (raw === undefined || raw === null) return { ok: true, value: [] }
  if (!Array.isArray(raw)) return bad(`body.attachments should be an array, instead was ${shownValue(raw)}.`)
  if (raw.length > MAX_COMMENT_FILES) return bad(`body.attachments.length should be ≤ \`${MAX_COMMENT_FILES}\`, instead was \`${raw.length}\`.`)
  const claims: UploadClaim[] = []
  for (const [i, item] of raw.entries()) {
    const parsed = parseAttachment(item, `body.attachments[${i}]`)
    if (!parsed.ok) return parsed
    claims.push(parsed.value)
  }
  // 개수 · 모양은 위에서 봤다 — 남는 거부는 겹침이다
  if (parseCommentFileIds(claims.map((c) => c.id)) === null) return bad('body.attachments should not contain the same file upload twice.')
  return { ok: true, value: claims }
}

/** `POST /v1/comments` 의 본문. */
export function parseCommentCreate(body: unknown): CommentParse<CommentCreate> {
  if (!isObject(body)) return bad(`body should be an object, instead was ${shownValue(body)}.`)
  const extra = extraKey<CommentCreate>(body, CREATE_KEYS)
  if (extra !== null) return extra

  const hasParent = body.parent !== undefined && body.parent !== null
  const hasDiscussion = body.discussion_id !== undefined && body.discussion_id !== null
  if (hasParent === hasDiscussion) return bad('exactly one of body.parent or body.discussion_id should be defined.')

  let target: CommentTarget
  if (hasDiscussion) {
    const id = parseApiId(body.discussion_id)
    if (id === null) return bad(`body.discussion_id should be a valid uuid, instead was ${shownValue(body.discussion_id)}.`)
    target = { kind: 'discussion', id }
  } else {
    const parent = body.parent
    if (!isObject(parent)) return bad(`body.parent should be an object, instead was ${shownValue(parent)}.`)
    const px = Object.keys(parent).find((k) => !['type', 'page_id', 'block_id'].includes(k))
    if (px !== undefined) return bad(`body.parent.${px} should be not present, instead was ${shownValue(parent[px])}.`)
    const keys = (['page_id', 'block_id'] as const).filter((k) => parent[k] !== undefined && parent[k] !== null)
    if (keys.length !== 1) return bad('exactly one of body.parent.page_id or body.parent.block_id should be defined.')
    const key = keys[0]
    if (parent.type !== undefined && parent.type !== key) return bad(`body.parent.type should be "${key}", instead was ${shownValue(parent.type)}.`)
    const id = parseApiId(parent[key])
    if (id === null) return bad(`body.parent.${key} should be a valid uuid, instead was ${shownValue(parent[key])}.`)
    target = key === 'page_id' ? { kind: 'page', id } : { kind: 'block', id }
  }

  const attachments = parseAttachments(body.attachments)
  if (!attachments.ok) return attachments

  const display = body.display_name
  if (display !== undefined && display !== null) {
    if (!isObject(display)) return bad(`body.display_name should be an object, instead was ${shownValue(display)}.`)
    if (display.type === 'integration' || display.type === 'custom') {
      return bad(`body.display_name.type "${display.type}" is not supported — a personal token comments as its owner. Use "user".`)
    }
    if (display.type !== 'user') return bad(`body.display_name.type should be "user", instead was ${shownValue(display.type)}.`)
    const dx = Object.keys(display).find((k) => k !== 'type')
    if (dx !== undefined) return bad(`body.display_name.${dx} should be not present, instead was ${shownValue(display[dx])}.`)
  }

  const runs = parseRuns(body.rich_text, attachments.value.length > 0)
  if (!runs.ok) return runs
  return { ok: true, value: { target, runs: runs.value, attachments: attachments.value } }
}

/** `PATCH /v1/comments/{id}` 의 본문 — `rich_text` 하나. */
export function parseCommentUpdate(body: unknown): CommentParse<RichTextRun[]> {
  if (!isObject(body)) return bad(`body should be an object, instead was ${shownValue(body)}.`)
  const extra = extraKey<RichTextRun[]>(body, ['rich_text'])
  if (extra !== null) return extra
  return parseRuns(body.rich_text)
}
