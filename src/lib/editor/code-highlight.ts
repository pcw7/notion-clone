/**
 * 코드 블록의 문법 강조 — ProseMirror 데코레이션 (잔여 묶음 8a-3 · F-01-14)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] 코드 블록 ① · ④ — 코드 본문은 서식 없는 평문 런이다. 강조는 **저장하지 않는다**
 *       01-block-editor.md F-01-14 엣지 케이스 *"대용량 — 10000줄 코드 붙여넣기 → 하이라이팅 가상화 또는 임계 초과 시 비활성"*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 데코레이션으로 칠한다 — 문서에는 아무것도 쓰지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 코드 블록은 평문 노드(`code_block` · `text*` · 마크 없음)라 색을 마크로 넣을 수 없고, 넣어서도 안 된다 — 강조는 보는 사람의
 * 화면이지 본문이 아니다(Y.Doc · 로그 · 행에 남지 않는다). 편집기 DOM 에 직접 칠하면 PM 이 다시 그리며 지운다(HANDOFF §6).
 * 클래스는 highlight.js 의 이름(`hljs-keyword` …) 그대로이고 색은 `editor.css` 가 정한다. 같은 글자에 코멘트 하이라이트가 겹치면
 * PM 이 한 `span` 에 클래스를 합친다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 언제 다시 칠하는가 — 문서가 바뀌면 다시 짓고, 토큰은 기억한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 데코레이션 집합은 **문서가 바뀔 때마다 새로 짓는다** — 옛 집합을 `map` 으로 따라가면 y-prosemirror 가 원격 변경을 루트 교체로 쓸 때
 * 그 범위의 데코레이션이 지워진다(코멘트 하이라이트가 겪었다 · `comment/highlight.ts` 머리말). 비싼 것은 토큰을 읽는 것이므로 블록마다
 * **(글자, 계획)이 같으면 지난 토큰을 그대로** 쓴다(`BlockMemo`) — 다른 블록을 고치면 이 블록은 다시 읽지 않는다.
 *
 * 글자가 바뀐 블록은 다시 읽는다. 단 **미룬다**:
 *   · 읽을 글자가 `SYNC_MAX_CHARS` 를 넘으면 — highlight.js 는 촘촘한 JS 100줄에 ~12ms 를 쓴다(8a-3 에서 쟀다 · 1만 줄 770ms). 글자를
 *     칠 때마다 그만큼 멈추지 않게, 지금은 옛 데코레이션을 따라 옮겨(`map`) 그리고 손을 멈춘 뒤(`REFRESH_DELAY_MS`) 다시 읽는다
 *   · 한글 조합 중이면 크기와 상관없이 — 조합하는 글자마다 다시 읽지 않고, 조합 중인 글자 둘레의 `span` 을 바꾸지 않으려고. 조합
 *     트랜잭션에는 PM 이 `composition` 메타를 단다. 뷰는 조합이 끝날 때까지 다시 읽기를 미룬다. ⚠ **증명하지 못한 방어** — PM 이
 *     조합 중인 텍스트 노드를 스스로 지켜서, 헤드리스(CDP 의 IME)에서는 이 미루기를 빼도 조합 중에 코드의 DOM 이 다시 그려지지
 *     않았다(8a-3 반사실 e4 · e5). 실제 IME 에서 조합이 끊기는 장면은 세우지 못했다
 * 옮긴 데코레이션이 루트 교체로 지워졌으면 그 블록은 다시 읽을 때까지 글자로 보인다(짧다 — 지우는 것보다 낫다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 큰 블록 — 보이는 줄만 칠한다(가상화)
 * ──────────────────────────────────────────────────────────────────────
 *
 * `FULL_MAX_CHARS` 를 넘는 블록은 **보이는 줄 ± `WINDOW_MARGIN_LINES`** 만 칠한다. 데코레이션 수와 읽는 글자가 블록 크기와 상관없이
 * 묶인다(1만 줄을 다 칠하면 범위 12만 개 · `span` 12만 개). 창 앞의 `CONTEXT_LINES` 줄을 **함께 읽되 칠하지 않는다** — 창 위에서 시작한
 * 여러 줄 주석 · 문자열을 그 상태로 창을 읽게(그보다 멀리서 시작한 것은 틀릴 수 있다 · 받아들인다). 창 하나가 `WINDOW_MAX_CHARS`
 * 를 넘으면(한 줄이 수십만 자인 압축 코드) 여백을 버리고, 그래도 넘으면 칠하지 않는다(F-01-14 *"임계 초과 시 비활성"*).
 *
 * 보이는 줄은 뷰가 잰다(`visibleLinesOf` — 줄 머리의 화면 좌표를 이분 탐색 · 줄바꿈 켜짐에서도 맞다). 스크롤 · 크기 변화 · 갱신마다
 * 한 프레임에 한 번 재고, 보이는 줄이 칠한 줄 밖으로 나가면 메타 트랜잭션으로 알린다. 갱신마다 재는 것은 스크롤 없이 보이는 줄이 바뀌는
 * 경우(줄바꿈 토글 · scroll anchoring 이 없는 브라우저)를 위한 **증명하지 못한 방어**다 — 붙여넣기는 PM 의 scrollIntoView 가 스크롤
 * 이벤트를 내서 빼도 통과했다(8a-3 반사실 e8). 재기 전(처음 · 검사)에는 처음
 * `DEFAULT_WINDOW_LINES` 줄이 창이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 글자 조각 — 큰 글자 노드 하나가 글자마다 접근성 트리를 다시 읽게 한다 (10k-1 · F-01-22)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 코드 본문은 PM 텍스트 노드 하나라 칠하지 않은 부분은 DOM 글자 노드 하나다 — 1만 줄이면 320KB. 편집 영역 안에서 글자 하나를 치면
 * 브라우저가 접근성 트리를 다시 직렬화하는데, 그 비용이 **가장 큰 글자 노드의 크기에 비례**한다 — 그 노드를 건드리지 않아도(앱 밖 실험 ·
 * 10k-1: 1만 줄 노드 하나 + 끝의 칠한 span 들은 한 글자에 1.3 ~ 1.9초, 그 노드를 50줄 글자 노드로 가르면 45 ~ 80ms · 줄마다 노드로
 * 가르면(1만 개) 다시 0.3 ~ 0.5초 — 노드 수도 비용이다). 접근성 트리는 보조 기술이 붙은 사용자(그리고 헤드리스 브라우저)가 쓴다.
 *
 * 그래서 `PIECE_MAX_CHARS` 를 넘는 블록의 글자를 **조각**으로 가른다 — 조각마다 속성 없는 인라인 데코레이션. PM 은 데코레이션 경계마다
 * 글자 노드를 가르고, 속성이 없으니 `span` 을 만들지 않는다(모양 · CSS 가 바뀌지 않는다). 조각은 **줄 머리에서만** 가른다 — 글자 가운데를
 * 가르면 그 앞에서 치는 동안 뒤의 모든 조각이 한 글자씩 밀려 다시 쓰이지만, 줄 머리는 그 줄 위에서 치는 동안 움직이지 않는다(PM 은 글자가
 * 같은 조각을 쓰지 않는다 — `TextViewDesc.update`). 한 줄이 상한보다 길면 그 줄 하나가 한 조각이다(압축 코드 — 자르지 않고 받아들인다).
 * 문법 · 창과 상관없이 가른다 — plain text 의 1만 줄도 같은 비용이다. 창의 칠과 겹치면 PM 이 그 경계에서 한 번 더 가를 뿐이다.
 *
 * **조각의 머리는 움직이지 않는다**(10k-3) — 글자마다 처음부터 다시 가르면 줄을 넣을 때(Enter) 뒤의 모든 조각이 한 줄씩 밀려 글자가 바뀌고,
 * PM 이 그 글자 노드를 모두 다시 쓴다(조각 190개 · 접근성이 그것을 모두 다시 읽는다). 그래서 지난 머리를 이 트랜잭션으로 옮겨 쓴다
 * (`keepPieceStarts`) — 줄 머리에 남아 있으면 그대로, 줄바꿈이 지워져 줄 머리가 아니면 앞 조각과 합치고, 상한의 **2배**를 넘는 조각만 그 자리에서
 * 다시 가른다(한 줄 넘칠 때마다 가르지 않게). 머리는 플러그인 상태에 둔다(`pieces` — 블록 id → 글자의 첫 위치 · 머리들).
 *
 * ⚠ **칠하는 창 안에서 노드 수가 바뀌는 편집 · 창 이동의 비용은 조각이 못 고친다** — 코드 본문은 PM 글자 노드 하나라 PM 의 끝맞춤(`preMatch` —
 * 노드 동일성)이 조각에 걸리지 않고, 앞맞춤(`findNodeMatch`)은 다음 5개만 본다. 창 안의 노드 수가 늘면 그 뒤의 조각은 모두 **자리로** 짝지어져
 * 글자가 덧쓰인다(10k-3 측정 — 창 이동마다 · 창 안의 Enter 마다 조각 ~190개). 10k-1 전에는 큰 노드 하나를 덧썼다 — 비용은 늘 그 자리였다.
 * 조각을 `display: block` 상자로 두는 것을 시도했다가 뺐다(10k-3) — 앱 밖에서는 레이아웃이 조각 안에 갇혔지만(54 → 2ms), 편집기에서는 이 연쇄가
 * 조각마다 따로 레이아웃되어 스크롤 · Enter 가 더 나빠졌다(HANDOFF §3.3-459). 고치려면 PM 쪽(앞맞춤의 폭)이거나 코드 본문을 줄 노드로 가르는
 * 스키마다(HANDOFF §7).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 문법은 지연 로드 — 들어오면 다시 그린다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 상태의 `apply` 는 동기라 문법을 기다릴 수 없다. 준비되지 않은 문법은 `missing` 에 적고 칠하지 않는다. 뷰가 불러 들어오면 메타
 * 트랜잭션으로 다시 그리게 한다(`code-grammars.ts`). 불러오기에 실패한 문법은 이 세션에 칠하지 않는다(다시 조르지 않는다).
 *
 * 메타 트랜잭션은 문서를 바꾸지 않는다 — 읽기 전용 편집기에서도 보내도 된다(협업 바인딩이 쓸 것이 없다).
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { blockIdOf } from './attr-read.ts'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'

import { codeLanguageOf } from '../block/code.ts'
import { grammarOf, grammarStatus, highlightTokens, loadGrammar, type TokenRange } from './code-grammars.ts'
import { isPlainTextNode } from './schema.ts'

/** 이만큼(읽을 글자)까지는 고칠 때마다 곧바로 다시 읽는다 — 촘촘한 JS 60줄쯤 · ~7ms. 넘으면 손을 멈춘 뒤에. */
export const SYNC_MAX_CHARS = 3_000
/** 이만큼까지의 블록은 통째로 칠한다 — 촘촘한 JS 400줄쯤 · 한 번에 ~35ms. 넘으면 보이는 줄만(창). */
export const FULL_MAX_CHARS = 20_000
/** 창 — 보이는 줄의 위아래로 더 칠하는 줄. 스크롤이 이만큼 가기 전에는 다시 읽지 않는다. */
export const WINDOW_MARGIN_LINES = 80
/** 창 하나가 칠하는 글자의 상한 — 넘으면 여백을 버리고, 그래도 넘으면 칠하지 않는다. */
export const WINDOW_MAX_CHARS = 20_000
/** 창 앞에서 함께 읽는(칠하지 않는) 줄 — 창 위에서 시작한 주석 · 문자열의 상태를 잇는다. */
export const CONTEXT_LINES = 100
/** 문맥으로 읽는 글자의 상한. */
export const CONTEXT_MAX_CHARS = 8_000
/** 뷰가 재기 전의 창 — 처음 이만큼의 줄. */
export const DEFAULT_WINDOW_LINES = 60
/** 미룬 블록을 다시 읽기까지 손을 멈춘 시간. */
export const REFRESH_DELAY_MS = 150
/** 글자 조각 하나에 담는 줄의 상한(머리말 "글자 조각"). */
export const PIECE_LINES = 50
/** 글자 조각 하나의 글자 상한 — 줄이 길면 줄 수보다 먼저 가른다. 블록이 이 안이면 가르지 않는다. 한 줄이 이보다 길면 그 줄이 한 조각이다. */
export const PIECE_MAX_CHARS = 4_000
/** 조각 데코레이션의 spec — 옮긴 옛 집합에서 조각을 가려낸다(조각은 머리를 옮겨 새로 센다). */
const PIECE_SPEC = { piece: true } as const
/** 조각은 속성이 없다 — 글자 노드만 가르고 `span` 을 만들지 않는다(머리말 "글자 조각" — 블록 상자는 시도했다가 뺐다). */
const PIECE_ATTRS = {} as const

