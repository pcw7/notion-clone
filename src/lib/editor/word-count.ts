/**
 * 단어 수 · 글자 수 (CN-1 · 정본 §3.4 [보강 CN-1]) — 순수 함수(DOM 없음)
 *
 * 단어 = 공백으로 나눈 덩이 가운데 글자나 숫자가 하나라도 있는 것(한국어는 어절). 한자 · 가나는 띄어 쓰지 않으므로 **그 글자들의 줄**만
 * `Intl.Segmenter('word')` 로 나눈다(없는 브라우저면 글자 하나가 한 단어). 글자 = 공백을 뺀 사용자 인식 글자(`grapheme` · 없으면 코드 포인트).
 */

import type { Node as PmNode } from '@tiptap/pm/model'

import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'

// `schema.ts` 의 `SUGGESTION_DELETE_MARK` 와 같은 이름(시험이 맞춘다)
const DELETED = 'suggestion_delete'

export type TextCount = { readonly words: number; readonly chars: number }

type Segmenter = { segment(text: string): Iterable<{ segment: string; isWordLike?: boolean }> }
export type Segmenters = { readonly word: Segmenter | null; readonly grapheme: Segmenter | null }

let cached: Segmenters | undefined

function segmenters(): Segmenters {
  if (cached === undefined) {
    const make = (granularity: 'word' | 'grapheme'): Segmenter | null =>
      typeof Intl.Segmenter === 'function' ? new Intl.Segmenter('ko', { granularity }) : null
    cached = { word: make('word'), grapheme: make('grapheme') }
  }
  return cached
}

// 문장부호(。「」 · 가운뎃점)도 한자 · 가나 확장에 든다 — 글자 · 결합 부호 · 숫자만 고른다
const CJK_RUN = /(?:(?=[\p{L}\p{M}\p{N}])[\p{scx=Han}\p{scx=Hira}\p{scx=Kana}])+/gu
const HAS_WORD = /[\p{L}\p{N}]/u
/** 코드 유닛 하나가 곧 글자 하나인 글(ASCII · 완성형 한글) — 대부분의 블록이라 나누개를 부르지 않는다. */
const SIMPLE = /^[\t\n\x20-\x7e가-힣]*$/

function wordsOf(text: string, segmenter: Segmenter | null): number {
  let words = 0
  for (const chunk of text.split(/\s+/)) {
    if (chunk === '') continue
    for (const rest of chunk.split(CJK_RUN)) if (HAS_WORD.test(rest)) words += 1
    for (const [run] of chunk.matchAll(CJK_RUN)) {
      if (segmenter === null) words += [...run].length
      else for (const part of segmenter.segment(run)) if (part.isWordLike) words += 1
    }
  }
  return words
}

function charsOf(text: string, segmenter: Segmenter | null): number {
  if (SIMPLE.test(text)) return text.replace(/\s+/g, '').length
  let chars = 0
  if (segmenter === null) {
    for (const point of text) if (!/\s/.test(point)) chars += 1
  } else {
    for (const { segment } of segmenter.segment(text)) if (!/^\s+$/.test(segment)) chars += 1
  }
  return chars
}

/** 글 조각(블록 · 캡션마다 하나)의 합 — 조각 사이는 늘 단어의 경계다. */
export function countPieces(pieces: Iterable<string>, using: Segmenters = segmenters()): TextCount {
  let words = 0
  let chars = 0
  for (const piece of pieces) {
    words += wordsOf(piece, using.word)
    chars += charsOf(piece, using.grapheme)
  }
  return { words, chars }
}

/**
 * 문서의 `from`~`to` 에서 셀 글 — 글 블록(표의 칸 · 코드 포함)마다 한 조각 · 통째로 든 블록의 캡션. 제안 편집의 지운 글은 뺀다 · 수식 원문과
 * 원자 블록(하위 페이지 · 링크 카드 …)의 제목은 문서의 글이 아니라 빠진다. 멘션에는 id 뿐이라 화면의 이름을 `mentionText` 가 준다.
 */
export function docPieces(doc: PmNode, from: number, to: number, mentionText: (pos: number) => string): string[] {
  const pieces: string[] = []
  let line = ''
  const flush = (): void => {
    if (line !== '') pieces.push(line)
    line = ''
  }
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.isBlock) {
      flush()
      const caption: unknown = (node.attrs.props as Record<string, unknown> | undefined)?.caption
      if (Array.isArray(caption) && pos >= from && pos + node.nodeSize <= to) pieces.push(toPlainText(caption as RichTextRun[]))
      return true
    }
    if (node.marks.some((mark) => mark.type.name === DELETED)) return false
    if (node.isText) line += node.text!.slice(Math.max(0, from - pos), to - pos)
    else line += node.type.name === 'mention' ? mentionText(pos) : ' '
    return false
  })
  flush()
  return pieces
}

/** `단어 1,234개 · 글자 5,678자` */
export function formatCount({ words, chars }: TextCount): string {
  return `단어 ${words.toLocaleString('ko-KR')}개 · 글자 ${chars.toLocaleString('ko-KR')}자`
}
