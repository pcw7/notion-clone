/**
 * 관리자 콘텐츠 검색 화면의 순수 부분 — 조건 → 요청 본문 · 문구 (74번 트랙 CS-2 · F-07-15 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 CS-1] [보강 CS-2]
 *
 * 필터를 거르는 것 · 틀린 값을 가르는 것은 서버다(`normalizeAdminContentFilters`) — 화면은 고른 조건을 본문으로 옮길 뿐이고, 서버가 거절하면 그 말을 보인다.
 * 서버 모듈(허가 · 우회 질의)은 가져오지 않는다 — 공개 범위 · 상태 이름과 결과의 타입만(`admin-content-model.ts` 는 순수하다).
 */

import {
  ADMIN_AUDIENCE_LABEL,
  ADMIN_CONTENT_CSV_MAX,
  type AdminAccessEntry,
  type AdminAudience,
  type AdminContentItem,
  type AdminContentStatus,
} from '../../../../lib/search/admin-content-model.ts'

/** 화면이 고른 조건 — 날짜 칸은 입력의 값 그대로(빈 글 = 없음 · YYYY-MM-DD). 상태 `all` 은 거르지 않는다. */
export type AdminContentConditions = {
  readonly query: string
  readonly createdFrom: string
  readonly createdTo: string
  readonly createdBy: string
  readonly audiences: readonly AdminAudience[]
  readonly status: 'all' | AdminContentStatus
}

export const NO_ADMIN_CONDITIONS: AdminContentConditions = { query: '', createdFrom: '', createdTo: '', createdBy: '', audiences: [], status: 'all' }

/** 보내는 본문 — 비어 있는 조건은 싣지 않는다. */
export type AdminContentRequestBody = {
  readonly query: string
  readonly filters: {
    readonly createdFrom?: string
    readonly createdTo?: string
    readonly createdBy?: string
    readonly audiences?: readonly AdminAudience[]
    readonly statuses?: readonly AdminContentStatus[]
  }
  readonly cursor?: string
}

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * 날짜 칸 → 보낼 날(`YYYY-MM-DD` 그대로). 달력에 없는 날이거나 날짜가 아니면 null(서버가 거절하지 않고 칸이 비었다고 본다).
 *
 * 시각으로 바꾸지 않는다(LR-2) — 서버가 그 사람의 계정 시간대(설정 > 기기 쿠키 > UTC)로 그날의 처음 · 끝을 가른다(정본 [보강 LR-1] ⑦). 브라우저가
 * 자정을 계산하면 계정 설정이 이름일 때 기기의 시간대로 갈라 어긋난다.
 */
export function dayBoundary(ymd: string): string | null {
  const text = ymd.trim()
  const m = YMD.exec(text)
  if (m === null) return null
  const at = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])))
  const real = at.getUTCFullYear() === Number(m[1]) && at.getUTCMonth() === Number(m[2]) - 1 && at.getUTCDate() === Number(m[3])
  return real ? text : null
}

/** 만든 때의 양끝이 거꾸로면 바꿔 놓는다(서버는 거꾸로 된 범위를 `invalid_filter` 로 거절한다 — 화면이 먼저 바로잡는다). */
export function orderedDays(from: string, to: string): { readonly from: string; readonly to: string } {
  return from !== '' && to !== '' && from > to ? { from: to, to: from } : { from, to }
}

export function requestBodyOf(c: AdminContentConditions, cursor?: string): AdminContentRequestBody {
  const days = orderedDays(c.createdFrom.trim(), c.createdTo.trim())
  const createdFrom = days.from === '' ? null : dayBoundary(days.from)
  const createdTo = days.to === '' ? null : dayBoundary(days.to)
  const filters: { -readonly [K in keyof AdminContentRequestBody['filters']]: AdminContentRequestBody['filters'][K] } = {}
  if (createdFrom !== null) filters.createdFrom = createdFrom
  if (createdTo !== null) filters.createdTo = createdTo
  if (c.createdBy !== '') filters.createdBy = c.createdBy
  if (c.audiences.length > 0) filters.audiences = c.audiences
  if (c.status !== 'all') filters.statuses = [c.status]
  return { query: c.query.replace(/\s+/g, ' ').trim(), filters, ...(cursor === undefined ? {} : { cursor }) }
}

