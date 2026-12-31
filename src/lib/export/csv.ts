/**
 * 데이터베이스 → CSV — F-09-14 (Markdown & CSV 익스포트)
 *
 * 정본: 09-api-integrations.md F-09-14 — *"풀페이지 데이터베이스당 `.csv` 1개"*
 *       04-database-views.md F-04-26 엣지 케이스 — 빈 결과 · 빈 칸
 *
 * ──────────────────────────────────────────────────────────────────────
 * 값은 표 화면과 같은 함수로 읽는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `properties_cache` 의 칸은 계약을 어겼을 수 있다(타입 변환 이전의 옛 셀). `readCell` 이 그런
 * 칸을 빈 값으로 읽고, 표 화면(`database-table.tsx`)도 같은 함수를 쓴다. 규칙을 두 벌로 두면
 * **"표에는 빈 칸인데 CSV 에는 값이 있는"** 파일이 나온다.
 *
 * select 는 옵션 **id** 를 이름으로 바꾼다(HANDOFF §3.2-8 — 셀은 id 를 담는다). 지워진 옵션은 빈
 * 칸이다(F-03-04). 날짜는 적힌 ISO 그대로 쓴다 — 화면용 `formatDate`("2026년 9월 13일")는 다시
 * 읽을 수 없다. 체크박스는 노션 CSV 와 같은 `Yes` · `No` 다. 고유 ID 는 표에 보이는 그대로(`TASK-12`)다 — 셀이 아니라 스냅숏이 행에서
 * 읽어 칸 묶음에 끼운 값(`uniqueIdCell`)이다(2a-2b). 수식도 셀이 아니다 — 스냅숏이 같은 트랜잭션에서 계산해 칸 묶음에 끼운 값
 * (`FormulaValue`)이고, 결과 타입대로 같은 모양의 글자가 된다(참거짓은 `Yes` · `No` · 값이 없으면 빈 칸 · 10n-35). relation 도 캐시를
 * 읽지 않는다 — 스냅숏이 엣지를 읽어 권한으로 가른 제목 · 볼 수 없는 개수(`ExportRelationCell`)를 끼운다(10n-36). rollup 도 셀이 아니다 —
 * 스냅숏이 표 화면과 같은 함수로 계산한 칸(`ExportRollupCell`)을 화면과 같은 모양의 글자로(10n-37).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 사람이 Excel 로 여는 파일이다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   - **BOM** 을 붙인다. 없으면 Excel 이 UTF-8 을 시스템 코드페이지로 읽어 한글이 깨진다
 *   - 줄 끝은 **CRLF**(RFC 4180). 칸 안의 줄바꿈은 따옴표 안에 그대로 둔다
 *   - **수식 주입.** `=` `+` `-` `@` 탭 · CR 로 시작하는 칸은 Excel 이 수식으로 실행한다.
 *     워크스페이스의 다른 멤버가 쓴 칸(`=HYPERLINK(...)`)이 내보낸 사람의 PC 에서 실행되는
 *     경로다. 사용자가 쓴 글자(제목 · 글 · select 이름 · 열 이름)에만 `'` 를 앞에 붙이고 센다
 *     (OWASP CSV Injection 권고). 우리가 만드는 값(숫자 `-5` · 날짜)에는 붙이지 않는다 —
 *     `-5` 는 수식이 아니라 숫자이고, 붙이면 숫자 열이 글자 열이 된다. 수식 열은 **글 결과만** 막는다 — 글 결과는 사용자가 쓴
 *     글자를 잇는다(`concat`)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 어떤 열 · 어떤 행을 담을지는 호출자가 정한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-04-26(뷰 단위 내보내기)은 *"뷰 설정이 곧 파일 스키마"* 라고 하지만 그건 **뷰를 내보내는**
 * 기능이다. 백업(F-09-14)에 뷰의 필터를 걸면 행이 조용히 빠진다. 그 판단은 조립 단계의 몫이고
 * 이 파일은 받은 열과 행만 직렬화한다.
 */

