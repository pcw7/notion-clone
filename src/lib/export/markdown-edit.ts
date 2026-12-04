/**
 * Markdown 로 본문 고치기 — 블록 단위 구간 맵 (MD-2 · F-09-22 · 순수 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-2] ③ ④ ⑤ ⑥
 *
 * 전체를 파싱해 되쓰지 않는다(왕복 손실 — 색 · 속성 · 댓글 닻 · 빈 문단 · 표현 못 하는 블록). 글(GET 과 같은 글)에서 찾고, 바뀐 구간에 걸린 블록만 다시 읽어
 * 갈아 끼운다:
 *   · 걸린 블록이 하나면 그 블록의 글만 다시 읽고(자식은 잘라 둔다) 같은 종류면 **id · 색 · 속성 · 자식을 지킨다**
 *   · 여럿이면 같은 부모 밑 연속 형제 구간을 다시 읽고 `reconcile` — 글이 같은 블록은 옛 블록 그대로 · 틈에서는 같은 종류끼리 짝지어 제자리 갱신
 *   · 글에 안 나오는 블록과 못 건드리는 블록(자리 표시 주석)은 늘 그 자리에 남는다
 * 결과는 고친 문서다 — 쓰기는 부르는 쪽이 옛 문서와 견주어(`diffDocs`) 기존의 본문 쓰기 길로 한다.
 */

import { BUTTON_TYPE } from '../block/button.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { TABLE_TYPE } from '../block/table.ts'
import { TOC_TYPE } from '../block/toc.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { markdownToDoc } from '../import/markdown.ts'
import { liftsChildren, type BlockSpan } from './markdown.ts'
import type { PageRenderer, RenderedPage } from './page-markdown.ts'

export type EditFailure = { readonly ok: false; readonly message: string }
const fail = (message: string): EditFailure => ({ ok: false, message })

/** 한 번에 새로 읽는 블록의 상한(중첩 포함) — `POST /v1/pages` 의 `markdown` 과 같다. */
export const MARKDOWN_MAX_BLOCKS = 5000
/** 한 요청의 `content_updates` 상한(노션의 값). */
export const MAX_CONTENT_UPDATES = 100

/** 글에서 구조가 돌아오지 않는 블록 — 구간이 건드리면 글로 고칠 수 없다(블록 API 로). */
const NON_REPARSABLE: ReadonlySet<string> = new Set([TABLE_TYPE, 'table_row', 'column_list', 'column', SYNCED_BLOCK_TYPE, 'ai_block', TOC_TYPE, BUTTON_TYPE])

// ── 문서 나무 ─────────────────────────────────────────────────────────

type Slot = { readonly block: EditorBlock; readonly parentId: string | null; readonly index: number }

function indexDoc(doc: EditorDoc): Map<string, Slot> {
  const out = new Map<string, Slot>()
  const walk = (blocks: readonly EditorBlock[], parentId: string | null): void => {
    blocks.forEach((block, index) => {
      out.set(block.id, { block, parentId, index })
      walk(block.children ?? [], block.id)
    })
  }
  walk(doc.blocks, null)
  return out
}

function mapList(blocks: readonly EditorBlock[], parentId: string | null, fn: (list: readonly EditorBlock[]) => readonly EditorBlock[]): readonly EditorBlock[] {
  if (parentId === null) return fn(blocks)
  return blocks.map((b) => (b.id === parentId ? { ...b, children: fn(b.children ?? []) } : b.children === undefined ? b : { ...b, children: mapList(b.children, parentId, fn) }))
}

function idsOf(blocks: readonly EditorBlock[], out = new Set<string>()): Set<string> {
  for (const b of blocks) {
    out.add(b.id)
    idsOf(b.children ?? [], out)
  }
  return out
}

function countBlocks(blocks: readonly EditorBlock[]): number {
  return blocks.reduce((n, b) => n + 1 + countBlocks(b.children ?? []), 0)
}

// ── 구간 ──────────────────────────────────────────────────────────────

type SpanTree = { readonly children: ReadonlyMap<BlockSpan, readonly BlockSpan[]>; readonly byId: ReadonlyMap<string, BlockSpan> }

function buildSpanTree(spans: readonly BlockSpan[]): SpanTree {
  const children = new Map<BlockSpan, BlockSpan[]>()
  const byId = new Map<string, BlockSpan>()
  const stack: BlockSpan[] = []
  for (const s of spans) {
    byId.set(s.id, s)
    children.set(s, [])
    while (stack.length > 0 && !(s.start >= stack[stack.length - 1]!.start && s.end <= stack[stack.length - 1]!.end)) stack.pop()
    if (stack.length > 0) children.get(stack[stack.length - 1]!)!.push(s)
    stack.push(s)
  }
  return { children, byId }
}

