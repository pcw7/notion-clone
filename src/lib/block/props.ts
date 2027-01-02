/**
 * 본문 블록의 속성 정화 — 잔여 묶음 8a-2 (정본 §3.4 [보강] 코드 블록 ⑧ · DOM · DB 없음)
 *
 * 협업 참여자는 검증을 거치지 않고 Y.Doc 에 무엇이든 쓸 수 있다(본문 저장 API 만 `validateDoc` 을 지난다). 모양이 틀린 캡션 하나
 * — 원소가 객체가 아니거나(`[null]`) `plain_text` 가 문자열이 아닌 런 — 가 투영의 색인(`toPlainText`)과 복제에서 던져 **그 페이지의
 * 투영을 영구히** 멈췄다(로그는 지우지 않는다 — S1 · 8a-2 조사의 프로브). bigint 하나도 같다 — 행(jsonb)에 쓰는 직렬화가 던진다.
 * 그래서 본문을 읽을 때(정규화) 속성을 여기서 정화하고, 고친 것은 수선이 Y.Doc 에 써 모두에게 퍼진다(`normalize.ts` 의
 * `invalid_props_dropped` · `repair.ts`).
 *
 *   · JSON 안전(모든 타입): JSON 으로 나타낼 수 없는 값은 뺀다(`jsonSafe`). 하위 페이지 참조 · `unsupported` 도 — 행이 jsonb 라서
 *     어차피 보존할 수 없는 값이다
 *   · 캡션(레지스트리 `hasCaption` — 이미지 · 코드): 배열이 아니면 키를 지운다 · 계약을 어긴 런은 글자만 살리고 `plain_text` 는 다시
 *     계산한다(`sanitizeRichText`) · 빈 배열은 그대로 둔다(노션 API 가 `caption: []` 을 돌려준다 — 뜻이 같은 값을 고쳐 쓰지 않는다)
 *   · 언어(레지스트리 `plainText` — 코드): 문자열이 아니거나 비었거나 64자를 넘으면 지운다
 *   · 식(레지스트리 `expression` — 블록 수식 · Phase 2 1a): 문자열이 아니거나 공백뿐이면 지우고, `MAX_EQUATION_LENGTH` 를 넘으면 자른다
 *     (지우면 쓴 식을 통째로 잃는다 — 넘는 것은 입력칸을 거치지 않은 쓰기뿐이다)
 *   · 표의 머리 플래그(레지스트리 `childrenInContent` — 심플 테이블 · Phase 2 1d): `has_column_header` · `has_row_header` 가 참 거짓이
 *     아니면 지운다(거짓과 같다) · 열 폭 `column_widths`(TW-1)는 모양만 — 배열이 아니거나 모두 null 이면 지우고, 칸은 범위 안의 정수 또는
 *     null(열 수에 맞추는 것은 정규화 · 그리기 — 여기서는 열 수를 모른다) · 열 색 `column_colors`(TB-2)도 같다(모르는 색은 null).
 *     행의 `row_color` 는 모르는 색 · `default` 면 지운다
 *   · 콜아웃 아이콘(디자인-4c — 정본 §3.4 [보강] 콜아웃 아이콘 ③): 콜아웃의 `icon` 이 이모지 아이콘 모양이 아니면 지운다(화면은 💡).
 *     다른 타입의 `icon` 은 건드리지 않는다
 *   · 토글 제목(TH-1 · 정본 [보강 TH-1] ①): `is_toggleable` 은 제목 1~3 의 `true` 만 남기고 나머지는 지운다(거짓을 저장하지 않는다)
 *   · 번호 목록(LN-1): `list_format` 은 허용 값 · `list_start_index` 는 0~9999 정수(1 제외)만, 다른 타입의 두 키는 지운다
 *   · 동기화 블록(SB-1 · 정본 [보강 SB-0] ④): `synced_from` 하나만 남기고(`null` 은 지운다 · 대문자 uuid 는 소문자로), 다른 모든 타입의
 *     `synced_from` 은 지운다 — 참조 · `unsupported` 도(행이 CHECK `ck_synced_from_shape` 을 지난다)
 *   · format: `normalizeFormat`(타입이 받지 않는 색 · 코드가 아닌 타입의 `code_wrap` · `true` 가 아닌 `code_wrap` · 인용의 `'large'` 가 아닌 `quote_size`) ·
 *     Mermaid 가 아닌 코드의 `code_view`(MM-1 — 언어를 알아야 해 여기서 지운다)
 *   · 하위 페이지 참조 · `unsupported` 는 JSON 안전만 — 앞은 다른 페이지의 것이고, 뒤는 모르는 타입의 원본 보존이다. 하나 예외:
 *     하위 페이지 참조의 `format` 에서 **페이지 아이콘**(`page_icon` · 8c-1)은 뺀다 — 아이콘은 그 페이지 행의 것이고 본문은 싣지
 *     않는다(볼 수 없는 하위 페이지의 아이콘이 부모 본문을 타고 퍼진다 — 정본 §3.4 [보강] 페이지 아이콘 ③). 커버(`page_cover` · PC-1)도
 *     같다. 다른 타입은 `normalizeFormat`
 *     이 뺀다
 *
 * **던지지 않는다**(정규화는 전체 함수다) — 그래서 값을 `JSON.stringify` 로 비교하지 않는다(bigint 에서 던진다). 규칙이 실제로 바꾼
 * 것만 센다. 바뀐 것이 없으면 **같은 객체**를 돌려준다 — 정규화는 읽을 때마다 돈다.
 */

