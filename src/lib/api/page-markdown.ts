/**
 * GET /v1/pages/{page_id}/markdown — 공개 API: 페이지 본문을 Markdown 글 하나로 읽기 (MD-1 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-1] · 문은 `lib/api/v1.ts`(능력 `read_content` · 호출 기록 · 분당 상한) · 본문 글은 MCP `fetch` 와
 * 같은 함수(`export/page-markdown.ts`).
 *
 * 응답은 노션 모양이다: `{ object: 'page_markdown', id, markdown, truncated, unknown_block_ids }`. `markdown` 은 본문이다(첫 줄 `# 제목` 이
 * 없다 — 제목은 페이지 객체의 것). 문법은 익스포트와 같다(CommonMark + GFM + `<details>` · `<aside>` · `<u>` — 노션 고유 태그를 새로 만들지
 * 않는다). 내보내기 정책(`allow_export`)이 꺼지면 블록 API · MCP 와 같이 소유자만. 없거나 볼 수 없거나 휴지통이면 404.
 */

import { PAGE_MARKDOWN_MAX_BLOCKS, readPageMarkdown } from '../export/page-markdown.ts'
import { readApiPage } from './page-object.ts'
import { apiLinks, invalid, notFound, policyBlock } from './pages.ts'
import { v1Ok, type V1Handler } from './v1.ts'
import { invalidPathIdMessage, parseApiId } from './v1-protocol.ts'

/** 핸들러 — 시험이 상한을 작게 줄 수 있게 만들어 준다(라우트는 기본 상한). */
export function pageMarkdownHandler(maxBlocks: number): V1Handler {
  return async ({ ctx, params, request }) => {
    const id = parseApiId(params.page_id)
    if (id === null) return invalid(invalidPathIdMessage('page_id', params.page_id))
    const blocked = await policyBlock(ctx)
    if (blocked !== null) return blocked
    const links = apiLinks(ctx, request)
    // 볼 수 있는 페이지인가(행 · 하위 페이지 모두) — 휴지통의 것은 읽지 않는다(MCP `fetch` 와 같다)
    const page = await readApiPage(ctx, id, links)
    if (page === null || page.in_trash === true) return notFound('page', id)
    const read = await readPageMarkdown(ctx, id, links, { maxBlocks, heading: false, truncate: true })
    if (!read.ok) return notFound('page', id)
    return v1Ok({ object: 'page_markdown', id, markdown: read.markdown, truncated: read.truncated, unknown_block_ids: read.unknownBlockIds })
  }
}

/** `GET /v1/pages/{page_id}/markdown` */
export const retrievePageMarkdown: V1Handler = pageMarkdownHandler(PAGE_MARKDOWN_MAX_BLOCKS)
