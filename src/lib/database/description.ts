/**
 * 속성 설명 · 데이터베이스 설명 (DD-1 · F-03-02 · F-03-01) — 서버 · 화면이 함께 쓰는 순수한 것. 정본 [보강 DD-1].
 */

export const MAX_PROPERTY_DESCRIPTION_LENGTH = 2000
export const MAX_DATABASE_DESCRIPTION_LENGTH = 2000

/**
 * 데이터베이스 설명의 다듬기 — 줄 끝을 `\n` 으로 · NUL 은 뺀다(Postgres 의 글에 담기지 않는다) · 앞뒤 공백을 뗀다. 빈 글은 없음(null)이다.
 * 공백에는 `trim()` 이 남기는 U+001C~001F · U+0085 도 든다 — 0218 의 CHECK(`[[:space:]]`)가 거부하는 글자다. 정규식의 `\s+$` 는 긴 공백에서
 * 되짚으므로 양 끝에서 한 글자씩 센다.
 */
const EDGE_SPACE = /[\s\u001c-\u001f\u0085]/
function trimmed(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && EDGE_SPACE.test(text[start])) start += 1
  while (end > start && EDGE_SPACE.test(text[end - 1])) end -= 1
  return text.slice(start, end)
}

export function normalizeDatabaseDescription(raw: unknown): { readonly ok: true; readonly value: string | null } | { readonly ok: false } {
  if (raw === null) return { ok: true, value: null }
  if (typeof raw !== 'string') return { ok: false }
  const text = trimmed(raw.replace(/\r\n?/g, '\n').replaceAll('\u0000', ''))
  if (text.length > MAX_DATABASE_DESCRIPTION_LENGTH) return { ok: false }
  return { ok: true, value: text === '' ? null : text }
}

type Described = { readonly propertyId: string; readonly description?: string }

/** 열들의 설명 지문 — 서버가 새로 준 값이 달라졌는지 본다. */
export const descriptionSignature = (columns: readonly Described[]): string =>
  JSON.stringify(columns.map((c) => [c.propertyId, c.description ?? '']))

/**
 * 서버가 새로 준 설명을 열 상태에 옮긴다 — 다시 마운트 기준에 넣지 않는다(남이 설명을 고쳐도 표 · 열린 메뉴 · 초안이 그대로다). 달라진 것이
 * 없으면 받은 배열 그대로.
 */
export function withServerDescriptions<T extends Described>(current: T[], server: readonly Described[]): T[] {
  const byId = new Map(server.map((c) => [c.propertyId, c]))
  let changed = false
  const next = current.map((column) => {
    const from = byId.get(column.propertyId)
    if (from === undefined || from.description === column.description) return column
    changed = true
    return { ...column, description: from.description }
  })
  return changed ? next : current
}
