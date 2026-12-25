/**
 * 숫자 게이지 — 막대 · 고리 — NG-1 (03 F-03-03 · 순수 · 서버와 화면이 같이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 NG-1]
 *
 * 설정은 속성의 것(`property.config.show_as`)이고 화면의 그림만 바꾼다. "고를 수 있는가" 는 `derived-format.ts` 의 `gaugeChoice` 다.
 */

import { isOptionColor, type OptionColor } from './property-types.ts'

export type ShowAsType = 'bar' | 'ring'

/** 저장하는 모양 — 키의 이름은 config 의 것 그대로다. */
export type ShowAs = {
  readonly type: ShowAsType
  /** 이 값이 가득이다(0 보다 큰 유한한 수). */
  readonly divide_by: number
  readonly color: OptionColor
  readonly show_number: boolean
}

export const DEFAULT_GAUGE_COLOR: OptionColor = 'blue'

/**
 * 받은 값을 검사해 저장할 모양으로 — 틀리면 null. 빠진 키는 기본(`divide_by` 는 부르는 쪽이 아는 `defaultDivideBy`)이고 모르는 키는 버린다.
 */
export function parseShowAs(raw: unknown, defaultDivideBy: number): ShowAs | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null
  const { type, divide_by = defaultDivideBy, color = DEFAULT_GAUGE_COLOR, show_number = true } = raw as Record<string, unknown>
  if (type !== 'bar' && type !== 'ring') return null
  if (typeof divide_by !== 'number' || !Number.isFinite(divide_by) || divide_by <= 0) return null
  if (!isOptionColor(color) || typeof show_number !== 'boolean') return null
  return { type, divide_by, color, show_number }
}

/** `property.config` 의 게이지 설정 — 없거나 읽을 수 없으면 undefined("숫자"). */
export function readShowAs(config: unknown): ShowAs | undefined {
  const raw = typeof config === 'object' && config !== null ? (config as { show_as?: unknown }).show_as : undefined
  return parseShowAs(raw, 100) ?? undefined
}

/**
 * 채울 비율 0..1. 값이 없거나 유한하지 않으면 null — 그리지 않는다("안 했다" 와 "모른다" 는 다르다). 음수는 0 · 넘치면 1.
 */
export function gaugeOf(n: number | null, showAs: Pick<ShowAs, 'divide_by'>): number | null {
  if (n === null || !Number.isFinite(n)) return null
  return Math.min(1, Math.max(0, n / showAs.divide_by))
}