/** 줄 번호 둘 — 처음과 끝(둘 다 포함). */
export type Lines = readonly [number, number]

export type HighlightPlan = {
  /** 이것이 같고 글자가 같으면 지난 토큰을 쓴다. */
  readonly key: string
  /** 읽기 시작하는 오프셋(창 앞의 문맥). */
  readonly scanFrom: number
  /** 칠하는 범위 `[from, to)`. */
  readonly from: number
  readonly to: number
  /** 창이면 칠하는(칠하려던) 줄 — 뷰가 보이는 줄과 견준다. 통째면 null. */
  readonly lines: Lines | null
  /** 창 하나가 상한을 넘어 칠하지 않는다. */
  readonly skip: boolean
  /** 읽을 글자 수 — 곧바로 읽을지 미룰지를 가른다. */
  readonly cost: number
}

/** 지난 글자의 줄 머리 — 큰 블록은 글자를 칠 때마다 계획을 세우므로 같은 글자면 다시 세지 않는다. */
let lastLineStarts: { readonly text: string; readonly starts: readonly number[] } | null = null

/** 줄 머리의 오프셋들 — 첫 줄은 0, 나머지는 `\n` 다음. */
export function lineStartsOf(text: string): readonly number[] {
  if (lastLineStarts !== null && lastLineStarts.text === text) return lastLineStarts.starts
  const starts = [0]
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) starts.push(at + 1)
  lastLineStarts = { text, starts }
  return starts
}

