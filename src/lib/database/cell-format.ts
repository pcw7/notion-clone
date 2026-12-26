/**
 * 셀 값 ↔ 화면 — W8-b (F-03-16 의 UI 몫)
 *
 * 값 계약은 `property-types.ts` 가 갖고 있다. 이 파일은 그 계약과 **사람이 보는
 * 문자열** 사이를 오간다: 칸에 그릴 글자, 편집을 시작할 때 입력칸에 넣을 초안,
 * 입력칸의 글자를 다시 값으로.
 *
 * DOM 을 모른다. 화면은 이 함수들을 부르기만 한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 읽기는 관대하게, 쓰기는 서버와 같은 함수로
 * ──────────────────────────────────────────────────────────────────────
 *
 * `properties_cache` 에서 온 값은 계약을 어겼을 수 있다 — 타입 변환(F-03-14)
 * 이전의 옛 셀은 봉투의 `type` 이 프로퍼티와 다르다. 그런 셀 하나 때문에 표가
 * 그려지지 않으면 안 되므로 **빈 값으로 읽는다**(`readTitle` 과 같은 태도).
 *
 * 반대로 입력칸의 글자를 값으로 바꿀 때는 보내기 전에 `validateCellValue` 로
 * 검사한다. **서버가 쓰는 바로 그 함수다** — 화면에서만 다른 규칙으로 검사하면
 * "화면은 받아줬는데 저장은 거부되는" 입력이 생긴다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 날짜는 적힌 그대로 보여준다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `2026-09-13T23:30:00+09:00` 을 `Date` 로 바꿔 로컬 시각으로 그리면 보는 사람의
 * 시간대에 따라 날짜가 하루 밀린다. `property-types.ts` 의 `parseDate` 가 달력
 * 유효성을 **적힌 날짜 그대로** 보는 것과 같은 이유로, 여기서도 문자열의 연·월·일·
 * 시·분을 그대로 쓴다. 시간대 표시(`time_zone`)는 MVP 에 없다.
 */

import { MAX_CELL_TEXT, MAX_RUN_CONTENT, splitText, textRun, toPlainText } from '../contracts/rich-text.ts'
import type { editRuns } from './edit-runs.ts'
import { LEFT_USER } from './left-user.ts'
import { formatNumber, pastedNumber, type NumberFormat } from './number-format.ts'
import {
  CONTACT_MAX_LENGTH,
  emptyValue,
  validateCellValue,
  optionIdOf,
  type AppPropertyType,
  type CellValue,
  type DateValue,
  type MvpPropertyType,
  type SelectOption,
} from './property-types.ts'

// ── 읽기 ──────────────────────────────────────────────────────────────

/**
 * `properties_cache` 의 한 칸을 값으로 읽는다. 없거나 계약을 어기면 타입별 빈 값이다.
 *
 * ⚠ `checkbox` 의 빈 값은 `null` 이 아니라 `false` 다(`emptyValue`).
 */
export function readCell(type: MvpPropertyType, raw: unknown): CellValue {
  if (raw === undefined || raw === null) return emptyValue(type)
  return validateCellValue(type, raw).length === 0 ? (raw as CellValue) : emptyValue(type)
}

/**
 * 칸에 그릴 글자.
 *
 * select 는 **옵션 id 로 이름을 찾는다.** 없는 id(지워진 옵션)면 빈 칸이다 —
 * F-03-04: *"옵션 삭제 시 그 옵션을 쓰던 셀은 빈 값이 된다."* id 를 그대로 그리면
 * 사용자가 알아볼 수 없는 문자열이 칸에 박힌다.
 *
 * checkbox 는 화면이 체크박스로 그린다. 여기서 주는 글자는 접근성 이름이다.
 *
 * 사람(6g-1)은 **이름으로** — 칸은 id 만 들고 있다(정본 [보강] 사람 속성 ⑥). 이름을 모르는 id(떠난 사람 · 아직 읽지 않음)는 "떠난 사용자".
 */
