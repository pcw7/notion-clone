/**
 * 페이지 한 장의 본문 → Markdown 글 — 공개 API `GET /v1/pages/{id}/markdown` 과 MCP `fetch` 가 **같은 함수**를 쓴다 (MD-1 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-1] · 직렬화기는 익스포트와 하나(`markdown.ts` — 09: *"따로 만들면 왕복 불일치 버그가 영구적으로
 * 남는다"*)
 *
 * 읽는 길은 얕은 스냅숏(`readExportSnapshot` `shallow` — 그 페이지 자기 본문만 · 하위 페이지는 제목 · 링크용 노드뿐) + `pageToMarkdown`.
 * 여기서 더하는 것은 **빈 곳이 조용히 생기지 않게** 하는 것뿐이다:
 *   · 표현 못 하는 블록       → `<!-- unsupported block type="x" id="…" -->`            (익스포트와 같은 주석 — 사유는 "지원 안 함")
 *   · 볼 수 없는 하위 페이지  → `<!-- unknown block type="page" reason="forbidden" -->`  (id · 제목을 싣지 않는다)
 *   · 상한에서 잘림           → 끝에 `<!-- unknown blocks reason="truncated" limit="N" -->` · 못 읽은 블록의 앞쪽 id(최대 100)는 값으로
 *   · 볼 수 없는 페이지 멘션  → `(inaccessible page)` 글자 — **저장된 제목을 쓰지 않는다**(멘션 런의 글자는 만든 때의 제목이다 · 새는 길)
 *
 * 하위 페이지는 펼치지 않고 링크로만 쓴다(순환 없음). 권한은 스냅숏이 건다(볼 수 있는 범위 안에서만 읽는다).
 */

import { randomUUID } from 'node:crypto'

import type { ApiLinks } from '../api/rich-text.ts'
import { plainTitleOf } from '../block/page.ts'
import { pageMentionRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { withReadTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import type { SessionContext } from '../auth/session-context.ts'
import {
  INACCESSIBLE_MENTION_TEXT,
  MENTION_CLOSE,
  MENTION_OPEN,
  pageToMarkdown,
  unsupportedComment,
  type BlockSpan,
  type HiddenRange,
  type MarkdownLinks,
  type MarkdownLosses,
  type MarkdownPage,
} from './markdown.ts'
import type { ExportSnapshot } from './plan.ts'
import { readExportSnapshot } from './snapshot.ts'

/**
 * 한 번에 읽는 블록의 상한 — 그 페이지 **자기 본문**만 센다(하위 페이지 안은 읽지 않는다). 노션의 공식 값(약 20,000)과 같다 — SDK 로 옮겨
 * 쓰던 코드가 같은 크기를 가정한다. 이 크기는 (블록 한 줄 ≈ 100~200 바이트 → 응답 2~4MB) 한 요청이 메모리에 올려도 되는 선이다.
 */
export const PAGE_MARKDOWN_MAX_BLOCKS = 20_000

export { INACCESSIBLE_MENTION_TEXT }
export const FORBIDDEN_PAGE_COMMENT = '<!-- unknown block type="page" reason="forbidden" -->'
const forbiddenComment = (type: 'image' | 'file'): string => `<!-- unknown block type="${type}" reason="forbidden" -->`
const truncatedComment = (limit: number): string => `<!-- unknown blocks reason="truncated" limit="${limit}" -->`

export type PageMarkdownRead =
  | { readonly ok: false; readonly reason: 'not_found' | 'too_large' }
  | {
      readonly ok: true
      readonly title: readonly RichTextRun[]
      /** 본문 글 — `heading` 이면 첫 줄이 `# 제목`. 빈 본문 · 제목 없음이면 빈 글. */
      readonly markdown: string
      readonly truncated: boolean
      /** 잘려서 못 읽은 블록의 앞쪽 id(최대 100) — 잘리지 않았으면 빈 배열. */
      readonly unknownBlockIds: readonly string[]
      readonly losses: MarkdownLosses
      /** 하위 페이지 · 인라인 데이터베이스(본문 순서) — 볼 수 있는 것만. */
      readonly subPages: readonly { readonly id: string; readonly title: string }[]
    }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 페이지 · 데이터베이스 멘션 런이 가리키는 id — 아니면 null. */
function mentionTarget(value: Record<string, unknown>): string | null {
  if (value.type !== 'mention' || !isRecord(value.mention)) return null
  const kind = value.mention.type
  if (kind !== 'page' && kind !== 'database') return null
  const target = value.mention[kind]
  return isRecord(target) && typeof target.id === 'string' && isUuid(target.id) ? target.id.toLowerCase() : null
}

function collectMentions(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) collectMentions(v, out)
  } else if (isRecord(value)) {
    const id = mentionTarget(value)
    if (id !== null) out.add(id)
    else for (const v of Object.values(value)) collectMentions(v, out)
  }
}

