/**
 * CSV 열의 유형 알아보기 · 머리 이름 — CV-1 (F-09-12 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 CV-1] ④ ⑤
 *
 * **보수적으로** — 비지 않은 값이 **모두** 맞을 때만 그 유형이다. 하나라도 어긋나면 글이다(값이 사라지지 않는다). 비지 않은 값이 없으면 글.
 * 선택 · 다중 선택 · 사람 · relation 은 알아보지 않는다.
 */

import { parseDateText } from '../database/type-conversion.ts'
import { CONTACT_MAX_LENGTH, validateCellValue, type DateValue } from '../database/property-types.ts'

export type CsvColumnType = 'number' | 'checkbox' | 'date' | 'url' | 'email' | 'rich_text'

/** 앞자리 0(`007` — 우편번호 · 전화번호) · 앞의 `+` · 천 단위가 아닌 쉼표는 수가 아니다. 지수는 부호가 있는 것만(`String()` 이 쓰는 모양). */
const NUMBER = /^-?(?:0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?(?:e[+-]\d+)?$/

/** 수로 읽는다 — 읽으면 자릿수가 달라지는 것(긴 카드 · 주문 번호)은 수가 아니다. */
export function csvNumber(text: string): number | null {
  if (!NUMBER.test(text)) return null
  const clean = text.replace(/,/g, '')
  const n = Number(clean)
  if (!Number.isFinite(n)) return null
  if (String(n) === clean) return n
  // `1.50` · `2.0` 처럼 모양만 다른 것은 받는다 — 유효 숫자 15자리까지는 배정밀도가 그대로 담는다
  const digits = clean.replace(/e.*$/, '').replace(/[-.]/g, '').replace(/^0+/, '')
  return digits.length <= 15 ? n : null
}

const CHECKED = new Set(['yes', 'true', '예'])
const UNCHECKED = new Set(['no', 'false', '아니요', '아니오'])

export function csvCheckbox(text: string): boolean | null {
  const word = text.toLowerCase()
  if (CHECKED.has(word)) return true
  return UNCHECKED.has(word) ? false : null
}

/** ISO 날짜 · 날짜+시각(`T` 또는 공백) · `시작 → 끝`(우리 내보내기). 0000 년은 데이터베이스가 받지 않는다. */
export function csvDate(text: string): DateValue | null {
  if (/(^|→\s*)0000-/.test(text)) return null
  const date = parseDateText(text.replace(/(\d{4}-\d{2}-\d{2}) (?=\d{2}:\d{2})/g, '$1T'))
  // `25:00` · 시간대까지 따지면 거꾸로인 범위는 칸의 계약이 거른다 — 여기서 안 거르면 쓰기가 거부된다
  return date !== null && validateCellValue('date', { type: 'date', date }).length === 0 ? date : null
}

const URL_VALUE = /^https?:\/\/[^\s/?#]+[^\s]*$/i
const EMAIL_VALUE = /^[^\s@,;:<>()"]+@[^\s@,;:<>()"]+\.[^\s@,;:<>()".\d]{2,}$/

export const isCsvUrl = (text: string): boolean => text.length <= CONTACT_MAX_LENGTH.url && URL_VALUE.test(text)
export const isCsvEmail = (text: string): boolean => text.length <= CONTACT_MAX_LENGTH.email && EMAIL_VALUE.test(text)

const CHECKS: readonly (readonly [Exclude<CsvColumnType, 'rich_text'>, (text: string) => boolean])[] = [
  ['number', (t) => csvNumber(t) !== null],
  ['checkbox', (t) => csvCheckbox(t) !== null],
  ['date', (t) => csvDate(t) !== null],
  ['url', isCsvUrl],
  ['email', isCsvEmail],
]

export function detectColumnType(values: Iterable<string>): CsvColumnType {
  let left = CHECKS
  let seen = false
  for (const raw of values) {
    const text = raw.trim()
    if (text === '') continue
    seen = true
    left = left.filter(([, matches]) => matches(text))
    if (left.length === 0) return 'rich_text'
  }
  return seen ? left[0]![0] : 'rich_text'
}

/**
 * 머리 줄 → 열 이름. 비면 `열 N` · 겹치면 `이름 (2)`. 너비는 가장 긴 줄의 칸 수 — 머리에 없는 열도 이름을 얻는다. 상한을 넘는 이름은 줄이고
 * 온전한 글을 `full` 로 돌려준다(속성 설명에 담는다).
 */
export function columnNames(header: readonly string[], width: number, max: number): { readonly name: string; readonly full: string | null }[] {
  const used = new Set<string>()
  const out: { name: string; full: string | null }[] = []
  for (let i = 0; i < width; i += 1) {
    const raw = (header[i] ?? '').replace(/\s+/g, ' ').trim()
    const base = raw === '' ? `열 ${i + 1}` : raw
    const fit = (suffix: string) => `${base.slice(0, max - suffix.length).trim()}${suffix}`
    let name = fit('')
    for (let n = 2; used.has(name); n += 1) name = fit(` (${n})`)
    used.add(name)
    out.push({ name, full: base.length > max ? base : null })
  }
  return out
}