/**
 * 글자 조각의 머리 오프셋들 — 첫 조각은 0 에서 시작한다. 줄 머리에서만 가르고, 조각이 `PIECE_LINES` 줄에 닿거나 다음 줄을 더하면
 * `PIECE_MAX_CHARS` 를 넘을 때 가른다(머리말 "글자 조각"). 상한 안의 글자는 `[0]` 하나 — 가르지 않는다.
 */
export function pieceStartsOf(text: string): readonly number[] {
  return text.length <= PIECE_MAX_CHARS ? [0] : cutAtLines(text)
}

/** 처음부터 줄 머리에서 가른다 — 조각이 `PIECE_LINES` 줄에 닿거나 다음 줄을 더하면 `PIECE_MAX_CHARS` 를 넘을 때. */
function cutAtLines(text: string): number[] {
  const starts = lineStartsOf(text)
  const pieces = [0]
  // 지금 조각의 첫 줄. 줄 q 를 더하기 전에 — 조각이 줄 수에 닿았거나 q 의 끝까지 담으면 글자 상한을 넘으면 q 앞에서 가른다.
  let first = 0
  for (let q = 1; q < starts.length; q += 1) {
    const endOfQ = q + 1 < starts.length ? starts[q + 1] : text.length
    if (q - first >= PIECE_LINES || endOfQ - starts[first] > PIECE_MAX_CHARS) {
      pieces.push(starts[q])
      first = q
    }
  }
  return pieces
}

