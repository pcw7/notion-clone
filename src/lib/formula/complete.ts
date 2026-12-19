/**
 * 수식 편집기의 자동완성 — 순수 함수 (DB 심화 FA-1 · F-03-12 · DB · 화면을 모르는 모듈)
 *
 * 정본: 03-database-core.md F-03-12 (편집기의 자동완성 · 인자 도움말) · 정본 `[보강 FA-1]`
 *
 * 치는 중의 식은 거의 늘 깨져 있다(닫히지 않은 글 · 따옴표) — `tokenize` 는 그런 글에서 실패하므로 쓰지 못한다. 그래서 같은 규칙
 * (`lexer.ts` 의 수 · 이름 판정 · 주석 · 글의 탈출)으로 **끝까지 너그럽게** 훑어 조각으로 자른다. 닫히지 않은 글 · 주석은 글 끝까지다.
 *
 *   - 낱말 뒤 → 낱말의 앞부터 캐럿까지를 찾는다. **한글도 낱말이다** — 식의 문법에서 한글 이름은 오류지만, `수` 를 치면 `prop("수량")` 을
 *     권하는 것이 이 기능의 핵심이다.
 *   - `prop("…` 의 글 안 → 속성만. 주석 · 여느 글 · 수(`12` · `1e`) 안에서는 권하지 않는다.
 *   - `enclosingCall` — 캐럿을 품은 가장 안쪽 부름(인자 도움말).
 */

import { isDigit, isNameStart, numberEnd, PROP_CLOSE, PROP_OPEN } from './lexer.ts'

type Seg = {
  readonly kind: 'comment' | 'string' | 'number' | 'word' | 'op' | 'other'
  readonly start: number
  readonly end: number
  /** 캐럿이 `end` 에 있어도 아직 이 조각 안인가(낱말 · 수 · 닫히지 않은 글 · 주석). */
  readonly open: boolean
}

const WORD = /[\p{L}\p{N}_]/u

/** `i` 의 낱말 글자의 길이(낱말 글자가 아니면 0). 한글 · 영문 · 숫자 · `_`. */
function wordCharLength(source: string, i: number): number {
  const cp = source.codePointAt(i)
  if (cp === undefined) return 0
  const ch = String.fromCodePoint(cp)
  return WORD.test(ch) || isNameStart(ch) ? ch.length : 0
}

function scan(source: string): Seg[] {
  const segs: Seg[] = []
  const n = source.length
  let i = 0
  while (i < n) {
    const c = source[i]!
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
      i += 1
      continue
    }
    if (c === '/' && source[i + 1] === '*') {
      const close = source.indexOf('*/', i + 2)
      const end = close === -1 ? n : close + 2
      segs.push({ kind: 'comment', start: i, end, open: close === -1 })
      i = end
      continue
    }
    if (c === '/' && source[i + 1] === '/') {
      const line = source.indexOf('\n', i + 2)
      const end = line === -1 ? n : line
      segs.push({ kind: 'comment', start: i, end, open: true })
      i = end
      continue
    }
    if (numberEnd(source, i) > i) {
      let end = numberEnd(source, i)
      // `1e` · `12ab` — 수 바로 뒤에 붙은 낱말 글자도 수의 꼬리로 본다(여기서는 아무것도 권하지 않는다)
      for (let w = wordCharLength(source, end); w > 0; w = wordCharLength(source, end)) end += w
      segs.push({ kind: 'number', start: i, end, open: true })
      i = end
      continue
    }
    if (c === '"') {
      let j = i + 1
      let closed = false
      while (j < n) {
        const d = source[j]!
        if (d === '"') {
          closed = true
          j += 1
          break
        }
        j += d === '\\' ? 2 : 1
      }
      const end = Math.min(j, n)
      segs.push({ kind: 'string', start: i, end, open: !closed })
      i = end
      continue
    }
    if (c === PROP_OPEN) {
      const close = source.indexOf(PROP_CLOSE, i + 1)
      const end = close === -1 ? n : close + 1
      segs.push({ kind: 'other', start: i, end, open: false })
      i = end
      continue
    }
    const w = wordCharLength(source, i)
    if (w > 0 && !isDigit(c)) {
      let end = i
      for (let k = wordCharLength(source, end); k > 0; k = wordCharLength(source, end)) end += k
      segs.push({ kind: 'word', start: i, end, open: true })
      i = end
      continue
    }
    segs.push({ kind: 'op', start: i, end: i + 1, open: false })
    i += 1
  }
  return segs
}