/** 구간 자기 몫 — 구간에서 자식 구간들을 뺀 나머지. */
function ownIntervals(span: BlockSpan, kids: readonly BlockSpan[]): [number, number][] {
  const out: [number, number][] = []
  let at = span.start
  for (const k of kids) {
    if (k.start > at) out.push([at, k.start])
    at = k.end
  }
  if (at < span.end) out.push([at, span.end])
  return out
}

/** `[a,b)` 에 걸린 블록 — 구간이 그 블록 자기 몫과 겹친다(`a === b` 면 자기 몫의 안쪽 한 점). */
function touchedSpans(spans: readonly BlockSpan[], tree: SpanTree, a: number, b: number): BlockSpan[] {
  const out: BlockSpan[] = []
  for (const s of spans) {
    const own = ownIntervals(s, tree.children.get(s) ?? [])
    if (own.some(([x, y]) => (a < b ? a < y && x < b : x < a && a < y))) out.push(s)
  }
  return out
}

function findAll(text: string, needle: string): number[] {
  const out: number[] = []
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) out.push(at)
  return out
}

type Op = { readonly start: number; readonly end: number; readonly replacement: string }

/** 겹치지 않는 바꾸기들을 한 번에 — `base` 는 `text` 가 글의 어디서 시작하는가. */
function applyOps(text: string, base: number, ops: readonly Op[]): string {
  let out = text
  for (const op of [...ops].sort((x, y) => y.start - x.start)) out = out.slice(0, op.start - base) + op.replacement + out.slice(op.end - base)
  return out
}

/** 줄 앞의 들여쓰기 · 인용 표지를 뗀다 — 혼자 읽는 글이 된다. 표지가 모자란 줄은 그대로. */
function dedent(text: string, prefix: string): string {
  if (prefix === '') return text
  const bare = prefix.trimEnd()
  return text
    .split('\n')
    .map((line) => (line.startsWith(prefix) ? line.slice(prefix.length) : line.trim() === '' || line.trimEnd() === bare ? '' : line))
    .join('\n')
}

// ── 읽기(엄격) ────────────────────────────────────────────────────────

/** 새 글 → 블록. 옮기지 못하는 것이 하나라도 있으면 거절한다(조용히 버리지 않는다 — 정본 [보강 MD-2] ⑥). */
export function parseStrict(
  markdown: string,
  what: string,
  keepTitle = true,
  onComment?: (html: string) => EditorBlock | null,
): { readonly ok: true; readonly blocks: EditorBlock[]; readonly title: string | null } | EditFailure {
  const read = markdownToDoc(markdown, null, { keepTitle, ...(onComment === undefined ? {} : { onComment }) })
  const lost = Object.entries(read.losses).filter(([, n]) => n > 0)
  if (lost.length > 0) {
    const names: Record<string, string> = {
      html: 'HTML that is not a <details>/<aside>/<u> block',
      images: 'local or inline images',
      links: 'links that are not http, https or mailto',
      formatting: 'too much formatting in one line',
    }
    return fail(`${what} has parts the page can't hold exactly: ${lost.map(([k, n]) => `${names[k] ?? k} (${n})`).join(', ')}. Remove or rewrite them; nothing was changed.`)
  }
  const blocks = [...read.doc.blocks]
  if (countBlocks(blocks) > MARKDOWN_MAX_BLOCKS) return fail(`${what} makes more than ${MARKDOWN_MAX_BLOCKS} blocks. Split it into several requests.`)
  return { ok: true, blocks, title: read.title }
}

// ── 짝짓기 ────────────────────────────────────────────────────────────

type Kit = { readonly renderer: PageRenderer; readonly tree: SpanTree; readonly cache: Map<EditorBlock, string> }

/** 글에 안 나오거나(없는 자리) 못 건드리는 블록 — 어떤 편집에서도 그 자리에 남는다. */
const kept = (kit: Kit, block: EditorBlock): boolean => {
  const s = kit.tree.byId.get(block.id)
  return s === undefined || s.opaque
}

function fingerprint(kit: Kit, block: EditorBlock): string {
  let fp = kit.cache.get(block)
  if (fp === undefined) {
    fp = kit.renderer.fingerprint(block)
    kit.cache.set(block, fp)
  }
  return fp
}

/** 최장 공통 부분열의 짝 — 같은 글끼리. */
function lcsPairs(a: readonly string[], b: readonly string[]): [number, number][] | null {
  if (a.length * b.length > 8_000_000) return null
  const w = b.length + 1
  const dp = new Uint32Array((a.length + 1) * w)
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + j + 1]!)
  }
  const out: [number, number][] = []
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) {
      out.push([i, j])
      i++
      j++
    } else if (dp[(i + 1) * w + j]! >= dp[i * w + j + 1]!) i++
    else j++
  }
  return out
}

