/**
 * 댓글에 붙은 파일 — CA-1 (F-05-08) · 순수 모듈(서버와 화면이 함께 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 CA-1]
 */

import { isUuid } from '../ids.ts'

/** 댓글 하나에 붙일 수 있는 파일 수 — DB 의 `ck_comment_file_ids` 와 같은 값이다(0224). */
export const MAX_COMMENT_FILES = 3

/** 읽기가 주는 붙은 파일 하나. */
export type CommentFile = {
  readonly id: string
  readonly name: string
  readonly mime: string
  readonly size: number
}

/**
 * 요청의 `fileIds` — 안 줬으면(`undefined` · `null`) `undefined`, 모양이 틀렸으면 `null`(배열이 아니다 · 넷 이상 · uuid 가 아니다 ·
 * 겹친다). id 는 소문자로 맞춘다(DB 가 돌려주는 모양).
 */
export function parseCommentFileIds(raw: unknown): string[] | null | undefined {
  if (raw === undefined || raw === null) return undefined
  if (!Array.isArray(raw) || raw.length > MAX_COMMENT_FILES) return null
  if (!raw.every((id): id is string => typeof id === 'string' && isUuid(id))) return null
  const ids = raw.map((id) => id.toLowerCase())
  return new Set(ids).size === ids.length ? ids : null
}

/** 댓글을 한 줄로 말할 때의 글 — 글이 비고 파일만 있으면 `파일 2개`(빈 줄을 보이지 않는다). */
export function commentSummary(text: string, fileCount: number): string {
  if (text.trim() !== '') return text
  return fileCount > 0 ? `파일 ${fileCount}개` : ''
}