export function cellText(
  value: CellValue,
  options: readonly SelectOption[] = [],
  names: ReadonlyMap<string, string> = new Map(),
): string {
  switch (value.type) {
    case 'title':
      return toPlainText(value.title)
    case 'rich_text':
      return toPlainText(value.rich_text)
    case 'number':
      return value.number === null ? '' : String(value.number)
    case 'select':
    case 'status': {
      const id = optionIdOf(value)
      return id === null ? '' : (options.find((o) => o.id === id)?.name ?? '')
    }
    case 'checkbox':
      return value.checkbox ? '체크됨' : '체크 안 됨'
    case 'date':
      return value.date === null ? '' : formatDate(value.date)
    case 'people':
      return value.people.map((person) => names.get(person.id) ?? LEFT_USER).join(', ')
    case 'multi_select':
      // 지워진 옵션(이름을 못 찾는 id)은 뺀다 — select 가 빈 칸이 되는 것과 같다
      return value.multi_select.flatMap((ref) => options.find((o) => o.id === ref.id)?.name ?? []).join(', ')
    case 'url':
      return value.url
    case 'email':
      return value.email
    case 'phone_number':
      return value.phone_number
    case 'files':
      // 파일 이름을 쉼표로(PT-4)
      return value.files.map((f) => f.name).join(', ')
    case 'place':
      // 이름 — 주소는 마우스를 올리면(`cell-view.tsx`)
      return value.place.name
  }
}

/** 이름을 모르는 사람 — 워크스페이스를 떠났다(정본 [보강] 사람 속성 ②⑥). 값은 `left-user.ts`(검색 오버레이가 이 모듈 없이 쓴다 · BD-1). */
export { LEFT_USER }

const DATE_PARTS = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/

/** `2026-09-13` → `2026년 9월 13일`. 시각이 적혀 있으면 붙인다. 범위는 `→` 로 잇는다. 뷰가 고른 형식은 `date-format.ts`(DF-1). */
export function formatDate(date: DateValue): string {
  const one = (raw: string): string => {
    const m = DATE_PARTS.exec(raw)
    if (m === null) return raw
    const day = `${Number(m[1])}년 ${Number(m[2])}월 ${Number(m[3])}일`
    return m[4] === undefined ? day : `${day} ${m[4]}:${m[5]}`
  }
  return date.end ? `${one(date.start)} → ${one(date.end)}` : one(date.start)
}

/** 순간(ISO)을 그 시간대의 벽시계(`YYYY-MM-DDTHH:MM`)로. 읽을 수 없으면 null · 모르는 시간대는 UTC. */
export function wallClockOf(iso: string, timeZone: string): string | null {
  const at = new Date(iso)
  if (Number.isNaN(at.getTime())) return null
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(at)
  } catch {
    return wallClockOf(iso, 'UTC')
  }
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  const hour = get('hour') === '24' ? '00' : get('hour')
  return `${get('year').padStart(4, '0')}-${get('month').padStart(2, '0')}-${get('day').padStart(2, '0')}T${hour}:${get('minute')}`
}

/**
 * 만든 · 마지막 편집 시각의 글(PT-3) — 날짜 칸의 시각 있는 모양(`2026년 9월 13일 15:21`)과 같고 상대 시각은 쓰지 않는다. 순간(ISO)을 보는
 * 사람의 시간대의 달력으로 푼다. 읽을 수 없는 값이면 빈 글. 뷰가 고른 형식은 `date-text.tsx`(DF-1).
 */
export function formatAutoMetaTime(iso: string, timeZone = 'UTC'): string {
  const start = wallClockOf(iso, timeZone)
  return start === null ? '' : formatDate({ start })
}

/** 만든 · 마지막 편집 사람의 글 — 이름표 하나. 사람이 없으면(익명 폼으로 만든 행) 빈 글. */
export function autoMetaPersonText(id: string | null, labels: Readonly<Record<string, string>>): string {
  return id === null ? '' : (labels[id] ?? '')
}

// ── 편집 ──────────────────────────────────────────────────────────────

/** 편집을 시작할 때 입력칸에 넣을 글자. select · checkbox 는 입력칸으로 고치지 않는다. 숫자는 원래 값 — 퍼센트 속성만 `7%`(NF-1). */
export function draftOf(value: CellValue, format?: NumberFormat): string {
  switch (value.type) {
    case 'title':
      return toPlainText(value.title)
    case 'rich_text':
      return toPlainText(value.rich_text)
    case 'number':
      return value.number === null ? '' : formatNumber(value.number, format === 'percent' ? format : 'number')
    case 'date':
      // `<input type="date">` 가 받는 모양(여러 행 막대 · 붙여넣기의 날 하나). 표의 날짜 칸은 고르개가 고친다(DE-1 · `date-picker.ts`).
      return value.date === null ? '' : value.date.start.slice(0, 10)
    case 'select':
    case 'status':
    case 'checkbox':
    case 'people':
    case 'multi_select':
    case 'files':
    case 'place':
      return ''
    case 'url':
      return value.url
    case 'email':
      return value.email
    case 'phone_number':
      return value.phone_number
  }
}

export type ParseResult =
  | { readonly ok: true; readonly value: CellValue }
  | { readonly ok: false; readonly message: string }