function rewriteMentions<T>(value: T, replace: (run: Record<string, unknown>, id: string) => unknown): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (!isRecord(v)) return v
    const id = mentionTarget(v)
    if (id !== null) return replace(v, id)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
  }
  return walk(value) as T
}

/**
 * 본문 · 제목의 페이지 멘션을 **지금 읽을 수 있는 페이지만** 현재 제목 + 링크로, 나머지(권한 없음 · 없음 · 휴지통)는 같은 한 글자열로 바꾼다 —
 * 볼 수 없는 것과 없는 것을 가르지 않는다. 멘션 런의 `plain_text` 는 만든 때의 제목이라 그대로 쓰면 제목이 샌다.
 */
async function resolveMentions(ctx: SessionContext, page: MarkdownPage, links: ApiLinks): Promise<MarkdownPage> {
  const ids = new Set<string>()
  collectMentions(page, ids)
  if (ids.size === 0) return page
  return applyMentions(page, await loadMentionTitles(ctx, ids), links)
}

/** 지금 읽을 수 있는 멘션 대상의 현재 제목(id → 제목). 없는 id 는 볼 수 없거나 없는 것이다. */
async function loadMentionTitles(ctx: SessionContext, ids: ReadonlySet<string>): Promise<Map<string, string>> {
  if (ids.size === 0) return new Map()
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    const rows = await tx.query<{ id: string; properties: { title?: unknown } | null }>(
      `SELECT id, properties FROM live_block
        WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type IN ('page', 'database') AND perm_scope_id = ANY($3::uuid[])`,
      [[...ids], ctx.workspaceId, scopes],
    )
    return new Map(rows.map((r) => [r.id, plainTitleOf(r.properties).trim() || 'Untitled']))
  })
}

/**
 * 멘션 런을 글 런으로 — 읽을 수 있으면 현재 제목 + 링크, 아니면 같은 한 글자열. `hiddenSink` 를 주면(쓰기 길의 구간 맵) 볼 수 없는 멘션의 글 앞에
 * 표지(`OPEN 번호 CLOSE`)를 달고 원래 런을 그 번호로 모은다 — 직렬화기가 표지를 걷어 내며 그 자리를 알려 준다.
 */
function applyMentions(page: MarkdownPage, titles: ReadonlyMap<string, string>, links: ApiLinks, hiddenSink?: RichTextRun[]): MarkdownPage {
  return rewriteMentions(page, (run, id) => {
    const title = titles.get(id)
    const url = title === undefined ? null : links.pageUrl(id)
    let label = title ?? INACCESSIBLE_MENTION_TEXT
    if (title === undefined && hiddenSink !== undefined) {
      label = `${MENTION_OPEN}${hiddenSink.length}${MENTION_CLOSE}${label}`
      hiddenSink.push(run as unknown as RichTextRun)
    }
    return { ...run, type: 'text', plain_text: label, href: url, text: { content: label, link: url === null ? null : { url } }, mention: undefined }
  })
}

/** 스냅숏으로 직렬화기의 링크 해결자를 만든다 — 읽기(GET)와 쓰기(PATCH)가 같은 것을 쓴다. */
function linksOf(snapshot: ExportSnapshot, links: ApiLinks): { mdLinks: MarkdownLinks; nodeTitle: (id: string) => string | null } {
  const { nodes, files, unreadablePageIds } = snapshot
  const nodeTitle = (id: string): string | null => {
    const n = nodes.get(id)
    if (n === undefined) return null
    return (n.kind === 'page' ? toPlainText(n.title) : n.name).trim() || 'Untitled'
  }
  const mdLinks: MarkdownLinks = {
    // 하위 페이지 · 인라인 데이터베이스 — 주소에 id 가 든다(`fetch` 가 그 주소를 받는다). 읽을 수 없어 스냅숏에 없는 것은 뺀다(아래 `omitted`)
    page: (id) => {
      const title = nodeTitle(id)
      return title === null ? null : { href: links.pageUrl(id), title }
    },
    // 바깥 주소는 그대로 · 올린 파일은 읽을 수 있을 때만 1시간 사는 서명 주소(블록 API 와 같다)
    image: (source) => (source.kind === 'external' ? source.url : files.has(source.fileId) ? links.fileUrl(source.fileId).url : null),
    file: (source) =>
      source.kind === 'external'
        ? { href: source.url, name: source.url.split('/').pop() || 'file' }
        : files.has(source.fileId)
          ? { href: links.fileUrl(source.fileId).url, name: files.get(source.fileId)?.originalName ?? 'file' }
          : null,
    omitted: (kind, id) => {
      if (kind === 'page') return unreadablePageIds?.has(id) === true ? FORBIDDEN_PAGE_COMMENT : unsupportedComment('database', id)
      return forbiddenComment(kind)
    },
  }
  return { mdLinks, nodeTitle }
}