import { toPlainText } from '../contracts/rich-text.ts'
import { LEFT_USER, readCell } from '../database/cell-format.ts'
import { placeText } from '../database/place.ts'
import { isAutoMetaType, optionIdOf, type AutoMetaType, type MvpPropertyType, type SelectOption } from '../database/property-types.ts'
import { isVerificationExpired, readVerification } from '../database/verification-cell.ts'
import { uniqueIdCellText } from '../database/unique-id-format.ts'
import type { FormulaValue } from '../formula/formula.ts'
import type { RollupCell } from '../database/rollup-functions.ts'

export type CsvColumn = {
  readonly propertyId: string
  readonly name: string
  /** 셀 타입 + 고유 ID(2a-2b — 값은 셀이 아니라 행의 번호다) + 수식(10n-35 — 값은 스냅숏이 계산해 끼운 `FormulaValue`). */
  readonly type: MvpPropertyType | AutoMetaType | 'unique_id' | 'formula' | 'relation' | 'rollup' | 'verification'
  /** select 의 옵션. 셀은 id 를 담으므로 이름을 여기서 찾는다. */
  readonly options?: readonly SelectOption[]
  /** 사람 칸(6g-1)의 이름 — 사람 id → 이름(이 워크스페이스의 활동 중인 사람만). 없는 id 는 "떠난 사용자". */
  readonly names?: ReadonlyMap<string, string>
}

export type CsvRow = {
  /** `properties_cache` — 프로퍼티 id → 셀 봉투. */
  readonly cells: Readonly<Record<string, unknown>>
}

export type CsvResult = {
  readonly csv: string
  /** 수식으로 실행되지 않게 `'` 를 붙인 칸 수(열 이름 포함). 익스포트 보고서가 싣는다. */
  readonly guardedFormulas: number
}

const BOM = '\uFEFF'
/** 제목이 빈 행의 이름 — 부르는 쪽(`planExport`)이 제 것을 넘긴다. 이것은 넘기지 않았을 때다. */
const UNTITLED_ROW = '제목 없음'
const FORMULA_LEAD = /^[=+\-@\t\r]/

/**
 * 열과 행을 CSV 파일 내용으로.
 *
 * 행이 없어도 헤더 줄은 쓴다 — 파일이 비어 있으면 사용자는 실패로 읽는다(F-04-26).
 */
export function tableToCsv(columns: readonly CsvColumn[], rows: readonly CsvRow[], untitled: string = UNTITLED_ROW): CsvResult {
  let guardedFormulas = 0
  const userText = (value: string): string => {
    if (!FORMULA_LEAD.test(value)) return value
    guardedFormulas += 1
    return `'${value}`
  }

  const lines = [columns.map((column) => field(userText(column.name))).join(',')]
  for (const row of rows) {
    const cells = columns.map((column) => {
      const text = cellPlainText(column, row.cells[column.propertyId], untitled)
      return field(guardsUserText(column, row.cells[column.propertyId]) ? userText(text) : text)
    })
    lines.push(cells.join(','))
  }
  return { csv: `${BOM}${lines.join('\r\n')}\r\n`, guardedFormulas }
}

/** 사용자가 쓴 글자를 담는 타입. 수식 막기는 이것에만 건다(머리말). */
const USER_TEXT: ReadonlySet<CsvColumn['type']> = new Set(['title', 'rich_text', 'select', 'status', 'multi_select', 'people', 'relation', 'url', 'email', 'phone_number', 'files', 'place', 'created_by', 'last_edited_by'])

/**
 * 내보내기의 relation 칸(10n-36) — 스냅숏이 엣지에서 읽어 끼운다. 캐시의 relation 봉투(`type: 'relation'`)와 태그가 다르다 — 캐시는
 * 걸러지지 않은 id 라 그대로 읽으면 안 된다(정본 [보강] `relation_edge` ★).
 */
