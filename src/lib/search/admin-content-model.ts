/**
 * 관리자 콘텐츠 검색 — 순수한 부분: 공개 범위(audience) · 필터 다듬기 · CSV (74번 트랙 CS-1 · F-07-15 · 순수)
 *
 * 정본: 00-canonical-data-model.md [보강 CS-1]
 *       07-search-navigation.md F-07-15 *"관리자 콘텐츠 검색 · 감사는 `effective()` 의 항이 아니라 별도 경로"*
 *
 * DB · 서버 모듈을 가져오지 않는다 — 화면(CS-2)이 같은 말을 쓴다. 우회 질의 · 허가(`AdminContentGrant`)는 `admin-content.ts` 에 있다.
 *
 * ── 공개 범위(audience) ──────────────────────────────────────────────
 * 가장 넓은 것 하나. 사다리: `public`(웹 게시 중) > `external`(게스트 사용자에게 걸린 공유) > `internal`(멤버 · 그룹 · 팀스페이스 · 워크스페이스
 * 모두에게 걸린 공유 — 만든 사람 자신은 세지 않는다) > `private`(만든 사람뿐). 상속된 공유도 센다(SQL 이 `ancestor_path` 로 모은다 —
 * 여기서는 모인 항목을 받는다). SQL 의 CASE 와 같은 사다리다 — `admin-content.db.test.ts` 가 둘이 같은 말을 하는지 본다.
 */

import { textTableToCsv } from '../export/csv.ts'
import { isUuid } from '../ids.ts'

export const ADMIN_AUDIENCES = ['public', 'external', 'internal', 'private'] as const
export type AdminAudience = (typeof ADMIN_AUDIENCES)[number]

export const ADMIN_AUDIENCE_LABEL: Readonly<Record<AdminAudience, string>> = {
  public: '웹 공개',
  external: '외부(게스트)',
  internal: '워크스페이스 안',
  private: '비공개',
}

export const ADMIN_STATUSES = ['live', 'trashed'] as const
export type AdminContentStatus = (typeof ADMIN_STATUSES)[number]
export const ADMIN_STATUS_LABEL: Readonly<Record<AdminContentStatus, string>> = { live: '살아 있음', trashed: '휴지통' }

/** 한 번에 읽는 쪽 크기. */
export const ADMIN_CONTENT_PAGE = 50
/** CSV 한 번에 담는 상한 — 감사 CSV · 콘텐츠 분석 CSV 와 같다. */
export const ADMIN_CONTENT_CSV_MAX = 10_000
/** 감사에 싣는 질의 글의 상한. */
export const ADMIN_QUERY_AUDIT_MAX = 200

// ── 공개 범위 ─────────────────────────────────────────────────────────

/** 한 페이지에 걸린 공유 항목 하나(직접 · 상속 모두). */
export type ShareEntry = {
  readonly principalType: 'user' | 'group' | 'teamspace' | 'workspace_everyone'
  /** `user` 일 때 그 사람의 이 워크스페이스에서의 역할 — 멤버가 아니면 null. 사람이 아닌 주체는 null. */
  readonly memberRole: string | null
  /** 그 항목의 사람이 이 페이지를 만든 사람이다(만든 사람 자신의 항목은 공유로 세지 않는다). */
  readonly isCreator: boolean
}

export type AudienceFacts = { readonly published: boolean; readonly external: boolean; readonly internal: boolean }

/** 사다리 — 가장 넓은 칸 하나. */
export function audienceOf(facts: AudienceFacts): AdminAudience {
  if (facts.published) return 'public'
  if (facts.external) return 'external'
  if (facts.internal) return 'internal'
  return 'private'
}

/** 공유 항목들 → 사실 둘(외부 · 내부). 게스트이거나 멤버가 아닌 사람은 외부 · 그 밖의 사람 · 그룹 · 팀스페이스 · 모두는 내부. */
export function factsOfEntries(entries: readonly ShareEntry[], published: boolean): AudienceFacts {
  let external = false
  let internal = false
  for (const entry of entries) {
    if (entry.principalType !== 'user') {
      internal = true
      continue
    }
    if (entry.isCreator) continue
    if (entry.memberRole === null || entry.memberRole === 'guest') external = true
    else internal = true
  }
  return { published, external, internal }
}

export function audienceOfEntries(entries: readonly ShareEntry[], published: boolean): AdminAudience {
  return audienceOf(factsOfEntries(entries, published))
}

// ── 필터 ──────────────────────────────────────────────────────────────

export type AdminContentFilters = {
  /**
   * 만든 때의 범위(양끝 포함) — 없으면 null. 값은 시각(ISO)이거나 날(`YYYY-MM-DD`)이다. 날이면 보는 사람의 시간대로 그날의 처음(`createdFrom`) ·
   * 끝(`createdTo`)이다(LR-1 · `admin-content.ts` 의 `queryItems`).
   */
  readonly createdFrom: string | null
  readonly createdTo: string | null
  /** 만든 사람 id(소문자 uuid). */
  readonly createdBy: string | null
  /** 비어 있으면 거르지 않는다. */
  readonly audiences: readonly AdminAudience[]
  readonly statuses: readonly AdminContentStatus[]
}

export const NO_ADMIN_CONTENT_FILTERS: AdminContentFilters = { createdFrom: null, createdTo: null, createdBy: null, audiences: [], statuses: [] }

const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** `YYYY-MM-DD` — 달력에 있는 날만. 이것은 시각이 아니라 **날**이다: 보는 사람의 시간대로 그날의 처음 · 끝이 된다(LR-1 · 정본 [보강 LR-1] ⑥). */
export const isDayOnly = (raw: string): boolean => DAY_ONLY.test(raw) && new Date(`${raw}T00:00:00Z`).toISOString().slice(0, 10) === raw

