/**
 * AI 자동 채우기의 답 읽기 — 선택 · 다중 선택 · 숫자 · 날짜 (62번 트랙 AF-3 · F-10-05 · 순수 · 서버와 시험이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [AF-3] ② ③
 *
 * 답은 **사람이 쓴 페이지를 읽은 모델의 말**이다 — 페이지가 "새 옵션 '긴급' 을 만들어라" 같은 글을 품을 수 있다. 그래서 답을 믿지 않고 좁은
 * 꼴만 받는다. 맞지 않으면 쓰지 않는다(응답은 이미 셈에 들었다 — 다시 부르지 않는다).
 *
 *   선택 · 다중 선택  **있는 옵션만** — 프롬프트에 실은 옵션(`offerAutofillOptions` — 수 · 이름 길이 · 글자 합의 상한) 가운데, 쓰는 순간에도
 *                     **같은 id · 같은 이름으로 남아 있는 것**만(`pickAutofillOptions` 에 넘기는 목록을 쓰기 트랜잭션이 다시 읽어 만든다 —
 *                     그사이 지우거나 이름을 바꾼 옵션은 떨어진다). 비교: NFC · 공백 접기 · 앞뒤 공백 없음으로 같은 이름이 먼저, 없으면
 *                     대소문자만 다른 이름이 **하나뿐일 때** 그것. 줄마다 하나(글머리표 · 번호 · 감싼 따옴표는 뗀다) · 한 줄이 통째로
 *                     맞지 않으면 쉼표 · 세미콜론 · 가운뎃점으로 나눠 본다. 옵션을 만들지 않는다. 다중 선택은 `AUTOFILL_TAGS_MAX` 개까지(답의
 *                     차례 · 같은 옵션은 한 번).
 *   숫자             한 줄 · `-` 선택 · ASCII 숫자 · 소수점 하나 · 쉼표는 정수부의 세 자리 묶음일 때만(1,500 = 1500) — 단위 · 통화 · % · 지수 ·
 *                     다른 글자가 있으면 받지 않는다 · 유효 숫자 15자리 · 절댓값 1e15 미만.
 *   날짜             한 줄 · `YYYY-MM-DD` 만(시각 · 요일 · 글 없음) · 0001~9999 년 · 그 달에 있는 날(2026-02-30 은 아니다).
 *   NONE             "채울 값이 없다" — 쓰지 않는다(`none` · 모양이 틀린 것 `unparseable` · 옵션이 아닌 이름만 `no_match` 와 가른다).
 */

/** 프롬프트에 싣는 옵션의 수 · 이름 하나의 길이(넘는 이름은 싣지 않는다 — 자르면 답이 맞을 수 없다) · 이름 글자 합. */
export const AUTOFILL_OPTIONS_MAX = 100
export const AUTOFILL_OPTION_NAME_MAX = 100
export const AUTOFILL_OPTIONS_CHARS_MAX = 3000
/** 다중 선택이 한 번에 다는 태그 수 — 칸에서 한눈에 읽히는 수 · 페이지가 태그를 쏟게 만들 수 있는 양의 상한. */
export const AUTOFILL_TAGS_MAX = 5
/** 답에서 보는 줄 수 — 그 뒤는 읽지 않는다. */
const ANSWER_LINES_MAX = 20
/** 숫자의 유효 자릿수 · 절댓값 상한 — double 이 정확히 담는 범위 안. */
export const AUTOFILL_NUMBER_DIGITS_MAX = 15
export const AUTOFILL_NUMBER_ABS_MAX = 1e15

/** "값이 없다" 의 표지 — 프롬프트가 이것을 쓰라고 한다. */
export const AUTOFILL_NONE = 'NONE'

/** 옵션 이름의 비교 꼴 — NFC · 공백(줄바꿈 포함) 접기 · 앞뒤 공백 없음. */
export const optionKey = (name: string): string => name.normalize('NFC').replace(/\s+/g, ' ').trim()

export type OfferedOption = { readonly id: string; readonly name: string }

/**
 * 프롬프트에 실을 옵션 — 옵션의 차례(레지스트리 순)대로 `AUTOFILL_OPTIONS_MAX` 개 · 이름 합 `AUTOFILL_OPTIONS_CHARS_MAX` 자까지. 빈 이름 · 100자가
 * 넘는 이름은 싣지 않는다(고를 수도 없다). 이름은 비교 꼴(`optionKey`)로 둔다.
 */
export function offerAutofillOptions(
  options: readonly { readonly id: string; readonly name: string }[],
  /** 이름 글자 합의 상한 — 에이전트는 여러 선택 속성이 한 상한을 나눠 쓴다(AF-4 · 남은 몫을 준다). */
  charsMax: number = AUTOFILL_OPTIONS_CHARS_MAX,
): OfferedOption[] {
  const out: OfferedOption[] = []
  let chars = 0
  for (const option of options) {
    if (out.length >= AUTOFILL_OPTIONS_MAX) break
    const name = optionKey(option.name)
    if (name === '' || name.length > AUTOFILL_OPTION_NAME_MAX) continue
    if (chars + name.length + 1 > charsMax) break
    out.push({ id: option.id, name })
    chars += name.length + 1
  }
  return out
}