/** 조각의 줄 수 — 조각은 줄 머리에서 끝나므로 끝의 `\n` 뒤는 줄이 아니다. */
function lineCountOf(piece: string): number {
  let n = piece.endsWith('\n') ? 0 : 1
  for (let at = piece.indexOf('\n'); at !== -1; at = piece.indexOf('\n', at + 1)) n += 1
  return n
}

/**
 * 지난 조각 머리(이 트랜잭션으로 옮긴 글자 오프셋)를 지금 글자에 맞춰 지킨다 — 줄 머리에 남아 있으면 그대로, 아니면 버린다(앞 조각과 합쳐진다).
 * 상한의 2배를 넘는 조각만 그 자리에서 다시 가른다(머리말 "조각의 머리는 움직이지 않는다"). 상한 안의 글자는 `[0]`.
 */
export function keepPieceStarts(text: string, mapped: readonly number[]): readonly number[] {
  if (text.length <= PIECE_MAX_CHARS) return [0]
  const kept = [0]
  for (const s of [...mapped].sort((a, b) => a - b)) {
    if (s <= kept[kept.length - 1] || s >= text.length || text[s - 1] !== '\n') continue
    kept.push(s)
  }
  const out: number[] = []
  for (let i = 0; i < kept.length; i += 1) {
    const from = kept[i]
    const to = i + 1 < kept.length ? kept[i + 1] : text.length
    out.push(from)
    const piece = text.slice(from, to)
    if (piece.length > 2 * PIECE_MAX_CHARS || lineCountOf(piece) > 2 * PIECE_LINES) {
      for (const s of cutAtLines(piece).slice(1)) out.push(from + s)
    }
  }
  return out
}

