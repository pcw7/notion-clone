/**
 * 공개 화면의 본문 → 남의 워크스페이스에 둘 본문 (DU-1 · F-06-08 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-1]
 *
 * `duplicate-remap.ts`(`remapBody`)는 **같은 워크스페이스 안**의 복제라 바깥을 가리키는 참조를 그대로 둔다. 여기는 거꾸로다 — 원본의
 * 사람 · 그룹 · 페이지 · 블록 · 파일 id 가 사본에 하나도 남지 않아야 한다. 그래서 있는 것을 고쳐 쓰지 않고 **아는 칸만 새로 짓는다**(허용
 * 목록): 모르는 타입 · 모르는 속성 · 런의 모르는 칸은 옮기지 않는다. 새 블록 타입 · 새 속성을 더하면 여기에도 더해야 사본에 간다
 * (빠뜨리면 새는 것이 아니라 빠진다).
 *
 * 남기는 모양은 공개 화면이 보이는 것과 같다 — 가려진 페이지는 "비공개 페이지", 사람 · 그룹은 `@이름` 글, 커스텀 이모지는 `:이름:`
 * 글, 동기화 블록 · AI 블록은 내용만(AI 블록의 지시는 공개 화면에 없다), 버튼 · 모르는 블록은 없다. 데이터베이스 참조는
 * 사본을 만든 것만 그 자리에 남는다(DU-3).
 */

