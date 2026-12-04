/**
 * `/v1/pages/{page_id}/markdown` — 공개 API: 페이지 본문을 Markdown 글로 읽기 · 고치기 (MD-1 · MD-2 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-1] · [보강 MD-2] · 문은 `lib/api/v1.ts`(능력 · 호출 기록 · 분당 상한) · 본문 글은 MCP `fetch` 와
 * 같은 함수(`export/page-markdown.ts`).
 *
 * 읽기 `GET` 의 응답은 노션 모양이다: `{ object: 'page_markdown', id, markdown, truncated, unknown_block_ids }`. `markdown` 은 본문이다(첫 줄 `# 제목` 이
 * 없다 — 제목은 페이지 객체의 것). 문법은 익스포트와 같다(CommonMark + GFM + `<details>` · `<aside>` · `<u>` — 노션 고유 태그를 새로 만들지
 * 않는다). 내보내기 정책(`allow_export`)이 꺼지면 블록 API · MCP 와 같이 소유자만. 없거나 볼 수 없거나 휴지통이면 404.
 *
 * 쓰기 `PATCH`(MD-2) — 노션 2026-03-11 판의 뜻: `{ type: 'insert_content' | 'update_content', … }`. 글에서 찾고 **바뀐 구간에 걸린 블록만** 다시 읽어 갈아
 * 끼운다(`export/markdown-edit.ts`) — 손대지 않은 블록은 id · 색 · 속성 · 댓글 닻이 그대로다. 쓰는 길은 블록 API 와 하나(`editPageDoc` → `editBody`).
 * 응답은 쓴 뒤의 `page_markdown` + 있을 때만 `warnings`.
 *
 * MD-3 — `replace_content` · `replace_content_range`(같은 엔진 위 · 자리 표시 주석은 그대로 있어야 한다) + **동시 편집 보호**: `GET` · `PATCH` 응답의 `ETag`(본문의 버전)와
 * `PATCH` 의 `If-Match`(다르면 409 `conflict_error` · 아무것도 쓰지 않는다 · 없으면 노션처럼 그대로 쓴다). 정본 [보강 MD-3].
 */

import { createPageRenderer, PAGE_MARKDOWN_MAX_BLOCKS, readPageMarkdown } from '../export/page-markdown.ts'
import { projectionLag } from '../collab/doc-store.ts'
import {
  applyContentUpdates,
  insertContent,
  MAX_CONTENT_UPDATES,
  replaceContent,
  replaceContentRange,
  type ContentUpdate,
  type EditWarning,
  type InsertPlace,
} from '../export/markdown-edit.ts'
import { editPageDoc } from './blocks.ts'
import { readApiPage } from './page-object.ts'
import { apiLinks, bodyInvalid, invalid, isObject, notFound, policyBlock, unexpectedKey } from './pages.ts'
import { v1Fail, v1Ok, type V1Handler, type V1Reply } from './v1.ts'
import { invalidPathIdMessage, parseApiId, shownValue } from './v1-protocol.ts'

/** 우리 문법은 노션의 v1 도 v2 도 아니다 — 값이 오면 조용히 다르게 읽지 않고 까닭을 말한다. */
const VERSION_MESSAGE =
  'markdown_version is not supported: this server reads and writes CommonMark + GFM with <details>, <aside> and <u> blocks, which is neither Notion\'s "v1" nor "v2". Omit it.'

/** 쿼리의 `markdown_version` · `include_transcript` — 생략만 받는다. */
function unsupportedQuery(request: Request): V1Reply | null {
  const query = new URL(request.url).searchParams
  if (query.has('markdown_version')) return invalid(`query failed validation: ${VERSION_MESSAGE}`)
  if (query.has('include_transcript')) return invalid('query failed validation: include_transcript is not supported: pages have no meeting-notes transcripts here. Omit it.')
  return null
}

// ── 본문 버전 — `ETag` (MD-3) ─────────────────────────────────────────

/**
 * 본문의 버전 = 본문 로그(`doc_update`)의 마지막 seq. 본문을 바꾸는 모든 길(앱 편집 · 블록 API · Markdown API · 복원)이 로그에 쌓으므로 어느 길로 바뀌어도 값이 바뀐다.
 * 읽기는 행 투영에서 오므로 **투영이 따라온 seq**(`projected_seq`)를 쓴다 — 투영이 밀려 있으면 읽은 글보다 새 값을 주지 않는다(받은 `ETag` 로 쓰면 409 · 안전한 쪽).
 * 아직 Y.Doc 으로 옮기지 않은 페이지는 옮길 때 seq 1 이 되므로 1 이다.
 */
const etagOf = (seq: string): string => `"v${seq}"`