/**
 * 고친 글에 서식을 잇는 조각(`edit-runs.ts`)은 처음 받는 JS 에 싣지 않는다(ML-1 — 예산). 브라우저에서는 이 모듈이 읽히자마자 받으므로 누가 칸을
 * 고치기 전에 와 있다.
 */
let keepRuns: typeof editRuns | null = null
export const loadRunEditor = (): Promise<void> => import('./edit-runs.ts').then((m) => void (keepRuns = m.editRuns))
// 끊긴 채 열렸으면 저장할 때 말한다 — 칸을 열 때 다시 받는다(`cell-text-load.ts`)
if (typeof window !== 'undefined') loadRunEditor().catch(() => undefined)

/**
 * 입력칸의 글자를 값으로. 보내기 전에 서버와 같은 함수로 검사한다(머리말).
 *
 * @param previous 편집을 시작할 때의 값. 텍스트의 서식을 지키고 날짜의 끝을 잇는 데 쓴다.
 * @param format 숫자 속성의 표시 형식(NF-1) — 손대지 않은 퍼센트 초안은 이전 값 그대로 둔다.
 */
export function parseDraft(type: MvpPropertyType, draft: string, previous: CellValue, format?: NumberFormat): ParseResult {
  switch (type) {
    case 'title':
    case 'rich_text': {
      // ★ 글자가 그대로면 **이전 값을 그대로 돌려준다.** 평문 입력칸은 서식을 모르므로,
      //   새로 만들면 굵게·링크가 붙어 있던 칸이 열었다 닫는 것만으로 서식을 잃는다.
      //   여러 줄 입력칸은 `\r\n` 을 `\n` 으로 돌려주므로 그 차이는 고친 것이 아니다(ML-1).
      const before = previous.type === type ? draftOf(previous) : null
      if (before !== null && before.replace(/\r\n?/g, '\n') === draft.replace(/\r\n?/g, '\n')) return { ok: true, value: previous }
      // 글 칸은 줄바꿈을 지킨다. 제목에는 줄바꿈이 없다(`titleFromPlainText` 와 같은 규칙).
      const text = type === 'title' ? draft.replace(/\r?\n/g, ' ') : draft.replace(/\r\n?/g, '\n')
      const max = type === 'title' ? MAX_RUN_CONTENT : MAX_CELL_TEXT
      if (text.length > max) return { ok: false, message: `${max}자를 넘을 수 없습니다` }
      // 고친 자리 밖의 서식 · 멘션은 그대로(`edit-runs.ts`)
      const old = previous.type === 'title' ? previous.title : previous.type === 'rich_text' ? previous.rich_text : []
      // 아직 받지 못했는데 이전 값이 있으면 서식을 버리느니 저장하지 않는다
      if (keepRuns === null && old.length > 0) return { ok: false, message: '아직 준비 중입니다 — 다시 저장해 주세요' }
      const runs = keepRuns === null ? splitText(text).map((part) => textRun(part)) : keepRuns(old, text)
      if (runs === null) return { ok: false, message: '서식이 너무 잘게 나뉘어 저장할 수 없습니다' }
      return checked(type === 'title' ? { type: 'title', title: runs } : { type: 'rich_text', rich_text: runs })
    }

    case 'url':
    case 'email':
    case 'phone_number': {
      // 너그럽게 — 앞뒤 공백만 걷고 길이만 본다. 링크로 거는지는 그릴 때 정한다(`contact-links.ts`)
      const text = draft.replace(/\r?\n/g, ' ').trim()
      if (text.length > CONTACT_MAX_LENGTH[type]) return { ok: false, message: `${CONTACT_MAX_LENGTH[type]}자를 넘을 수 없습니다` }
      return checked({ type, [type]: text } as CellValue)
    }

    case 'number': {
      // 손대지 않은 초안은 이전 값 그대로 — `7%` 를 다시 읽으며 끝자리가 달라지지 않게(NF-1)
      if (previous.type === 'number' && previous.number !== null && draftOf(previous, format) === draft) return { ok: true, value: previous }
      // 천 단위 쉼표는 사람이 흔히 친다. 받아준다. 통화 기호 · `%` 는 붙여넣기와 같은 함수가 읽는다(NF-1).
      const s = draft.trim().replace(/,/g, '')
      if (s === '') return checked({ type: 'number', number: null })
      const n = pastedNumber(s)
      // 읽지 못한 것 중 넘친 수(`1e400`)만 따로 말한다
      if (n === null) return { ok: false, message: Math.abs(Number(s)) === Infinity && /\d/.test(s) ? '너무 큰 숫자입니다' : '숫자가 아닙니다' }
      return checked({ type: 'number', number: n })
    }

    case 'date': {
      const s = draft.trim()
      if (s === '') return checked({ type: 'date', date: null })
      // 끝 날짜는 이 입력칸이 고치지 않으므로 이어 붙인다. 단 새 시작이 끝보다 뒤면
      // 범위가 거꾸로가 되어 서버가 거부한다 — 그때만 끝을 버린다. 거부하게 두면
      // 사용자는 시작 날짜를 옮길 방법이 없다.
      const prev = previous.type === 'date' ? previous.date : null
      const end = prev?.end && prev.end.slice(0, 10) >= s ? prev.end : null
      const date: DateValue = {
        start: s,
        ...(end ? { end } : {}),
        ...(prev?.time_zone ? { time_zone: prev.time_zone } : {}),
      }
      return checked({ type: 'date', date })
    }

    case 'select':
    case 'status':
    case 'checkbox':
    case 'people':
    case 'multi_select':
    case 'files':
    case 'place':
      return { ok: false, message: '입력칸으로 고치는 타입이 아닙니다' }
  }
}