import { AI_BLOCK_TYPE } from '../block/ai-block.ts'
import { AUDIO_TYPE } from '../block/audio-block.ts'
import { BOOKMARK_TYPE, readBookmarkUrl } from '../block/bookmark-block.ts'
import { CALLOUT_ICON_KEY, CALLOUT_TYPE, isCalloutIcon } from '../block/callout.ts'
import { CODE_TYPE, codeLanguageOf } from '../block/code.ts'
import { EMBED_TYPE, readEmbedHeight, readEmbedUrl } from '../block/embed-block.ts'
import { EQUATION_TYPE, equationExpressionOf } from '../block/equation.ts'
import { FILE_TYPE } from '../block/file-block.ts'
import { IMAGE_TYPE, readImageSource, sourceToJson } from '../block/image.ts'
import { isListFormat, LIST_FORMAT_KEY, LIST_START_KEY, listStartOf } from '../block/list-marker.ts'
import { PDF_TYPE, readPdfHeight } from '../block/pdf-block.ts'
import { LINK_PAGE_KEY, LINK_TO_PAGE_TYPE, linkedPageIdOf } from '../block/link-to-page-block.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import {
  cleanColumnColors,
  cleanColumnWidths,
  COLUMN_COLORS_KEY,
  COLUMN_HEADER_KEY,
  COLUMN_WIDTHS_KEY,
  ROW_COLOR_KEY,
  ROW_HEADER_KEY,
  TABLE_CELLS_KEY,
  tableColorOf,
} from '../block/table.ts'
import {
  COLUMN_RATIO_KEY,
  DATABASE_TYPE,
  isHeadingType,
  MIN_COLUMNS,
  normalizeFormat,
  PAGE_TYPE,
  TOGGLEABLE_KEY,
} from '../block/types.ts'
import { VIDEO_TYPE } from '../block/video-block.ts'
import {
  customEmojiIdOfRun,
  DEFAULT_ANNOTATIONS,
  mentionTarget,
  pageMentionRun,
  sanitizeRichText,
  splitText,
  textRun,
  toPlainText,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'

/** 공개 화면의 말 그대로(`app/p/public-blocks.tsx`). */
export const HIDDEN_PAGE_TEXT = '비공개 페이지'
export const UNTITLED_TEXT = '제목 없음'
const UNKNOWN_PERSON = '알 수 없는 사람'
const UNKNOWN_GROUP = '알 수 없는 그룹'

/** 파일을 담는 블록 타입 — 공개 파일 경로의 종류 이름과 같다. */
export type FileBlockKind = 'image' | 'file' | 'video' | 'audio' | 'pdf'
const FILE_BLOCK_KINDS: ReadonlyMap<string, FileBlockKind> = new Map([
  [IMAGE_TYPE, 'image'],
  [FILE_TYPE, 'file'],
  [VIDEO_TYPE, 'video'],
  [AUDIO_TYPE, 'audio'],
  [PDF_TYPE, 'pdf'],
])

/** 그대로 옮기는(속성이 없는) 것과 속성을 하나씩 고르는 것 — 이 목록 밖의 타입은 옮기지 않는다. */
const PLAIN_TYPES: ReadonlySet<string> = new Set([
  'paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'to_do', 'toggle', 'quote',
  'callout', 'divider', 'code', 'table_of_contents', 'breadcrumb', 'equation', 'bookmark', 'embed', 'column_list', 'column', 'table', 'table_row',
  'image', 'file', 'video', 'audio', 'pdf',
])

/** 껍데기를 벗기고 자식만 그 자리에 두는 것 — 공개 화면도 내용만 그린다. */
const UNWRAPPED_TYPES: ReadonlySet<string> = new Set([SYNCED_BLOCK_TYPE, AI_BLOCK_TYPE])

export type PublicRefs = {
  /** 원본 페이지 id → 사본 페이지 id — 복제하는 것만(멘션이 본다). */
  readonly pages: ReadonlyMap<string, string>
  /** 그중 **이 문서의 페이지가 낳는** 것 — 하위 페이지 참조는 여기 있는 것만 남는다(남의 자리의 참조가 페이지를 옮기지 않게). */
  readonly children: ReadonlyMap<string, string>
  /** 이 문서의 페이지에 놓을 데이터베이스(DU-3) — 원본 id → 사본 id. 없는 참조는 뺀다. */
  readonly databases?: ReadonlyMap<string, string>
  /** 공개 화면이 이 토큰으로 보이는 제목(`PublicPageView.pages`). */
  readonly titles: ReadonlyMap<string, readonly RichTextRun[]>
  readonly people: ReadonlyMap<string, string>
  readonly groups: ReadonlyMap<string, string>
  readonly emoji: ReadonlyMap<string, { readonly name: string }>
  /** 원본 파일 id → 새 파일 id. 없는 것은 복사하지 못한 것이다 — 그 블록을 뺀다. */
  readonly files: ReadonlyMap<string, string>
  /** 원본 워크스페이스의 id 들(하이픈 없는 소문자) — 주소에 든 것을 거른다(`sourceKey`). */
  readonly sourceIds: ReadonlySet<string>
  readonly newBlockId: () => string
}

export const sourceKey = (id: string): string => id.replaceAll('-', '').toLowerCase()

const UUID_IN_TEXT = /[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/gi

/**
 * 사본에 옮겨도 되는 주소인가 — 앱 안의 상대 주소(받는 쪽에서는 다른 것을 가리킨다)와 원본의 id 가 든 주소는 옮기지 않는다.
 */
export function portableUrl(url: string, sourceIds: ReadonlySet<string>): boolean {
  if (url.startsWith('/') && !url.startsWith('//')) return false
  let decoded = url
  try {
    decoded = decodeURIComponent(url)
  } catch {
    // 풀 수 없는 주소는 쓴 그대로 본다.
  }
  return ![url, decoded].some((text) => (text.match(UUID_IN_TEXT) ?? []).some((id) => sourceIds.has(sourceKey(id))))
}

/** 제목 런의 화면 글자 — 비었으면 "제목 없음"(`titleText`). 커스텀 이모지는 `:이름:`, 그 안의 멘션은 저장된 글자다. */
function shownTitle(runs: readonly RichTextRun[], refs: PublicRefs): string {
  const text = toPlainText(
    runs.map((run) => {
      const emojiId = customEmojiIdOfRun(run)?.toLowerCase()
      if (emojiId === undefined) return run
      const label = refs.emoji.get(emojiId)
      return textRun(label === undefined ? '' : `:${label.name}:`)
    }),
  ).trim()
  return text === '' ? UNTITLED_TEXT : text
}

/** 날짜 멘션에서 남기는 칸 — 알림(`remind` 따위)은 옮기지 않는다. */
function dateOnly(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value === null) return null
  const date = value as Record<string, unknown>
  return Object.fromEntries(['start', 'end', 'time_zone'].filter((key) => typeof date[key] === 'string' || date[key] === null).map((key) => [key, date[key]]))
}

export function remapPublicRuns(raw: unknown, refs: PublicRefs): RichTextRun[] {
  return (sanitizeRichText(raw) ?? []).flatMap((run): RichTextRun[] => {
    const a = run.annotations
    const annotations = { ...DEFAULT_ANNOTATIONS, bold: a.bold, italic: a.italic, strikethrough: a.strikethrough, underline: a.underline, code: a.code, color: a.color }
    const plain = (content: string): RichTextRun[] => splitText(content).map((chunk) => textRun(chunk, annotations))

    if (run.type === 'equation') {
      const expression = run.equation?.expression ?? ''
      return [{ type: 'equation', annotations, plain_text: expression, href: null, equation: { expression } }]
    }
    if (run.type === 'text') {
      const content = run.text?.content ?? ''
      const url = run.text?.link?.url ?? run.href
      const link = typeof url === 'string' && portableUrl(url, refs.sourceIds) ? url : null
      return [{ type: 'text', annotations, plain_text: content, href: link, text: { content, link: link === null ? null : { url: link } } }]
    }

    const emojiId = customEmojiIdOfRun(run)?.toLowerCase()
    if (emojiId !== undefined) {
      const label = refs.emoji.get(emojiId)
      return label === undefined ? [] : plain(`:${label.name}:`)
    }
    const target = mentionTarget(run)
    if (target?.kind === 'page') {
      const copy = refs.pages.get(target.id)
      if (copy !== undefined) return [pageMentionRun(copy, annotations)]
      const title = refs.titles.get(target.id)
      return plain(title === undefined ? HIDDEN_PAGE_TEXT : shownTitle(title, refs))
    }
    if (target?.kind === 'user') return plain(`@${refs.people.get(target.id) ?? UNKNOWN_PERSON}`)
    if (target?.kind === 'group') return plain(`@${refs.groups.get(target.id) ?? UNKNOWN_GROUP}`)
    if (run.mention?.type === 'date') {
      const date = dateOnly(run.mention.date)
      if (date !== null) return [{ type: 'mention', annotations, plain_text: run.plain_text, href: null, mention: { type: 'date', date } }]
    }
    return plain(run.plain_text)
  })
}

/** 문서가 가리키는 하위 페이지 — 문서 차례로. */
export function childPageIds(doc: EditorDoc): string[] {
  const out: string[] = []
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      if (block.type === PAGE_TYPE) out.push(block.id)
      walk(block.children ?? [])
    }
  }
  walk(doc.blocks)
  return out
}