async function bodyEtag(pageId: string): Promise<string> {
  const lag = await projectionLag(pageId)
  return etagOf(lag === null ? '1' : lag.projectedSeq)
}

type Precondition = { readonly kind: 'none' } | { readonly kind: 'any' } | { readonly kind: 'tags'; readonly tags: readonly string[] }

/**
 * `If-Match` — `*`(페이지가 있으면 늘 맞다) 또는 따옴표 친 값들의 목록. **약한 값(`W/"…"`)은 맞지 않는다**(`If-Match` 는 강한 비교다 — 약한 값은 "거의 같다" 는 뜻이라 쓰기의 조건으로
 * 쓸 수 없다). 꼴이 아니면 400.
 */
function parseIfMatch(request: Request): { readonly ok: true; readonly value: Precondition } | { readonly ok: false; readonly reply: V1Reply } {
  const raw = request.headers.get('if-match')
  if (raw === null) return { ok: true, value: { kind: 'none' } }
  const text = raw.trim()
  if (text === '*') return { ok: true, value: { kind: 'any' } }
  const tags: string[] = []
  for (const item of text.split(',')) {
    const piece = item.trim()
    if (!/^(?:W\/)?"[^"]*"$/.test(piece)) {
      return { ok: false, reply: invalid(`header If-Match should be "*" or entity tags in double quotes like the ETag of GET /v1/pages/{page_id}/markdown, instead was ${shownValue(raw)}.`) }
    }
    if (!piece.startsWith('W/')) tags.push(piece)
  }
  return { ok: true, value: { kind: 'tags', tags } }
}

/** 핸들러 — 시험이 상한을 작게 줄 수 있게 만들어 준다(라우트는 기본 상한). */
export function pageMarkdownHandler(maxBlocks: number): V1Handler {
  return async ({ ctx, params, request }) => {
    const id = parseApiId(params.page_id)
    if (id === null) return invalid(invalidPathIdMessage('page_id', params.page_id))
    const unsupported = unsupportedQuery(request)
    if (unsupported !== null) return unsupported
    const blocked = await policyBlock(ctx)
    if (blocked !== null) return blocked
    const links = apiLinks(ctx, request)
    // 볼 수 있는 페이지인가(행 · 하위 페이지 모두) — 휴지통의 것은 읽지 않는다(MCP `fetch` 와 같다)
    const page = await readApiPage(ctx, id, links)
    if (page === null || page.in_trash === true) return notFound('page', id)
    // 버전은 글보다 먼저 읽는다 — 그 사이 본문이 바뀌어도 받은 `ETag` 가 읽은 글보다 낡은 쪽이라 쓸 때 409 가 난다(안전한 쪽)
    const etag = await bodyEtag(id)
    const read = await readPageMarkdown(ctx, id, links, { maxBlocks, heading: false, truncate: true })
    if (!read.ok) return notFound('page', id)
    return v1Ok({ object: 'page_markdown', id, markdown: read.markdown, truncated: read.truncated, unknown_block_ids: read.unknownBlockIds }, 200, { etag })
  }
}

/** `GET /v1/pages/{page_id}/markdown` */
export const retrievePageMarkdown: V1Handler = pageMarkdownHandler(PAGE_MARKDOWN_MAX_BLOCKS)

// ── 쓰기 (MD-2) ───────────────────────────────────────────────────────

type Edit =
  | { readonly kind: 'insert'; readonly content: string; readonly place: InsertPlace }
  | { readonly kind: 'update'; readonly updates: readonly ContentUpdate[]; readonly allowDeleting: boolean }
  | { readonly kind: 'replace'; readonly content: string; readonly allowDeleting: boolean }
  | { readonly kind: 'range'; readonly content: string; readonly selection: string; readonly allowDeleting: boolean }

const TYPES = ['insert_content', 'update_content', 'replace_content', 'replace_content_range'] as const

