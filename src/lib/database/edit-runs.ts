/**
 * 고친 글에 이전 서식을 잇는다 (ML-1 · 03 F-03-16 · 정본 §3.4 [보강 ML-1])
 *
 * 칸의 입력칸은 평문만 안다. 새 글 전체를 한 조각으로 만들면 굵게 · 링크 · 멘션이 모두 사라지므로, 앞에서 같은 만큼 · 뒤에서 같은 만큼의
 * 조각은 그대로 두고 **가운데 바뀐 글만** 새 조각으로 넣는다. 겹치는 글(`aaa` → `aaaa`)은 앞을 먼저 센다.
 *
 *   · 새 글의 서식은 바로 앞 글자의 것(맨 앞이면 이전 글의 첫 글자)
 *   · 링크는 같은 링크 안을 고쳤을 때만 — 링크 끝에 이어 쓴 글은 링크가 아니다
 *   · 멘션 · 수식은 쪼개지 않는다 — 경계가 그 안에 걸리면 통째로 바뀐 쪽
 *   · 서로게이트 쌍(이모지)을 가르지 않는다
 *
 * 순수 — 결과의 `plain_text` 를 이으면 언제나 새 글이다.
 */

import {
  MAX_RICH_TEXT_RUNS,
  MAX_RUN_CONTENT,
  DEFAULT_ANNOTATIONS,
  splitText,
  textRun,
  toPlainText,
  type Annotations,
  type RichTextRun,
} from '../contracts/rich-text.ts'

type Segment = { readonly run: RichTextRun; readonly start: number; readonly end: number }

const linkOf = (run: RichTextRun): string | null => (run.type === 'text' ? (run.text?.link?.url ?? null) : null)

/** 글자 런의 글만 갈아 끼운다 — 서식 · 링크는 그대로. */
const withText = (run: RichTextRun, content: string): RichTextRun => ({
  ...run,
  plain_text: content,
  text: { content, link: run.text?.link ?? null },
})

/** `\r\n` · `\r` → `\n`(입력칸이 돌려주는 모양). 두 조각에 걸친 `\r\n` 은 줄바꿈 하나다. 바꿀 것이 없는 조각은 같은 객체. */
function unixRuns(runs: readonly RichTextRun[]): RichTextRun[] {
  return runs.map((run, i) => {
    if (run.type !== 'text' || !run.plain_text.includes('\r')) return run
    const split = run.plain_text.endsWith('\r') && (runs[i + 1]?.plain_text ?? '').startsWith('\n')
    return withText(run, (split ? run.plain_text.slice(0, -1) : run.plain_text).replace(/\r\n?/g, '\n'))
  })
}

const sameFormat = (a: RichTextRun, b: RichTextRun): boolean =>
  a.type === 'text' &&
  b.type === 'text' &&
  linkOf(a) === linkOf(b) &&
  (Object.keys(DEFAULT_ANNOTATIONS) as (keyof Annotations)[]).every((key) => a.annotations[key] === b.annotations[key])

/** 끝에 붙인다 — 이음매의 같은 서식은 한 조각으로(상한 안일 때). */
function join(out: RichTextRun[], next: RichTextRun | undefined): void {
  if (next === undefined) return
  const last = out[out.length - 1]
  if (last !== undefined && sameFormat(last, next) && last.plain_text.length + next.plain_text.length <= MAX_RUN_CONTENT) {
    out[out.length - 1] = withText(last, last.plain_text + next.plain_text)
  } else out.push(next)
}

/** 이웃한 같은 서식을 모두 합쳐 다시 나눈다 — 조각 수가 상한을 넘을 때만. */
function compact(runs: readonly RichTextRun[]): RichTextRun[] {
  const groups: RichTextRun[][] = []
  for (const run of runs) {
    const group = groups[groups.length - 1]
    if (group !== undefined && sameFormat(group[0]!, run)) group.push(run)
    else groups.push([run])
  }
  return groups.flatMap((group) =>
    group.length === 1 ? group : splitText(toPlainText(group)).map((part) => withText(group[0]!, part)),
  )
}

/** 조각 수를 지킬 수 없으면 `null`(서식을 버리지 않는다 — 부른 쪽이 거절한다). 이미 상한을 넘는 값은 그 수까지 받는다. */
export function editRuns(previous: readonly RichTextRun[], next: string): RichTextRun[] | null {
  if (next === '') return []
  const segments: Segment[] = []
  let old = ''
  for (const run of unixRuns(previous)) {
    const start = old.length
    old += run.plain_text
    segments.push({ run, start, end: old.length })
  }

  const shorter = Math.min(old.length, next.length)
  let head = 0
  while (head < shorter && old[head] === next[head]) head += 1
  if (head > 0 && /[\ud800-\udbff]/.test(old[head - 1]!)) head -= 1
  let tail = 0
  while (tail < shorter - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail += 1
  if (tail > 0 && /[\udc00-\udfff]/.test(old[old.length - tail]!)) tail -= 1

  // 바뀐 구간 [from, to) — 쪼갤 수 없는 조각 안에 걸리면 조각 끝까지 넓힌다
  let from = head
  let to = old.length - tail
  for (const { run, start, end } of segments) {
    if (run.type === 'text') continue
    if (start < from && from < end) from = start
    if (start < to && to < end) to = end
  }
  const middle = next.slice(from, next.length - (old.length - to))

  const at = (i: number): RichTextRun | undefined => segments.find((s) => s.start <= i && i < s.end)?.run
  const linkAt = (i: number): string | null => {
    const run = at(i)
    return run === undefined ? null : linkOf(run)
  }
  let link: string | null = null
  if (to > from) {
    // 지우고 쓴 글자가 모두 한 링크 안이었다
    link = linkAt(from)
    for (const s of segments) if (s.start < to && s.end > from && s.end > s.start && linkOf(s.run) !== link) link = null
  } else if (linkAt(from - 1) === linkAt(from)) link = linkAt(from)

  const out: RichTextRun[] = []
  for (const { run, start, end } of segments) {
    if (end <= from) {
      // 글자가 없는 멘션(페이지 · 사람 · 이모지)은 자리에 남는다
      if (start < end || run.type !== 'text') out.push(run)
    } else if (start < from) out.push(withText(run, old.slice(start, from)))
  }
  const style = (at(from - 1) ?? at(from))?.annotations
  splitText(middle).forEach((part, i) => {
    const run = textRun(part, style)
    const styled: RichTextRun = link === null ? run : { ...run, href: link, text: { content: part, link: { url: link } } }
    if (i === 0) join(out, styled)
    else out.push(styled)
  })
  let seam = true
  for (const { run, start, end } of segments) {
    let kept: RichTextRun | undefined
    if (start >= to && end > from) kept = start < end || run.type !== 'text' ? run : undefined
    else if (start < to && end > to) kept = withText(run, old.slice(to, end))
    if (kept === undefined) continue
    if (seam) join(out, kept)
    else out.push(kept)
    seam = false
  }

  const limit = Math.max(MAX_RICH_TEXT_RUNS, previous.length)
  if (out.length <= limit) return out
  const packed = compact(out)
  return packed.length <= limit ? packed : null
}
