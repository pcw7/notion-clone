/**
 * 데이터베이스 폴더의 Markdown 을 CSV 의 행에 맞춘다 — ZC-1 (F-09-12 · 순수 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 ZC-1] ③ ④
 *
 * 우리 · 노션의 내보내기는 데이터베이스를 `이름.csv` + 폴더 `이름/행.md` 로 담는다. 행 파일은 `# 제목` · 속성 줄 문단 · 본문이다.
 *
 *   · **짝은 제목으로** — 공백을 줄이고 앞뒤를 뗀 글. CSV 칸이 수식 막기의 `'` 로 시작하면 뗀 글도 같은 것이다(행의 제목은 파일의 것). 둘 다
 *     비었거나 "제목 없음" 이면 같다
 *   · 제목이 같은 행이 여럿이면 **속성 줄이 가장 많이 맞는 행**(같으면 안 맞는 값이 적은 행), 그래도 같으면 차례대로. 행 하나에 파일 하나
 *   · 짝 없는 파일은 **제목만 있는 행**을 맨 뒤에 더하고 본문을 통째로 넣는다(잃지 않는다)
 *   · **속성 줄은 값이 같을 때만 뗀다** — 값은 데이터베이스에 있다. 첫 문단의 `열 이름: 값` 줄만 보고, 하나라도 다르면 본문에 남긴다
 */