/** 옛 블록에 새 글을 입힌다 — id · 모습(색)은 옛 것, 글 · 속성은 새 것, 자식은 다시 짝짓는다. */
function mergeBlock(kit: Kit, old: EditorBlock, next: EditorBlock): EditorBlock {
  const kids = reconcile(kit, old.children ?? [], next.children ?? [])
  const base = { ...old, title: next.title }
  const overlay: EditorBlock = { ...base, properties: { ...old.properties, ...next.properties } }
  // 속성을 겹쳐 얹어도 새 글과 같은 글로 그려지면 옛 속성(글에 안 나오는 것)을 지킨다 — 아니면 새 속성 그대로
  const alike = kit.renderer.fingerprint({ ...overlay, children: [] }) === kit.renderer.fingerprint({ ...next, children: [] })
  const merged: EditorBlock = alike ? overlay : { ...base, properties: next.properties }
  return kids.length === 0 && old.children === undefined ? merged : { ...merged, children: kids }
}

/** 틈의 옛 블록과 새 블록을 앞에서부터 같은 종류끼리 짝짓는다 — 짝 없는 새 블록은 새 id, 짝 없는 옛 블록은 지워진다. */
function pairUp(kit: Kit, olds: readonly EditorBlock[], news: readonly EditorBlock[]): EditorBlock[] {
  const out: EditorBlock[] = []
  let from = 0
  for (const n of news) {
    let at = -1
    if (!NON_REPARSABLE.has(n.type)) for (let i = from; i < olds.length; i++) if (olds[i]!.type === n.type) { at = i; break }
    if (at === -1) out.push(n)
    else {
      out.push(mergeBlock(kit, olds[at]!, n))
      from = at + 1
    }
  }
  return out
}

/**
 * 옛 형제들과 새로 읽은 형제들을 맞춘다. 글이 같은 것은 옛 블록 그대로(id · 색 · 속성 · 자식 · 댓글 닻), 틈은 `pairUp`,
 * 글에 안 나오는 · 못 건드리는 옛 블록은 제자리에 남는다.
 */
function reconcile(kit: Kit, olds: readonly EditorBlock[], news: readonly EditorBlock[]): EditorBlock[] {
  const movable = olds.map((o, i) => [o, i] as const).filter(([o]) => !kept(kit, o))
  const pairs = lcsPairs(movable.map(([o]) => fingerprint(kit, o)), news.map((n) => fingerprint(kit, n)))
  if (pairs === null) throw new Error('RANGE_TOO_LARGE')
  const matchOfOld = new Map(pairs.map(([i, j]) => [movable[i]![1], j]))
  // 바꾸기(MD-3)에서 자리 표시 주석은 옛 블록 그대로 새 글에 돌아온다 — 같은 id 의 새 자리가 있으면 그 자리가 닻이다(앞뒤 새 블록의 자리를 정한다)
  const anchorOf = new Map(news.map((n, j) => [n.id, j] as const))
  const out: EditorBlock[] = []
  let nj = 0
  let gap: EditorBlock[] = []
  const flush = (upTo: number): void => {
    out.push(...pairUp(kit, gap, news.slice(nj, upTo)))
    nj = upTo
    gap = []
  }
  olds.forEach((o, i) => {
    if (kept(kit, o)) {
      const at = anchorOf.get(o.id)
      if (at !== undefined && at >= nj) {
        flush(at)
        out.push(o)
        nj = at + 1
        return
      }
      out.push(o)
      return
    }
    const j = matchOfOld.get(i)
    if (j === undefined) {
      gap.push(o)
      return
    }
    flush(j)
    out.push(o)
    nj = j + 1
  })
  flush(news.length)
  return out
}

// ── 한 구간 바꾸기 ────────────────────────────────────────────────────

type Edited = { readonly ok: true; readonly doc: EditorDoc } | EditFailure

const BETWEEN = "The matched text is only the space between blocks. Include text of the block you mean to change."

/** 자리 표시 주석의 글 — 줄 앞의 들여쓰기 · 인용 표지를 뗀 같은 꼴로 견준다. */
const placeholderText = (s: string): string => s.replace(/^[ >]+/, '').trim()
const PLACEHOLDER_START = /^<!-- (?:unsupported block|unknown block|synced block omitted)/

function placeholdersMoved(before: EditorDoc, after: EditorDoc, ids: readonly string[]): boolean {
  const was = indexDoc(before)
  const count = new Map<string, number>()
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const b of blocks) {
      count.set(b.id, (count.get(b.id) ?? 0) + 1)
      walk(b.children ?? [])
    }
  }
  walk(after.blocks)
  const now = indexDoc(after)
  return ids.some((id) => count.get(id) !== 1 || now.get(id)?.parentId !== was.get(id)?.parentId)
}