function parseEdit(body: Record<string, unknown>): { readonly ok: true; readonly edit: Edit } | { readonly ok: false; readonly reply: V1Reply } {
  const no = (reply: V1Reply) => ({ ok: false as const, reply })
  const extra = unexpectedKey(body, ['type', ...TYPES, 'allow_async', 'markdown_version'])
  if (extra !== null) return no(extra)
  if (body.markdown_version !== undefined) return no(invalid(`body failed validation: ${VERSION_MESSAGE}`))
  if (body.allow_async !== undefined && typeof body.allow_async !== 'boolean') return no(bodyInvalid(`body.allow_async should be a boolean or undefined, instead was ${shownValue(body.allow_async)}.`))
  const type = body.type
  if (typeof type !== 'string' || !(TYPES as readonly string[]).includes(type)) {
    return no(bodyInvalid(`body.type should be "insert_content", "update_content", "replace_content" or "replace_content_range", instead was ${shownValue(type)}.`))
  }
  const other = TYPES.find((k) => k !== type && body[k] !== undefined)
  if (other !== undefined) return no(bodyInvalid(`body.${other} should be not present when body.type is "${type}".`))
  const inner = body[type]
  if (!isObject(inner)) return no(bodyInvalid(`body.${type} should be an object, instead was ${shownValue(inner)}.`))

  if (type === 'replace_content' || type === 'replace_content_range') {
    const keys = type === 'replace_content' ? ['new_str', 'allow_deleting_content'] : ['content', 'content_range', 'allow_deleting_content']
    const unknownKey = Object.keys(inner).find((k) => !keys.includes(k))
    if (unknownKey !== undefined) return no(bodyInvalid(`body.${type}.${unknownKey} should be not present, instead was ${shownValue(inner[unknownKey])}.`))
    if (inner.allow_deleting_content !== undefined && typeof inner.allow_deleting_content !== 'boolean') {
      return no(bodyInvalid(`body.${type}.allow_deleting_content should be a boolean or undefined, instead was ${shownValue(inner.allow_deleting_content)}.`))
    }
    const allowDeleting = inner.allow_deleting_content === true
    if (type === 'replace_content') {
      if (typeof inner.new_str !== 'string') return no(bodyInvalid(`body.replace_content.new_str should be a string, instead was ${shownValue(inner.new_str)}.`))
      return { ok: true, edit: { kind: 'replace', content: inner.new_str, allowDeleting } }
    }
    if (typeof inner.content !== 'string') return no(bodyInvalid(`body.replace_content_range.content should be a string, instead was ${shownValue(inner.content)}.`))
    if (typeof inner.content_range !== 'string') {
      return no(bodyInvalid(`body.replace_content_range.content_range should be a string, instead was ${shownValue(inner.content_range)}.`))
    }
    return { ok: true, edit: { kind: 'range', content: inner.content, selection: inner.content_range, allowDeleting } }
  }

  if (type === 'insert_content') {
    const unknown = Object.keys(inner).find((k) => !['content', 'after', 'position'].includes(k))
    if (unknown !== undefined) {
      const v2 = unknown === 'after_content' || unknown === 'before_content'
      return no(bodyInvalid(`body.insert_content.${unknown} should be not present${v2 ? ' (it is a markdown v2 anchor — use after with "start...end" text)' : ''}, instead was ${shownValue(inner[unknown])}.`))
    }
    if (typeof inner.content !== 'string') return no(bodyInvalid(`body.insert_content.content should be a string, instead was ${shownValue(inner.content)}.`))
    if (inner.after !== undefined && inner.position !== undefined) return no(bodyInvalid('body.insert_content.after should be not present when body.insert_content.position is given.'))
    if (inner.after !== undefined) {
      if (typeof inner.after !== 'string') return no(bodyInvalid(`body.insert_content.after should be a string, instead was ${shownValue(inner.after)}.`))
      return { ok: true, edit: { kind: 'insert', content: inner.content, place: { kind: 'after', selection: inner.after } } }
    }
    if (inner.position === undefined) return { ok: true, edit: { kind: 'insert', content: inner.content, place: { kind: 'end' } } }
    const position = inner.position
    if (!isObject(position) || (position.type !== 'start' && position.type !== 'end')) {
      return no(bodyInvalid(`body.insert_content.position.type should be "start" or "end", instead was ${shownValue(isObject(position) ? position.type : position)}.`))
    }
    return { ok: true, edit: { kind: 'insert', content: inner.content, place: { kind: position.type } } }
  }

  const unknown = Object.keys(inner).find((k) => !['content_updates', 'allow_deleting_content'].includes(k))
  if (unknown !== undefined) return no(bodyInvalid(`body.update_content.${unknown} should be not present, instead was ${shownValue(inner[unknown])}.`))
  if (inner.allow_deleting_content !== undefined && typeof inner.allow_deleting_content !== 'boolean') {
    return no(bodyInvalid(`body.update_content.allow_deleting_content should be a boolean or undefined, instead was ${shownValue(inner.allow_deleting_content)}.`))
  }
  const list = inner.content_updates
  if (!Array.isArray(list) || list.length === 0) return no(bodyInvalid(`body.update_content.content_updates should be a non-empty array, instead was ${shownValue(list)}.`))
  if (list.length > MAX_CONTENT_UPDATES) return no(bodyInvalid(`body.update_content.content_updates should have at most ${MAX_CONTENT_UPDATES} items, instead had ${list.length}.`))
  const updates: ContentUpdate[] = []
  for (const [i, raw] of list.entries()) {
    const at = `body.update_content.content_updates[${i}]`
    if (!isObject(raw)) return no(bodyInvalid(`${at} should be an object, instead was ${shownValue(raw)}.`))
    const bad = Object.keys(raw).find((k) => !['old_str', 'new_str', 'replace_all_matches'].includes(k))
    if (bad !== undefined) return no(bodyInvalid(`${at}.${bad} should be not present, instead was ${shownValue(raw[bad])}.`))
    if (typeof raw.old_str !== 'string' || raw.old_str === '') return no(bodyInvalid(`${at}.old_str should be a non-empty string, instead was ${shownValue(raw.old_str)}.`))
    if (typeof raw.new_str !== 'string') return no(bodyInvalid(`${at}.new_str should be a string, instead was ${shownValue(raw.new_str)}.`))
    if (raw.replace_all_matches !== undefined && typeof raw.replace_all_matches !== 'boolean') {
      return no(bodyInvalid(`${at}.replace_all_matches should be a boolean or undefined, instead was ${shownValue(raw.replace_all_matches)}.`))
    }
    updates.push({ oldStr: raw.old_str, newStr: raw.new_str, replaceAll: raw.replace_all_matches === true })
  }
  return { ok: true, edit: { kind: 'update', updates, allowDeleting: inner.allow_deleting_content === true } }
}

