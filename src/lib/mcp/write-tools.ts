/**
 * MCP 서버의 쓰기 도구 셋 — `create-pages` · `update-page` · `create-comment` (MC-2 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-2]
 *
 * **쓰기 길은 하나다** — 잠금 · 내보내기 정책 · 출처 `api`(`doc_update.origin` · 활동의 행위자) · 행 단위 권한 · 데이터베이스 자동화 깨우기 · 본문 세션을 두 벌
 * 만들지 않는다. 이 도구들은 입력(평평한 값 · Markdown)을 공개 API 의 쓰기 입력으로 **옮기기만** 하고, 쓰는 일은 `/v1` 이 쓰는 것을 그대로 부른다:
 *   · `create-pages`  → `createApiPageWith`(`POST /v1/pages` 의 몸통 — 본문은 가져오기의 변환기 `markdownToDoc` 로 만든 블록)
 *   · `update-page`   → 속성 · 제목은 `updateApiPage`(`PATCH /v1/pages/{id}`) · 본문 델타는 `editPageContent`(블록 API 의 `editBody` — 같은 본문 세션)
 *   · `create-comment` → `createApiComment`(`POST /v1/comments`)
 *
 * 삭제 · 휴지통 · 옮기기 도구는 **만들지 않는다**(되돌리기 어려운 동작을 에이전트에 열지 않는다). `update-page` 는 **델타만** 준다(끝에 붙이기 · 글 바꾸기) — 페이지 전체를
 * 갈아 끼우는 연산은 없다(에이전트가 읽고-고쳐-쓰는 사이 사람이 쓴 것이 날아간다 — MD-4 에서도 `replace_content` 는 MCP 에 열지 않는다).
 * MD-4: `update`(= MD-2 `update_content` 한 항목) · `insert`(= `insert_content`) 는 Markdown API 와 **같은 엔진 함수**(`export/markdown-edit.ts`)를 탄다.
 *
 * 볼 수 없는 것 · 없는 것 · 휴지통에 있는 것은 같은 글이다(`NOT_FOUND`). 잠긴 페이지 · 읽기만 되는 사람은 모델이 따라 할 수 있는 문장으로 쓴다. 영어.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { editPageContent, type ContentOp, type RendererFor } from '../api/blocks.ts'
import { createPageRenderer, PAGE_MARKDOWN_MAX_BLOCKS } from '../export/page-markdown.ts'
import type { InsertPlace } from '../export/markdown-edit.ts'
import { createApiComment } from '../api/comments.ts'
import { loadPageIn, readApiOptions, readApiPage, readApiProperties } from '../api/page-object.ts'
import { apiLinks, createApiPageWith, invalid, LOCKED_MESSAGE, notFound, updateApiPage } from '../api/pages.ts'
import { TITLE_PROPERTY_ID, type ApiProperty } from '../api/property-values.ts'
import type { V1Reply } from '../api/v1.ts'
import { parseApiId } from '../api/v1-protocol.ts'
import { PageError } from '../block/page.ts'
import { normalizeSkillDescription, setPageSkill, SKILL_DESCRIPTION_MAX } from '../block/page-skill.ts'
import { openDataSource } from '../database/row.ts'
import { withReadTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { exportPolicyAllows } from '../export/download.ts'
import { markdownToDoc } from '../import/markdown.ts'
import { fetchTargetOf } from './protocol.ts'
import { flatToApiProperties } from './write-values.ts'
import type { McpCallStatus } from './call-log.ts'
import type { ToolOutcome } from './tools.ts'
import { propertyText } from './tools.ts'

/** 한 번에 만드는 페이지의 상한. */
export const CREATE_PAGES_MAX = 20
/** 한 번에 붙이는 블록의 상한 — 블록 API(`PATCH /v1/blocks/{id}/children`)의 "모두 1000" 과 같다. */
export const MAX_APPENDED_BLOCKS = 1000
/** 코멘트의 글자 상한 — 공개 API 와 같다(앱의 코멘트 계약). */
export const COMMENT_MAX_CHARS = 2000

const NOT_FOUND = "Page not found or you don't have access. Use search to find it again."
const PARENT_NOT_FOUND = "Parent not found or you don't have access. Use search to find it again."
const POLICY_TEXT =
  "Access is turned off for members of this workspace (the export policy), so this token can't read or write content. Ask a workspace owner to change the setting or use an owner's token."
const READ_ONLY_TEXT =
  "You can read this page but not change it (your access is view-only). Ask someone with edit access to make the change, or to share it with you with edit rights."
const LOCKED_TEXT = 'This page is locked. Ask a person to unlock it in the app.'
const SKILL_FORBIDDEN_TEXT =
  "You can't change the skill setting of this page: it needs edit access, and guests can't create or edit skills (a skill is a saved prompt). Ask a workspace member with edit access."
const CONFLICT_TEXT = 'The page was edited at the same moment. Fetch it again and retry.'

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const fail = (text: string, status: McpCallStatus = 'error', targetId: string | null = null): ToolOutcome => ({ text, isError: true, status, targetId })

