/**
 * CSV 합치기 — 열과 속성의 짝 · 값 읽기 · 상한 — CV-2 (F-09-12 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 CV-2]
 *
 * 값을 읽는 규칙은 여기 없다 — 붙여넣기의 `readPastedText`(속성의 유형을 따른다)다. 여기가 정하는 것은 짝의 처음 값 · 짝이 될 수 없는 속성 ·
 * 만들 옵션 이름 · 읽지 못한 값의 수 · 상한이다. 쓰기와 권한은 `csv-merge.ts`.
 */

import { MAX_TITLE_LENGTH } from '../block/page.ts'
import { missingOptionNames, readPastedText, type PasteLookup } from '../database/cell-paste-read.ts'
import { ABSOLUTE_DATES } from '../database/date-from-text.ts'
import { isMvpPropertyType, type CellValue, type MvpPropertyType } from '../database/property-types.ts'

export type MergeProperty = { readonly id: string; readonly name: string; readonly type: string; readonly writable: string }

/** 열 하나를 어디로 — 있는 속성(그때 본 유형과 함께) · 새 속성 · 건너뛰기. */
export type MergeChoice =
  | { readonly kind: 'property'; readonly propertyId: string; readonly type: string }
  | { readonly kind: 'new' }
  | { readonly kind: 'skip' }

/** 짝이 될 수 없는 까닭 — 계산 · 자동 · 버튼 · 검증 · 관계형 · 파일 · 장소(글에서 만들지 않는다). */
export type BlockedReason = 'computed' | 'relation' | 'files' | 'place'

export function blockedReason(property: Pick<MergeProperty, 'type' | 'writable'>): BlockedReason | null {
  if (property.type === 'relation') return 'relation'
  if (property.type === 'files') return 'files'
  if (property.type === 'place') return 'place'
  return property.writable !== 'readonly' && isMvpPropertyType(property.type) ? null : 'computed'
}

const loose = (name: string): string => name.trim().toLowerCase()

export type ColumnMatch = { readonly choice: MergeChoice; readonly blocked: BlockedReason | null }

/**
 * 짝의 처음 값. 제목 속성은 이름이 같은 열이 따로 있으면 그 열, 아니면 첫 열이다. 나머지는 이름이 같은 속성 — 정확히 같은 것을 모든 열에 먼저
 * 주고, 남은 것에서 앞뒤 빈칸 · 대소문자를 무시하고 맞춘다. 속성 하나는 한 열에만. 짝이 될 수 없는 속성과 이름이 같으면 건너뛰기(까닭과 함께),
 * 짝이 없으면 새 속성(만들 수 없으면 건너뛰기).
 */
export function matchColumns(names: readonly string[], properties: readonly MergeProperty[], canAddProperty: boolean): ColumnMatch[] {
  const out: (ColumnMatch | null)[] = names.map(() => null)
  const used = new Set<string>()
  const take = (column: number, property: MergeProperty) => {
    used.add(property.id)
    const blocked = blockedReason(property)
    out[column] = { choice: blocked === null ? { kind: 'property', propertyId: property.id, type: property.type } : { kind: 'skip' }, blocked }
  }

  const title = properties.find((p) => p.type === 'title')
  if (title !== undefined && names.length > 0) {
    let column = names.indexOf(title.name)
    if (column < 0) column = names.findIndex((name) => loose(name) === loose(title.name))
    take(Math.max(column, 0), title)
  }
  for (const same of [(a: string, b: string) => a === b, (a: string, b: string) => loose(a) === loose(b)]) {
    names.forEach((name, column) => {
      if (out[column] !== null) return
      const found = properties.find((p) => !used.has(p.id) && same(p.name, name))
      if (found !== undefined) take(column, found)
    })
  }
  return out.map((match) => match ?? { choice: canAddProperty ? { kind: 'new' } : { kind: 'skip' }, blocked: null })
}

export type ChoiceProblem = 'schema_changed' | 'invalid_value' | 'forbidden'

/**
 * 사람이 고른 짝을 **지금의 속성**으로 다시 본다. 그 사이 속성이 지워졌거나 유형이 바뀌었으면 `schema_changed`(아무것도 넣지 않고 맞춰 보기로),
 * 열 수가 다르거나 한 속성에 두 열 · 짝이 될 수 없는 속성이면 `invalid_value`, 만들 수 없는 사람의 새 속성은 `forbidden`.
 */
export function checkChoices(
  choices: readonly MergeChoice[],
  properties: readonly MergeProperty[],
  width: number,
  canAddProperty: boolean,
): ChoiceProblem | null {
  if (choices.length !== width) return 'invalid_value'
  const byId = new Map(properties.map((p) => [p.id, p]))
  const used = new Set<string>()
  for (const choice of choices) {
    if (choice.kind === 'new' && !canAddProperty) return 'forbidden'
    if (choice.kind !== 'property') continue
    const property = byId.get(choice.propertyId)
    if (property === undefined || property.type !== choice.type) return 'schema_changed'
    if (blockedReason(property) !== null || used.has(property.id)) return 'invalid_value'
    used.add(property.id)
  }
  return null
}

