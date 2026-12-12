/**
 * AI 로 데이터베이스 만들기 — 화면의 문구 · 요청 본문 (76번 트랙 BA-2 · F-10-15 · 순수 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BA-1] ⑤ · [보강 BA-2]
 *
 * 서버의 실패 코드(`build-http.ts`)를 한국어로 옮기고, 사람이 미리보기에서 고친 구조를 적용 요청의 본문으로 만든다.
 * 서버가 본문의 `spec` 을 다시 정규화하므로 여기서는 지운 것 · 고친 이름만 반영하면 된다.
 */

import { aiBusyMessage, aiLimitMessage } from './settings/ai-messages.ts'
import { TYPE_LABEL } from '../../../lib/database/property-type-label.ts'

/** 설명 칸의 상한(서버 `BUILD_MAX_PROMPT` 와 같다 — 넘기면 서버가 `input_too_long`). */
export const AI_BUILD_PROMPT_MAX = 2000

/** 예시 칩 — 누르면 설명 칸을 채운다. */
export const AI_BUILD_EXAMPLES: readonly string[] = ['프로젝트 관리', '독서 기록', '채용 지원자 관리']

/** 창의 모드 — 새 데이터베이스 만들기(BA-2) · 있는 데이터베이스에 더하기(BA-4 · 추가만). */
export type BuildMode = 'create' | 'extend'

// 진입 단추의 이름은 `ai-build-labels.ts`(BD-3 — 단추가 문구 모듈 전체를 끌지 않게) — 여기서도 그대로 내보낸다
export { AI_BUILD_ENTRY_LABEL, AI_EXTEND_ENTRY_LABEL } from './ai-build-labels.ts'
export const AI_EXTEND_NOTHING_TO_ADD = '더할 것이 없습니다 — 설명을 바꿔 보세요.'
export const AI_EXTEND_COST_NOTE = '제안을 받을 때마다 AI 응답 1회를 씁니다. 있는 속성 · 뷰는 고치거나 지우지 않고 새것만 더합니다. 추가를 누르기 전까지 아무것도 바뀌지 않습니다.'
export const AI_EXTEND_EXAMPLES: readonly string[] = ['우선순위와 마감일', '진행 상태와 담당자', '일정을 보는 캘린더']
export const AI_EXTEND_EMPTY_NOTE = '더할 프로퍼티와 뷰를 모두 지웠습니다. 추가할 것이 없습니다.'

/** 창의 말 — 모드마다 다른 글을 한곳에 둔다. */
export function buildDialogText(mode: BuildMode): {
  readonly title: string
  readonly promptLabel: string
  readonly placeholder: string
  readonly costNote: string
  readonly examples: readonly string[]
  readonly propsHead: string | null
  readonly viewsHead: string | null
  readonly apply: string
  readonly applying: string
} {
  return mode === 'extend'
    ? {
        title: 'AI로 속성 · 뷰 추가',
        promptLabel: '더할 속성 · 뷰 설명',
        placeholder: '이 데이터베이스에 어떤 속성이나 뷰를 더할지 적어 주세요.',
        costNote: AI_EXTEND_COST_NOTE,
        examples: AI_EXTEND_EXAMPLES,
        propsHead: '더할 프로퍼티',
        viewsHead: '더할 뷰',
        apply: '추가',
        applying: '추가하는 중…',
      }
    : {
        title: 'AI로 데이터베이스 만들기',
        promptLabel: '만들 데이터베이스 설명',
        placeholder: '어떤 데이터베이스가 필요한지 적어 주세요.',
        costNote: AI_BUILD_COST_NOTE,
        examples: AI_BUILD_EXAMPLES,
        propsHead: null,
        viewsHead: null,
        apply: '만들기',
        applying: '만드는 중…',
      }
}

/** "이미 있어" 빠진 까닭(더하기 전용) — 그 밖의 까닭은 "만들 수 없어" 다. */
export function isAlreadyThere(reason: string | undefined): boolean {
  return reason === 'exists' || reason === 'title_exists'
}

/** 뺀 것 목록의 머리 — 만들기는 늘 "만들 수 없어 뺀 것". 더하기는 까닭이 모두 "이미 있음"이면 "이미 있어 뺀 것" · 섞이면 "뺀 것". */
export function droppedHeading(mode: BuildMode, reasons: readonly (string | undefined)[]): string {
  if (mode === 'create' || reasons.length === 0) return '만들 수 없어 뺀 것'
  const there = reasons.filter(isAlreadyThere).length
  if (there === reasons.length) return '이미 있어 뺀 것'
  if (there === 0) return '만들 수 없어 뺀 것'
  return '이미 있거나 만들 수 없어 뺀 것'
}

