/**
 * 수식 · 롤업의 표시 형식 — DF-2 (03 F-03-03 · F-03-11 · F-03-12 · 04 F-04-12 · 순수 · 서버와 화면이 같이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 DF-2]
 *
 * "이 열의 결과가 수인가 · 날짜인가" 를 여기 한 곳에서 정한다 — 표 머리 · "속성" 패널 · 서버의 검사가 같은 규칙을 쓴다. 숫자 형식은 속성의
 * 것(`config.format`)이고 날짜 형식은 뷰의 것(`view_property`)이다. 화면의 글만 바꾼다.
 */

import { hasDateLook } from './date-look.ts'
import type { NumberFormat } from './number-format.ts'
import { rollupResultKind, type RollupColumnInfo } from './rollup-functions.ts'

/** 판정이 보는 열의 모양 — `ViewColumn` 이 그대로 든다. */
export type FormatColumn = {
  readonly type: string
  readonly numberFormat?: NumberFormat
  readonly formula?: { readonly resultType: string }
}

export type ResultKind = 'number' | 'date' | null

/** 결과가 수인가 · 날짜인가. 롤업은 설정이 살아 있을 때만 안다(`info`). */
export function resultKindOf(column: FormatColumn, info?: RollupColumnInfo): ResultKind {
  if (column.type === 'number') return 'number'
  if (column.type === 'formula') {
    const type = column.formula?.resultType
    return type === 'number' || type === 'date' ? type : null
  }
  if (column.type === 'rollup') return info?.state === 'ok' ? rollupResultKind(info.function, info.targetType) : null
  return hasDateLook(column.type) ? 'date' : null
}

export type NumberFormatChoice = {
  /** 지금 고른 것. `null` 은 "대상 속성과 같게"(롤업만). */
  readonly value: NumberFormat | null
  /** 물려받을 수 있는가(롤업) — 있으면 고르개의 맨 위에 "대상 속성과 같게" 가 선다. `format` 은 대상의 것. */
  readonly inherit?: { readonly format: NumberFormat }
}

/** 이 열에 "숫자 형식" 이 서는가 — 서면 지금 값. */
export function numberFormatChoice(column: FormatColumn, info?: RollupColumnInfo): NumberFormatChoice | null {
  if (resultKindOf(column, info) !== 'number') return null
  if (column.type !== 'rollup') return { value: column.numberFormat ?? 'number' }
  return { value: column.numberFormat ?? null, inherit: { format: (info?.state === 'ok' ? info.targetFormat : undefined) ?? 'number' } }
}

/** 이 열에 "날짜 형식" 이 서는가. */
export const takesDateLook = (column: FormatColumn, info?: RollupColumnInfo): boolean => resultKindOf(column, info) === 'date'

/** 롤업의 값에 거는 형식 — 고른 것 > 대상 속성의 것 > 없음. 결과가 수가 아니면(개수 · 비율 · 날짜) 없음. */
export function rollupNumberFormat(own: NumberFormat | undefined, info: RollupColumnInfo | undefined): NumberFormat | undefined {
  if (info?.state !== 'ok' || rollupResultKind(info.function, info.targetType) !== 'number') return undefined
  return own ?? info.targetFormat
}

/**
 * 계산한 수를 형식에 걸기 전에 화면에 보이던 자리로 줄인다(열 집계 `formatCalculation` 과 같은 규칙 — 소수 둘 · 퍼센트는 ×100 뒤 둘).
 * 형식이 없으면 그대로다 — 글자가 전과 같아야 한다.
 */
export function roundForFormat(n: number, format: NumberFormat | undefined): number {
  return format === undefined || format === 'number' ? n : Number(n.toFixed(format === 'percent' ? 4 : 2))
}
