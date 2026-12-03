/**
 * MCP 쓰기 도구의 속성 값 — 모델이 쓰기 쉬운 **평평한 값** → 공개 API 의 속성 값 (MC-2 · F-09-19)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MCP-2] ①
 *
 * 모델은 `{ "Status": "Done", "Tags": ["a","b"], "Due": "2026-12-25", "Done": true }` 처럼 쓴다. 여기서 **속성 이름으로 스키마를 찾고** 종류마다 공개 API 의
 * 쓰기 모양(`{ select: { name } }` …)으로 옮긴 다음, 공개 API 가 쓰는 같은 검사(`parsePropertyWrite`)를 **먼저 돌려** 본다 — 쓰기를 시작하기 전에 틀린 값을
 * 모두 잡는다(쓰기 길은 하나 · 검사도 그 길의 것이다).
 *
 * 선택 · 상태 · 다중 선택은 **있는 옵션의 이름만**([보강 API-2] 와 같은 이유 — 모델이 옵션을 마구 만들면 표가 어지러워진다). 사람 · relation · 파일 · 계산 속성은
 * 받지 않고 **무엇을 못 하는지와 대신 할 일**을 영어 문장으로 돌려준다.
 */

import { MAX_RUN_CONTENT } from '../contracts/rich-text.ts'
import type { SelectOption } from '../database/property-types.ts'
import { parsePropertyWrite, type ApiProperty } from '../api/property-values.ts'

export type FlatResult = { readonly ok: true; readonly properties: Record<string, unknown> } | { readonly ok: false; readonly message: string }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 계산되는 속성 — 값은 서버가 채운다. */
const COMPUTED = new Set(['formula', 'rollup', 'created_time', 'created_by', 'last_edited_time', 'last_edited_by', 'unique_id'])

/** 받지 않는 종류의 글 — 무엇을 못 하는지 + 대신 할 일. */
export function unsupportedTypeText(property: Pick<ApiProperty, 'name' | 'type'>): string {
  const name = `"${property.name}"`
  if (COMPUTED.has(property.type)) {
    return `Property ${name} is a computed property (${property.type}) that is filled in automatically, so it can't be set. Leave it out.`
  }
  switch (property.type) {
    case 'people':
      return `Property ${name} is a person property, which this tool can't set. Leave it out and ask a person to assign people in the app.`
    case 'relation':
      return `Property ${name} is a relation property, which this tool can't set. Leave it out and ask a person to link pages in the app.`
    case 'files':
      return `Property ${name} is a files property, which this tool can't set. Leave it out and ask a person to attach files in the app.`
    default:
      return `Property ${name} is a ${property.type} property, which this tool can't set. Leave it out and ask a person to set it in the app.`
  }
}