/** 고른 필터의 수(찾는 말은 세지 않는다) — 빈 결과의 말. */
export function activeAdminFilters(c: AdminContentConditions): number {
  return (
    (c.createdFrom !== '' || c.createdTo !== '' ? 1 : 0) + (c.createdBy !== '' ? 1 : 0) + (c.audiences.length > 0 ? 1 : 0) + (c.status !== 'all' ? 1 : 0)
  )
}

/** "더 보기" 로 받은 쪽을 잇는다 — 그 사이 목록이 바뀌어 앞 쪽의 줄이 다시 와도 한 번만. */
export function appendAdminItems(shown: readonly AdminContentItem[], next: readonly AdminContentItem[]): AdminContentItem[] {
  const seen = new Set(shown.map((i) => i.pageId))
  return [...shown, ...next.filter((i) => !seen.has(i.pageId))]
}

export const ADMIN_CONTENT_WARNING =
  '이 화면은 멤버 · 게스트의 비공개 페이지까지 찾아 보여 줍니다 — 개인의 데이터가 닿을 수 있으니 필요한 때만 쓰세요. 찾을 때마다 감사 로그에 남고, 결과에는 페이지의 본문이 담기지 않습니다(제목 · 위치 · 공개 범위 같은 정보뿐).'

export const ADMIN_CONTENT_SUBMIT_NOTE = '입력만으로는 찾지 않습니다 — Enter 나 "찾기" 를 누를 때만 찾고, 그때마다 감사 로그에 한 줄이 남습니다.'

export const ADMIN_CONTENT_PLAN_REQUIRED = '관리자 콘텐츠 검색은 엔터프라이즈 요금제에서 쓸 수 있습니다.'

/** 서버의 오류 코드 → 말. */
export function adminContentErrorLabel(code: string | undefined): string {
  switch (code) {
    case 'query_too_short':
      return '찾는 말이 너무 짧습니다 — 한글 · 한자는 한 글자, 그 밖의 글자는 두 글자 이상 입력하세요.'
    case 'invalid_filter':
      return '필터 값이 올바르지 않습니다 — 날짜 · 만든 사람 · 공개 범위 · 상태를 다시 확인하세요.'
    case 'plan_required':
      return ADMIN_CONTENT_PLAN_REQUIRED
    case 'forbidden':
      return '이 화면은 워크스페이스 소유자만 쓸 수 있습니다.'
    default:
      return '찾지 못했습니다. 잠시 뒤 다시 시도하세요.'
  }
}

export const ADMIN_CONTENT_TRUNCATED = `${ADMIN_CONTENT_CSV_MAX.toLocaleString('ko-KR')}줄까지만 담겼습니다 — 필터로 나누어 받으세요.`

/** 빈 결과의 말. */
export function emptyAdminContentLabel(filters: number, hasQuery: boolean): string {
  return filters > 0 || hasQuery ? '조건에 맞는 페이지가 없습니다.' : '찾을 페이지가 없습니다.'
}

/** 어디에 걸렸는가 — 본문 조각은 싣지 않는다(걸렸다는 사실만). 둘 다 아니면(필터만 · id 로 찾음) 빈 글. */
export function matchedLabel(matched: AdminContentItem['matched']): string {
  if (matched.title && matched.body) return '제목 · 본문에서'
  if (matched.title) return '제목에서'
  if (matched.body) return '본문에서'
  return ''
}

/** 위치 — 루트 → 부모의 제목 경로(빈 제목은 "제목 없음"). 최상위면 "최상위". */
export function locationLabel(location: AdminContentItem['location']): string {
  return location.length === 0 ? '최상위' : location.map((l) => (l.title.trim() === '' ? '제목 없음' : l.title)).join(' / ')
}

export function adminTitle(title: string): string {
  return title.trim() === '' ? '제목 없음' : title
}

/** 공유 항목 수 — 직접 · 상속. */
export function sharesLabel(item: Pick<AdminContentItem, 'directShares' | 'inheritedShares'>): string {
  return `직접 ${item.directShares} · 상속 ${item.inheritedShares}`
}

export function audienceLabel(audience: AdminAudience): string {
  return ADMIN_AUDIENCE_LABEL[audience]
}

// ── 동작(CS-3) ────────────────────────────────────────────────────────