/** 공개 API 의 실패 답 → 모델이 읽는 한 문장(영어) · 호출 기록의 상태. 볼 수 없는 것과 없는 것은 같은 글이다. */
export function failureOf(reply: Extract<V1Reply, { ok: false }>, notFoundText: string, targetId: string | null): ToolOutcome {
  if (reply.status === 404) return fail(notFoundText, 'denied')
  if (reply.status === 403) return /security policy/i.test(reply.message) ? fail(POLICY_TEXT, 'denied') : fail(READ_ONLY_TEXT, 'denied', targetId)
  if (reply.message === LOCKED_MESSAGE || /\blocked\b/i.test(reply.message)) return fail(LOCKED_TEXT, 'denied', targetId)
  if (reply.status === 409) return fail(CONFLICT_TEXT, 'error', targetId)
  return fail(reply.message, 'error', targetId)
}

// ── 입력 ───────────────────────────────────────────────────────────

/** Markdown → 블록(가져오기의 변환기 — 첫 `# 제목` 도 본문의 헤딩으로 둔다: 제목은 따로 받는다). 너무 많으면 거부. */
export function markdownToBlocks(markdown: string): { readonly ok: true; readonly blocks: EditorBlock[] } | { readonly ok: false; readonly message: string } {
  const blocks = [...markdownToDoc(markdown, null, { keepTitle: true }).doc.blocks]
  let count = 0
  const walk = (list: readonly EditorBlock[]): void => {
    for (const b of list) {
      count += 1
      walk(b.children ?? [])
    }
  }
  walk(blocks)
  if (count > MAX_APPENDED_BLOCKS) return { ok: false, message: `The Markdown makes ${count} blocks; at most ${MAX_APPENDED_BLOCKS} are allowed per call. Split it into several calls.` }
  return { ok: true, blocks }
}

type PageArg = {
  readonly title: string | undefined
  readonly content: string | undefined
  readonly properties: unknown
  /** 스킬로 만든다(SK-1) · 설명(저장할 모양 — 비면 null). */
  readonly skill: { readonly description: string | null } | null
}

/** 스킬 인자 둘의 모양 검사 — `is_skill` 이 true 일 때만 설명을 받는다. 설명은 저장할 모양으로(공백 접기 · 300자). */
function parseSkillArgs(
  at: string,
  isSkill: unknown,
  description: unknown,
): { readonly ok: true; readonly skill: { readonly description: string | null } | null } | { readonly ok: false; readonly message: string } {
  if (isSkill !== undefined && typeof isSkill !== 'boolean') return { ok: false, message: `Invalid arguments: ${at}.is_skill must be true or false.` }
  if (description !== undefined && typeof description !== 'string') return { ok: false, message: `Invalid arguments: ${at}.skill_description must be a string.` }
  if (description !== undefined && isSkill !== true) return { ok: false, message: `Invalid arguments: ${at}.skill_description needs "is_skill": true.` }
  if (isSkill !== true) return { ok: true, skill: null }
  const normalized = description === undefined ? null : normalizeSkillDescription(description as string)
  if (normalized === undefined) return { ok: false, message: `Invalid arguments: ${at}.skill_description is too long (at most ${SKILL_DESCRIPTION_MAX} characters). Shorten it.` }
  return { ok: true, skill: { description: normalized } }
}

/** 스킬 표시 명령의 실패 → 모델이 읽는 한 문장(영어). */
function skillErrorText(e: unknown): { readonly text: string; readonly status: McpCallStatus } | null {
  if (!(e instanceof PageError)) return null
  switch (e.code) {
    case 'forbidden':
      return { text: SKILL_FORBIDDEN_TEXT, status: 'denied' }
    case 'locked':
      return { text: LOCKED_TEXT, status: 'denied' }
    case 'not_found':
      return { text: NOT_FOUND, status: 'denied' }
    case 'invalid_skill':
      return { text: `Invalid skill setting: ${e.message}`, status: 'error' }
    default:
      return null
  }
}
type ParentArg = { readonly kind: 'page_id' | 'data_source_id'; readonly id: string }