/** `PATCH /v1/pages/{page_id}/markdown` — `insert_content` · `update_content`(글에서 찾아 걸린 블록만 갈아 끼운다). 쓴 뒤의 본문을 답한다. */
export const updatePageMarkdown: V1Handler = async ({ ctx, params, body, request }) => {
  const id = parseApiId(params.page_id)
  if (id === null) return invalid(invalidPathIdMessage('page_id', params.page_id))
  if (!isObject(body)) return bodyInvalid(`body should be an object, instead was ${shownValue(body)}.`)
  const parsed = parseEdit(body)
  if (!parsed.ok) return parsed.reply
  const match = parseIfMatch(request)
  if (!match.ok) return match.reply
  const blocked = await policyBlock(ctx)
  if (blocked !== null) return blocked
  const links = apiLinks(ctx, request)
  const page = await readApiPage(ctx, id, links)
  if (page === null) return notFound('page', id)

  const { edit } = parsed
  const precondition = match.value
  const done = await editPageDoc<readonly EditWarning[]>(ctx, id, async (doc, seq) => {
    // 동시 편집 보호 — 본문을 잠근 뒤 읽은 버전이 `If-Match` 와 다르면 아무것도 쓰지 않는다(같은 잠금 안이라 읽고-쓰기 사이에 끼어들 틈이 없다)
    if (precondition.kind === 'tags' && !precondition.tags.includes(etagOf(seq))) {
      return {
        ok: false,
        reply: v1Fail(
          409,
          'conflict_error',
          `The page content changed since the version in If-Match was read. Nothing was changed. Read the page again (GET /v1/pages/${id}/markdown), apply your change to the new content, and send the new ETag.`,
          { etag: etagOf(seq) },
        ),
      }
    }
    const made = await createPageRenderer(ctx, id, links, doc)
    if (!made.ok) {
      return {
        ok: false,
        reply: made.reason === 'too_large' ? invalid(`The page has more than ${PAGE_MARKDOWN_MAX_BLOCKS} blocks, so part of it can't be seen as Markdown. Change it with the blocks API.`) : notFound('page', id),
      }
    }
    const renderer = made.value
    const out =
      edit.kind === 'insert'
        ? { ...insertContent(doc, renderer, edit.content, edit.place), warnings: [] as readonly EditWarning[] }
        : edit.kind === 'update'
          ? applyContentUpdates(doc, renderer, edit.updates, edit.allowDeleting)
          : edit.kind === 'replace'
            ? { ...replaceContent(doc, renderer, edit.content, edit.allowDeleting), warnings: [] as readonly EditWarning[] }
            : { ...replaceContentRange(doc, renderer, edit.content, edit.selection, edit.allowDeleting), warnings: [] as readonly EditWarning[] }
    if (!out.ok) return { ok: false, reply: invalid(out.message) }
    return { ok: true, doc: out.doc, extra: out.warnings }
  })
  if (!done.ok) return done.reply
  const etag = await bodyEtag(id)
  const read = await readPageMarkdown(ctx, id, links, { heading: false, truncate: true })
  if (!read.ok) return notFound('page', id)
  return v1Ok(
    {
      object: 'page_markdown',
      id,
      markdown: read.markdown,
      truncated: read.truncated,
      unknown_block_ids: read.unknownBlockIds,
      ...(done.value.length > 0 ? { warnings: done.value } : {}),
    },
    200,
    { etag },
  )
}