/** 동작의 서버 오류 코드 → 말. */
export function adminActionErrorLabel(code: string | undefined): string {
  switch (code) {
    case 'not_found':
      return '이 페이지를 찾을 수 없습니다 — 이미 지워졌을 수 있습니다. 다시 찾아 보세요.'
    case 'not_published':
      return '지금 웹에 열려 있지 않습니다 — 이미 취소됐을 수 있습니다.'
    case 'not_in_trash':
      return '휴지통에 있는 페이지가 아닙니다 — 살아 있는 페이지는 영구 삭제하지 않습니다.'
    case 'not_a_trash_root':
      return '상위 페이지와 함께 삭제된 페이지입니다 — 그 상위 페이지를 영구 삭제하세요.'
    case 'not_direct':
      return '이 페이지에 직접 걸린 공유가 아닙니다 — 상위 페이지에서 걸린 공유는 그 상위 페이지에서 회수하세요.'
    case 'would_orphan':
      return '이 페이지를 관리할 수 있는 사람이 아무도 남지 않아 회수할 수 없습니다 — 먼저 다른 사람에게 전체 권한을 주세요.'
    case 'forbidden':
      return '이 동작은 워크스페이스 소유자만 할 수 있습니다.'
    case 'plan_required':
      return ADMIN_CONTENT_PLAN_REQUIRED
    default:
      return '동작하지 못했습니다. 잠시 뒤 다시 시도하세요.'
  }
}

export const ADMIN_ACTION_IRREVERSIBLE = '이 동작은 되돌릴 수 없고, 감사 로그에 남습니다.'

/** 게시 취소의 확인 문구 — 하위 게시로 공개된 페이지면 게시 루트의 제목을 말한다. */
export function unpublishConfirmLabel(item: Pick<AdminContentItem, 'pageId' | 'title' | 'publishRootId' | 'publishRootTitle'>): string {
  const own = adminTitle(item.title)
  if (item.publishRootId !== null && item.publishRootId !== item.pageId) {
    return `"${own}" 은(는) 상위 페이지 "${adminTitle(item.publishRootTitle ?? '')}" 의 웹 게시로 공개되어 있습니다. 게시를 취소하면 그 상위 페이지와 그 아래 모든 페이지가 웹에서 닫힙니다. ${ADMIN_ACTION_IRREVERSIBLE}`
  }
  return `"${own}" 의 웹 게시를 취소하면 공개 주소가 닫히고 그 아래 하위 페이지도 함께 닫힙니다. ${ADMIN_ACTION_IRREVERSIBLE}`
}

export function purgeConfirmLabel(item: Pick<AdminContentItem, 'title'>): string {
  return `"${adminTitle(item.title)}" 을(를) 보관 기간을 기다리지 않고 지금 영구 삭제합니다 — 되살릴 수 없습니다. ${ADMIN_ACTION_IRREVERSIBLE}`
}

/** 공유 항목의 이름 — 사람은 이름(이메일) · 그룹 · 팀스페이스 · 워크스페이스 모두. */
export function principalLabel(entry: Pick<AdminAccessEntry, 'principalType' | 'name' | 'email'>): string {
  switch (entry.principalType) {
    case 'workspace_everyone':
      return '워크스페이스 모두'
    case 'group':
      return `그룹 ${entry.name ?? ''}`.trim()
    case 'teamspace':
      return `팀스페이스 ${entry.name ?? ''}`.trim()
    case 'user':
      return `${entry.name ?? '(이름 없음)'}${entry.email === null ? '' : ` (${entry.email})`}`
  }
}

export function revokeConfirmLabel(item: Pick<AdminContentItem, 'title'>, entry: Pick<AdminAccessEntry, 'principalType' | 'name' | 'email'>): string {
  return `"${adminTitle(item.title)}" 에서 ${principalLabel(entry)} 의 접근을 회수합니다 — 그 사람(들)은 이 페이지를 더 볼 수 없게 됩니다. ${ADMIN_ACTION_IRREVERSIBLE}`
}

/** 동작 뒤 줄을 바꾼다 — 같은 페이지의 줄을 새 것으로(없으면 그대로). */
export function replaceAdminItem(shown: readonly AdminContentItem[], next: AdminContentItem): AdminContentItem[] {
  return shown.map((i) => (i.pageId === next.pageId ? next : i))
}

/** 영구 삭제 뒤 그 줄을 뺀다. */
export function removeAdminItem(shown: readonly AdminContentItem[], pageId: string): AdminContentItem[] {
  return shown.filter((i) => i.pageId !== pageId)
}