/**
 * 구간 `[a,b)` 를 `replacement` 로 바꾼 문서. `rendered` 는 `doc` 을 그린 것.
 *
 * `replacing`(MD-3 — `replace_content*`)이면 구간이 자리 표시 주석(지원 안 함 · 볼 수 없음 · 동기화 사본)을 품을 수 있다 — 새 글에 **같은 주석이 같은 차례로 그대로**
 * 있어야 하고(없애거나 옮기거나 고치거나 덧붙이면 400), 그 주석은 옛 블록 그대로 그 자리로 돌아온다. 표(짝지을 수 없는 종류지만 글이 같으면 옛 블록이 남는다)도 품을 수 있다.
 */
function replaceRange(doc: EditorDoc, renderer: PageRenderer, rendered: RenderedPage, a: number, b: number, replacement: string, replacing = false): Edited {
  if (rendered.hidden.some((h) => (a < b ? a < h.end && h.start < b : h.start < a && a < h.end))) {
    return fail(
      replacing
        ? "The text to replace includes a mention of a page you can't see. It can't be changed or removed. Use update_content around it."
        : "The text touches a mention of a page you can't see. It can't be changed or removed.",
    )
  }
  const tree = buildSpanTree(rendered.spans)
  const touched = touchedSpans(rendered.spans, tree, a, b)
  if (touched.length === 0) return fail(BETWEEN)
  if (!replacing && touched.some((s) => s.opaque)) {
    return fail("The text touches a placeholder comment (unsupported block, content you can't see, or a synced copy). Those can't be changed or removed here.")
  }
  const slots = indexDoc(doc)
  const kit: Kit = { renderer, tree, cache: new Map() }
  const hiddenOps = (from: number, to: number, skip: readonly Op[]): Op[] =>
    rendered.hidden
      .filter((h) => h.start >= from && h.end <= to && !(h.start < b && a < h.end) && !skip.some((s) => h.start >= s.start && h.end <= s.end))
      .map((h) => ({ start: h.start, end: h.end, replacement: rendered.token(h.index) }))

  // ─ 걸린 블록이 하나 — 그 블록의 글만(자식은 잘라 둔다)
  if (touched.length === 1 && !(replacing && touched[0]!.opaque)) {
    const s = touched[0]!
    const slot = slots.get(s.id)
    if (slot === undefined) return fail('The page changed while editing. Try again.')
    const block = slot.block
    if (NON_REPARSABLE.has(block.type)) return fail(`The text is inside a ${block.type.replace(/_/g, ' ')} block, which can't be edited as Markdown. Change it with the blocks API.`)
    const unitStart = Math.min(s.start, a)
    const unitEnd = Math.max(s.end, b)
    const cuts: Op[] = (tree.children.get(s) ?? []).map((k) => ({ start: k.start, end: k.end, replacement: '' }))
    const ops = [...cuts, ...hiddenOps(unitStart, unitEnd, cuts), { start: a, end: b, replacement }]
    const text = dedent(applyOps(rendered.text.slice(unitStart, unitEnd), unitStart, ops), s.prefix)
    const parsed = parseStrict(text, 'The new text')
    if (!parsed.ok) return parsed
    const news = renderer.restore(parsed.blocks, rendered)
    const kids = block.children ?? []
    const result = reconcile(kit, [{ ...block, children: [] }], news)
    const at = result.findIndex((r) => r.id === block.id)
    const placed =
      at === -1
        ? [...result, ...kids] // 종류가 바뀌었다 — 자식은 형제로 남는다
        : result.map((r, i) => (i === at ? { ...r, children: [...(r.children ?? []), ...kids] } : r))
    const next = mapList(doc.blocks, slot.parentId, (list) => [...list.slice(0, slot.index), ...placed, ...list.slice(slot.index + 1)])
    return { ok: true, doc: { blocks: next } }
  }

  // ─ 걸린 블록이 여럿 — 같은 부모 밑 연속 형제 구간을 다시 읽는다
  const chains = touched.map((s) => {
    const chain: string[] = []
    for (let slot = slots.get(s.id); slot !== undefined; slot = slot.parentId === null ? undefined : slots.get(slot.parentId)) chain.unshift(slot.block.id)
    return chain
  })
  let common = 0
  while (chains.every((c) => c.length > common && c[common] === chains[0]![common])) common += 1
  const shortest = Math.min(...chains.map((c) => c.length))
  const parentId = common === shortest ? (common >= 2 ? chains[0]![common - 2]! : null) : common >= 1 ? chains[0]![common - 1]! : null
  const memberIds = common === shortest ? [chains[0]![common - 1]!] : [...new Set(chains.map((c) => c[common]!))]
  const siblings = parentId === null ? doc.blocks : (slots.get(parentId)?.block.children ?? [])
  const positions = memberIds.map((id) => siblings.findIndex((x) => x.id === id)).filter((i) => i >= 0)
  if (positions.length === 0) return fail('The page changed while editing. Try again.')
  const i0 = Math.min(...positions)
  const i1 = Math.max(...positions)
  const members = siblings.slice(i0, i1 + 1)
  // 바꾸기는 자리 표시 주석(옛 블록 그대로 남는다)과 표(글이 같으면 옛 블록 그대로 · 글이 달라지면 새 표)의 안쪽을 보지 않는다
  const skipped = (x: EditorBlock): boolean => replacing && (tree.byId.get(x.id)?.opaque === true || x.type === TABLE_TYPE)
  const unsafeIn = (blocks: readonly EditorBlock[]): EditorBlock | null => {
    for (const x of blocks) {
      if (skipped(x)) continue
      if (NON_REPARSABLE.has(x.type) || liftsChildren(x)) return x
      const inner = unsafeIn(x.children ?? [])
      if (inner !== null) return inner
    }
    return null
  }
  const bad = unsafeIn(members)
  if (bad !== null) {
    return fail(
      NON_REPARSABLE.has(bad.type)
        ? `The range includes a ${bad.type.replace(/_/g, ' ')} block, which can't be edited as Markdown. Change it with the blocks API or pick a smaller range.`
        : `The range includes a ${bad.type.replace(/_/g, ' ')} block with child blocks that the Markdown shows as siblings, so its structure can't be kept. Change it with the blocks API.`,
    )
  }
  const extents = members.flatMap((m) => [...idsOf([m])].flatMap((id) => (tree.byId.get(id) === undefined ? [] : [tree.byId.get(id)!])))
  const unitStart = Math.min(a, ...extents.map((e) => e.start))
  const unitEnd = Math.max(b, ...extents.map((e) => e.end))
  const first = members.map((m) => tree.byId.get(m.id)).find((x) => x !== undefined) ?? touched[0]!
  const ops = [...hiddenOps(unitStart, unitEnd, []), { start: a, end: b, replacement }]
  const text = dedent(applyOps(rendered.text.slice(unitStart, unitEnd), unitStart, ops), first.prefix)

  // 바꾸기 — 덩이 안의 자리 표시 주석은 새 글에 같은 글 · 같은 차례로 있어야 하고, 읽을 때 옛 블록으로 돌아온다
  const wanted = replacing
    ? rendered.spans
        .filter((s) => s.opaque && s.start >= unitStart && s.end <= unitEnd)
        .sort((x, y) => x.start - y.start)
        .map((s) => ({ id: s.id, text: placeholderText(rendered.text.slice(s.start, s.end)) }))
    : []
  const seen = { taken: 0, misplaced: false }
  const onComment = replacing
    ? (html: string): EditorBlock | null => {
        const shownText = placeholderText(html)
        if (!PLACEHOLDER_START.test(shownText)) return null
        const want = wanted[seen.taken]
        if (want === undefined || want.text !== shownText) {
          seen.misplaced = true
          return null
        }
        seen.taken += 1
        return slots.get(want.id)?.block ?? null
      }
    : undefined
  const parsed = parseStrict(text, 'The new text', true, onComment)
  if (!parsed.ok) return parsed
  if (seen.misplaced || seen.taken < wanted.length) return fail(PLACEHOLDER_KEPT)
  const original = new Map(wanted.map((w) => [w.id, slots.get(w.id)!.block] as const))
  const swapBack = (blocks: readonly EditorBlock[]): EditorBlock[] =>
    blocks.map((b) => original.get(b.id) ?? (b.children === undefined ? b : { ...b, children: swapBack(b.children) }))
  const news = swapBack(renderer.restore(parsed.blocks, rendered))
  const result = reconcile(kit, members, news)
  const next = mapList(doc.blocks, parentId, (list) => [...list.slice(0, i0), ...result, ...list.slice(i1 + 1)])
  const nextDoc = { blocks: next }
  if (wanted.length > 0 && placeholdersMoved(doc, nextDoc, wanted.map((w) => w.id))) return fail(PLACEHOLDER_KEPT)
  return { ok: true, doc: nextDoc }
}