import { isPlainRecord, jsonSafe } from '../contracts/json-safe.ts'
import { sanitizeRichText } from '../contracts/rich-text.ts'
import { isListFormat, LIST_FORMAT_KEY, LIST_START_KEY, listStartOf, NUMBERED_TYPE } from './list-marker.ts'
import { codeLanguageOf, MAX_CODE_LANGUAGE_LENGTH } from './code.ts'
import { clampExpression } from './equation.ts'
import { BUTTON_TYPE, clampButtonLabel, COPIED_FROM_KEY, copiedFromOf } from './button.ts'
import {
  cleanColumnColors,
  cleanColumnWidths,
  COLUMN_COLORS_KEY,
  COLUMN_HEADER_KEY,
  COLUMN_WIDTHS_KEY,
  ROW_COLOR_KEY,
  ROW_HEADER_KEY,
  sameColumnList,
  TABLE_ROW_TYPE,
  tableColorOf,
} from './table.ts'
import { CALLOUT_ICON_KEY, CALLOUT_TYPE, isCalloutIcon } from './callout.ts'
import { AI_BLOCK_TYPE, sanitizeAiBlockProps } from './ai-block.ts'
import { sanitizeSyncedBlockProps, SYNCED_BLOCK_TYPE, SYNCED_FROM_KEY } from './synced-block.ts'
import { isHeadingType, isRefType, normalizeFormat, PAGE_TYPE, specOf, TOGGLEABLE_KEY, UNSUPPORTED_TYPE, type BlockFormat, type BlockType } from './types.ts'
import { PAGE_ICON_KEY } from './page-icon.ts'
import { PAGE_COVER_KEY, PAGE_COVER_POSITION_KEY } from './page-cover.ts'
import { PAGE_APPEARANCE_KEYS } from './page-appearance.ts'
import { LINK_PAGE_KEY, LINK_TO_PAGE_TYPE, linkedPageIdOf } from './link-to-page-block.ts'

export type SanitizedAttrs = {
  readonly props: Record<string, unknown>
  readonly format: BlockFormat
  /** 무엇이든 고쳤는가. */
  readonly changed: boolean
}

/** JSON 안전하게 거른 객체 — 객체가 아니게 되면 빈 객체. */
function safeRecord(value: Record<string, unknown>): Record<string, unknown> {
  const safe = jsonSafe(value)
  return isPlainRecord(safe) ? safe : {}
}

/** 키 집합과 값(같은 참조)이 같은가 — `normalizeFormat` 은 키를 지우기만 한다. */
function shallowSame(a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>): boolean {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && Object.is(a[key], b[key]))
}