import { textRun, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'

/** 내보내기가 빈 제목에 쓰는 글(`export/download.ts` `UNTITLED`). */
const UNTITLED = '제목 없음'
/** 내보내기의 수식 막기 — 이 글자로 시작하는 사용자 글 앞에 `'` 를 붙인다(`export/csv.ts`). */
const GUARDED = /^'[=+\-@\t\r]/
/** 같은 제목의 파일 × 행이 이보다 많으면 속성 줄로 가르지 않고 차례대로 맞춘다(곱이 커지지 않게 — 우리 내보내기는 차례가 같다). */
const MAX_SCORED_PAIRS = 200_000

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim()
const titleKey = (text: string): string => {
  const key = collapse(text)
  return key === UNTITLED ? '' : key
}

/** 같은 글인가 — `'` 로 막힌 CSV 글은 뗀 글도 본다. `guarded` 면 `'` 를 떼야 같다. */
function sameText(csv: string, other: string): 'same' | 'guarded' | null {
  if (collapse(csv) === collapse(other)) return 'same'
  return GUARDED.test(csv) && collapse(csv.slice(1)) === collapse(other) ? 'guarded' : null
}

type Line = { readonly runs: readonly RichTextRun[]; readonly text: string }

/** 문단의 글자를 줄로 — 글 런은 줄바꿈에서 자르고 멘션 · 수식은 지금 줄에 둔다. */
function linesOf(runs: readonly RichTextRun[]): Line[] {
  const lines: RichTextRun[][] = [[]]
  for (const run of runs) {
    if (run.type !== 'text') {
      lines[lines.length - 1]!.push(run)
      continue
    }
    const parts = (run.text?.content ?? run.plain_text).split('\n')
    parts.forEach((part, i) => {
      if (i > 0) lines.push([])
      if (part !== '') lines[lines.length - 1]!.push({ ...run, plain_text: part, text: { content: part, link: run.text?.link ?? null } } as RichTextRun)
    })
  }
  return lines.map((line) => ({ runs: line, text: line.map((r) => r.plain_text).join('') }))
}

/** 속성 줄이 시작하는 줄 — `열 이름: `. `column` 은 CSV 의 열 번호. */
type Start = { readonly line: number; readonly column: number; readonly skip: number }

type PropertyParagraph = { readonly block: EditorBlock; readonly lines: readonly Line[]; readonly starts: readonly Start[] }

function readParagraph(doc: EditorDoc, columns: readonly string[]): PropertyParagraph | null {
  const block = doc.blocks[0]
  if (block === undefined || block.type !== 'paragraph' || (block.children?.length ?? 0) > 0) return null
  // 긴 이름을 먼저 — `a` 와 `a: b` 가 함께 있으면 `a: b: 값` 은 뒤의 것이다. 제목 열(0)은 속성 줄이 없다
  const names = columns
    .flatMap((name, column) => (column === 0 ? [] : (GUARDED.test(name) ? [name, name.slice(1)] : [name]).map((n) => ({ prefix: `${n}: `, column }))))
    .sort((a, b) => b.prefix.length - a.prefix.length)
  const lines = linesOf(block.title)
  const starts: Start[] = []
  lines.forEach((line, i) => {
    const text = line.text.trimStart()
    const found = names.find((n) => text.startsWith(n.prefix))
    if (found !== undefined) starts.push({ line: i, column: found.column, skip: line.text.length - text.length + found.prefix.length })
  })
  return starts.length === 0 ? null : { block, lines, starts }
}

type Match = {
  /** 떼어도 되는 줄. */
  readonly removed: ReadonlySet<number>
  /** `'` 로 막힌 칸 — 파일의 글로 바꾼다. */
  readonly unguarded: ReadonlyMap<number, string>
  readonly matched: number
}

/** 속성 줄과 행의 칸을 견준다. 여러 줄 값은 다음 속성 줄 앞까지 — 값 안에 `열 이름: ` 줄이 있으면 CSV 칸의 줄 수만큼도 본다. */
function matchLines(paragraph: PropertyParagraph | null, row: readonly string[]): Match {
  const removed = new Set<number>()
  const unguarded = new Map<number, string>()
  const used = new Set<number>()
  if (paragraph !== null) {
    const { lines, starts } = paragraph
    for (const [index, start] of starts.entries()) {
      const cell = row[start.column] ?? ''
      if (removed.has(start.line) || used.has(start.column) || cell.trim() === '') continue
      const next = starts[index + 1]?.line ?? lines.length
      const ends = [next, start.line + cell.split('\n').length].filter((end, i) => i === 0 || (end > next && end <= lines.length))
      for (const end of ends) {
        const value = [lines[start.line]!.text.slice(start.skip), ...lines.slice(start.line + 1, end).map((l) => l.text)].join('\n')
        const same = sameText(cell, value)
        if (same === null) continue
        for (let i = start.line; i < end; i += 1) removed.add(i)
        used.add(start.column)
        if (same === 'guarded') unguarded.set(start.column, value)
        break
      }
    }
  }
  return { removed, unguarded, matched: used.size }
}

function withoutLines(doc: EditorDoc, paragraph: PropertyParagraph | null, removed: ReadonlySet<number>): readonly EditorBlock[] {
  if (paragraph === null || removed.size === 0) return doc.blocks
  const kept = paragraph.lines.filter((_, i) => !removed.has(i))
  const title = kept.flatMap((line, i) => (i === 0 ? line.runs : [textRun('\n'), ...line.runs]))
  const rest = doc.blocks.slice(1)
  return title.length === 0 ? rest : [{ ...paragraph.block, title }, ...rest]
}

export type RowFile = {
  /** 파일의 첫 제목 · 없으면 파일 이름. */
  readonly title: string
  readonly doc: EditorDoc
}

export type PairedRow = {
  /** CSV 의 칸(머리의 차례) — `'` 를 뗀 칸은 파일의 글이다. 더한 행은 제목 하나다. */
  readonly cells: readonly string[]
  /** 짝이 된 파일의 번호 — 없으면 null. */
  readonly file: number | null
  /** 행 본문 — 속성 줄을 뗀 것. */
  readonly body: readonly EditorBlock[]
}

export type PairedRows = {
  /** CSV 의 행(차례 그대로) 뒤에 더한 행. */
  readonly rows: readonly PairedRow[]
  /** 짝이 없어 더한 행 수. */
  readonly added: number
}

/** `columns` 는 열 이름(첫 열이 제목) · `rows` 는 CSV 의 데이터 줄. */
export function pairRowFiles(columns: readonly string[], rows: readonly (readonly string[])[], files: readonly RowFile[]): PairedRows {
  const paragraphs = files.map((file) => readParagraph(file.doc, columns))

  const rowsByTitle = new Map<string, number[]>()
  rows.forEach((row, r) => {
    const cell = row[0] ?? ''
    for (const key of new Set([titleKey(cell), ...(GUARDED.test(cell) ? [titleKey(cell.slice(1))] : [])])) {
      const list = rowsByTitle.get(key)
      if (list === undefined) rowsByTitle.set(key, [r])
      else list.push(r)
    }
  })
  const filesByTitle = new Map<string, number[]>()
  files.forEach((file, f) => {
    const key = titleKey(file.title)
    const list = filesByTitle.get(key)
    if (list === undefined) filesByTitle.set(key, [f])
    else list.push(f)
  })

  const fileOfRow = new Map<number, number>()
  const paired = new Set<number>()
  const take = (f: number, r: number) => {
    if (paired.has(f) || fileOfRow.has(r)) return
    paired.add(f)
    fileOfRow.set(r, f)
  }
  for (const [key, group] of filesByTitle) {
    const candidates = rowsByTitle.get(key) ?? []
    if (group.length * candidates.length > 1 && group.length * candidates.length <= MAX_SCORED_PAIRS) {
      const scored = group.flatMap((f) =>
        candidates.map((r) => {
          const { matched } = matchLines(paragraphs[f]!, rows[r]!)
          const filled = rows[r]!.filter((cell, i) => i > 0 && cell.trim() !== '').length
          return { f, r, matched, missed: filled - matched }
        }),
      )
      scored.sort((a, b) => b.matched - a.matched || a.missed - b.missed || a.f - b.f || a.r - b.r)
      for (const { f, r } of scored) take(f, r)
      continue
    }
    let at = 0
    for (const f of group) {
      while (at < candidates.length && fileOfRow.has(candidates[at]!)) at += 1
      if (at < candidates.length) take(f, candidates[at]!)
    }
  }

  const out: PairedRow[] = rows.map((row, r) => {
    const f = fileOfRow.get(r)
    if (f === undefined) return { cells: row, file: null, body: [] }
    const file = files[f]!
    const match = matchLines(paragraphs[f]!, row)
    const cells = [...row]
    if (sameText(row[0] ?? '', file.title) === 'guarded') cells[0] = file.title
    for (const [column, value] of match.unguarded) cells[column] = value
    return { cells, file: f, body: withoutLines(file.doc, paragraphs[f]!, match.removed) }
  })
  let added = 0
  files.forEach((file, f) => {
    if (paired.has(f)) return
    added += 1
    out.push({ cells: [titleKey(file.title) === '' ? '' : file.title], file: f, body: file.doc.blocks })
  })
  return { rows: out, added }
}