const PLACEHOLDER_KEPT =
  "The new text must keep every placeholder comment (unsupported block, content you can't see, or a synced copy) exactly as the page shows it, in the same order and the same place. Copy them as they are; they can't be changed, moved or removed here."

// ── 지우는 것 · 지우면 안 되는 것 ─────────────────────────────────────

/** 편집이 지운 하위 페이지 · 인라인 데이터베이스(지운 블록의 자손 포함). */
function removedPages(before: EditorDoc, after: EditorDoc): EditorBlock[] {
  const stay = idsOf(after.blocks)
  const out: EditorBlock[] = []
  const walk = (blocks: readonly EditorBlock[], removedAbove: boolean): void => {
    for (const b of blocks) {
      const removed = removedAbove || !stay.has(b.id)
      if (removed && (b.type === 'page' || b.type === 'database')) out.push(b)
      walk(b.children ?? [], removed)
    }
  }
  walk(before.blocks, false)
  return out
}

/** 결과가 지켜야 할 것을 지켰는가 — 못 건드리는 블록이 하나라도 사라지면 거절. 지운 하위 페이지는 허용 여부로 거른다. */
function guard(before: EditorDoc, after: EditorDoc, rendered: RenderedPage, renderer: PageRenderer, allowDeleting: boolean): EditFailure | null {
  const stay = idsOf(after.blocks)
  if (rendered.spans.some((s) => s.opaque && !stay.has(s.id))) {
    return fail("The edit would remove content that is shown only as a placeholder comment (unsupported block, content you can't see, or a synced copy). Edit around it.")
  }
  const gone = removedPages(before, after)
  if (gone.length > 0 && !allowDeleting) {
    const names = gone.map((p) => `"${renderer.nameOf(p.id) ?? 'Untitled'}" (${p.type === 'page' ? 'page' : 'database'} ${p.id})`).join(', ')
    return fail(`The edit would delete ${gone.length === 1 ? 'a child page or database' : `${gone.length} child pages or databases`}: ${names}. Set allow_deleting_content to true to allow it, or edit around ${gone.length === 1 ? 'it' : 'them'}.`)
  }
  return null
}