export function parseCreatePagesArgs(args: unknown): { readonly ok: true; readonly parent: ParentArg; readonly pages: readonly PageArg[] } | { readonly ok: false; readonly message: string } {
  if (!isObject(args)) return { ok: false, message: 'Invalid arguments: expected {"parent": {"page_id": …} or {"data_source_id": …}, "pages": [{"title": …}]}.' }
  const parent = args.parent
  if (!isObject(parent)) return { ok: false, message: 'Invalid arguments: "parent" must be {"page_id": "<uuid>"} or {"data_source_id": "<uuid>"}.' }
  const kinds = (['page_id', 'data_source_id'] as const).filter((k) => parent[k] !== undefined)
  if (kinds.length !== 1 || Object.keys(parent).length !== 1) {
    return { ok: false, message: 'Invalid arguments: "parent" must have exactly one of "page_id" (create sub-pages) or "data_source_id" (create database rows).' }
  }
  const id = parseApiId(typeof parent[kinds[0]] === 'string' ? fetchedId(parent[kinds[0]] as string) : null)
  if (id === null) return { ok: false, message: `Invalid arguments: parent.${kinds[0]} must be a UUID (use search or fetch to find ids).` }
  if (!Array.isArray(args.pages) || args.pages.length === 0) return { ok: false, message: 'Invalid arguments: "pages" must be a non-empty array.' }
  if (args.pages.length > CREATE_PAGES_MAX) return { ok: false, message: `Invalid arguments: at most ${CREATE_PAGES_MAX} pages per call (got ${args.pages.length}). Split the call.` }
  const pages: PageArg[] = []
  for (const [i, raw] of args.pages.entries()) {
    if (!isObject(raw)) return { ok: false, message: `Invalid arguments: pages[${i}] must be an object like {"title": "…", "content": "…"}.` }
    if (raw.title !== undefined && typeof raw.title !== 'string') return { ok: false, message: `Invalid arguments: pages[${i}].title must be a string.` }
    if (raw.content !== undefined && typeof raw.content !== 'string') return { ok: false, message: `Invalid arguments: pages[${i}].content must be a Markdown string.` }
    const extra = Object.keys(raw).find((k) => !['title', 'content', 'properties', 'is_skill', 'skill_description'].includes(k))
    if (extra !== undefined) return { ok: false, message: `Invalid arguments: pages[${i}].${extra} is not a field. Use title, content (Markdown), properties, is_skill and skill_description.` }
    const skill = parseSkillArgs(`pages[${i}]`, raw.is_skill, raw.skill_description)
    if (!skill.ok) return skill
    pages.push({ title: raw.title as string | undefined, content: raw.content as string | undefined, properties: raw.properties, skill: skill.skill })
  }
  return { ok: true, parent: { kind: kinds[0], id }, pages }
}

/** 앱 주소나 id 글에서 id 만. 아니면 원문. */
function fetchedId(raw: string): string {
  const target = fetchTargetOf(raw)
  return target.kind === 'id' ? target.id : raw
}

export type UpdateOp =
  | { readonly op: 'append'; readonly markdown: string }
  | { readonly op: 'replace_text'; readonly find: string; readonly replace: string; readonly all: boolean }
  | { readonly op: 'update'; readonly oldStr: string; readonly newStr: string; readonly replaceAll: boolean }
  | { readonly op: 'insert'; readonly markdown: string; readonly place: InsertPlace }