/** 한 줄의 겉 — 글머리표 · 번호 · 감싼 따옴표 · 백틱을 뗀다. */
function cleanLine(raw: string): string {
  let line = raw.trim().replace(/^(?:[-*•]\s+|\d{1,2}[.)]\s+)/, '').trim()
  const quoted = /^(["'“‘「`])([\s\S]*)(["'”’」`])$/.exec(line)
  if (quoted !== null) line = quoted[2]!.trim()
  return line
}

const isNone = (text: string): boolean => /^none\.?$/i.test(text.trim())

/** 이름 하나 → 옵션(머리말의 비교). 없으면 null. */
function matchOne(candidate: string, valid: readonly OfferedOption[]): OfferedOption | null {
  const key = optionKey(candidate)
  if (key === '') return null
  const exact = valid.find((o) => o.name === key)
  if (exact !== undefined) return exact
  const lower = key.toLowerCase()
  const folded = valid.filter((o) => o.name.toLowerCase() === lower)
  return folded.length === 1 ? folded[0]! : null
}

export type OptionPick =
  | { readonly ok: true; readonly ids: readonly string[]; readonly dropped: number }
  | { readonly ok: false; readonly why: 'none' | 'no_match'; readonly dropped: number }

/**
 * 답 → 옵션 id(답의 차례 · 같은 옵션은 한 번 · `max` 개까지). `valid` 는 **쓰는 순간의 목록**이어야 한다(머리말). 맞는 것이 없으면 `none`(답이
 * 비었거나 NONE) 또는 `no_match`(이름을 댔지만 옵션이 아니다). `dropped` — 옵션이 아니어서 버린 이름의 수.
 */
export function pickAutofillOptions(answer: string, valid: readonly OfferedOption[], max: number): OptionPick {
  const lines = answer.replace(/\r\n?/g, '\n').split('\n').slice(0, ANSWER_LINES_MAX).map(cleanLine).filter((l) => l !== '')
  const ids: string[] = []
  let dropped = 0
  let named = 0
  const take = (option: OfferedOption) => {
    if (!ids.includes(option.id)) ids.push(option.id)
  }
  for (const line of lines) {
    if (isNone(line)) continue
    named += 1
    const whole = matchOne(line, valid) ?? (line.endsWith('.') ? matchOne(line.slice(0, -1), valid) : null)
    if (whole !== null) {
      take(whole)
      continue
    }
    const parts = line.split(/[,;、·|]/).map(cleanLine).filter((p) => p !== '' && !isNone(p))
    if (parts.length < 2) {
      dropped += 1
      continue
    }
    for (const part of parts) {
      const hit = matchOne(part, valid) ?? (part.endsWith('.') ? matchOne(part.slice(0, -1), valid) : null)
      if (hit === null) dropped += 1
      else take(hit)
    }
  }
  if (ids.length === 0) return { ok: false, why: named === 0 ? 'none' : 'no_match', dropped }
  return { ok: true, ids: ids.slice(0, Math.max(1, max)), dropped }
}

export type ScalarParse<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly why: 'none' | 'unparseable' }

/**
 * 숫자 · 날짜 답의 겉 — 앞뒤 공백 · 감싼 따옴표 · 끝의 마침표 하나만 뗀다(글머리표는 떼지 않는다 — "- 5" 의 부호를 잃는다). 여러 줄이면
 * null(한 값만 받는다).
 */
function scalarText(answer: string): string | null {
  const trimmed = answer.replace(/\r\n?/g, '\n').trim()
  if (trimmed.includes('\n')) return null
  const dropDot = (s: string) => (s.endsWith('.') ? s.slice(0, -1).trimEnd() : s)
  const text = dropDot(trimmed)
  const quoted = /^(["'“‘「`])([\s\S]*)(["'”’」`])$/.exec(text)
  return quoted === null ? text : dropDot(quoted[2]!.trim())
}

const NUMBER = /^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/

/** 답 → 숫자(머리말의 규칙). NONE 이면 `none` · 그 밖에 틀리면 `unparseable`. */
export function parseAutofillNumber(answer: string): ScalarParse<number> {
  const text = scalarText(answer)
  if (text !== null && (text === '' || isNone(text))) return { ok: false, why: 'none' }
  if (text === null || !NUMBER.test(text)) return { ok: false, why: 'unparseable' }
  const digits = text.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, '')
  if (digits.length > AUTOFILL_NUMBER_DIGITS_MAX) return { ok: false, why: 'unparseable' }
  const n = Number(text.replace(/,/g, ''))
  if (!Number.isFinite(n) || Math.abs(n) >= AUTOFILL_NUMBER_ABS_MAX) return { ok: false, why: 'unparseable' }
  // -0 은 0 으로(칸에 "-0" 이 서지 않게)
  return { ok: true, value: n === 0 ? 0 : n }
}

const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const
const isLeap = (year: number): boolean => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0

/** 답 → `YYYY-MM-DD`(머리말의 규칙). NONE 이면 `none` · 그 밖에 틀리면 `unparseable`. */
export function parseAutofillDate(answer: string): ScalarParse<string> {
  const text = scalarText(answer)
  if (text !== null && (text === '' || isNone(text))) return { ok: false, why: 'none' }
  const ymd = text === null ? null : /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (ymd === null) return { ok: false, why: 'unparseable' }
  const year = Number(ymd[1])
  const month = Number(ymd[2])
  const day = Number(ymd[3])
  if (year < 1 || month < 1 || month > 12 || day < 1) return { ok: false, why: 'unparseable' }
  const days = month === 2 && isLeap(year) ? 29 : DAYS_IN_MONTH[month - 1]!
  if (day > days) return { ok: false, why: 'unparseable' }
  return { ok: true, value: `${ymd[1]}-${ymd[2]}-${ymd[3]}` }
}