/** 뺀 것의 까닭 글 — 서버의 `message` 가 있으면 그것 · 없으면(옛 서버) 코드로 짓는다. */
export function droppedReasonText(reason: string | undefined, message: string): string {
  if (message !== '') return message
  if (reason === 'exists') return '같은 이름의 속성이 이미 있어 뺐습니다. 있는 속성은 고치지 않습니다.'
  if (reason === 'title_exists') return '제목 속성은 이미 있어 뺐습니다.'
  return '만들 수 없어 뺐습니다.'
}
export const AI_BUILD_COST_NOTE = '제안을 받을 때마다 AI 응답 1회를 씁니다. 제안은 만들기를 누르기 전까지 아무것도 만들지 않습니다.'
export const AI_BUILD_VIEWS_EMPTY_NOTE = '뷰를 모두 지우면 표 하나를 만듭니다.'

/** 남은 글자 — 음수가 되지 않는다. */
export function promptRemaining(text: string): number {
  return Math.max(0, AI_BUILD_PROMPT_MAX - text.length)
}

/** 보낼 수 있는 설명인가(비어 있지 않고 상한 안). */
export function promptSendable(text: string): boolean {
  const t = text.trim()
  return t !== '' && text.length <= AI_BUILD_PROMPT_MAX
}

export type BuildFailure = {
  readonly error?: unknown
  readonly limit?: unknown
  readonly resetsAt?: unknown
  readonly retryAfter?: unknown
}

/**
 * 실패 코드 → 한국어. 한도 · 바쁨은 기존 AI 문구를 그대로 쓴다. 모르는 코드는 일반 문구 — 서버의 말(공급자의 원문)을 싣지 않는다.
 * `stopped` 는 사람이 멈춘 것이라 오류가 아니다(빈 글 — 화면은 문구를 띄우지 않는다).
 */
export function buildFailureMessage(failure: BuildFailure | null | undefined, mode: BuildMode = 'create'): string {
  const code = typeof failure?.error === 'string' ? failure.error : ''
  switch (code) {
    case 'ai_limit_reached':
      return aiLimitMessage(typeof failure?.limit === 'string' ? failure.limit : '', typeof failure?.resetsAt === 'string' ? failure.resetsAt : null)
    case 'ai_busy':
      return aiBusyMessage(typeof failure?.retryAfter === 'number' ? failure.retryAfter : null)
    case 'ai_disabled':
      return '워크스페이스 소유자가 AI 를 켜야 합니다.'
    case 'ai_unavailable':
      return '운영자가 AI 를 설정하지 않았습니다.'
    case 'unparseable':
      return '제안을 읽지 못했습니다. 다시 시도해 주세요.'
    case 'input_too_long':
      return `설명이 너무 깁니다. ${AI_BUILD_PROMPT_MAX.toLocaleString('ko-KR')}자 안으로 줄여 주세요.`
    case 'stopped':
      return ''
    case 'discarded':
      return '이미 버린 제안입니다. 다시 제안을 받아 주세요.'
    case 'build_failed':
      return mode === 'extend' ? '더하지 못했습니다. 아무것도 바뀌지 않았습니다.' : '만들지 못했습니다. 아무것도 만들어지지 않았습니다.'
    case 'nothing_to_add':
      return AI_EXTEND_NOTHING_TO_ADD
    case 'not_found':
    case 'forbidden':
      return mode === 'extend' ? '이 데이터베이스의 구조를 고칠 수 없습니다.' : '여기에 만들 수 없습니다.'
    case 'ai_provider_failed':
      return 'AI 서비스에서 답을 받지 못했습니다. 잠시 뒤 다시 시도해 주세요.'
    default:
      return '처리하지 못했습니다. 잠시 뒤 다시 시도해 주세요.'
  }
}

/** 연결 자체가 실패했다(요청이 서버에 닿지 못함). */
export const AI_BUILD_NETWORK_ERROR = '연결에 실패했습니다.'


/** 프로퍼티 타입의 이름 라벨(데이터베이스 화면과 같은 `TYPE_LABEL` — `lib/database/property-type-label.ts` 하나). 모르는 타입은 원문. */
export function propertyTypeLabel(type: string): string {
  return (TYPE_LABEL as Readonly<Record<string, string>>)[type] ?? type
}

const VIEW_LABEL: Readonly<Record<string, string>> = {
  table: '표',
  board: '보드',
  list: '리스트',
  gallery: '갤러리',
  calendar: '캘린더',
  timeline: '타임라인',
}

export function viewTypeLabel(type: string): string {
  return VIEW_LABEL[type] ?? type
}

// ── 제안 · 고친 구조 ────────────────────────────────────────────────────