export function parseUpdatePageArgs(
  args: unknown,
):
  | {
      readonly ok: true
      readonly pageId: string
      readonly title: string | undefined
      readonly properties: unknown
      readonly content: readonly UpdateOp[]
      /** `update` 연산이 하위 페이지 · 데이터베이스를 지워도 되는가(MD-4 — 기본 false). */
      readonly allowDeleting: boolean
      /** 스킬 표시(SK-1) — 없으면 건드리지 않는다. `description` 은 undefined = 그대로 · null = 지움 · 글 = 고침(저장할 모양). */
      readonly skill: { readonly isSkill: boolean | undefined; readonly description: string | null | undefined } | null
    }
  | { readonly ok: false; readonly message: string } {
  if (!isObject(args)) return { ok: false, message: 'Invalid arguments: expected {"page_id": "<uuid>", "title"?, "properties"?, "content"?: [ops]}.' }
  const extra = Object.keys(args).find((k) => !['page_id', 'title', 'properties', 'content', 'allow_deleting_content', 'is_skill', 'skill_description'].includes(k))
  if (extra !== undefined) return { ok: false, message: `Invalid arguments: "${extra}" is not a field. Use page_id, title, properties, content, allow_deleting_content, is_skill and skill_description.` }
  if (args.allow_deleting_content !== undefined && typeof args.allow_deleting_content !== 'boolean') return { ok: false, message: 'Invalid arguments: "allow_deleting_content" must be true or false.' }
  if (typeof args.page_id !== 'string') return { ok: false, message: 'Invalid arguments: "page_id" must be a page UUID or an app URL (use search to find it).' }
  const target = fetchTargetOf(args.page_id)
  if (target.kind !== 'id') return { ok: false, message: 'Invalid arguments: "page_id" must be a page UUID or an app URL (use search to find it).' }
  if (args.title !== undefined && typeof args.title !== 'string') return { ok: false, message: 'Invalid arguments: "title" must be a string.' }
  if (args.properties !== undefined && !isObject(args.properties)) return { ok: false, message: 'Invalid arguments: "properties" must be an object like {"Status": "Done"}.' }
  const content: UpdateOp[] = []
  if (args.content !== undefined) {
    if (!Array.isArray(args.content)) {
      return { ok: false, message: 'Invalid arguments: "content" must be an array of operations: {"op": "update", "old_str": …, "new_str": …}, {"op": "insert", "markdown": …}, {"op": "append", "markdown": …} or {"op": "replace_text", "find": …, "replace": …}.' }
    }
    for (const [i, raw] of args.content.entries()) {
      const at = `content[${i}]`
      if (!isObject(raw)) return { ok: false, message: `Invalid arguments: ${at} must be an object with an "op".` }
      if (raw.op === 'append') {
        const unknown = Object.keys(raw).find((k) => !['op', 'markdown'].includes(k))
        if (unknown !== undefined) return { ok: false, message: `Invalid arguments: ${at}.${unknown} is not a field of "append" (use markdown).` }
        if (typeof raw.markdown !== 'string' || raw.markdown.trim() === '') return { ok: false, message: `Invalid arguments: ${at}.markdown must be a non-empty Markdown string.` }
        content.push({ op: 'append', markdown: raw.markdown })
      } else if (raw.op === 'replace_text') {
        const unknown = Object.keys(raw).find((k) => !['op', 'find', 'replace', 'all'].includes(k))
        if (unknown !== undefined) return { ok: false, message: `Invalid arguments: ${at}.${unknown} is not a field of "replace_text" (use find, replace, all).` }
        if (typeof raw.find !== 'string' || raw.find === '') return { ok: false, message: `Invalid arguments: ${at}.find must be a non-empty string.` }
        if (typeof raw.replace !== 'string') return { ok: false, message: `Invalid arguments: ${at}.replace must be a string (use "" to delete the text).` }
        if (raw.all !== undefined && typeof raw.all !== 'boolean') return { ok: false, message: `Invalid arguments: ${at}.all must be true or false.` }
        content.push({ op: 'replace_text', find: raw.find, replace: raw.replace, all: raw.all === true })
      } else if (raw.op === 'update') {
        const unknown = Object.keys(raw).find((k) => !['op', 'old_str', 'new_str', 'replace_all_matches'].includes(k))
        if (unknown !== undefined) return { ok: false, message: `Invalid arguments: ${at}.${unknown} is not a field of "update" (use old_str, new_str, replace_all_matches).` }
        if (typeof raw.old_str !== 'string' || raw.old_str === '') return { ok: false, message: `Invalid arguments: ${at}.old_str must be a non-empty string.` }
        if (typeof raw.new_str !== 'string') return { ok: false, message: `Invalid arguments: ${at}.new_str must be a string (use "" to delete the text).` }
        if (raw.replace_all_matches !== undefined && typeof raw.replace_all_matches !== 'boolean') return { ok: false, message: `Invalid arguments: ${at}.replace_all_matches must be true or false.` }
        content.push({ op: 'update', oldStr: raw.old_str, newStr: raw.new_str, replaceAll: raw.replace_all_matches === true })
      } else if (raw.op === 'insert') {
        const unknown = Object.keys(raw).find((k) => !['op', 'markdown', 'after', 'position'].includes(k))
        if (unknown !== undefined) return { ok: false, message: `Invalid arguments: ${at}.${unknown} is not a field of "insert" (use markdown, after or position).` }
        if (typeof raw.markdown !== 'string' || raw.markdown.trim() === '') return { ok: false, message: `Invalid arguments: ${at}.markdown must be a non-empty Markdown string.` }
        if (raw.after !== undefined && raw.position !== undefined) return { ok: false, message: `Invalid arguments: ${at} takes "after" or "position", not both.` }
        let place: InsertPlace = { kind: 'end' }
        if (raw.after !== undefined) {
          if (typeof raw.after !== 'string') return { ok: false, message: `Invalid arguments: ${at}.after must be a string (text from the page, or "start...end").` }
          place = { kind: 'after', selection: raw.after }
        } else if (raw.position !== undefined) {
          if (raw.position !== 'start' && raw.position !== 'end') return { ok: false, message: `Invalid arguments: ${at}.position must be "start" or "end".` }
          place = { kind: raw.position }
        }
        content.push({ op: 'insert', markdown: raw.markdown, place })
      } else {
        return { ok: false, message: `Invalid arguments: ${at}.op must be "update", "insert", "append" or "replace_text". There is no operation that replaces the whole page — edit only the parts you mean to change.` }
      }
    }
  }
  if (args.is_skill !== undefined && typeof args.is_skill !== 'boolean') return { ok: false, message: 'Invalid arguments: "is_skill" must be true or false.' }
  if (args.skill_description !== undefined && args.skill_description !== null && typeof args.skill_description !== 'string') {
    return { ok: false, message: 'Invalid arguments: "skill_description" must be a string (or null to clear it).' }
  }
  if (args.is_skill === false && typeof args.skill_description === 'string') {
    return { ok: false, message: 'Invalid arguments: "skill_description" can\'t be set while turning "is_skill" off.' }
  }
  let skill: { isSkill: boolean | undefined; description: string | null | undefined } | null = null
  if (args.is_skill !== undefined || args.skill_description !== undefined) {
    let description: string | null | undefined
    if (typeof args.skill_description === 'string') {
      description = normalizeSkillDescription(args.skill_description)
      if (description === undefined) return { ok: false, message: `Invalid arguments: "skill_description" is too long (at most ${SKILL_DESCRIPTION_MAX} characters). Shorten it.` }
    } else if (args.skill_description === null) {
      description = null
    }
    skill = { isSkill: args.is_skill as boolean | undefined, description }
  }
  if (args.title === undefined && args.properties === undefined && content.length === 0 && skill === null) {
    return { ok: false, message: 'Nothing to update: pass "title", "properties", "content", "is_skill" and/or "skill_description".' }
  }
  return { ok: true, pageId: target.id, title: args.title, properties: args.properties, content, allowDeleting: args.allow_deleting_content === true, skill }
}