export type PageMarkdownOptions = {
  /** 읽는 블록의 상한 — 시험이 작게 준다. */
  readonly maxBlocks?: number
  /** 첫 줄 `# 제목` 을 쓰는가 — MCP `fetch` 는 쓰고(머리에 제목이 있어도 본문이 한 문서다) 공개 API 는 쓰지 않는다(제목은 페이지 객체의 것). */
  readonly heading: boolean
  /** 상한을 넘으면 잘라서 준다(공개 API) — 아니면 `too_large`(MCP: 모델의 문맥보다 큰 페이지는 거절한다). */
  readonly truncate: boolean
}

export async function readPageMarkdown(ctx: SessionContext, pageId: string, links: ApiLinks, options: PageMarkdownOptions): Promise<PageMarkdownRead> {
  const maxBlocks = options.maxBlocks ?? PAGE_MARKDOWN_MAX_BLOCKS
  const snapshot = await readExportSnapshot(ctx, { kind: 'page', rootId: pageId }, { maxBlocks, shallow: true, truncate: options.truncate })
  if (!snapshot.ok) return { ok: false, reason: snapshot.reason }
  const { nodes, truncation } = snapshot.value
  const root = nodes.get(pageId)
  if (root === undefined || root.kind !== 'page') return { ok: false, reason: 'not_found' }

  const { mdLinks, nodeTitle } = linksOf(snapshot.value, links)
  const page = await resolveMentions(ctx, { title: root.title, doc: root.doc }, links)
  const md = pageToMarkdown(page, mdLinks, { untitled: 'Untitled', heading: options.heading })

  const truncated = truncation !== undefined
  const markdown = truncated ? `${md.markdown}${md.markdown === '' ? '' : '\n'}${truncatedComment(maxBlocks)}\n` : md.markdown
  const subPages = root.childIds.flatMap((id) => {
    const title = nodeTitle(id)
    return title === null ? [] : [{ id, title }]
  })
  return { ok: true, title: root.title, markdown, truncated, unknownBlockIds: truncation?.omittedBlockIds ?? [], losses: md.losses, subPages }
}

// ── 쓰기 길의 렌더러 (MD-2 · 정본 [보강 MD-2] ③ ④) ──────────────────────

/** 본문 하나를 글로 그린 것 + 블록마다의 구간 맵. */
export type RenderedPage = {
  readonly text: string
  readonly spans: readonly BlockSpan[]
  /** 볼 수 없는 멘션 자리(글자 구간) — `index` 가 `hiddenRuns` 의 번호. */
  readonly hidden: readonly HiddenRange[]
  readonly hiddenRuns: readonly RichTextRun[]
  /** 고칠 글에 그 자리를 남기는 표지 — 파서를 지나 살아남는 글자다(렌더마다 다른 무작위 값이 든다). `restore` 가 원래 멘션으로 되돌린다. */
  readonly token: (index: number) => string
  readonly tokenPattern: RegExp
}

export type PageRenderer = {
  /** 문서(쓰기 세션이 읽은 본문)를 GET 과 같은 글로 — 구간 맵과 함께. */
  readonly render: (doc: EditorDoc) => RenderedPage
  /** 블록 하나를 혼자 그린 글 — 글이 같은 블록끼리 짝짓는 열쇠. */
  readonly fingerprint: (block: EditorBlock) => string
  /** 새로 읽은 블록에 멘션을 되돌린다 — 표지는 볼 수 없던 원래 멘션으로 · 이 페이지의 링크는 멘션으로. */
  readonly restore: (blocks: readonly EditorBlock[], rendered: RenderedPage) => EditorBlock[]
  /** 하위 페이지 · 인라인 데이터베이스의 이름 — 지우는 편집의 오류 글에 쓴다. */
  readonly nameOf: (id: string) => string | null
}