/** 날짜(`YYYY-MM-DD`)는 그대로 · 시각(ISO)은 UTC ISO 로 · 비면 null · 틀리면 undefined. */
function isoOrNull(raw: unknown): string | null | undefined {
  if (raw === undefined || raw === null || raw === '') return null
  if (typeof raw !== 'string') return undefined
  if (DAY_ONLY.test(raw)) return isDayOnly(raw) ? raw : undefined
  const at = Date.parse(raw)
  return Number.isNaN(at) ? undefined : new Date(at).toISOString()
}

function listOf<T extends string>(raw: unknown, allowed: readonly T[]): readonly T[] | null {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw)) return null
  const out: T[] = []
  for (const item of raw) {
    if (typeof item !== 'string' || !(allowed as readonly string[]).includes(item)) return null
    if (!out.includes(item as T)) out.push(item as T)
  }
  return out
}

/** 필터 값을 다듬는다 — 틀린 값이 하나라도 있으면 null(거부 · 조용히 버리지 않는다 — 감사에 남는 필터가 실제와 다르면 안 된다). */
export function normalizeAdminContentFilters(raw: unknown): AdminContentFilters | null {
  if (raw === undefined || raw === null) return NO_ADMIN_CONTENT_FILTERS
  if (typeof raw !== 'object' || Array.isArray(raw)) return null
  const input = raw as Record<string, unknown>
  const createdFrom = isoOrNull(input.createdFrom)
  const createdTo = isoOrNull(input.createdTo)
  if (createdFrom === undefined || createdTo === undefined) return null
  // 거꾸로 된 기간 — 날짜끼리 · 시각끼리만 견준다(날짜와 시각이 섞이면 시간대가 정해야 해서 견주지 않는다)
  if (createdFrom !== null && createdTo !== null && isDayOnly(createdFrom) === isDayOnly(createdTo) && createdFrom > createdTo) return null
  let createdBy: string | null = null
  if (input.createdBy !== undefined && input.createdBy !== null && input.createdBy !== '') {
    if (typeof input.createdBy !== 'string' || !isUuid(input.createdBy)) return null
    createdBy = input.createdBy.toLowerCase()
  }
  const audiences = listOf(input.audiences, ADMIN_AUDIENCES)
  const statuses = listOf(input.statuses, ADMIN_STATUSES)
  if (audiences === null || statuses === null) return null
  return { createdFrom, createdTo, createdBy, audiences, statuses }
}

// ── 결과 · CSV ────────────────────────────────────────────────────────

/** 결과 한 줄 — 메타데이터뿐이다(본문 조각 없음 · 본문이 걸렸다는 사실만 `matched`). */
export type AdminContentItem = {
  readonly pageId: string
  readonly title: string
  /** 조상 제목 경로(루트 → 부모) — 우회 경로 안에서만 읽는다(볼 수 없는 조상도 보인다). */
  readonly location: readonly { readonly id: string; readonly title: string }[]
  readonly status: AdminContentStatus
  readonly createdBy: { readonly userId: string; readonly name: string | null } | null
  readonly createdAt: string | null
  readonly lastEditedBy: { readonly userId: string; readonly name: string | null } | null
  readonly lastEditedAt: string | null
  readonly audience: AdminAudience
  /** 그 페이지에 직접 걸린 공유 항목 수 · 상속으로 걸린 수. */
  readonly directShares: number
  readonly inheritedShares: number
  /**
   * 웹 게시 중이면 그 공개를 여는 **게시 루트**(가장 가까운 게시 페이지 — 이 페이지 자신일 수도 있고 위 페이지일 수도 있다)와 그 제목. 게시 중이
   * 아니면 둘 다 null. "게시 취소" 는 이 루트를 끈다(CS-3).
   */
  readonly publishRootId: string | null
  readonly publishRootTitle: string | null
  readonly matched: { readonly title: boolean; readonly body: boolean }
}

/** 한 페이지의 공유 항목 한 줄(CS-3 — "공유 보기") — 직접 걸린 것만 회수할 수 있다(상속은 읽기 전용). */
export type AdminAccessEntry = {
  readonly principalType: 'user' | 'group' | 'teamspace' | 'workspace_everyone'
  readonly principalId: string | null
  readonly name: string | null
  readonly email: string | null
  /** 사람이면 이 워크스페이스에서의 역할(owner · membership_admin · member · guest …) — 멤버가 아니면 null. */
  readonly memberRole: string | null
  readonly level: string
  readonly inherited: boolean
}

export const ADMIN_CONTENT_CSV_HEADER = [
  '페이지 ID',
  '제목',
  '위치',
  '상태',
  '만든 사람',
  '만든 때',
  '마지막 고친 사람',
  '고친 때',
  '공개 범위',
  '직접 공유',
  '상속 공유',
] as const

/** CSV — 모든 칸에 수식 막기(`textTableToCsv` · 제목 · 이름은 남이 쓴 글자다). 시각은 ISO(UTC). */
export function adminContentCsv(items: readonly AdminContentItem[]): string {
  return textTableToCsv(
    ADMIN_CONTENT_CSV_HEADER,
    items.map((item) => [
      item.pageId,
      item.title,
      item.location.map((l) => l.title).join(' / '),
      ADMIN_STATUS_LABEL[item.status],
      item.createdBy?.name ?? '',
      item.createdAt ?? '',
      item.lastEditedBy?.name ?? '',
      item.lastEditedAt ?? '',
      ADMIN_AUDIENCE_LABEL[item.audience],
      String(item.directShares),
      String(item.inheritedShares),
    ]),
  )
}

export const ADMIN_CONTENT_CSV_FILENAME = 'admin-content-search.csv'