/** 오프셋 `offset` 이상에서 시작하는 첫 줄. */
function firstLineAtOrAfter(starts: readonly number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (starts[mid] < offset) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * 한 블록을 어떻게 칠할지 — 작으면 통째로, 크면 보이는 줄(`seen` · 없으면 처음 `DEFAULT_WINDOW_LINES` 줄) ± 여백의 창과 그 앞의 문맥
 * (머리말 "큰 블록").
 */
export function planHighlight(text: string, grammar: string, seen?: Lines): HighlightPlan {
  if (text.length <= FULL_MAX_CHARS) {
    return { key: `${grammar}|all`, scanFrom: 0, from: 0, to: text.length, lines: null, skip: false, cost: text.length }
  }
  const starts = lineStartsOf(text)
  const last = starts.length - 1
  const clamp = (line: number): number => Math.min(Math.max(line, 0), last)
  const startOf = (line: number): number => starts[line]
  // 줄 끝의 줄바꿈까지 — 다음 줄 머리(마지막 줄은 글자 끝).
  const endOf = (line: number): number => (line === last ? text.length : starts[line + 1])
  const a = clamp(seen?.[0] ?? 0)
  const b = clamp(Math.max(a, seen?.[1] ?? DEFAULT_WINDOW_LINES - 1))
  let first = clamp(a - WINDOW_MARGIN_LINES)
  let end = clamp(b + WINDOW_MARGIN_LINES)
  if (endOf(end) - startOf(first) > WINDOW_MAX_CHARS) {
    first = a
    end = b
  }
  const skip = endOf(end) - startOf(first) > WINDOW_MAX_CHARS
  let context = clamp(first - CONTEXT_LINES)
  if (startOf(first) - startOf(context) > CONTEXT_MAX_CHARS) context = firstLineAtOrAfter(starts, startOf(first) - CONTEXT_MAX_CHARS)
  const scanFrom = startOf(context)
  return {
    key: `${grammar}|${context}|${first}|${end}${skip ? '|skip' : ''}`,
    scanFrom,
    from: startOf(first),
    to: endOf(end),
    lines: [first, end],
    skip,
    cost: skip ? 0 : endOf(end) - scanFrom,
  }
}

// ── 플러그인 상태 ─────────────────────────────────────────────────────

/** 블록 하나의 지난 토큰 — 그 글자 · 그 계획으로 읽었다. */
type BlockMemo = { readonly text: string; readonly key: string; readonly ranges: readonly TokenRange[] }

/** 창으로 칠하는 블록 — 뷰가 보이는 줄을 잴 때 쓴다. */
export type WindowedBlock = {
  readonly blockId: string
  /** 코드 글자의 첫 위치. */
  readonly contentStart: number
  readonly text: string
  /** 칠한(칠하려던) 줄. */
  readonly lines: Lines
}

/** 블록 하나의 글자 조각 머리 — 글자의 첫 위치(절대)와 그 기준의 오프셋들. 다음 트랜잭션이 옮겨 쓴다. */
export type PieceAnchor = { readonly contentStart: number; readonly starts: readonly number[] }

export type CodeHighlightState = {
  readonly set: DecorationSet
  readonly memos: ReadonlyMap<string, BlockMemo>
  /** 블록마다의 조각 머리(머리말 "조각의 머리는 움직이지 않는다"). */
  readonly pieces: ReadonlyMap<string, PieceAnchor>
  /** 뷰가 잰 보이는 줄(블록 id 마다). */
  readonly windows: ReadonlyMap<string, Lines>
  /** 다시 읽기를 미룬 블록 — 지금은 옮긴 데코레이션으로 그린다. */
  readonly stale: ReadonlySet<string>
  /** 불러와야 할 문법. */
  readonly missing: ReadonlySet<string>
  readonly windowed: readonly WindowedBlock[]
}

type HighlightMeta = {
  /** 뷰가 잰 보이는 줄. */
  readonly windows?: readonly (readonly [string, Lines])[]
  /** 미룬 블록을 지금 다시 읽는다. */
  readonly refresh?: true
  /** 문법이 들어왔다(또는 실패했다) — 다시 짓는다. */
  readonly loaded?: string
}

export const codeHighlightKey = new PluginKey<CodeHighlightState>('codeHighlight')

const EMPTY: CodeHighlightState = {
  set: DecorationSet.empty,
  memos: new Map(),
  pieces: new Map(),
  windows: new Map(),
  stale: new Set(),
  missing: new Set(),
  windowed: [],
}

/** 지금 상태 — 검사 · 뷰가 본다. */
export function codeHighlightState(state: EditorState): CodeHighlightState {
  return codeHighlightKey.getState(state) ?? EMPTY
}

/** 코드 블록마다 — 내용 노드 · 글자의 첫 위치 · 컨테이너의 블록 id. 인라인 안으로는 들어가지 않는다(트랜잭션마다 도는 자리다). */
function forEachCodeBlock(doc: PmNode, visit: (node: PmNode, contentStart: number, blockId: string) => void): void {
  doc.descendants((node, pos) => {
    const name = node.type.name
    if (name === 'blockGroup') return true
    if (name !== 'blockContainer') return false
    const content = node.firstChild
    // 컨테이너 앞이 `pos` → 내용 노드 앞이 `pos + 1` → 글자의 시작이 `pos + 2`. 평문 노드는 레지스트리의 칸으로 묻는다(타입 이름이 아니라).
    if (content !== null && isPlainTextNode(content)) visit(content, pos + 2, blockIdOf(node))
    return true
  })
}

type BuildInput = {
  readonly prev: CodeHighlightState
  readonly windows: ReadonlyMap<string, Lines>
  /** 문서가 바뀌었으면 그 매핑 — 미룬 블록의 옛 데코레이션을 옮긴다. */
  readonly mapping: Transaction['mapping'] | null
  readonly refresh: boolean
  readonly composing: boolean
}

function build(doc: PmNode, input: BuildInput): CodeHighlightState {
  const decorations: Decoration[] = []
  const memos = new Map<string, BlockMemo>()
  const pieceAnchors = new Map<string, PieceAnchor>()
  const windows = new Map<string, Lines>()
  const stale = new Set<string>()
  const missing = new Set<string>()
  const windowed: WindowedBlock[] = []
  let mapped: DecorationSet | null = null
  const mappedSet = (): DecorationSet => (mapped ??= input.mapping === null ? input.prev.set : input.prev.set.map(input.mapping, doc))

  forEachCodeBlock(doc, (node, contentStart, blockId) => {
    const text = node.textContent
    // props 는 Y attr 이라 무엇이든 될 수 있다(8a-2) — `codeLanguageOf` 는 `?.language` 만 읽고 문자열이 아니면 null 이다.
    const grammar = grammarOf(codeLanguageOf(node.attrs.props as Readonly<Record<string, unknown>> | undefined))
    const status = grammar === null ? null : grammarStatus(grammar)
    if (grammar !== null && status !== 'ready' && status !== 'failed') missing.add(grammar)
    const ready = grammar !== null && status === 'ready'
    const seen = input.windows.get(blockId)
    if (ready && seen !== undefined) windows.set(blockId, seen)
    const plan = ready ? planHighlight(text, grammar, seen) : null

    // ── 칠한다 — 지금 읽거나(통째 · 창), 미뤄서 옛것을 옮긴다 ──
    let painted: readonly Decoration[] = []
    if (plan !== null && grammar !== null) {
      if (plan.lines !== null) windowed.push({ blockId, contentStart, text, lines: plan.lines })
      const old = input.prev.memos.get(blockId)
      if (old !== undefined && old.key === plan.key && old.text !== text && !input.refresh && (input.composing || plan.cost > SYNC_MAX_CHARS)) {
        // 미룬다 — 옛 데코레이션을 옮겨 그리고 뷰가 손을 멈춘 뒤 다시 읽게 한다(머리말). 조각은 아래에서 새로 센다 — 옮긴 것은 뺀다.
        painted = mappedSet().find(contentStart, contentStart + node.content.size, (spec) => spec !== PIECE_SPEC)
        memos.set(blockId, old)
        stale.add(blockId)
      } else {
        const memo: BlockMemo =
          old !== undefined && old.key === plan.key && old.text === text
            ? old
            : { text, key: plan.key, ranges: plan.skip ? [] : highlightTokens(grammar, text, plan) }
        memos.set(blockId, memo)
        painted = memo.ranges.map((range) => Decoration.inline(contentStart + range.from, contentStart + range.to, { class: range.className }))
      }
    }
    decorations.push(...painted)

    // ── 글자 조각 — 지난 머리를 이 트랜잭션으로 옮겨 지킨다(처음 보는 블록만 처음부터 가른다). 끝의 빈 조각(끝의 줄바꿈)은 뺀다 ──
    const prevAnchor = input.prev.pieces.get(blockId)
    const pieces =
      prevAnchor === undefined
        ? pieceStartsOf(text)
        : keepPieceStarts(
            text,
            input.mapping === null ? prevAnchor.starts : prevAnchor.starts.map((s) => input.mapping!.map(prevAnchor.contentStart + s) - contentStart),
          )
    pieceAnchors.set(blockId, { contentStart, starts: pieces })
    if (pieces.length > 1) {
      for (let i = 0; i < pieces.length; i += 1) {
        const from = pieces[i]
        const to = i + 1 < pieces.length ? pieces[i + 1] : text.length
        if (to <= from) continue
        decorations.push(Decoration.inline(contentStart + from, contentStart + to, PIECE_ATTRS, PIECE_SPEC))
      }
    }
  })

  return { set: DecorationSet.create(doc, decorations), memos, pieces: pieceAnchors, windows, stale, missing, windowed }
}

// ── 뷰 — 문법 불러오기 · 미룬 블록 · 보이는 줄 ─────────────────────────

/** `y` 보다 위(같음 포함)에서 시작하는 마지막 줄 — 없으면 0. 줄 머리의 화면 위치는 줄 번호를 따라 늘어난다. */
function lastLineStartingAtOrAbove(top: (line: number) => number, last: number, y: number): number {
  let lo = 0
  let hi = last
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (top(mid) <= y) lo = mid
    else hi = mid - 1
  }
  return lo
}

