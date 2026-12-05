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

export const AI_BUILD_ENTRY_LABEL = 'AI로 만들기'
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
export function buildFailureMessage(failure: BuildFailure | null | undefined): string {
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
      return '만들지 못했습니다. 아무것도 만들어지지 않았습니다.'
    case 'not_found':
    case 'forbidden':
      return '여기에 만들 수 없습니다.'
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

/** 첫 프로퍼티(제목)는 지울 수 없다. */
export function canRemoveProperty(index: number): boolean {
  return index > 0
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
