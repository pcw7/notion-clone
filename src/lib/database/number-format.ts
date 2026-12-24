/**
 * 숫자 표시 형식 — NF-1 (03 F-03-03 · 순수 · 서버와 화면이 같이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 NF-1]
 *
 * 형식은 **화면에 그리는 글**만 바꾼다. 저장값 · 정렬 · 필터 · 수식 · 내보내기 · 클립보드는 원래 수를 쓴다. `Intl` 의 기본 로캘에 기대지
 * 않는다 — 서버와 화면이 다른 글자를 내면 하이드레이션이 깨진다.
 *
 * 글에서 수를 읽는 함수(`parseNumber` · `pastedNumber`)도 여기 있다 — 칸 편집기 · 붙여넣기 · 타입 바꾸기가 함께 쓴다(둘로 만들지 않는다).
 * 이 모듈은 아무것도 import 하지 않는다(표를 그리는 화면의 첫 JS 에 실린다).
 */

/** 형식의 이름(노션 API 의 것) — 목록은 여기 하나다(마이그레이션 0211 의 CHECK 과 같은 아홉). */
export const NUMBER_FORMATS = ['number', 'number_with_commas', 'percent', 'won', 'dollar', 'euro', 'yen', 'pound', 'yuan'] as const
export type NumberFormat = (typeof NUMBER_FORMATS)[number]

export function isNumberFormat(v: unknown): v is NumberFormat {
  return typeof v === 'string' && (NUMBER_FORMATS as readonly string[]).includes(v)
}

/** `property.config` 의 형식 — 없거나 모르는 값이면 `number`. */
export function readNumberFormat(config: unknown): NumberFormat {
  const format = typeof config === 'object' && config !== null ? (config as { format?: unknown }).format : undefined
  return isNumberFormat(format) ? format : 'number'
}

const SYMBOL: Partial<Record<NumberFormat, string>> = { won: '₩', dollar: '$', euro: '€', yen: '¥', pound: '£', yuan: 'CN¥' }
/** 늘 두 자리(반올림)로 적는 통화. 원 · 엔은 있는 그대로. */
const TWO_DECIMALS: ReadonlySet<NumberFormat> = new Set(['dollar', 'euro', 'pound', 'yuan'])

const groupThousands = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',')

/**
 * 수 → 화면의 글. 음수는 기호 앞에 `-`(`-₩1,200`). 지수로 적히는 크기(`1e21` · `1e-7`)는 형식을 걸지 않고 그대로다.
 */
export function formatNumber(n: number, format: NumberFormat = 'number'): string {
  const plain = String(n)
  if (format === 'number' || !Number.isFinite(n) || plain.includes('e')) return plain
  if (format === 'percent') {
    // `0.07 * 100` = 7.000000000000001 — 유효 숫자 15자리로 찌꺼기를 걷는다
    const percent = String(Number((n * 100).toPrecision(15)))
    return percent.includes('e') ? plain : `${percent}%`
  }
  let digits = String(Math.abs(n))
  // 십진 자리로 반올림한다(`(1.005).toFixed(2)` 는 1.00 이다)
  if (TWO_DECIMALS.has(format)) digits = (Math.round(Number(`${digits}e2`)) / 100).toFixed(2)
  const [int = '0', fraction] = digits.split('.')
  // 반올림해 0 이 되면 `-` 를 붙이지 않는다
  const sign = n < 0 && Number(digits) !== 0 ? '-' : ''
  return `${sign}${SYMBOL[format] ?? ''}${groupThousands(int)}${fraction === undefined ? '' : `.${fraction}`}`
}

/** 읽히는 수만. 천 단위 쉼표는 뗀다(`1,234`). 무한 · NaN · 빈 글은 null. */
export function parseNumber(text: string): number | null {
  const cleaned = text.replace(/,(?=\d{3}(\D|$))/g, '').trim()
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(cleaned)) return null
  const n = Number(cleaned)
  return Number.isFinite(n) ? n : null
}

/** `1,200` · `$1,200` · `₩1,200` · `1,200원` · `CN¥3` · `-$3` · `50%`(→ 0.5). 그 밖은 null. */
export function pastedNumber(text: string): number | null {
  let s = text.trim()
  const percent = s.endsWith('%')
  if (percent) s = s.slice(0, -1).trim()
  s = s
    .replace(/^([+-]?)\s*(?:CN¥|[$₩€£¥￦])\s*/, '$1')
    .replace(/^(?:CN¥|[$₩€£¥￦])\s*([+-])/, '$1')
    .replace(/\s*원$/, '')
  const n = parseNumber(s)
  if (n === null) return null
  // `7%` 가 0.07000000000000001 이 되지 않게 — 유효 숫자 15자리로
  return percent ? Number((n / 100).toPrecision(15)) : n
}
