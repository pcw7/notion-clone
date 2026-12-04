/**
 * /v1/pages/{page_id}/markdown — 공개 API: 페이지 본문을 Markdown 글로 읽기 · 고치기 (MD-1 · MD-2 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-1] · [보강 MD-2]. 문은 `lib/api/v1.ts`, 일은 `lib/api/page-markdown.ts`.
 * `PATCH` 는 네 모드(`insert_content` · `update_content` · `replace_content` · `replace_content_range`)를 받는다. `ETag`(GET · PATCH 응답) · `If-Match`(PATCH — 다르면 409).
 */

import { retrievePageMarkdown, updatePageMarkdown } from '@/lib/api/page-markdown'
import { v1InvalidUrl, v1Route } from '@/lib/api/v1'

const unknownUrl = v1Route(v1InvalidUrl)

export const GET = v1Route(retrievePageMarkdown)
export const PATCH = v1Route(updatePageMarkdown)
export const POST = unknownUrl
export const PUT = unknownUrl
export const DELETE = unknownUrl