/**
 * 창으로 칠하는 블록의 보이는 줄 — 화면(창의 높이) 안에 든 줄의 처음과 끝. 화면 밖이면 null. 줄 머리의 좌표를 이분 탐색한다 —
 * 줄바꿈이 켜져 한 줄이 여러 줄로 보여도 맞다.
 */
export function visibleLinesOf(view: EditorView, block: WindowedBlock): Lines | null {
  const starts = lineStartsOf(block.text)
  const last = starts.length - 1
  const top = (line: number): number => view.coordsAtPos(block.contentStart + starts[line]).top
  const height = window.innerHeight
  try {
    if (top(0) >= height) return null
    if (view.coordsAtPos(block.contentStart + block.text.length).bottom <= 0) return null
    return [lastLineStartingAtOrAbove(top, last, 0), lastLineStartingAtOrAbove(top, last, height - 1)]
  } catch {
    // 문서가 그 사이에 바뀌어 위치가 낡았다 — 다음 갱신이 다시 잰다.
    return null
  }
}

function highlightView(view: EditorView): { update: (view: EditorView, prev: EditorState) => void; destroy: () => void } {
  let destroyed = false
  let frame: number | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  const requested = new Set<string>()
  // 화면이 없는 뷰(검사의 `headless` — `testing/collab-peers.ts`)도 플러그인 뷰를 만든다. 보이는 줄 재기만 건너뛰고, 문법 불러오기 ·
  // 미룬 다시 읽기는 그대로 한다.
  const screen = typeof window === 'undefined' ? null : window

  const send = (meta: HighlightMeta): void => {
    if (destroyed) return
    view.dispatch(view.state.tr.setMeta(codeHighlightKey, meta))
  }

  const measure = (): void => {
    frame = null
    if (destroyed) return
    const changes: [string, Lines][] = []
    for (const block of codeHighlightState(view.state).windowed) {
      const seen = visibleLinesOf(view, block)
      if (seen !== null && (seen[0] < block.lines[0] || seen[1] > block.lines[1])) changes.push([block.blockId, seen])
    }
    if (changes.length > 0) send({ windows: changes })
  }
  const schedule = (): void => {
    if (screen === null || frame !== null || destroyed || codeHighlightState(view.state).windowed.length === 0) return
    frame = screen.requestAnimationFrame(measure)
  }

  const refreshLater = (): void => {
    if (timer !== null) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      if (destroyed) return
      // 조합 중이면 끝날 때까지 미룬다 — 조합 중인 글자 둘레를 다시 그리지 않게(머리말 · 증명하지 못한 방어).
      if (view.composing) refreshLater()
      else send({ refresh: true })
    }, REFRESH_DELAY_MS)
  }

  const sync = (prev: EditorState | null): void => {
    const state = codeHighlightState(view.state)
    for (const grammar of state.missing) {
      if (requested.has(grammar)) continue
      requested.add(grammar)
      // 실패해도 다시 짓는다 — 실패한 문법은 `missing` 에서 빠져 다시 조르지 않는다.
      const done = (): void => send({ loaded: grammar })
      loadGrammar(grammar).then(done, done)
    }
    // 미룬 블록 — 문서가 바뀔 때마다 기다림을 새로 시작한다(손을 멈춘 뒤). 선택만 바뀌면 그대로 둔다.
    if (state.stale.size > 0 && (timer === null || (prev !== null && prev.doc !== view.state.doc))) refreshLater()
    schedule()
  }

  screen?.addEventListener('scroll', schedule, { capture: true, passive: true })
  screen?.addEventListener('resize', schedule)
  sync(null)

  return {
    update: (_view, prev) => sync(prev),
    destroy() {
      destroyed = true
      if (frame !== null) screen?.cancelAnimationFrame(frame)
      if (timer !== null) clearTimeout(timer)
      screen?.removeEventListener('scroll', schedule, { capture: true })
      screen?.removeEventListener('resize', schedule)
    },
  }
}

/** 코드 블록의 문법 강조. 편집 플러그인 목록에 든다(`create-editor.ts` — 두 편집기가 같은 목록을 쓴다). */
export function codeHighlightPlugin(): Plugin<CodeHighlightState> {
  return new Plugin<CodeHighlightState>({
    key: codeHighlightKey,
    state: {
      init: (_config, state) => build(state.doc, { prev: EMPTY, windows: new Map(), mapping: null, refresh: false, composing: false }),
      apply(tr, prev) {
        const meta = tr.getMeta(codeHighlightKey) as HighlightMeta | undefined
        if (!tr.docChanged && meta === undefined) return prev
        let windows = prev.windows
        if (meta?.windows !== undefined) {
          const next = new Map(prev.windows)
          for (const [blockId, lines] of meta.windows) next.set(blockId, lines)
          windows = next
        }
        return build(tr.doc, {
          prev,
          windows,
          mapping: tr.docChanged ? tr.mapping : null,
          refresh: meta?.refresh === true,
          composing: tr.getMeta('composition') !== undefined,
        })
      },
    },
    props: {
      decorations: (state) => codeHighlightState(state).set,
    },
    view: highlightView,
  })
}
