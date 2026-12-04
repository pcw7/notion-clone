/**
 * GET /v1/pages/{page_id}/markdown — 공개 API: 페이지 본문을 Markdown 글로 읽기 (MD-1 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-1]. 문은 `lib/api/v1.ts`, 일은 `lib/api/page-markdown.ts`.
 * 쓰기(`PATCH`)는 MD-2 — 그때까지 받지 않는 SDK 주소(400 `validation_error`)다(`endpoints.ts` 의 `API_UNSUPPORTED`).
 */

import { retrievePageMarkdown } from '@/lib/api/page-markdown'
import { v1InvalidUrl, v1Route } from '@/lib/api/v1'

const unknownUrl = v1Route(v1InvalidUrl)

export const GET = v1Route(retrievePageMarkdown)
export const PATCH = unknownUrl
export const POST = unknownUrl
export const PUT = unknownUrl
export const DELETE = unknownUrl