/** 글 → 노션 모양의 글 조각들(2000자씩). */
const textRuns = (text: string): { type: 'text'; text: { content: string } }[] => {
  const out: { type: 'text'; text: { content: string } }[] = []
  for (let i = 0; i < text.length; i += MAX_RUN_CONTENT) out.push({ type: 'text', text: { content: text.slice(i, i + MAX_RUN_CONTENT) } })
  return out
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/

function isoOk(text: unknown): text is string {
  if (typeof text !== 'string' || !ISO_DATE.test(text)) return false
  const day = text.slice(0, 10)
  const d = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day
}

function optionList(options: readonly SelectOption[]): string {
  return options.length === 0 ? '(this property has no options yet — a person must add them in the app)' : options.map((o) => `"${o.name}"`).join(', ')
}

/** 이름으로 옵션을 — 같은 글이 먼저, 대소문자만 다른 것이 다음. 없으면 null. */
function optionNamed(options: readonly SelectOption[], name: string): SelectOption | null {
  return options.find((o) => o.name === name) ?? options.find((o) => o.name.toLowerCase() === name.trim().toLowerCase()) ?? null
}

/** 한 속성의 평평한 값 → 공개 API 의 쓰기 값(`{ [type]: … }`). 틀리면 모델이 고칠 수 있는 글. */
function toApiValue(property: ApiProperty, value: unknown, options: readonly SelectOption[]): { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string } {
  const label = `Property "${property.name}"`
  const bad = (expected: string): { ok: false; message: string } => ({ ok: false, message: `${label} (${property.type}) expects ${expected}.` })
  switch (property.type) {
    case 'title':
    case 'rich_text':
      if (typeof value !== 'string') return bad('a string')
      return { ok: true, value: { [property.type]: textRuns(value) } }
    case 'number':
      if (value !== null && (typeof value !== 'number' || !Number.isFinite(value))) return bad('a number (or null to clear)')
      return { ok: true, value: { number: value } }
    case 'checkbox':
      if (typeof value !== 'boolean') return bad('true or false')
      return { ok: true, value: { checkbox: value } }
    case 'select':
    case 'status': {
      if (value === null) return { ok: true, value: { [property.type]: null } }
      if (typeof value !== 'string') return bad('an option name (a string, or null to clear)')
      const found = optionNamed(options, value)
      if (found === null) return { ok: false, message: `${label} has no option named "${value}". Available options: ${optionList(options)}. Options can't be created through this tool — a person adds them in the app.` }
      return { ok: true, value: { [property.type]: { name: found.name } } }
    }
    case 'multi_select': {
      if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) return bad('an array of option names, like ["a", "b"]')
      const names: string[] = []
      for (const v of value as string[]) {
        const found = optionNamed(options, v)
        if (found === null) return { ok: false, message: `${label} has no option named "${v}". Available options: ${optionList(options)}. Options can't be created through this tool — a person adds them in the app.` }
        if (!names.includes(found.name)) names.push(found.name)
      }
      return { ok: true, value: { multi_select: names.map((name) => ({ name })) } }
    }
    case 'date': {
      if (value === null) return { ok: true, value: { date: null } }
      if (typeof value === 'string') {
        if (!isoOk(value)) return bad('an ISO date like "2026-12-25" or a time like "2026-12-25T09:00:00+09:00"')
        return { ok: true, value: { date: { start: value } } }
      }
      if (isObject(value) && isoOk(value.start) && (value.end === undefined || value.end === null || isoOk(value.end))) {
        return { ok: true, value: { date: { start: value.start, end: (value.end as string | null | undefined) ?? null } } }
      }
      return bad('an ISO date string like "2026-12-25", a range like {"start": "2026-12-25", "end": "2026-12-28"}, or null to clear')
    }
    case 'url':
    case 'email':
    case 'phone_number':
      if (value !== null && typeof value !== 'string') return bad('a string (or null to clear)')
      return { ok: true, value: { [property.type]: value } }
    default:
      return { ok: false, message: unsupportedTypeText(property) }
  }
}

/**
 * 평평한 `properties`(+ 제목) → 공개 API 의 `properties`(이름이 열쇠).
 *
 * @param schema 데이터 소스의 속성들 — 행이 아닌 페이지면 제목 하나짜리를 준다.
 * @param title 제목 인자 — 있으면 제목 속성에 쓴다. `properties` 에도 제목 속성이 있으면 거부(둘이 다를 수 있다).
 */
export function flatToApiProperties(
  schema: readonly ApiProperty[],
  options: ReadonlyMap<string, readonly SelectOption[]>,
  flat: unknown,
  title: string | undefined,
): FlatResult {
  if (flat !== undefined && !isObject(flat)) return { ok: false, message: '"properties" must be an object like {"Status": "Done"}.' }
  const out: Record<string, unknown> = {}
  const given = new Set<string>()
  const put = (property: ApiProperty, value: unknown): string | null => {
    if (given.has(property.id)) return `Property "${property.name}" is given twice.`
    const converted = toApiValue(property, value, options.get(property.id) ?? [])
    if (!converted.ok) return converted.message
    // 공개 API 가 쓰는 같은 검사 — 쓰기 전에 틀린 값을 모두 잡는다
    const checked = parsePropertyWrite(property, converted.value, `properties.${property.name}`, options.get(property.id) ?? [])
    if (!checked.ok) return checked.message
    given.add(property.id)
    out[property.name] = converted.value
    return null
  }

  const titleProperty = schema.find((p) => p.type === 'title') ?? null
  if (title !== undefined) {
    if (titleProperty === null) return { ok: false, message: 'This page has no title property.' }
    const failed = put(titleProperty, title)
    if (failed !== null) return { ok: false, message: failed }
  }
  for (const [key, value] of Object.entries(flat ?? {})) {
    const property = schema.find((p) => p.name === key) ?? schema.find((p) => p.name.toLowerCase() === key.trim().toLowerCase()) ?? null
    if (property === null) {
      const names = schema.map((p) => `"${p.name}" (${p.type})`).join(', ')
      return { ok: false, message: `"${key}" is not a property here. Available properties: ${names}.` }
    }
    if (property.type === 'title' && title !== undefined) return { ok: false, message: `The title is given twice (the "title" argument and properties."${key}"). Use one.` }
    const failed = put(property, value)
    if (failed !== null) return { ok: false, message: failed }
  }
  return { ok: true, properties: out }
}