export function countBlocks(doc: EditorDoc): number {
  const count = (blocks: readonly EditorBlock[]): number => blocks.reduce((sum, block) => sum + 1 + count(block.children ?? []), 0)
  return count(doc.blocks)
}

/**
 * 본문이 사본에도 남길 데이터베이스 참조(DU-3) — `remapPublicDoc` 이 내려가는 곳만 본다(옮기지 않는 블록 안의 것은 만들지 않는다).
 */
export function databaseRefIds(doc: EditorDoc): string[] {
  const walk = (blocks: readonly EditorBlock[]): string[] =>
    blocks.flatMap((block) => {
      if (block.type === DATABASE_TYPE) return [block.id]
      return UNWRAPPED_TYPES.has(block.type) || PLAIN_TYPES.has(block.type) ? walk(block.children ?? []) : []
    })
  return walk(doc.blocks)
}

/** 문서의 모든 블록 id. */
export function blockIds(doc: EditorDoc): string[] {
  const walk = (blocks: readonly EditorBlock[]): string[] => blocks.flatMap((block) => [block.id, ...walk(block.children ?? [])])
  return walk(doc.blocks)
}

/** 본문이 쓰는 올린 파일 — 공개 파일 경로가 여는 블록 id · 종류와 함께. */
export function fileRefsOf(doc: EditorDoc): { readonly blockId: string; readonly kind: FileBlockKind; readonly fileId: string }[] {
  const out: { blockId: string; kind: FileBlockKind; fileId: string }[] = []
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      const kind = FILE_BLOCK_KINDS.get(block.type)
      const source = kind === undefined ? null : readImageSource(block.properties)
      if (kind !== undefined && source?.kind === 'file') out.push({ blockId: block.id, kind, fileId: source.fileId })
      walk(block.children ?? [])
    }
  }
  walk(doc.blocks)
  return out
}