/** 쓰기 길이 같은 직렬화기 · 같은 링크 해결자로 본문을 그리게 한다 — 스냅숏(제목 · 파일 · 볼 수 없는 하위)과 멘션 제목은 한 번만 읽는다. */
export async function createPageRenderer(
  ctx: SessionContext,
  pageId: string,
  links: ApiLinks,
  doc: EditorDoc,
): Promise<{ readonly ok: true; readonly value: PageRenderer } | { readonly ok: false; readonly reason: 'not_found' | 'too_large' }> {
  const snapshot = await readExportSnapshot(ctx, { kind: 'page', rootId: pageId }, { maxBlocks: PAGE_MARKDOWN_MAX_BLOCKS, shallow: true, truncate: false })
  if (!snapshot.ok) return { ok: false, reason: snapshot.reason }
  const root = snapshot.value.nodes.get(pageId)
  if (root === undefined || root.kind !== 'page') return { ok: false, reason: 'not_found' }
  const { mdLinks, nodeTitle } = linksOf(snapshot.value, links)

  const mentionIds = new Set<string>()
  collectMentions(doc, mentionIds)
  const titles = await loadMentionTitles(ctx, mentionIds)
  const urlPrefix = links.pageUrl('')

  const idOfUrl = (url: string): string | null => {
    if (!url.startsWith(urlPrefix)) return null
    const id = url.slice(urlPrefix.length).toLowerCase()
    return isUuid(id) && mentionIds.has(id) ? id : null
  }
  const restoreRuns = (runs: readonly RichTextRun[], rendered: RenderedPage, pattern: RegExp): RichTextRun[] => {
    const out: RichTextRun[] = []
    for (const run of runs) {
      if (run.type !== 'text' || run.text === undefined) {
        out.push(run)
        continue
      }
      const linked = run.text.link === null ? null : idOfUrl(run.text.link.url)
      if (linked !== null) {
        out.push(pageMentionRun(linked, run.annotations))
        continue
      }
      const content = run.text.content
      let at = 0
      let touched = false
      for (const m of content.matchAll(pattern)) {
        const original = rendered.hiddenRuns[Number(m[1])]
        if (original === undefined) continue
        touched = true
        const before = content.slice(at, m.index)
        if (before !== '') out.push({ ...run, plain_text: before, text: { content: before, link: run.text.link } })
        out.push({ ...original, annotations: run.annotations })
        at = (m.index ?? 0) + m[0].length
      }
      const rest = content.slice(at)
      if (!touched) out.push(run)
      else if (rest !== '') out.push({ ...run, plain_text: rest, text: { content: rest, link: run.text.link } })
    }
    return out
  }
  const restoreBlocks = (blocks: readonly EditorBlock[], rendered: RenderedPage, pattern: RegExp): EditorBlock[] =>
    blocks.map((b) => ({
      ...b,
      title: restoreRuns(b.title, rendered, pattern),
      ...(b.children === undefined ? {} : { children: restoreBlocks(b.children, rendered, pattern) }),
    }))

  const page = (blocks: readonly EditorBlock[]): MarkdownPage => ({ title: [], doc: { blocks: [...blocks] } })
  return {
    ok: true,
    value: {
      render: (current) => {
        const hiddenRuns: RichTextRun[] = []
        const nonce = randomUUID().slice(0, 8)
        const md = pageToMarkdown(applyMentions(page(current.blocks), titles, links, hiddenRuns), mdLinks, { untitled: '', heading: false, map: true })
        return {
          text: md.markdown,
          spans: md.spans ?? [],
          hidden: md.hidden ?? [],
          hiddenRuns,
          token: (index) => `⟪${nonce}:${index}⟫`,
          tokenPattern: new RegExp(`⟪${nonce}:(\\d+)⟫`, 'g'),
        }
      },
      fingerprint: (block) => pageToMarkdown(applyMentions(page([block]), titles, links), mdLinks, { untitled: '', heading: false }).markdown,
      // 표지의 무작위 값은 렌더마다 다르다 — 이 렌더의 것만 되돌린다(사용자가 비슷한 글자를 써도 멘션이 되지 않는다)
      restore: (blocks, rendered) => restoreBlocks(blocks, rendered, rendered.tokenPattern),
      nameOf: nodeTitle,
    },
  }
}