const isOp = (seg: Seg | undefined, source: string, text: string) => seg !== undefined && seg.kind === 'op' && source[seg.start] === text

/** `k` 바로 앞(주석은 건너뛴다)의 조각 번호 — 없으면 -1. */
function before(segs: readonly Seg[], k: number): number {
  let p = k - 1
  while (p >= 0 && segs[p]!.kind === 'comment') p -= 1
  return p
}

export type Found = {
  readonly kind: 'word' | 'prop'
  /** 바꿔 쓸 범위 — `prop("수|` 면 `prop` 의 시작부터. */
  readonly from: number
  readonly to: number
  /** 찾는 글(대소문자를 가리지 않고 맞춘다). */
  readonly query: string
}

/** 글 안의 탈출을 푼다(치는 중이라 끝이 잘려도 된다). */
function unescapeText(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const c = raw[i]!
    if (c !== '\\') {
      out += c
      continue
    }
    const e = raw[i + 1]
    if (e === undefined) break
    i += 1
    out += e === 'n' ? '\n' : e === 't' ? '\t' : e
  }
  return out
}

/**
 * `prop("수|…` 에서 어디까지 바꿔 쓸까 — **뒤에 있던 식을 지우지 않는다.**
 *
 * 있는 식 앞에 끼워 치면(`prop("수| * prop("단가")`) 새 따옴표가 **다음 글의 여는 따옴표와 짝이 맞아** 닫힌 글처럼 보인다(`"수 * prop("`). 그래서 정말
 * 이 이름을 닫는 따옴표인 것이 분명할 때만 거기까지 바꾼다 — 바로 뒤가 `)` 이거나, 뒤에 글자 · 따옴표가 붙지 않았고 그 사이에 부름이 없을 때.
 * 아니면 캐럿에 붙은 낱말 글자까지만이다.
 */
function propEnd(source: string, text: Seg, caret: number): number {
  if (!text.open) {
    const next = source[text.end]
    if (next === ')') return text.end + 1
    const glued = next === '"' || wordCharLength(source, text.end) > 0
    if (!glued && !source.slice(caret, text.end - 1).includes('(')) return text.end
  }
  let end = caret
  for (let w = wordCharLength(source, end); w > 0; w = wordCharLength(source, end)) end += w
  return end
}

/** 캐럿에서 무엇을 권할 수 있는가. 권할 것이 없으면 `null`. */
export function completionAt(source: string, caret: number): Found | null {
  if (!Number.isInteger(caret) || caret < 0 || caret > source.length) return null
  const segs = scan(source)
  for (let k = 0; k < segs.length; k += 1) {
    const s = segs[k]!
    if (s.start >= caret) break
    if (!(caret < s.end || (caret === s.end && s.open))) continue
    if (s.kind === 'word') return { kind: 'word', from: s.start, to: s.end, query: source.slice(s.start, caret) }
    if (s.kind !== 'string') return null
    // `prop("…` — 첫 인자의 글 안
    const paren = before(segs, k)
    const name = paren < 0 ? -1 : before(segs, paren)
    const call = name < 0 ? undefined : segs[name]
    if (!isOp(segs[paren], source, '(') || call === undefined || call.kind !== 'word' || source.slice(call.start, call.end) !== 'prop') return null
    return { kind: 'prop', from: call.start, to: propEnd(source, s, caret), query: unescapeText(source.slice(s.start + 1, caret)) }
  }
  return null
}