// ── update_content ────────────────────────────────────────────────────

export type ContentUpdate = { readonly oldStr: string; readonly newStr: string; readonly replaceAll: boolean }
export type EditWarning = { readonly code: 'no_match'; readonly message: string }

export type UpdateOutcome = { readonly ok: true; readonly doc: EditorDoc; readonly warnings: readonly EditWarning[] } | EditFailure

const shown = (s: string): string => JSON.stringify(s.length > 60 ? `${s.slice(0, 57)}...` : s)

/** `content_updates` 를 차례로 적용한다(뒤 항목은 앞 항목의 결과를 본다) — 하나라도 못 하면 실패(아무것도 쓰지 않는다). 맞지 않는 항목은 건너뛰고 경고. */
export function applyContentUpdates(doc: EditorDoc, renderer: PageRenderer, updates: readonly ContentUpdate[], allowDeleting: boolean): UpdateOutcome {
  let current = doc
  const warnings: EditWarning[] = []
  let applied = 0
  const original = renderer.render(doc)
  try {
    for (const [i, u] of updates.entries()) {
      let rendered = renderer.render(current)
      const found = findAll(rendered.text, u.oldStr)
      if (found.length === 0) {
        warnings.push({ code: 'no_match', message: `content_updates[${i}]: old_str ${shown(u.oldStr)} was not found in the page. Read the page again and copy the text exactly (it is case-sensitive).` })
        continue
      }
      if (found.length > 1 && !u.replaceAll) {
        return fail(`content_updates[${i}]: old_str ${shown(u.oldStr)} matches ${found.length} places. Use a longer old_str that matches one place, or set replace_all_matches to true.`)
      }
      // 뒤에서부터 — 앞 구간의 글자 위치는 뒤 구간을 고쳐도 그대로다
      for (const at of found.reverse()) {
        const done = replaceRange(current, renderer, rendered, at, at + u.oldStr.length, u.newStr)
        if (!done.ok) return fail(`content_updates[${i}]: ${done.message}`)
        current = done.doc
        rendered = renderer.render(current)
      }
      applied += 1
    }
  } catch (e) {
    if (e instanceof Error && e.message === 'RANGE_TOO_LARGE') return fail('The range to rewrite is too large. Use a smaller old_str.')
    throw e
  }
  if (applied === 0) return fail(`None of the ${updates.length} content_updates matched the page, so nothing was changed. ${warnings.map((w) => w.message).join(' ')}`.trim())
  const blocked = guard(doc, current, original, renderer, allowDeleting)
  if (blocked !== null) return blocked
  return { ok: true, doc: current, warnings }
}

// ── insert_content ────────────────────────────────────────────────────

export type InsertPlace = { readonly kind: 'start' } | { readonly kind: 'end' } | { readonly kind: 'after'; readonly selection: string }