export type ExportRelationCell = {
  readonly type: 'relation_titles'
  /** 볼 수 있는 연결의 제목 — 칩 순서. 빈 제목은 빈 문자열(글자로 바꿀 때 "제목 없음"). */
  readonly titles: readonly string[]
  /** 살아 있지만 볼 수 없는 연결의 수. */
  readonly hidden: number
}

/** 내보내기의 rollup 칸(10n-37) — 스냅숏이 계산한 칸 · 원본 보기를 그릴 대상 타입과 (볼 수 있는 표의) 옵션. */
export type ExportRollupCell = {
  readonly type: 'rollup_export'
  readonly cell: RollupCell
  readonly targetType: MvpPropertyType
  readonly targetOptions: readonly SelectOption[]
}

function readRollupCell(raw: unknown): ExportRollupCell | null {
  if (typeof raw !== 'object' || raw === null || (raw as { type?: unknown }).type !== 'rollup_export') return null
  const cell = (raw as { cell?: unknown }).cell
  return typeof cell === 'object' && cell !== null ? (raw as ExportRollupCell) : null
}

/**
 * rollup 칸의 글자 — 화면(`RollupDisplay`)과 같은 모양(정본 rollup v1 [보강 10n-37]). 없음은 빈 칸(0 과 가른다) · 원본 보기는 대상 칸의
 * 글자를 `, ` 로(넘으면 `+N`) · 볼 수 없는 것이 있으면 뒤에 개수 · 너무 많으면 그렇다고. 모양이 아니면(설정이 끊겼다) 빈 칸.
 */
function rollupPlainText(raw: unknown, untitled: string): string {
  const exported = readRollupCell(raw)
  if (exported === null) return ''
  const { cell } = exported
  if (cell.state === 'too_many') return '(연결이 너무 많아 계산하지 않음)'
  const r = cell.result
  let text = ''
  switch (r.kind) {
    case 'number':
      text = r.number === null ? '' : String(r.number)
      break
    case 'percent':
      text = r.percent === null ? '' : `${Math.round(r.percent * 1000) / 10}%`
      break
    case 'date':
      text = r.date ?? ''
      break
    case 'days':
      text = r.days === null ? '' : `${r.days}일`
      break
    case 'values': {
      const column: CsvColumn = { propertyId: '', name: '', type: exported.targetType, options: exported.targetOptions }
      const shown = r.values.map((v) => cellPlainText(column, v, untitled)).filter((t) => t !== '').join(', ')
      const beyond = r.count - r.values.length
      text = [shown, beyond > 0 ? `+${beyond}` : ''].filter((part) => part !== '').join(' ')
      break
    }
  }
  const hidden = cell.hidden > 0 ? `(볼 수 없는 항목 ${cell.hidden}개)` : ''
  return [text, hidden].filter((part) => part !== '').join(' ')
}

/** relation 칸의 글자 — 제목을 `, ` 로 · 볼 수 없는 것이 있으면 뒤에 개수(정본 [보강 10n-36]). 모양이 아니면 빈 칸. */
function relationPlainText(raw: unknown, untitled: string): string {
  if (typeof raw !== 'object' || raw === null || (raw as { type?: unknown }).type !== 'relation_titles') return ''
  const cell = raw as ExportRelationCell
  const titles = (Array.isArray(cell.titles) ? cell.titles : []).map((t) => (typeof t === 'string' && t !== '' ? t : untitled)).join(', ')
  const hidden = typeof cell.hidden === 'number' && cell.hidden > 0 ? `(볼 수 없는 항목 ${cell.hidden}개)` : ''
  return [titles, hidden].filter((part) => part !== '').join(' ')
}

/**
 * 검증 칸의 글자(VF-2b · 정본 [보강 VF-1] ⑥) — `검증됨(2026-12-01 까지)` · `검증됨(무기한)` · `만료(2026-11-01)` · 빈 칸. 만료는 스냅숏이
 * 끼운 `expired`(내보낸 시각 기준)를 따르고, 없으면 지금으로 판정한다. 날짜는 UTC 의 날(검증 머리말과 같다) — 이름은 싣지 않는다.
 */