const SAMPLES = 3
const SAMPLE_LENGTH = 60

/** 그 열의 앞의 값 셋(빈 칸은 건너뛴다 · 긴 값은 줄여 보인다). */
export function sampleValues(rows: readonly (readonly string[])[], column: number): string[] {
  const out: string[] = []
  for (const row of rows) {
    const text = (row[column] ?? '').replace(/\s+/g, ' ').trim()
    if (text === '') continue
    out.push(text.length > SAMPLE_LENGTH ? `${text.slice(0, SAMPLE_LENGTH)}…` : text)
    if (out.length === SAMPLES) break
  }
  return out
}

/** 있는 속성으로 가는 열. */
export type Target = { readonly column: number; readonly propertyId: string; readonly type: MvpPropertyType }

/** 넣는 칸의 수와 글 길이 — CV-1 과 같이 센다(값이 든 칸 + 모든 행의 제목 칸). `kinds[i]` 가 null 이면 건너뛰는 열. */
export function measureCells(
  rows: readonly (readonly string[])[],
  kinds: readonly ('title' | 'value' | null)[],
  maxText: number,
): { readonly cells: number; readonly tooLong: number | null } {
  let cells = rows.length
  for (const row of rows) {
    for (let i = 0; i < kinds.length; i += 1) {
      const kind = kinds[i]
      if (kind === null || kind === undefined) continue
      const text = row[i] ?? ''
      if (kind === 'title') {
        if (text.replace(/\s+/g, ' ').trim().length > MAX_TITLE_LENGTH) return { cells, tooLong: MAX_TITLE_LENGTH }
        continue
      }
      if (text.trim() === '') continue
      if (text.length > maxText) return { cells, tooLong: maxText }
      cells += 1
    }
  }
  return { cells, tooLong: null }
}

/** 만들 옵션 이름 — 줄 순서대로 · `max` 개까지. `mayCreate` 가 아닌 속성 · 받을 수 없는 이름은 빼고, 그 값은 읽지 못한 것이 된다. */
export function newOptionNames(
  rows: readonly (readonly string[])[],
  targets: readonly Target[],
  optionId: (propertyId: string, name: string) => string | null,
  accepts: (name: string) => boolean,
  mayCreate: boolean,
  max: number,
): { readonly propertyId: string; readonly name: string }[] {
  const out: { propertyId: string; name: string }[] = []
  if (!mayCreate) return out
  const seen = new Set<string>()
  const options = targets.filter((t) => t.type === 'select' || t.type === 'multi_select')
  for (const row of rows) {
    for (const target of options) {
      for (const name of missingOptionNames(row[target.column] ?? '', target.type, (n) => optionId(target.propertyId, n))) {
        const key = `${target.propertyId}/${name.toLowerCase()}`
        if (seen.has(key) || out.length >= max || !accepts(name)) continue
        seen.add(key)
        out.push({ propertyId: target.propertyId, name })
      }
    }
  }
  return out
}

export type ReadCells = {
  /** 줄마다 값이 든 칸. */
  readonly cells: { propertyId: string; value: CellValue }[][]
  /** 열마다 읽지 못해 비운 값의 수(열 번호 → 수). */
  readonly unreadable: ReadonlyMap<number, number>
}

export function readRows(
  rows: readonly (readonly string[])[],
  targets: readonly Target[],
  lookup: (propertyId: string) => PasteLookup,
  /** 날짜 칸의 오프셋 없는 시각이 속하는 시간대 — 말(오늘 · 내일 · `10/15`)은 읽지 않는다(DE-2). */
  zone: string = ABSOLUTE_DATES.zone,
): ReadCells {
  const unreadable = new Map<number, number>()
  const lookups = new Map(targets.map((t) => [t.propertyId, lookup(t.propertyId)]))
  const cells = rows.map((row) => {
    const out: { propertyId: string; value: CellValue }[] = []
    for (const target of targets) {
      const read = readPastedText(row[target.column] ?? '', target.type, lookups.get(target.propertyId)!, { splitLongText: true, date: { ...ABSOLUTE_DATES, zone } })
      if (read.kind === 'unreadable') {
        unreadable.set(target.column, (unreadable.get(target.column) ?? 0) + 1)
        continue
      }
      // 빈 값 · 체크 안 함은 칸을 두지 않는다(CSV 가져오기와 같다)
      if (read.kind === 'clear' || (read.value.type === 'checkbox' && !read.value.checkbox)) continue
      out.push({ propertyId: target.propertyId, value: read.value })
    }
    return out
  })
  return { cells, unreadable }
}