export function parseCreateCommentArgs(args: unknown): { readonly ok: true; readonly pageId: string; readonly text: string } | { readonly ok: false; readonly message: string } {
  if (!isObject(args)) return { ok: false, message: 'Invalid arguments: expected {"page_id": "<uuid>", "text": "…"}.' }
  if (typeof args.page_id !== 'string') return { ok: false, message: 'Invalid arguments: "page_id" must be a page UUID or an app URL.' }
  const target = fetchTargetOf(args.page_id)
  if (target.kind !== 'id') return { ok: false, message: 'Invalid arguments: "page_id" must be a page UUID or an app URL.' }
  if (typeof args.text !== 'string' || args.text.trim() === '') return { ok: false, message: 'Invalid arguments: "text" must be a non-empty string.' }
  if (args.text.length > COMMENT_MAX_CHARS) return { ok: false, message: `Invalid arguments: "text" is too long (${args.text.length} characters; at most ${COMMENT_MAX_CHARS}). Shorten it.` }
  return { ok: true, pageId: target.id, text: args.text }
}

// ── 공용 ───────────────────────────────────────────────────────────

/** 제목 속성의 글 — 공개 API 의 페이지 객체에서. */
function titleOfApiPage(page: Record<string, unknown>): string {
  const props = isObject(page.properties) ? page.properties : {}
  const title = Object.values(props).find((p) => isObject(p) && p.type === 'title')
  return propertyText(title).trim() || 'Untitled'
}

const pageLine = (title: string, id: string, url: string): string => `- **${title}** — id: ${id}${url === '' ? '' : ` — URL: ${url}`}`

/** 행이 아닌 페이지의 속성 — 제목 하나(`createApiPage` 와 같다). */
const TITLE_ONLY: readonly ApiProperty[] = [{ id: TITLE_PROPERTY_ID, name: TITLE_PROPERTY_ID, type: 'title', config: null }]

type SchemaRead = { readonly schema: readonly ApiProperty[]; readonly options: Awaited<ReturnType<typeof readApiOptions>> }

// ── create-pages ───────────────────────────────────────────────────

export async function runCreatePages(ctx: SessionContext, args: unknown, request: Request): Promise<ToolOutcome> {
  const parsed = parseCreatePagesArgs(args)
  if (!parsed.ok) return fail(parsed.message)
  if (!(await exportPolicyAllows(ctx))) return fail(POLICY_TEXT, 'denied')

  // 게스트는 스킬을 만들 수 없다(저장된 프롬프트 — 편집 권한이 곧 지시문 주입 권한) — 아무것도 만들기 전에 거절한다
  if (ctx.role === 'guest' && parsed.pages.some((p) => p.skill !== null)) return fail(`${SKILL_FORBIDDEN_TEXT} Nothing was created.`, 'denied')

  // 스키마 — 데이터 소스면 거기 만들 수 있어야 한다(없는 것 · 볼 수 없는 것 = 같은 글 · 볼 수만 있으면 읽기 전용 글)
  let read: SchemaRead = { schema: TITLE_ONLY, options: new Map() }
  if (parsed.parent.kind === 'data_source_id') {
    const gate = await withReadTransaction(async (tx) => {
      const opened = await openDataSource(tx, ctx, parsed.parent.id, 'create_child')
      if ('ok' in opened && opened.ok === false) return opened.reason
      const schema = await readApiProperties(tx, parsed.parent.id)
      return { schema, options: await readApiOptions(tx, schema) } satisfies SchemaRead
    })
    if (typeof gate === 'string') return gate === 'forbidden' ? fail(READ_ONLY_TEXT, 'denied') : fail(PARENT_NOT_FOUND, 'denied')
    read = gate
  }

  // 전부 먼저 옮겨 본다 — 틀린 값이 하나라도 있으면 아무것도 만들지 않는다
  const bodies: { readonly body: Record<string, unknown>; readonly blocks: EditorBlock[]; readonly skill: PageArg['skill'] }[] = []
  for (const [i, page] of parsed.pages.entries()) {
    const flat = flatToApiProperties(read.schema, read.options, page.properties, page.title)
    if (!flat.ok) return fail(`pages[${i}]: ${flat.message} Nothing was created.`)
    let blocks: EditorBlock[] = []
    if (page.content !== undefined && page.content.trim() !== '') {
      const md = markdownToBlocks(page.content)
      if (!md.ok) return fail(`pages[${i}]: ${md.message} Nothing was created.`)
      blocks = md.blocks
    }
    bodies.push({ body: { parent: { type: parsed.parent.kind, [parsed.parent.kind]: parsed.parent.id }, properties: flat.properties }, blocks, skill: page.skill })
  }

  // 차례로 만든다 — 앱의 쓰기 길 그대로(페이지마다 한 명령). 중간에 막히면 거기서 멈추고 만든 것을 알려 준다
  const made: { readonly title: string; readonly id: string; readonly url: string; readonly skill: boolean }[] = []
  for (const [i, { body, blocks }] of bodies.entries()) {
    const reply = await createApiPageWith({ ctx, request, body }, blocks.length === 0 ? null : { blocks, uploads: [], syncedRefs: [] })
    if (!reply.ok) {
      const failed = failureOf(reply, PARENT_NOT_FOUND, made[0]?.id ?? null)
      const done = made.length === 0 ? 'Nothing was created.' : `Created ${made.length} of ${bodies.length} pages before stopping:\n${made.map((m) => pageLine(m.title, m.id, m.url)).join('\n')}`
      return { ...failed, text: `pages[${i}] failed: ${failed.text}\n${done}`, targetId: made[0]?.id ?? null }
    }
    const json = reply.json as Record<string, unknown>
    const entry = { title: titleOfApiPage(json), id: String(json.id), url: typeof json.url === 'string' ? json.url : '' }
    // 스킬 표시 — 페이지를 만든 뒤 같은 서버 명령으로(권한 · 잠금 · 활동 기록이 한 길). 막히면 거기서 멈추고 만든 것을 알려 준다
    const skill = bodies[i]?.skill ?? null
    if (skill !== null) {
      try {
        await setPageSkill(ctx, entry.id, { isSkill: true, description: skill.description })
      } catch (e) {
        const failed = skillErrorText(e)
        if (failed === null) throw e
        const done = [...made, { ...entry, skill: false }]
        return {
          text: `pages[${i}] was created but could not be marked as a skill: ${failed.text}\nCreated ${done.length} of ${bodies.length} pages before stopping:\n${done.map((m) => pageLine(m.title, m.id, m.url)).join('\n')}`,
          isError: true,
          status: failed.status,
          targetId: made[0]?.id ?? entry.id,
        }
      }
    }
    made.push({ ...entry, skill: skill !== null })
  }
  const lines = [`Created ${made.length} page${made.length === 1 ? '' : 's'}${parsed.parent.kind === 'data_source_id' ? ' (database rows)' : ''}:`, ...made.map((m) => `${pageLine(m.title, m.id, m.url)}${m.skill ? ' — skill' : ''}`), '', 'Use fetch with an id to read one back.']
  return { text: `${lines.join('\n')}\n`, isError: false, status: 'ok', targetId: made[0]?.id ?? null }
}