export function verificationPlainText(raw: unknown): string {
  const v = readVerification(raw)
  if (v === null) return ''
  const day = (iso: string) => iso.slice(0, 10)
  const flagged = (raw as { expired?: unknown }).expired
  const expired = typeof flagged === 'boolean' ? flagged : isVerificationExpired(v, new Date())
  if (expired) return `만료(${day(v.expires_at ?? v.verified_at)})`
  return v.expires_at === null ? '검증됨(무기한)' : `검증됨(${day(v.expires_at)} 까지)`
}

/** 이 칸에 수식 막기를 거는가 — 사용자가 쓴 글자의 타입이거나, 수식의 **글 결과**(10n-35 · 머리말). */
function guardsUserText(column: CsvColumn, raw: unknown): boolean {
  if (column.type === 'formula') return readFormulaValue(raw)?.type === 'text'
  // rollup(10n-37) — 원본 보기 · 고유 값 보기가 사람이 쓴 글자(글 · 선택 · 상태)를 싣을 때만
  if (column.type === 'rollup') {
    const cell = readRollupCell(raw)
    return cell !== null && cell.cell.state === 'ok' && cell.cell.result.kind === 'values' && USER_TEXT.has(cell.targetType)
  }
  return USER_TEXT.has(column.type)
}

/** 스냅숏이 끼운 수식 값 — 모양이 아니면 null(값이 없다 · 식이 읽히지 않는다). */
function readFormulaValue(raw: unknown): FormulaValue {
  if (typeof raw !== 'object' || raw === null) return null
  const v = raw as { type?: unknown; value?: unknown }
  if (v.type === 'number' && typeof v.value === 'number') return { type: 'number', value: v.value }
  if (v.type === 'text' && typeof v.value === 'string') return { type: 'text', value: v.value }
  if (v.type === 'boolean' && typeof v.value === 'boolean') return { type: 'boolean', value: v.value }
  if (v.type === 'date' && typeof v.value === 'object' && v.value !== null && typeof (v.value as { start?: unknown }).start === 'string') {
    return { type: 'date', value: v.value as { start: string; end?: string } }
  }
  return null
}

/**
 * 내보내기의 만든 · 고친 시각과 사람 칸(PT-3) — 칸이 없다(C1). 스냅숏이 행 페이지 블록의 열에서 읽어 글로 끼운다 — 시각은 UTC ISO,
 * 사람은 이름표(게스트에게는 "멤버" · 만든 사람이 없으면 빈 글).
 */
export type ExportAutoMetaCell = { readonly type: 'auto_meta_export'; readonly text: string }

function autoMetaPlainText(raw: unknown): string {
  const cell = raw as Partial<ExportAutoMetaCell> | null
  return cell?.type === 'auto_meta_export' && typeof cell.text === 'string' ? cell.text : ''
}

/** 수식 값의 글자 — 결과 타입대로 같은 칸의 모양(참거짓은 체크박스처럼 · 날짜 범위는 ` → `). 값이 없으면 빈 칸(거짓 `No` 와 가른다). */
function formulaPlainText(raw: unknown): string {
  const v = readFormulaValue(raw)
  if (v === null) return ''
  switch (v.type) {
    case 'number':
      return String(v.value)
    case 'text':
      return v.value
    case 'boolean':
      return v.value ? 'Yes' : 'No'
    case 'date':
      return v.value.end ? `${v.value.start} → ${v.value.end}` : v.value.start
  }
}

/**
 * 칸 하나의 글자. CSV 와 행 Markdown 의 속성 줄(`plan.ts`)이 **같은 규칙**을 쓴다.
 *
 * 수식 막기는 여기 없다 — Excel 이 여는 CSV 만의 일이다.
 */