export function sanitizeBlockAttrs(type: BlockType, props: Record<string, unknown>, format: BlockFormat): SanitizedAttrs {
  let nextProps = safeRecord(props)
  const safeFormat = safeRecord(format) as BlockFormat
  // 동기화 블록(SB-1) — `synced_from` 은 동기화 블록에만 산다(SY2 · CHECK `ck_synced_from_shape`). 다른 타입에 남으면 투영이 CHECK 에 걸려
  // 그 페이지의 투영이 영구히 멈춘다 — 참조 · `unsupported` 도 지운다(그 행도 같은 CHECK 을 지난다). 동기화 블록은 그 키 하나만 남긴다.
  if (type === SYNCED_BLOCK_TYPE) nextProps = sanitizeSyncedBlockProps(nextProps)
  else if (Object.hasOwn(nextProps, SYNCED_FROM_KEY)) {
    nextProps = { ...nextProps }
    delete nextProps[SYNCED_FROM_KEY]
  }
  // 버튼 복제 표시(BB-1)는 버튼 블록에만 산다 — 다른 타입에 남으면 지운다 · 버튼의 것은 uuid 모양일 때만 남긴다
  if (Object.hasOwn(nextProps, COPIED_FROM_KEY) && (type !== BUTTON_TYPE || copiedFromOf(nextProps) === null)) {
    nextProps = { ...nextProps }
    delete nextProps[COPIED_FROM_KEY]
  } else if (type === BUTTON_TYPE && copiedFromOf(nextProps) !== null && nextProps[COPIED_FROM_KEY] !== copiedFromOf(nextProps)) {
    nextProps = { ...nextProps, [COPIED_FROM_KEY]: copiedFromOf(nextProps) }
  }
  // 페이지 커버(PC-1)도 같다 — 그 페이지 행의 모습이다(정본 §3.4 [보강 PC-1] ③)
  if (type === PAGE_TYPE && [PAGE_ICON_KEY, PAGE_COVER_KEY, PAGE_COVER_POSITION_KEY, ...PAGE_APPEARANCE_KEYS].some((key) => Object.hasOwn(safeFormat, key))) {
    const rest: BlockFormat = { ...safeFormat }
    delete rest[PAGE_ICON_KEY]
    delete rest[PAGE_COVER_KEY]
    delete rest[PAGE_COVER_POSITION_KEY]
    for (const key of PAGE_APPEARANCE_KEYS) delete rest[key]
    return { props: nextProps, format: rest, changed: true }
  }
  // 참조(하위 페이지 · 인라인 데이터베이스 — I-1)와 모르는 타입은 레지스트리의 속성 규칙을 대지 않는다 — 내용은 그 블록의 것이다
  if (isRefType(type) || type === UNSUPPORTED_TYPE) {
    return { props: nextProps, format: safeFormat, changed: nextProps !== props || safeFormat !== format }
  }
  const spec = specOf(type)

  const edit = (): Record<string, unknown> => {
    if (nextProps === props) nextProps = { ...props }
    return nextProps
  }

  // 토글 제목(TH-1) — `is_toggleable` 은 제목 1~3 의 `true` 만 남는다(거짓 · 없음은 같은 뜻 — 거짓을 저장하지 않는다). 다른 값 · 다른
  // 타입의 같은 키는 지운다(협업 참여자 · 옛 클라이언트가 쓸 수 있다 — 문자열 "true" 가 토글이 되면 화면마다 갈린다).
  if (Object.hasOwn(nextProps, TOGGLEABLE_KEY) && !(isHeadingType(type) && nextProps[TOGGLEABLE_KEY] === true)) {
    delete edit()[TOGGLEABLE_KEY]
  }

  // 번호 목록의 모양 · 시작 번호(LN-1) — 번호 목록에만, 허용 값만(1 은 저장하지 않는다). 자동과 같은 모양도 사람이 고른 값이면 남긴다.
  if (Object.hasOwn(nextProps, LIST_FORMAT_KEY) && (type !== NUMBERED_TYPE || !isListFormat(nextProps[LIST_FORMAT_KEY]))) {
    delete edit()[LIST_FORMAT_KEY]
  }
  if (Object.hasOwn(nextProps, LIST_START_KEY) && (type !== NUMBERED_TYPE || listStartOf(nextProps) === null || nextProps[LIST_START_KEY] === 1)) {
    delete edit()[LIST_START_KEY]
  }

  if (spec.hasCaption && 'caption' in nextProps) {
    const caption = sanitizeRichText(nextProps.caption)
    if (caption === null) delete edit().caption
    else if (caption !== nextProps.caption) edit().caption = caption
  }

  if (spec.plainText && 'language' in nextProps) {
    const language = nextProps.language
    if (typeof language !== 'string' || language.trim() === '' || language.length > MAX_CODE_LANGUAGE_LENGTH) {
      delete edit().language
    }
  }

  if (spec.expression && 'expression' in nextProps) {
    const expression = nextProps.expression
    if (typeof expression !== 'string' || expression.trim() === '') delete edit().expression
    else if (clampExpression(expression) !== expression) edit().expression = clampExpression(expression)
  }

  // 페이지 링크(LB-1) — 가리키는 칸은 소문자 uuid 만. 아니면 지운다(화면은 "볼 수 없는 페이지" · 엣지는 없다).
  if (type === LINK_TO_PAGE_TYPE && LINK_PAGE_KEY in nextProps) {
    const id = linkedPageIdOf(nextProps)
    if (id === null) delete edit()[LINK_PAGE_KEY]
    else if (nextProps[LINK_PAGE_KEY] !== id) edit()[LINK_PAGE_KEY] = id
  }

  if (spec.label && 'label' in nextProps) {
    const label = nextProps.label
    if (typeof label !== 'string' || label.trim() === '') delete edit().label
    else if (clampButtonLabel(label) !== label) edit().label = clampButtonLabel(label)
  }

  if (spec.childrenInContent) {
    for (const key of [COLUMN_HEADER_KEY, ROW_HEADER_KEY]) {
      if (key in nextProps && typeof nextProps[key] !== 'boolean') delete edit()[key]
    }
    // 열 폭(TW-1) — 모양만(열 수는 여기서 모른다 · 열 수에 맞추는 것은 정규화 · 그리기). 배열이 아니거나 모두 null 이면 키를 뺀다.
    if (COLUMN_WIDTHS_KEY in nextProps) {
      const widths = cleanColumnWidths(nextProps[COLUMN_WIDTHS_KEY])
      if (widths === null) delete edit()[COLUMN_WIDTHS_KEY]
      else if (!sameColumnList(nextProps[COLUMN_WIDTHS_KEY], widths)) edit()[COLUMN_WIDTHS_KEY] = widths
    }
    // 열 색(TB-2) — 폭과 같은 규칙. 모르는 색은 null.
    if (COLUMN_COLORS_KEY in nextProps) {
      const colors = cleanColumnColors(nextProps[COLUMN_COLORS_KEY])
      if (colors === null) delete edit()[COLUMN_COLORS_KEY]
      else if (!sameColumnList(nextProps[COLUMN_COLORS_KEY], colors)) edit()[COLUMN_COLORS_KEY] = colors
    }
  }

  // 행 색(TB-2) — 모르는 색 · `default` 는 키를 뺀다.
  if (type === TABLE_ROW_TYPE && ROW_COLOR_KEY in nextProps && tableColorOf(nextProps[ROW_COLOR_KEY]) === null) delete edit()[ROW_COLOR_KEY]

  if (type === CALLOUT_TYPE && CALLOUT_ICON_KEY in nextProps && !isCalloutIcon(nextProps[CALLOUT_ICON_KEY])) {
    delete edit()[CALLOUT_ICON_KEY]
  }

  // AI 블록(AI-5) — 종류 · 지시 · 시각 · 해시의 모양(`block/ai-block.ts`)
  if (type === AI_BLOCK_TYPE) {
    const clean = sanitizeAiBlockProps(nextProps)
    if (clean !== nextProps) nextProps = clean
  }

  const normalized = normalizeFormat(type, safeFormat)
  // 코드 보기(MM-1)는 Mermaid 코드의 것이다 — 언어를 바꾸면 사라진다(되돌리면 기본).
  if ('code_view' in normalized && codeLanguageOf(nextProps)?.toLowerCase() !== 'mermaid') delete normalized.code_view
  const nextFormat = shallowSame(normalized, safeFormat) ? safeFormat : normalized
  return { props: nextProps, format: nextFormat, changed: nextProps !== props || nextFormat !== format }
}