// ── update-page ────────────────────────────────────────────────────

export async function runUpdatePage(ctx: SessionContext, args: unknown, request: Request): Promise<ToolOutcome> {
  const parsed = parseUpdatePageArgs(args)
  if (!parsed.ok) return fail(parsed.message)
  if (!(await exportPolicyAllows(ctx))) return fail(POLICY_TEXT, 'denied')
  const { pageId } = parsed

  // 어떤 페이지인가 — 볼 수 없는 것 · 없는 것 · 휴지통의 것은 같은 글
  const head = await withReadTransaction(async (tx) => {
    const page = await loadPageIn(tx, ctx, pageId)
    if (page === null || page.trashed) return null
    const schema = page.row === null ? TITLE_ONLY : await readApiProperties(tx, page.row.dataSourceId)
    return { schema, options: page.row === null ? new Map() : await readApiOptions(tx, schema) } satisfies SchemaRead
  })
  if (head === null) return fail(NOT_FOUND, 'denied')
  // 게스트는 스킬 표시를 바꿀 수 없다 — 다른 것도 바꾸기 전에 거절한다(일부만 적용되지 않게)
  if (parsed.skill !== null && ctx.role === 'guest') return fail(`${SKILL_FORBIDDEN_TEXT} Nothing was changed.`, 'denied', pageId)

  // 쓰기 전에 모두 옮겨 본다 — 어느 한 군데라도 틀리면 아무것도 바뀌지 않는다
  let properties: Record<string, unknown> | null = null
  if (parsed.title !== undefined || parsed.properties !== undefined) {
    const flat = flatToApiProperties(head.schema, head.options, parsed.properties, parsed.title)
    if (!flat.ok) return fail(`${flat.message} Nothing was changed.`, 'error', pageId)
    properties = flat.properties
  }
  const ops: ContentOp[] = []
  for (const [i, op] of parsed.content.entries()) {
    if (op.op === 'append') {
      const md = markdownToBlocks(op.markdown)
      if (!md.ok) return fail(`content[${i}]: ${md.message} Nothing was changed.`, 'error', pageId)
      ops.push({ op: 'append', blocks: md.blocks })
    } else if (op.op === 'update') {
      ops.push({ ...op, allowDeleting: parsed.allowDeleting })
    } else {
      ops.push(op)
    }
  }
  // `update` · `insert` 는 Markdown 엔진(MD-2)을 탄다 — 본문 세션이 읽은 지금 문서로 글을 그리는 렌더러(`GET …/markdown` 과 같은 직렬화기 · 같은 멘션 거르기)
  const links = apiLinks(ctx, request)
  const rendererFor: RendererFor = async (doc) => {
    const made = await createPageRenderer(ctx, pageId, links, doc)
    if (made.ok) return made
    return {
      ok: false,
      reply: made.reason === 'too_large' ? invalid(`The page has more than ${PAGE_MARKDOWN_MAX_BLOCKS} blocks, so part of it can't be seen as Markdown. Use append or replace_text.`) : notFound('page', pageId),
    }
  }

  // 본문 델타가 먼저다 — 한 본문 세션에서 한 번에(하나라도 실패하면 아무것도 쓰지 않는다). 속성은 위에서 같은 검사를 이미 통과했다
  let appended = 0
  let replaced = 0
  let updated = 0
  let inserted = 0
  if (ops.length > 0) {
    const edited = await editPageContent(ctx, pageId, ops, rendererFor)
    if (!edited.ok) {
      if (edited.reply.ok) return fail('Unexpected reply.', 'error', pageId)
      const failed = failureOf(edited.reply, NOT_FOUND, pageId)
      return { ...failed, text: `${failed.text}${failed.status === 'denied' ? '' : ' Nothing was changed.'}` }
    }
    appended = edited.value.appended
    replaced = edited.value.replaced
    updated = edited.value.updated
    inserted = edited.value.inserted
  }
  if (properties !== null) {
    const reply = await updateApiPage({ ctx, request, params: { page_id: pageId }, body: { properties }, requestId: 'mcp' })
    if (!reply.ok) {
      const failed = failureOf(reply, NOT_FOUND, pageId)
      const note = ops.length > 0 ? ' The content changes were already applied; fetch the page to see its current state.' : failed.status === 'denied' ? '' : ' Nothing was changed.'
      return { ...failed, text: `${failed.text}${note}` }
    }
  }

  // 스킬 표시 — 같은 서버 명령(권한 · 잠금 · 활동 기록). 다른 변경을 이미 적용했으면 그렇다고 알린다
  let skillNote: string | null = null
  if (parsed.skill !== null) {
    const applied = ops.length > 0 || properties !== null
    try {
      const set = await setPageSkill(ctx, pageId, {
        ...(parsed.skill.isSkill === undefined ? {} : { isSkill: parsed.skill.isSkill }),
        ...(parsed.skill.description === undefined ? {} : { description: parsed.skill.description }),
      })
      skillNote = set.isSkill ? 'skill (on)' : 'skill (off)'
      if (!set.changed) skillNote = 'skill (already that way)'
    } catch (e) {
      const failed = skillErrorText(e)
      if (failed === null) throw e
      return { text: `${failed.text}${applied ? ' The other changes were already applied; fetch the page to see its current state.' : ' Nothing was changed.'}`, isError: true, status: failed.status, targetId: pageId }
    }
  }

  const page = await readApiPage(ctx, pageId, apiLinks(ctx, request))
  const title = page === null ? 'Untitled' : titleOfApiPage(page)
  const url = page !== null && typeof page.url === 'string' ? page.url : ''
  const changes: string[] = []
  if (parsed.title !== undefined) changes.push('title')
  if (properties !== null && Object.keys(properties).length > (parsed.title === undefined ? 0 : 1)) {
    changes.push(`properties (${Object.keys(properties).filter((k) => parsed.title === undefined || k !== head.schema.find((p) => p.type === 'title')?.name).join(', ')})`)
  }
  if (ops.some((o) => o.op === 'replace_text')) changes.push(`replaced ${replaced} occurrence${replaced === 1 ? '' : 's'} of text`)
  if (updated > 0) changes.push(`edited text with ${updated} update${updated === 1 ? '' : 's'}`)
  if (inserted > 0) changes.push(`inserted Markdown ${inserted} time${inserted === 1 ? '' : 's'}`)
  if (ops.some((o) => o.op === 'append')) changes.push(`appended ${appended} block${appended === 1 ? '' : 's'}`)
  if (skillNote !== null) changes.push(skillNote)
  const text = [`Updated page:`, pageLine(title, pageId, url), `Changed: ${changes.join('; ')}.`, '', 'Use fetch to read the page again.']
  return { text: `${text.join('\n')}\n`, isError: false, status: 'ok', targetId: pageId }
}

