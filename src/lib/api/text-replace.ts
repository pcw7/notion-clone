/**
 * 본문 글 바꾸기 — 순수 (MC-2 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-2] ②
 *
 * 페이지 본문(`EditorDoc`)에서 `find` 를 찾아 `replace` 로 바꾼 블록들을 돌려준다. **델타만이다** — 바뀐 블록의 글(런)만 새로 주고 나머지 블록은 건드리지
 * 않는다(읽고-고쳐-쓰는 사이 사람이 쓴 것이 날아가지 않는다).
 *
 *   · **한 블록 안에서만** 찾는다 — 블록 경계를 넘는 글은 찾지 않는다.
 *   · 멘션 · 인라인 수식은 한 덩이로 친다(그 안의 글은 찾지 않고, 매치가 그 위를 지나가지 않는다).
 *   · **서식이 다른 조각에 걸치면 거부한다**(굵게 · 링크 · 코드 따위가 달라지는 곳) — 서식을 지키는 쪽이다. 서식이 같은 조각들에 걸친 것은 바꾼다.
 *   · 바꾼 글은 그 자리 조각의 서식을 이어받는다.
 *   · 글을 담지 않는 블록(구분선 · 수식 · 표의 행 · 하위 페이지 참조 · 데이터베이스)은 보지 않는다.
 */

import { specOf } from '../block/types.ts'
import type { RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { canonicalizeRuns } from '../editor/rich-text-ops.ts'

export type ReplaceTextFailure =
  | { readonly reason: 'empty_find' }
  | { readonly reason: 'not_found' }
  | { readonly reason: 'many'; readonly count: number }
  | { readonly reason: 'spans_format'; readonly sample: string }

export type ReplaceTextResult =
  | { readonly ok: true; readonly count: number; readonly changes: ReadonlyMap<string, readonly RichTextRun[]> }
  | ({ readonly ok: false } & ReplaceTextFailure)

/** 글을 바꿀 수 있는 블록인가 — 글 조각을 담는 종류만. */
function searchable(block: EditorBlock): boolean {
  if (block.type === 'page' || block.type === 'database' || block.type === 'table_row' || block.type === 'equation') return false
  return specOf(block.type).hasRichText
}

/** 서식의 열쇠 — 같은 열쇠의 이웃 조각이면 한 서식이다. */
const formatKey = (run: RichTextRun): string => JSON.stringify([run.annotations, run.text?.link?.url ?? run.href ?? null])

const isPlainRun = (run: RichTextRun): boolean => run.type === 'text' && run.text !== undefined

/** 문서의 모든 블록(깊이 우선 · 문서 순서). */
function* walk(blocks: readonly EditorBlock[]): Generator<EditorBlock> {
  for (const b of blocks) {
    yield b
    yield* walk(b.children ?? [])
  }
}

const ATOM = '\u0000' // 글이 아닌 조각(멘션 · 수식)의 자리 — 찾는 글에 들어갈 수 없다

/** 한 블록 — 바뀐 런이거나 null(없음). 실패면 그 까닭. */
function replaceInRuns(
  runs: readonly RichTextRun[],
  find: string,
  replace: string,
  all: boolean,
): { readonly kind: 'none' } | { readonly kind: 'fail'; readonly failure: ReplaceTextFailure } | { readonly kind: 'ok'; readonly count: number; readonly runs: RichTextRun[] } {
  // 조각마다 글 · 글이 아닌 것은 한 글자 자리
  const pieces = runs.map((r) => (isPlainRun(r) ? (r.text?.content ?? '') : ATOM))
  const joined = pieces.join('')
  const starts: number[] = []
  let from = 0
  for (;;) {
    const at = joined.indexOf(find, from)
    if (at < 0) break
    starts.push(at)
    from = at + find.length
  }
  if (starts.length === 0) return { kind: 'none' }

  // 글자 위치 → 조각 번호
  const owner: number[] = []
  pieces.forEach((p, i) => {
    for (let k = 0; k < p.length; k++) owner.push(i)
  })

  // 서식이 다른 조각에 걸치는가 — 걸치면 바꾸지 않고 거부
  for (const s of starts) {
    const first = owner[s]
    const last = owner[s + find.length - 1]
    for (let i = first; i <= last; i++) {
      if (!isPlainRun(runs[i]) || formatKey(runs[i]) !== formatKey(runs[first])) {
        return { kind: 'fail', failure: { reason: 'spans_format', sample: joined.slice(Math.max(0, s - 10), s + find.length + 10).replaceAll(ATOM, '…') } }
      }
    }
  }

  const used = all ? starts : starts.slice(0, 1)
  // 뒤에서부터 — 앞 위치가 흔들리지 않는다
  const next = pieces.slice()
  for (const s of [...used].reverse()) {
    const first = owner[s]
    const last = owner[s + find.length - 1]
    const firstStart = pieces.slice(0, first).reduce((n, p) => n + p.length, 0)
    const lastStart = pieces.slice(0, last).reduce((n, p) => n + p.length, 0)
    const head = next[first].slice(0, s - firstStart)
    const tail = next[last].slice(s + find.length - lastStart)
    for (let i = first; i <= last; i++) next[i] = ''
    next[first] = head + replace
    next[last] = first === last ? next[first] + tail : tail
  }

  const out: RichTextRun[] = []
  runs.forEach((run, i) => {
    if (!isPlainRun(run)) {
      out.push(run)
      return
    }
    if (next[i] === '') return
    out.push({ ...run, plain_text: next[i], text: { content: next[i], link: run.text?.link ?? null } })
  })
  return { kind: 'ok', count: used.length, runs: canonicalizeRuns(out) }
}

/**
 * `find` 를 본문에서 찾아 바꾼다. 0건 · 여러 건인데 `all` 이 아님 · 서식에 걸침이면 실패(아무것도 바꾸지 않는다). 성공이면 바뀐 블록의 새 글(런)과 바꾼 수.
 */
export function replaceTextInDoc(doc: EditorDoc, find: string, replace: string, all: boolean): ReplaceTextResult {
  if (find === '') return { ok: false, reason: 'empty_find' }
  const changes = new Map<string, readonly RichTextRun[]>()
  let total = 0
  let found = 0
  for (const block of walk(doc.blocks)) {
    if (!searchable(block)) continue
    // 먼저 센다(`all` 이 아니면 여러 건을 거부해야 하므로 앞에서 멈추지 않는다)
    const probe = replaceInRuns(block.title, find, replace, true)
    if (probe.kind === 'none') continue
    if (probe.kind === 'fail') return { ok: false, ...probe.failure }
    found += probe.count
    if (!all && found > 1) continue
    if (all || found === 1) {
      const done = replaceInRuns(block.title, find, replace, all)
      if (done.kind === 'ok') {
        changes.set(block.id, done.runs)
        total += done.count
      }
    }
  }
  if (found === 0) return { ok: false, reason: 'not_found' }
  if (!all && found > 1) return { ok: false, reason: 'many', count: found }
  return { ok: true, count: total, changes }
}