/** 속성에서 아는 칸만. null 이면 블록을 뺀다. */
function propertiesOf(block: EditorBlock, refs: PublicRefs): Record<string, unknown> | null {
  const from = (block.properties ?? {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const type = block.type
  const caption = (): void => {
    if (Array.isArray(from.caption)) out.caption = remapPublicRuns(from.caption, refs)
  }

  if (type === 'to_do') out.checked = from.checked === true
  if (isHeadingType(type) && from[TOGGLEABLE_KEY] === true) out[TOGGLEABLE_KEY] = true
  if (type === 'numbered_list_item') {
    if (isListFormat(from[LIST_FORMAT_KEY])) out[LIST_FORMAT_KEY] = from[LIST_FORMAT_KEY]
    const start = listStartOf(from)
    if (start !== null && start !== 1) out[LIST_START_KEY] = start
  }
  if (type === CALLOUT_TYPE && isCalloutIcon(from[CALLOUT_ICON_KEY])) out[CALLOUT_ICON_KEY] = { ...(from[CALLOUT_ICON_KEY] as object) }
  if (type === CODE_TYPE) {
    const language = codeLanguageOf(from)
    if (language !== null) out.language = language
    caption()
  }
  if (type === EQUATION_TYPE) out.expression = equationExpressionOf(from)
  if (type === 'table') {
    for (const key of [COLUMN_HEADER_KEY, ROW_HEADER_KEY]) if (typeof from[key] === 'boolean') out[key] = from[key]
    const widths = cleanColumnWidths(from[COLUMN_WIDTHS_KEY])
    if (widths !== null) out[COLUMN_WIDTHS_KEY] = widths
    const colors = cleanColumnColors(from[COLUMN_COLORS_KEY])
    if (colors !== null) out[COLUMN_COLORS_KEY] = colors
  }
  if (type === 'table_row') {
    const cells = from[TABLE_CELLS_KEY]
    out[TABLE_CELLS_KEY] = Array.isArray(cells) ? cells.map((cell) => remapPublicRuns(cell, refs)) : []
    if (tableColorOf(from[ROW_COLOR_KEY]) !== null) out[ROW_COLOR_KEY] = from[ROW_COLOR_KEY]
  }
  if (type === BOOKMARK_TYPE || type === EMBED_TYPE) {
    const url = type === BOOKMARK_TYPE ? readBookmarkUrl(from) : readEmbedUrl(from)
    if (url !== null) {
      if (!portableUrl(url, refs.sourceIds)) return null
      out.url = url
    }
    const height = type === EMBED_TYPE ? readEmbedHeight(from) : null
    if (height !== null) out.height = height
    caption()
  }
  if (FILE_BLOCK_KINDS.has(type)) {
    const source = readImageSource(from)
    if (source?.kind === 'file') {
      const copy = refs.files.get(source.fileId)
      if (copy === undefined) return null
      out.source = sourceToJson({ kind: 'file', fileId: copy })
    } else if (source?.kind === 'external') {
      if (!portableUrl(source.url, refs.sourceIds)) return null
      out.source = sourceToJson(source)
    }
    const height = type === PDF_TYPE ? readPdfHeight(from) : null
    if (height !== null) out.height = height
    caption()
  }
  return out
}

/** 옮기는 블록 서식의 칸 — `normalizeFormat` 이 아는 칸과 같아야 한다(시험이 견준다 · 새 칸을 더하면 여기에도). */
export const COPIED_FORMAT_KEYS = ['block_color', 'code_wrap', 'code_view', 'quote_size', COLUMN_RATIO_KEY, 'alt_text', 'alt_decorative', 'block_width', 'block_align']

function formatOf(block: EditorBlock): EditorBlock['format'] {
  const from = (block.format ?? {}) as Record<string, unknown>
  const picked = Object.fromEntries(COPIED_FORMAT_KEYS.filter((key) => ['string', 'number', 'boolean'].includes(typeof from[key])).map((key) => [key, from[key]]))
  return normalizeFormat(block.type, picked)
}

/** 컬럼에서 블록이 빠졌으면 모양을 지킨다 — 빈 컬럼은 없애고, 하나만 남으면 컬럼 목록을 풀어 자식을 올린다. */
function settleColumns(list: EditorBlock, columns: readonly EditorBlock[]): EditorBlock[] {
  const kept = columns.filter((column) => (column.children?.length ?? 0) > 0)
  if (kept.length < MIN_COLUMNS) return kept.flatMap((column) => [...(column.children ?? [])])
  if (kept.length === columns.length) return [{ ...list, children: kept }]
  // 남은 폭의 합이 1 이 아니게 된다 — 폭을 지워 고르게 나눈다
  const even = kept.map((column) => {
    const format = { ...column.format }
    delete format[COLUMN_RATIO_KEY]
    return { ...column, format }
  })
  return [{ ...list, children: even }]
}

export type RemappedPublicDoc = {
  readonly doc: EditorDoc
  /** 옮기지 않은 데이터베이스 참조의 수 — 두 번 나온 것 · 읽는 사이에 닫힌 것. */
  readonly skippedDatabases: number
}

export function remapPublicDoc(doc: EditorDoc, refs: PublicRefs): RemappedPublicDoc {
  let skippedDatabases = 0
  const placed = new Set<string>()

  const walk = (blocks: readonly EditorBlock[]): EditorBlock[] =>
    blocks.flatMap((block): EditorBlock[] => {
      if (block.type === DATABASE_TYPE) {
        const copy = refs.databases?.get(block.id)
        // 한 데이터베이스는 한 번만 만든다 — 둘째 자리는 빼고 센다
        if (copy === undefined || placed.has(copy)) {
          skippedDatabases += 1
          return []
        }
        placed.add(copy)
        return [{ id: copy, type: DATABASE_TYPE, title: [] }]
      }
      if (block.type === PAGE_TYPE) {
        const copy = refs.children.get(block.id)
        // 한 페이지의 참조는 하나다
        if (copy === undefined || placed.has(copy)) return []
        placed.add(copy)
        return [{ id: copy, type: PAGE_TYPE, title: [] }]
      }
      // 페이지 링크(LB-1) — 멘션과 같은 규칙: 사본에 있는 것을 가리키면 사본으로 · 아니면 글(보이던 제목 · "비공개 페이지")
      if (block.type === LINK_TO_PAGE_TYPE) {
        const linked = linkedPageIdOf(block.properties)
        if (linked === null) return []
        const copy = refs.pages.get(linked) ?? refs.databases?.get(linked)
        if (copy !== undefined) return [{ id: refs.newBlockId(), type: LINK_TO_PAGE_TYPE, title: [], properties: { [LINK_PAGE_KEY]: copy }, format: {} }]
        const title = refs.titles.get(linked)
        const text = title === undefined ? HIDDEN_PAGE_TEXT : shownTitle(title, refs)
        return [{ id: refs.newBlockId(), type: 'paragraph', title: splitText(text).map((chunk) => textRun(chunk)), format: {} }]
      }
      if (UNWRAPPED_TYPES.has(block.type)) return walk(block.children ?? [])
      if (!PLAIN_TYPES.has(block.type)) return []
      const properties = propertiesOf(block, refs)
      if (properties === null) return []
      const children = walk(block.children ?? [])
      const next: EditorBlock = {
        id: refs.newBlockId(),
        type: block.type,
        title: remapPublicRuns(block.title ?? [], refs),
        ...(Object.keys(properties).length === 0 ? {} : { properties }),
        format: formatOf(block),
        ...(children.length === 0 ? {} : { children }),
      }
      return block.type === 'column_list' ? settleColumns(next, children) : [next]
    })

  return { doc: { blocks: walk(doc.blocks) }, skippedDatabases }
}