// ── create-comment ─────────────────────────────────────────────────

export async function runCreateComment(ctx: SessionContext, args: unknown, request: Request): Promise<ToolOutcome> {
  const parsed = parseCreateCommentArgs(args)
  if (!parsed.ok) return fail(parsed.message)
  if (!(await exportPolicyAllows(ctx))) return fail(POLICY_TEXT, 'denied')
  const reply = await createApiComment({
    ctx,
    request,
    params: {},
    body: { parent: { page_id: parsed.pageId }, rich_text: [{ type: 'text', text: { content: parsed.text } }] },
    requestId: 'mcp',
  })
  if (!reply.ok) return failureOf(reply, NOT_FOUND, parsed.pageId)
  const json = reply.json as Record<string, unknown>
  return { text: `Comment added to the page (comment id: ${String(json.id)}, page id: ${parsed.pageId}).\n`, isError: false, status: 'ok', targetId: parsed.pageId }
}

// ── 도구 목록 ──────────────────────────────────────────────────────

/** 쓰기 도구 — 정의의 순서는 결정적이다(읽기 둘 다음). 설명은 영어 · 짧게. */
export const MCP_WRITE_TOOLS = [
  {
    name: 'create-pages',
    title: 'Create pages',
    description: `Create up to ${CREATE_PAGES_MAX} pages in one call: sub-pages under a page (parent.page_id) or rows in a database (parent.data_source_id, from fetch). Content is Markdown (do not repeat the title in it). For database rows, properties take plain values by property name: text, number, select/status option name (existing options only), multi_select array of names, date as "YYYY-MM-DD" or {"start","end"}, checkbox true/false, url, email, phone. People, relation, files and computed properties can't be set. Returns each page's title, id and URL.`,
    inputSchema: {
      type: 'object',
      properties: {
        parent: {
          type: 'object',
          description: 'Where to create: {"page_id": "<uuid>"} for sub-pages, or {"data_source_id": "<uuid>"} for database rows.',
          properties: { page_id: { type: 'string' }, data_source_id: { type: 'string' } },
          additionalProperties: false,
        },
        pages: {
          type: 'array',
          minItems: 1,
          maxItems: CREATE_PAGES_MAX,
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Page title.' },
              content: { type: 'string', description: 'Page body as Markdown (CommonMark + GFM).' },
              properties: { type: 'object', description: 'Database row values by property name, like {"Status": "Done", "Due": "2026-12-25"}. Only for data_source_id parents.' },
              is_skill: { type: 'boolean', description: 'Mark the new page as a skill: a page of instructions for a repeatable workflow, found with search-skills. Not available to guests.' },
              skill_description: { type: 'string', description: `One-line description of when to use the skill (at most ${SKILL_DESCRIPTION_MAX} characters). Needs is_skill: true.` },
            },
            additionalProperties: false,
          },
        },
      },
      required: ['parent', 'pages'],
      additionalProperties: false,
    },
    annotations: { title: 'Create pages', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'update-page',
    title: 'Update page',
    description:
      'Change a page with deltas only. Set title and/or properties (plain values by property name), and/or apply content operations in order: {"op":"update","old_str":"...","new_str":"...","replace_all_matches"?:true} finds text exactly as fetch shows it (Markdown, may span formatting and blocks) and rewrites only the blocks it touches; {"op":"insert","markdown":"...","after"?:"text" | "start...end","position"?:"start"|"end"} inserts Markdown (default: at the end); {"op":"append","markdown":"..."} adds lenient Markdown at the end; {"op":"replace_text","find":"...","replace":"...","all"?:true} replaces plain text inside one formatting run of one block (use update for anything wider). update and insert refuse placeholder comments and mentions of pages you cannot see; deleting child pages or databases needs allow_deleting_content: true. There is no whole-page replace. Fetch the page first to read its current text, because people may have edited it. All operations apply together or not at all.',
    inputSchema: {
      type: 'object',
      properties: {
        page_id: { type: 'string', description: 'Page UUID or app URL.' },
        title: { type: 'string', description: 'New title.' },
        properties: { type: 'object', description: 'Database row values by property name, like {"Status": "Done"}.' },
        is_skill: { type: 'boolean', description: 'true makes this page a skill (instructions for a repeatable workflow, found with search-skills); false turns it back into a normal page. Needs edit access; not available to guests.' },
        skill_description: { type: ['string', 'null'], description: `One-line description of when to use the skill (at most ${SKILL_DESCRIPTION_MAX} characters); null clears it. For skill pages only.` },
        allow_deleting_content: { type: 'boolean', description: 'Allow update operations to delete child pages or databases (default false). Pages you cannot see can never be deleted.' },
        content: {
          type: 'array',
          description: 'Operations applied in order.',
          items: {
            type: 'object',
            properties: {
              op: { type: 'string', enum: ['update', 'insert', 'append', 'replace_text'] },
              old_str: { type: 'string', description: 'For update: text to find in the Markdown that fetch shows (exact, case-sensitive; one match unless replace_all_matches).' },
              new_str: { type: 'string', description: 'For update: the new Markdown text ("" deletes).' },
              replace_all_matches: { type: 'boolean', description: 'For update: rewrite every match (otherwise exactly one match is required).' },
              after: { type: 'string', description: 'For insert: put the Markdown after this text of the page (or "start of text...end of text").' },
              position: { type: 'string', enum: ['start', 'end'], description: 'For insert: start or end of the page (default end).' },
              markdown: { type: 'string', description: 'For append and insert: the Markdown to add.' },
              find: { type: 'string', description: 'For replace_text: text to find (matches inside one block, within one formatting run).' },
              replace: { type: 'string', description: 'For replace_text: the new text ("" deletes).' },
              all: { type: 'boolean', description: 'For replace_text: replace every match (otherwise exactly one match is required).' },
            },
            required: ['op'],
            additionalProperties: false,
          },
        },
      },
      required: ['page_id'],
      additionalProperties: false,
    },
    annotations: { title: 'Update page', readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'create-comment',
    title: 'Create comment',
    description: `Add a comment to a page as the token owner (up to ${COMMENT_MAX_CHARS} characters).`,
    inputSchema: {
      type: 'object',
      properties: {
        page_id: { type: 'string', description: 'Page UUID or app URL.' },
        text: { type: 'string', description: 'Comment text.', minLength: 1, maxLength: COMMENT_MAX_CHARS },
      },
      required: ['page_id', 'text'],
      additionalProperties: false,
    },
    annotations: { title: 'Create comment', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
] as const
