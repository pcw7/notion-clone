/**
 * 붙여넣은 글 → 칸의 값 — CB-1 (F-03-16 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 CB-1] ④
 *
 * 규칙을 새로 만들지 않는다 — 글에서 읽는 것은 타입 바꾸기(`textToCell`) · 날짜(`dateFromText` — CSV 와 함께) · 칸 편집기(`parseDraft`)의 것이다. 여기가 더하는
 * 것은 둘뿐이다: 통화 기호 · `%` 가 붙은 수, 그리고 이름 → id(옵션 · 사람)는 부르는 쪽이 준 찾기로.
 *
 * 서버가 부른다(`cell-paste.ts`) — 클라이언트가 읽은 값을 믿지 않는다.
 */

import { MAX_RUN_CONTENT, splitText, textRun } from '../contracts/rich-text.ts'
import { parseDraft } from './cell-format.ts'
import { ABSOLUTE_DATES, dateFromText, type DateTextContext } from './date-from-text.ts'
import { pastedNumber } from './number-format.ts'
import { emptyValue, validateCellValue, type CellValue, type MvpPropertyType } from './property-types.ts'
import { textToCell } from './type-conversion.ts'

export type PasteRead =
  | { readonly kind: 'value'; readonly value: CellValue }
  /** 빈 글 — 비우기. */
  | { readonly kind: 'clear' }
  /** 그 타입으로 읽지 못했다 — 있던 칸은 두고 새 행의 칸은 비운다. */
  | { readonly kind: 'unreadable' }

export type PasteLookup = {
  /** 이 속성의 옵션 이름 → id(대소문자를 가리지 않는다). 없으면 null. */
  readonly optionId: (name: string) => string | null
  /** 이름 또는 이메일 → 사람 id. 하나로 정해지지 않으면 null. */
  readonly personId: (name: string) => string | null
}

const UNREADABLE: PasteRead = { kind: 'unreadable' }

const value = (v: CellValue): PasteRead => (validateCellValue(v.type, v).length === 0 ? { kind: 'value', value: v } : UNREADABLE)

/** 우리 복사(`cell-clipboard.ts` `guardText`)와 CSV 내보내기가 수식 막기로 붙인 `'` 를 뗀다. */
const unguard = (text: string): string => (/^'[=+\-@\t\r]/.test(text) ? text.slice(1) : text)

/** 칸 편집기(`parseDraft`)와 함께 쓴다(NF-1 — `number-format.ts`). */
export { pastedNumber }

/** 여러 값의 글 — 통째로 하나의 이름이면 그것, 아니면 쉼표로 나눈다(우리 복사 · CSV 가 `, ` 로 잇는다). */
function names(text: string, known: (name: string) => unknown): string[] {
  const whole = text.trim()
  if (whole === '') return []
  if (known(whole) !== null) return [whole]
  return [...new Set(whole.split(',').map((part) => part.trim()).filter((part) => part !== ''))]
}

/**
 * 이 글이 필요로 하는데 아직 없는 옵션 이름 — 선택 · 다중 선택만(상태는 새로 만들지 않는다). 부르는 쪽이 만들 수 있으면 만들고 다시 읽는다.
 */
export function missingOptionNames(text: string, type: string, optionId: (name: string) => string | null): string[] {
  const clean = unguard(text).replace(/\s+/g, ' ').trim()
  if (clean === '') return []
  if (type === 'select') return optionId(clean) === null ? [clean] : []
  if (type === 'multi_select') return names(clean, optionId).filter((name) => optionId(name) === null)
  return []
}

/** `splitLongText` — 2,000자를 넘는 글 칸을 조각으로 나눠 담는다(CSV 합치기 · CV-2 — 새 데이터베이스 가져오기처럼). 붙여넣기는 주지 않는다. */
/** `date` 는 날짜 칸을 읽는 문맥(DE-2) — 붙여넣기는 그 사람의 시간대 · 오늘과 말까지, CSV 는 시간대만. 안 주면 해가 적힌 날짜 · UTC. */
export function readPastedText(
  raw: string,
  type: MvpPropertyType,
  lookup: PasteLookup,
  options: { readonly splitLongText?: boolean; readonly date?: DateTextContext } = {},
): PasteRead {
  const text = unguard(raw)
  if (text.trim() === '') return { kind: 'clear' }
  const one = text.replace(/\s+/g, ' ').trim()
  switch (type) {
    case 'title':
    case 'rich_text': {
      // 제목에는 줄바꿈이 없다(`parseDraft` 와 같은 규칙) · 글은 칸 안의 줄바꿈을 지킨다
      const body = type === 'title' ? text.replace(/\r?\n/g, ' ') : text.replace(/\r\n?/g, '\n')
      if (type === 'rich_text' && options.splitLongText === true && body.length > MAX_RUN_CONTENT) {
        return value({ type, rich_text: splitText(body).map((part) => textRun(part)) })
      }
      if (body.length > MAX_RUN_CONTENT) return UNREADABLE
      return value(type === 'title' ? { type, title: [textRun(body)] } : { type, rich_text: [textRun(body)] })
    }
    case 'number': {
      const n = pastedNumber(one)
      return n === null ? UNREADABLE : value({ type: 'number', number: n })
    }
    case 'checkbox': {
      const converted = textToCell(one, 'checkbox', () => '')
      if (converted.lost) return UNREADABLE
      return value(converted.value ?? emptyValue('checkbox'))
    }
    case 'date': {
      const date = dateFromText(one, options.date ?? ABSOLUTE_DATES)
      return date === null ? UNREADABLE : value({ type: 'date', date })
    }
    case 'select':
    case 'status': {
      const id = lookup.optionId(one)
      if (id === null) return UNREADABLE
      return value(type === 'select' ? { type, select: { id } } : { type, status: { id } })
    }
    case 'multi_select': {
      const ids = names(one, lookup.optionId).map(lookup.optionId)
      if (ids.some((id) => id === null)) return UNREADABLE
      return value({ type, multi_select: [...new Set(ids as string[])].map((id) => ({ id })) })
    }
    case 'people': {
      const ids = names(one, lookup.personId).map(lookup.personId)
      if (ids.some((id) => id === null)) return UNREADABLE
      return value({ type, people: [...new Set(ids as string[])].map((id) => ({ id })) })
    }
    case 'url':
    case 'email':
    case 'phone_number': {
      const parsed = parseDraft(type, text, emptyValue(type))
      return parsed.ok ? { kind: 'value', value: parsed.value } : UNREADABLE
    }
    // 파일은 우리 형식으로만 · 장소는 글에서 만들지 않는다(타입 바꾸기와 같다 — `textToCell`)
    case 'files':
    case 'place':
      return UNREADABLE
  }
}