/** 줄임표 선택 `"앞 글...끝 글"` 이 끝나는 자리 — 하나여야 한다. 앞 글이 여럿이어도 끝나는 자리가 하나로 모이면 하나다. */
function selectionEnd(
  text: string,
  selection: string,
  label = 'after',
  /** 구간을 바꾸는 쪽이면 `true` — 같은 끝이어도 시작이 다르면 다른 구간이다(끼우기는 끝나는 자리만 본다). */
  byRange = false,
): { readonly ok: true; readonly start: number; readonly end: number } | EditFailure {
  if (selection === '') {
    return fail(
      byRange
        ? `${label} must not be empty. Use replace_content to replace the whole page.`
        : `${label} must not be empty. Use position {"type":"start"} or {"type":"end"} to insert at the ends of the page.`,
    )
  }
  const cut = selection.indexOf('...')
  // 열쇠 — 끼우기는 끝나는 자리, 바꾸기는 (시작, 끝)
  const found = new Map<string, readonly [number, number]>()
  const note = (start: number, end: number): void => {
    const key = byRange ? `${start}:${end}` : String(end)
    if (!found.has(key)) found.set(key, [start, end])
  }
  if (cut === -1) {
    for (const at of findAll(text, selection)) note(at, at + selection.length)
  } else {
    const head = selection.slice(0, cut)
    const tail = selection.slice(cut + 3)
    if (head === '' && tail === '') return fail(`${label} must have text before or after the "...".`)
    const starts = head === '' ? [0] : findAll(text, head)
    for (const at of starts) {
      const from = at + head.length
      const to = tail === '' ? from : text.indexOf(tail, from)
      if (to === -1) continue
      note(at, to + tail.length)
    }
  }
  if (found.size === 0) return fail(`${label} ${shown(selection)} was not found in the page. Read the page again and copy the text exactly.`)
  if (found.size > 1) return fail(`${label} ${shown(selection)} matches ${found.size} places. Use a longer selection like "start of the text...end of the text".`)
  const only = [...found.values()][0]!
  return { ok: true, start: only[0], end: only[1] }
}

export type InsertOutcome = { readonly ok: true; readonly doc: EditorDoc } | EditFailure

/** `insert_content` — 처음 · 끝 · 선택한 글 뒤. 블록 경계에서는 새 블록으로 끼우고, 블록 중간이면 그 자리의 글에 이어 붙인다. */
export function insertContent(doc: EditorDoc, renderer: PageRenderer, content: string, place: InsertPlace): InsertOutcome {
  const rendered = renderer.render(doc)
  const parsed = parseStrict(content, 'The content')
  if (!parsed.ok) return parsed
  const news = renderer.restore(parsed.blocks, rendered)
  if (news.length === 0) return fail('The content has no blocks to insert.')
  if (place.kind === 'start') return { ok: true, doc: { blocks: [...news, ...doc.blocks] } }
  if (place.kind === 'end') return { ok: true, doc: { blocks: [...doc.blocks, ...news] } }

  const found = selectionEnd(rendered.text, place.selection)
  if (!found.ok) return found
  const { start, end } = found
  if (rendered.hidden.some((h) => start < h.end && h.start < end) || rendered.spans.some((s) => s.opaque && start < s.end && s.start < end)) {
    return fail("The selection touches a placeholder comment or a mention of a page you can't see. Select other text.")
  }
  // 선택이 블록 끝에서 끝나면 그 블록 뒤에 새 블록으로(가장 깊은 블록 — 목록 항목이면 그 항목의 형제로)
  const endingHere = rendered.spans.filter((s) => s.end === end).sort((x, y) => y.start - x.start)[0]
  if (endingHere !== undefined) {
    const slots = indexDoc(doc)
    const slot = slots.get(endingHere.id)
    if (slot === undefined) return fail('The page changed while editing. Try again.')
    return { ok: true, doc: { blocks: mapList(doc.blocks, slot.parentId, (list) => [...list.slice(0, slot.index + 1), ...news, ...list.slice(slot.index + 1)]) } }
  }
  try {
    const done = replaceRange(doc, renderer, rendered, end, end, content)
    if (!done.ok) return done
    return guard(doc, done.doc, rendered, renderer, false) ?? done
  } catch (e) {
    if (e instanceof Error && e.message === 'RANGE_TOO_LARGE') return fail('The range to rewrite is too large. Select a nearer place.')
    throw e
  }
}

// ── replace_content · replace_content_range (MD-3) ────────────────────

export type ReplaceOutcome = { readonly ok: true; readonly doc: EditorDoc } | EditFailure

/**
 * `replace_content` — 본문 전체를 새 글로. "글 전체가 한 구간" 인 편집이라 `update_content` 와 같은 엔진(구간 맵 · 짝짓기)을 탄다: 새 글에서 옛 글과 같은 블록은
 * 옛 블록 그대로(id · 색 · 댓글 닻), 바뀐 블록만 제자리 갱신 · 새로 만듦 · 지움. 빈 글이면 보이는 본문이 다 지워진다(하위 페이지가 있으면 `allow_deleting_content` 가 필요하다).
 * 글에 안 나오는 블록(빈 문단 · 빠진 참조)은 그대로 남는다. 볼 수 없는 멘션이 든 페이지는 400(그 멘션을 지킬 방법이 글로는 없다 — `update_content` 로 둘레만 고친다).
 */
