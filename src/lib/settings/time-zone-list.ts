/**
 * 시간대 고르기의 목록 — 이름 · 지금 오프셋 · 검색 (언어와 지역 트랙 LR-2 · 정본 §3.1 [보강 LR-1] 화면)
 *
 * 설정 화면의 "시간대" 행이 쓴다. 목록은 `Intl.supportedValuesOf('timeZone')` + `UTC`(새 의존성 없음). 표시는 `(UTC+09:00) Asia/Seoul` 꼴 —
 * 오프셋은 **지금**(서머타임이 있는 곳은 철에 따라 다르다) 기준이다. 순수 함수 — DOM · DB 없음.
 */

/** 그 시간대의 UTC 와의 차(분) — 그 시각 기준. 알 수 없으면 null. */
export function timeZoneOffsetMinutes(zone: string, at: Date): number | null {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' }).formatToParts(at)
    const text = parts.find((p) => p.type === 'timeZoneName')?.value
    if (text === undefined) return null
    const m = /^(?:GMT|UTC)(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(text)
    if (m === null) return null
    if (m[1] === undefined) return 0
    const minutes = Number(m[2]) * 60 + Number(m[3] ?? '0')
    return m[1] === '-' ? -minutes : minutes
  } catch {
    return null
  }
}

/** `+09:00` · `-03:30` · `+00:00`. */
export function offsetText(minutes: number): string {
  const sign = minutes < 0 ? '-' : '+'
  const abs = Math.abs(minutes)
  return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

/** `(UTC+09:00) Asia/Seoul` — 오프셋을 알 수 없으면 이름만. */
export function timeZoneLabel(zone: string, at: Date): string {
  const minutes = timeZoneOffsetMinutes(zone, at)
  return minutes === null ? zone : `(UTC${offsetText(minutes)}) ${zone}`
}

/** 고를 수 있는 모든 시간대 — `UTC` 가 맨 앞, 나머지는 이름순. 이 환경이 목록을 주지 못하면 `UTC` 하나. */
export function allTimeZones(): string[] {
  let names: string[] = []
  try {
    names = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? []
  } catch {
    names = []
  }
  return ['UTC', ...[...new Set(names)].filter((n) => n !== 'UTC').sort()]
}

/** 검색용으로 다듬은 글 — 소문자 · `_` 는 공백 · 연속 공백은 하나. */
const fold = (text: string): string => text.toLowerCase().replaceAll('_', ' ').replace(/\s+/g, ' ').trim()

/**
 * 목록에서 찾는다 — 찾는 말을 공백으로 나눈 조각이 **모두** `(UTC+09:00) Asia/Seoul` 안에 있으면 맞다(`seoul` · `asia seoul` · `+09` ·
 * `new york`). 빈 말이면 앞에서부터 `limit` 개. 순서는 목록 그대로.
 */
export function searchTimeZones(zones: readonly string[], query: string, at: Date, limit = 50): string[] {
  const words = fold(query).split(' ').filter((w) => w !== '')
  const out: string[] = []
  for (const zone of zones) {
    if (out.length >= limit) break
    if (words.length === 0) {
      out.push(zone)
      continue
    }
    const haystack = fold(timeZoneLabel(zone, at))
    if (words.every((w) => haystack.includes(w))) out.push(zone)
  }
  return out
}