export function cellPlainText(column: CsvColumn, raw: unknown, untitled: string = UNTITLED_ROW): string {
  // 고유 ID 는 우리가 만든 값이다(접두사는 영숫자) — 수식 막기 대상이 아니다(`USER_TEXT` 밖).
  if (column.type === 'unique_id') return uniqueIdCellText(raw)
  // 만든 · 고친 시각과 사람(PT-3) — 스냅숏이 끼운 글
  if (isAutoMetaType(column.type)) return autoMetaPlainText(raw)
  // 수식(10n-35) — 스냅숏이 계산해 끼운 값. 셀 읽기(`readCell`)를 거치지 않는다
  if (column.type === 'formula') return formulaPlainText(raw)
  // relation(10n-36) — 스냅숏이 엣지에서 읽어 끼운 제목 · 볼 수 없는 개수
  if (column.type === 'relation') return relationPlainText(raw, untitled)
  // rollup(10n-37) — 스냅숏이 계산한 칸
  if (column.type === 'rollup') return rollupPlainText(raw, untitled)
  // 검증(VF-2b) — 값은 셀이지만 셀 읽기(`readCell`)의 타입이 아니다
  if (column.type === 'verification') return verificationPlainText(raw)
  const value = readCell(column.type, raw)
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
      return id === null ? '' : (column.options?.find((option) => option.id === id)?.name ?? '')
    }
    case 'checkbox':
      return value.checkbox ? 'Yes' : 'No'
    case 'date':
      if (value.date === null) return ''
      // 범위는 노션 CSV 처럼 ` → ` 로 잇는다. `end: null` 과 `end` 없음은 같은 뜻이다.
      return value.date.end ? `${value.date.start} → ${value.date.end}` : value.date.start
    // 사람(6g-1) — 이름을 `, ` 로(정본 [보강] 사람 속성 ⑦). 이름은 사람이 정한 글자라 수식 막기 대상이다(`USER_TEXT`)
    case 'people':
      return value.people.map((person) => column.names?.get(person.id) ?? LEFT_USER).join(', ')
    // 다중 선택(PT-1) — 옵션 이름을 `, ` 로(지운 옵션은 뺀다)
    case 'multi_select':
      return value.multi_select.flatMap((ref) => column.options?.find((option) => option.id === ref.id)?.name ?? []).join(', ')
    // URL · 이메일 · 전화(PT-2) — 적힌 글 그대로
    case 'url':
      return value.url
    case 'email':
      return value.email
    case 'phone_number':
      return value.phone_number
    // 파일과 미디어(PT-4) — 파일 이름을 `, ` 로(올린 파일의 주소는 내보내지 않는다) · 바깥 링크(EF-1)는 `이름 (주소)`
    case 'files':
      return value.files.map((f) => ('id' in f ? f.name : `${f.name} (${f.url})`)).join(', ')
    // 장소(MP-1) — `이름 (주소)` · 주소가 없으면 이름
    case 'place':
      return placeText(value.place)
  }
}

/**
 * RFC 4180. 따옴표 · 쉼표 · 줄바꿈이 있으면 따옴표로 감싸고 안의 `"` 는 둘로 쓴다.
 *
 * 앞뒤 공백은 감싸지 않는다 — RFC 4180 은 공백을 필드의 일부로 본다. 처음에는 공백도 감쌌는데
 * 그 규칙을 빼도 python csv 가 같은 칸을 읽었고, 감싸지 않은 공백을 지우는 도구를 실제로 확인하지
 * 못했다. 증명하지 못한 규칙은 남기지 않았다.
 */
/**
 * 글자 표를 CSV 로 — 감사 로그(6d-2)처럼 칸이 모두 글자인 표. **모든 칸에 수식 막기를 건다** — 사람 이름 · 메일 · 설정 값은 남이 쓴 글자다.
 * BOM · CRLF 는 `tableToCsv` 와 같다.
 */
export function textTableToCsv(header: readonly string[], rows: readonly (readonly string[])[]): string {
  const guard = (value: string): string => (FORMULA_LEAD.test(value) ? `'${value}` : value)
  const lines = [header, ...rows].map((cells) => cells.map((cell) => field(guard(cell))).join(','))
  return `${BOM}${lines.join('\r\n')}\r\n`
}

function field(value: string): string {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value
}
