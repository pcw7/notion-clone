/**
 * 글 속 링크 하나의 범위 · 고치기 (LH-1 · F-01-03 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 LH-1]
 *
 * 저장 모양에는 "링크" 라는 것이 없다 — 글자마다의 `link` 마크뿐이고, 굵게 · 색이 섞이면 여러 조각으로 나뉜다. 그래서 **한 글 블록 안에서
 * 이어진 같은 주소**를 한 링크로 본다. 화면(`link-hover-watch.ts` · `link-hover-card.tsx`)은 이 파일에 묻고 고친다.
 *
 * ⚠ 첫 JS 에 들이지 않는다 — 늦게 받는 두 파일만 부른다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { EditorState, Transaction } from '@tiptap/pm/state'

import { blockSchema } from './schema.ts'

export type LinkRange = {
  readonly from: number
  readonly to: number
  readonly href: string
  /** 링크의 글 — 글자가 아닌 것(멘션 · 수식)은 U+FFFC 한 글자. */
  readonly text: string
  /** 글자만으로 되어 있는가 — 아니면 글을 고치지 않는다(주소만). */
  readonly plain: boolean
}

/** 문서가 바뀐 뒤에 같은 링크를 다시 찾는 표 — 위치는 남의 편집(y-sync 가 문서를 갈아 끼운다)을 따라가지 못한다. */
export type LinkRef = {
  /** 링크를 담은 가장 가까운 블록(표의 칸이면 그 행)의 id. */
  readonly blockId: string
  /** 그 블록 시작에서의 거리 — 같은 링크가 여럿이면 가까운 것을 고른다. */
  readonly offset: number
  readonly href: string
  readonly text: string
}

function hrefOf(node: PmNode): string | null {
  // 그 노드의 스키마에서 묻는다 — 코멘트 입력칸(CF-1)도 이 함수를 쓴다
  const mark = node.type.schema.marks.link.isInSet(node.marks)
  return typeof mark?.attrs.href === 'string' ? mark.attrs.href : null
}

/** 글 블록 하나의 링크들 — `start` 는 그 블록 내용의 첫 위치. */
function linkRangesIn(block: PmNode, start: number): LinkRange[] {
  const out: LinkRange[] = []
  block.forEach((child, offset) => {
    const href = hrefOf(child)
    if (href === null) return
    const from = start + offset
    const to = from + child.nodeSize
    const text = child.text ?? '￼'
    const last = out.at(-1)
    if (last !== undefined && last.to === from && last.href === href) out[out.length - 1] = { ...last, to, text: last.text + text, plain: last.plain && child.isText }
    else out.push({ from, to, href, text, plain: child.isText })
  })
  return out
}

/** `pos` 가 든 링크 — 안 → 끝에 붙은 것의 차례. */
export function linkRangeAt(doc: PmNode, pos: number): LinkRange | null {
  const $pos = doc.resolve(pos)
  if (!$pos.parent.isTextblock) return null
  const ranges = linkRangesIn($pos.parent, $pos.start())
  return ranges.find((r) => r.from <= pos && pos < r.to) ?? ranges.find((r) => r.to === pos) ?? null
}

/** `pos` 를 담은 가장 가까운, id 를 가진 블록. */
function blockAround(doc: PmNode, pos: number): { readonly id: string; readonly start: number } {
  const $pos = doc.resolve(pos)
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const { attrs } = $pos.node(depth)
    const id: unknown = attrs.blockId ?? attrs.rowId
    if (typeof id === 'string' && id !== '') return { id, start: $pos.before(depth) }
  }
  return { id: '', start: 0 }
}

export function linkRefOf(doc: PmNode, range: LinkRange): LinkRef {
  const block = blockAround(doc, range.from)
  return { blockId: block.id, offset: range.from - block.start, href: range.href, text: range.text }
}

/** 지금 문서에서 그 링크 — 블록 · 주소 · 글이 같은 것. 없으면(남이 지웠거나 바꿨다) null. */
export function findLinkRange(doc: PmNode, ref: LinkRef): LinkRange | null {
  let best: LinkRange | null = null
  let distance = Infinity
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    for (const range of linkRangesIn(node, pos + 1)) {
      if (range.href !== ref.href || range.text !== ref.text) continue
      const block = blockAround(doc, range.from)
      const away = Math.abs(range.from - block.start - ref.offset)
      if (block.id === ref.blockId && away < distance) {
        best = range
        distance = away
      }
    }
    return false
  })
  return best
}

const isHighSurrogate = (code: number) => code >= 0xd800 && code <= 0xdbff
const isLowSurrogate = (code: number) => code >= 0xdc00 && code <= 0xdfff

/**
 * 링크의 글 · 주소를 고치는 트랜잭션 — 바뀐 것이 없으면 null. `href === null` 이면 링크를 뗀다.
 *
 * 글은 **달라진 가운데만** 갈아 끼운다 — 앞뒤의 굵게 · 색이 그대로 남는다. 새 글은 갈리는 첫 글자(넣기만 하면 바로 앞 글자)의 서식을 받는다.
 */
export function editLinkTransaction(state: EditorState, range: LinkRange, text: string, href: string | null): Transaction | null {
  const tr = state.tr
  const link = blockSchema.marks.link
  let to = range.to
  if (range.plain && text !== range.text && text !== '') {
    const old = range.text
    const max = Math.min(old.length, text.length)
    let head = 0
    while (head < max && old[head] === text[head]) head += 1
    if (head > 0 && isHighSurrogate(old.charCodeAt(head - 1))) head -= 1
    let tail = 0
    while (tail < max - head && old[old.length - 1 - tail] === text[text.length - 1 - tail]) tail += 1
    if (tail > 0 && isLowSurrogate(old.charCodeAt(old.length - tail))) tail -= 1
    const from = range.from + head
    const end = range.to - tail
    const middle = text.slice(head, text.length - tail)
    if (middle === '') tr.delete(from, end)
    else {
      const like = state.doc.nodeAt(from < end || head === 0 ? from : from - 1)
      tr.replaceWith(from, end, blockSchema.text(middle, like?.marks))
    }
    to = range.from + text.length
  }
  if (href !== range.href) {
    tr.removeMark(range.from, to, link)
    if (href !== null) tr.addMark(range.from, to, link.create({ href }))
  }
  return tr.docChanged ? tr : null
}

/** 받을 수 없는 주소의 까닭 — 서식 툴바 · 링크 창이 함께 쓴다(첫 JS 에 드는 `format-toolbar.ts` 에 두지 않는다). */
export function linkInputError(reason: 'scheme' | 'too_long'): string {
  return reason === 'scheme' ? 'http · https · mailto 주소만 걸 수 있습니다.' : '주소가 너무 깁니다.'
}

/** 긴 주소는 가운데를 줄인다 — 앞(호스트)과 끝(무엇인지)이 보이게. */
export function shortenUrl(url: string, max = 48): string {
  if (url.length <= max) return url
  const head = Math.ceil((max - 1) / 2)
  return `${url.slice(0, head)}…${url.slice(url.length - (max - 1 - head))}`
}

/** 이 워크스페이스의 페이지 · 데이터베이스를 가리키는 주소면 그 id. */
export function appPageIdOf(href: string, origin: string, workspaceId: string): string | null {
  let url: URL
  try {
    url = new URL(href, `${origin}/`)
  } catch {
    return null
  }
  if (url.origin !== origin) return null
  const found = /^\/w\/([0-9a-f-]{36})\/(?:db\/)?([0-9a-f-]{36})\/?$/i.exec(url.pathname)
  return found !== null && found[1] === workspaceId ? found[2]! : null
}