export function replaceContent(doc: EditorDoc, renderer: PageRenderer, newStr: string, allowDeleting: boolean): ReplaceOutcome {
  const rendered = renderer.render(doc)
  try {
    if (rendered.spans.length === 0) {
      // 보이는 블록이 없다 — 새 글을 끝에 붙인다(빈 문단 같은 안 보이는 블록은 남는다)
      const parsed = parseStrict(newStr, 'The new text')
      if (!parsed.ok) return parsed
      return { ok: true, doc: { blocks: [...doc.blocks, ...renderer.restore(parsed.blocks, rendered)] } }
    }
    const done = replaceRange(doc, renderer, rendered, 0, rendered.text.length, newStr, true)
    if (!done.ok) return done
    return guard(doc, done.doc, rendered, renderer, allowDeleting) ?? done
  } catch (e) {
    if (e instanceof Error && e.message === 'RANGE_TOO_LARGE') return fail('The page is too large to replace in one request. Use update_content for the part you mean to change.')
    throw e
  }
}

/** `replace_content_range` — 줄임표 선택 `"앞 글...끝 글"` 이 가리키는 구간(앞 글의 시작부터 끝 글의 끝까지)을 새 글로. 맞는 곳이 없거나 여럿이면 400. */
export function replaceContentRange(doc: EditorDoc, renderer: PageRenderer, content: string, selection: string, allowDeleting: boolean): ReplaceOutcome {
  const rendered = renderer.render(doc)
  const found = selectionEnd(rendered.text, selection, 'content_range', true)
  if (!found.ok) return found
  try {
    const done = replaceRange(doc, renderer, rendered, found.start, found.end, content, true)
    if (!done.ok) return done
    return guard(doc, done.doc, rendered, renderer, allowDeleting) ?? done
  } catch (e) {
    if (e instanceof Error && e.message === 'RANGE_TOO_LARGE') return fail('The range to rewrite is too large. Select a smaller range.')
    throw e
  }
}

// ── 옛 문서와 견주기 ──────────────────────────────────────────────────

/** 고친 문서를 옛 문서에 쓰는 데 필요한 변경 — 기존의 본문 쓰기 길(붙이기 · 고치기 · 지우기)이 받는 모양. */
export type DocOp =
  | { readonly op: 'delete'; readonly id: string }
  | { readonly op: 'update'; readonly block: EditorBlock; readonly textChanged: boolean; readonly cellsChanged: boolean }
  | { readonly op: 'append'; readonly parentId: string | null; readonly after: string | null; readonly blocks: readonly EditorBlock[] }

const shallow = (b: EditorBlock): string => JSON.stringify([b.title, b.properties ?? null, b.format ?? null])

/** 두 문서의 차이를 블록 id 로 — 지우기 → 고치기 → 붙이기 차례. 존재하는 블록의 순서는 바뀌지 않는다(편집이 옮기지 않는다). */
export function diffDocs(before: EditorDoc, after: EditorDoc): DocOp[] {
  const deletes: DocOp[] = []
  const updates: DocOp[] = []
  const appends: DocOp[] = []
  const diff = (olds: readonly EditorBlock[], news: readonly EditorBlock[], parentId: string | null): void => {
    const oldById = new Map(olds.map((o) => [o.id, o]))
    const newIds = new Set(news.map((n) => n.id))
    for (const o of olds) if (!newIds.has(o.id)) deletes.push({ op: 'delete', id: o.id })
    let anchor: string | null = null
    let batch: EditorBlock[] = []
    let batchAfter: string | null = null
    const flush = (): void => {
      if (batch.length > 0) appends.push({ op: 'append', parentId, after: batchAfter, blocks: batch })
      batch = []
    }
    for (const n of news) {
      const o = oldById.get(n.id)
      if (o === undefined) {
        if (batch.length === 0) batchAfter = anchor
        batch.push(n)
        continue
      }
      flush()
      if (shallow(o) !== shallow(n)) {
        updates.push({ op: 'update', block: n, textChanged: JSON.stringify(o.title) !== JSON.stringify(n.title), cellsChanged: JSON.stringify(o.properties ?? null) !== JSON.stringify(n.properties ?? null) })
      }
      diff(o.children ?? [], n.children ?? [], n.id)
      anchor = n.id
    }
    flush()
  }
  diff(before.blocks, after.blocks, null)
  return [...deletes, ...updates, ...appends]
}