export type PropertyChoice = { readonly name: string; /** 보일 타입 이름. */ readonly type: string }
export type FunctionChoice = { readonly name: string; readonly description: string; readonly max: number }

export type CompletionItem =
  | { readonly kind: 'prop'; readonly name: string; readonly detail: string }
  | { readonly kind: 'fn'; readonly name: string; readonly detail: string; readonly max: number }

export const MAX_COMPLETIONS = 8

/** 권고 목록 — 앞이 맞는 것 먼저, 그다음 가운데가 맞는 것 · 같은 무리에서는 속성 먼저 · 최대 8개. 글 안(`prop("`)이면 속성만. */
export function completionsFor(
  found: Found,
  choices: { readonly properties: readonly PropertyChoice[]; readonly functions: readonly FunctionChoice[] },
): CompletionItem[] {
  const all: CompletionItem[] = choices.properties.map((p) => ({ kind: 'prop' as const, name: p.name, detail: p.type }))
  if (found.kind === 'word') for (const f of choices.functions) all.push({ kind: 'fn', name: f.name, detail: f.description, max: f.max })
  const query = found.query.toLowerCase()
  const starts: CompletionItem[] = []
  const inner: CompletionItem[] = []
  for (const item of all) {
    const at = item.name.toLowerCase().indexOf(query)
    if (at === 0) starts.push(item)
    else if (at > 0) inner.push(item)
  }
  return [...starts, ...inner].slice(0, MAX_COMPLETIONS)
}

/** `prop("…")` 의 이름 — 따옴표 · 역슬래시를 탈출한다(`displayFormula` 와 같은 규칙). */
export const quoted = (name: string) => `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`

/** 권고를 넣는다. 함수는 `이름(` — 바로 뒤에 `(` 가 이미 있으면 더하지 않는다 · 인자가 없는 함수는 `이름()`. 캐럿은 넣은 글 뒤. */
export function applyCompletion(source: string, found: Found, item: CompletionItem): { source: string; caret: number } {
  const to = found.to
  let text: string
  let caret: number
  if (item.kind === 'prop') {
    text = `prop(${quoted(item.name)})`
    caret = found.from + text.length
  } else if (source[to] === '(') {
    text = item.name
    // 인자가 없는 함수의 `()` 가 이미 있으면 그 뒤로
    caret = found.from + text.length + (item.max === 0 && source[to + 1] === ')' ? 2 : 1)
  } else {
    text = item.max === 0 ? `${item.name}()` : `${item.name}(`
    caret = found.from + text.length
  }
  return { source: source.slice(0, found.from) + text + source.slice(to), caret }
}

/** 캐럿을 품은 가장 안쪽 부름 — 이름 · 몇 번째 인자인가(0 부터). 글 · 주석 안의 괄호는 세지 않는다. 묶음 괄호 `(a + b)` 는 부름이 아니다. */
export function enclosingCall(source: string, caret: number): { name: string; argument: number } | null {
  const segs = scan(source)
  const stack: { name: string | null; argument: number }[] = []
  for (let k = 0; k < segs.length; k += 1) {
    const s = segs[k]!
    if (s.end > caret) break
    if (s.kind !== 'op') continue
    const c = source[s.start]
    if (c === '(') {
      const p = before(segs, k)
      const prev = p < 0 ? undefined : segs[p]
      stack.push({ name: prev !== undefined && prev.kind === 'word' ? source.slice(prev.start, prev.end) : null, argument: 0 })
    } else if (c === ')') stack.pop()
    else if (c === ',') {
      const top = stack[stack.length - 1]
      if (top !== undefined) top.argument += 1
    }
  }
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const e = stack[i]!
    if (e.name !== null) return { name: e.name, argument: e.argument }
  }
  return null
}
