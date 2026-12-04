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

import type { ApiLinks } from '../api/rich-text.ts'
import { plainTitleOf } from '../block/page.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { withReadTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { pageToMarkdown, unsupportedComment, type MarkdownLinks, type MarkdownLosses, type MarkdownPage } from './markdown.ts'
import { readExportSnapshot } from './snapshot.ts'

/**
 * 한 번에 읽는 블록의 상한 — 그 페이지 **자기 본문**만 센다(하위 페이지 안은 읽지 않는다). 노션의 공식 값(약 20,000)과 같다 — SDK 로 옮겨
 * 쓰던 코드가 같은 크기를 가정한다. 이 크기는 (블록 한 줄 ≈ 100~200 바이트 → 응답 2~4MB) 한 요청이 메모리에 올려도 되는 선이다.
 */
export const PAGE_MARKDOWN_MAX_BLOCKS = 20_000

/** 볼 수 없는(또는 없는) 페이지를 멘션한 자리의 글자 — 저장된 제목을 쓰지 않는다. */
export const INACCESSIBLE_MENTION_TEXT = '(inaccessible page)'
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
  const titles = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    const rows = await tx.query<{ id: string; properties: { title?: unknown } | null }>(
      `SELECT id, properties FROM live_block
        WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type IN ('page', 'database') AND perm_scope_id = ANY($3::uuid[])`,
      [[...ids], ctx.workspaceId, scopes],
    )
    return new Map(rows.map((r) => [r.id, plainTitleOf(r.properties).trim() || 'Untitled']))
  })
  return rewriteMentions(page, (run, id) => {
    const title = titles.get(id)
    const url = title === undefined ? null : links.pageUrl(id)
    const label = title ?? INACCESSIBLE_MENTION_TEXT
    return { ...run, type: 'text', plain_text: label, href: url, text: { content: label, link: url === null ? null : { url } }, mention: undefined }
  })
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
  const { nodes, files, unreadablePageIds, truncation } = snapshot.value
  const root = nodes.get(pageId)
  if (root === undefined || root.kind !== 'page') return { ok: false, reason: 'not_found' }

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