export type ProposedOption = { readonly name: string; readonly color?: string }
export type ProposedProperty = { readonly name: string; readonly type: string; readonly options?: readonly ProposedOption[] }
export type ProposedView = { readonly name: string; readonly type: string; readonly groupBy?: string; readonly dateProperty?: string }
export type ProposedSpec = { readonly name: string; readonly icon?: string; readonly properties: readonly ProposedProperty[]; readonly views: readonly ProposedView[] }

/** 미리보기에서 고치는 상태 — 프로퍼티 · 뷰는 처음 이름(`was`)을 들고 있어 이름을 바꿔도 뷰의 참조를 따라간다. */
export type DraftProperty = ProposedProperty & { readonly was: string; readonly removed: boolean }
export type DraftView = ProposedView & { readonly removed: boolean }
export type Draft = { readonly name: string; readonly icon?: string; readonly properties: readonly DraftProperty[]; readonly views: readonly DraftView[] }

/** 서버의 제안 → 고칠 수 있는 상태. */
export function draftOf(spec: ProposedSpec): Draft {
  return {
    name: spec.name,
    ...(spec.icon === undefined ? {} : { icon: spec.icon }),
    properties: spec.properties.map((p) => ({ ...p, was: p.name, removed: false })),
    views: spec.views.map((v) => ({ ...v, removed: false })),
  }
}

/** 더하기의 제안 꼴 — 이름 · 아이콘이 없다(서버가 넣으면 `invalid_input`). */
export type ProposedExtend = { readonly properties: readonly ProposedProperty[]; readonly views: readonly ProposedView[] }

/** 더하기 제안 → 고칠 수 있는 상태(`name` 은 비어 있고 쓰지 않는다). */
export function extendDraftOf(spec: ProposedExtend): Draft {
  return draftOf({ name: '', properties: spec.properties, views: spec.views })
}

/** 만들기는 첫 프로퍼티(제목)를 지울 수 없다. 더하기의 프로퍼티는 모두 새것이라 지울 수 있다. */
export function canRemoveProperty(index: number, mode: BuildMode = 'create'): boolean {
  return mode === 'extend' || index > 0
}

/** 더하기에서 프로퍼티 · 뷰를 모두 지웠는가 — "추가" 가 잠기고 안내가 선다. */
export function nothingLeftToAdd(draft: Draft): boolean {
  return draft.properties.every((p) => p.removed) && draft.views.every((v) => v.removed)
}

/**
 * 고친 구조 → 더하기 적용의 본문 — `{ spec: { properties, views } }`(이름 · 아이콘 없음). 지운 것은 빠지고 새 프로퍼티의 고친 이름이 실린다.
 * 뷰의 짝은 **있는 프로퍼티 이름도** 가리킬 수 있어, 새 프로퍼티가 아닌 이름은 그대로 두고 새 프로퍼티의 이름만 따라간다.
 */
export function buildExtendApplyBody(draft: Draft): { spec: ProposedExtend } {
  const { spec } = buildApplyBody(draft)
  return { spec: { properties: spec.properties, views: spec.views } }
}

/** 지우지 않고 남은 뷰가 하나도 없는가 — 서버가 표 하나를 만든다는 안내를 낸다. */
export function allViewsRemoved(draft: Draft): boolean {
  return draft.views.every((v) => v.removed)
}

/**
 * 고친 구조 → 적용 요청의 본문. 지운 프로퍼티 · 뷰는 빠지고, 고친 이름이 실린다. 뷰의 `groupBy` · `dateProperty` 는 이름으로 가리키므로 이름을
 * 바꾼 프로퍼티를 따라간다(지운 프로퍼티를 가리키면 그대로 두어 서버가 표로 바꾸게 한다 — `board_as_table` · `no_date`).
 */
export function buildApplyBody(draft: Draft, place: { teamspaceId?: string | null } = {}): { spec: ProposedSpec; teamspaceId?: string } {
  const rename = new Map(draft.properties.map((p) => [p.was, p.name]))
  const follow = (ref: string | undefined): string | undefined => (ref === undefined ? undefined : (rename.get(ref) ?? ref))
  const properties: ProposedProperty[] = draft.properties
    .filter((p) => !p.removed)
    .map((p) => ({ name: p.name, type: p.type, ...(p.options === undefined ? {} : { options: p.options }) }))
  const views: ProposedView[] = draft.views
    .filter((v) => !v.removed)
    .map((v) => ({
      name: v.name,
      type: v.type,
      ...(v.groupBy === undefined ? {} : { groupBy: follow(v.groupBy)! }),
      ...(v.dateProperty === undefined ? {} : { dateProperty: follow(v.dateProperty)! }),
    }))
  const spec: ProposedSpec = { name: draft.name, ...(draft.icon === undefined ? {} : { icon: draft.icon }), properties, views }
  return place.teamspaceId ? { spec, teamspaceId: place.teamspaceId } : { spec }
}