function checked(value: CellValue): ParseResult {
  const issues = validateCellValue(value.type, value)
  return issues.length === 0 ? { ok: true, value } : { ok: false, message: issues[0].message }
}

/**
 * 두 값이 같은가. 같으면 저장하지 않는다 — 셀 쓰기마다 `block.version` 이 오른다(X-6).
 *
 * 키 순서를 보지 않는다. 서버가 돌려준 값은 jsonb 를 거쳐 키 순서가 바뀌어 있다.
 * 값이 `null` 인 키와 없는 키를 같게 본다 — 날짜의 `end: null` 과 `end` 없음은 같은 뜻이다.
 */
export function sameValue(a: CellValue, b: CellValue): boolean {
  return canonical(a) === canonical(b)
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v !== null && typeof v === 'object') {
    const obj = v as Record<string, unknown>
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined && obj[k] !== null)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(obj[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v)
}

// ── 표시 ──────────────────────────────────────────────────────────────

/**
 * 폭이 저장되지 않은 컬럼의 폭(px).
 *
 * F-04-12: *"`width` 미설정 → NULL 유지 + 렌더 시 타입별 기본 폭 계산. **기본값을
 * 물리적으로 써 넣지 말 것.**"* 써 넣으면 기본 폭 정책을 나중에 바꿀 수 없다.
 */
/** 컬럼 폭의 허용 범위(px · CW-1) — 서버가 이 밖의 값을 거부하고 화면이 끌 때 같은 값으로 자른다. */
export const COLUMN_WIDTH_MIN = 40
export const COLUMN_WIDTH_MAX = 2000

/** 끈 폭을 저장할 수 있는 정수로 자른다(NaN 은 최솟값). */
export function clampColumnWidth(px: number): number {
  if (!Number.isFinite(px)) return COLUMN_WIDTH_MIN
  return Math.min(COLUMN_WIDTH_MAX, Math.max(COLUMN_WIDTH_MIN, Math.round(px)))
}

export function defaultColumnWidth(type: AppPropertyType): number {
  switch (type) {
    case 'title':
      return 280
    case 'rich_text':
    // 주소 · 메일은 길다(PT-2)
    case 'url':
    case 'email':
    // 장소는 핀과 이름(MP-1)
    case 'place':
    // relation 은 제목 칩이 여럿 선다 — 텍스트와 같은 폭.
    case 'relation':
      return 220
    case 'number':
    case 'select':
    case 'status':
    case 'date':
    case 'phone_number':
    // rollup 은 대개 숫자 하나다(합 · 개수 · 비율). `show_original` 은 넘치면 말줄임한다.
    case 'rollup':
    // 수식(2i-2)도 대개 값 하나다 — 글이 길면 말줄임한다.
    case 'formula':
      return 160
    case 'checkbox':
      return 90
    // 검증 칸은 "✓ 검증됨 · 12일 남음" 정도다(VF-1).
    case 'verification':
      return 170
    // 사람 이름 두셋(6g-1)
    case 'people':
    // 칩이 여럿 서고 넘치면 줄바꿈한다(PT-1) — 파일 칩도(PT-4)
    case 'multi_select':
    case 'files':
    // 만든 · 고친 시각은 날짜와 시각 · 사람은 이름 하나다(PT-3)
    case 'created_time':
    case 'last_edited_time':
    case 'created_by':
    case 'last_edited_by':
      return 200
    // 고유 ID 는 `TASK-123` 정도다(접두사 7자까지 · 2a-1).
    case 'unique_id':
    // 버튼은 이름 하나다(5a-1).
    case 'button':
      return 120
  }
}
