/**
 * 라이브러리의 "검증됨" 탭 — 검증 칸이 있는 행을 한곳에서 (VP-1 · F-13-13 ⑥ · 정본 [보강 VF-1] ⑪)
 *
 * 노션의 관리 화면(관리자 전수)이 아니라 **누구나 자기가 볼 수 있는 것**을 본다 — 남의 비공개 페이지를 보는 둘째 우회를 만들지 않는다.
 * 권한 · 휴지통 · 템플릿은 검색과 같은 것이다: 색인의 `perm_scope_id = ANY(readableScopes)` · `in_trash` · `notTemplateRow`. 규칙이 연 행도
 * 검색처럼 스코프로만 가른다(검색 결과에 없는 페이지가 여기 서지 않는다). 그 위에 살아 있는 행 · 데이터 소스 · 데이터베이스를 요구한다.
 *
 * 만료는 읽을 때 `now` 로 정한다(①). 차례는 `expires_at` 오름차순 · 무기한은 끝 — 만료(오래된 것부터) → 곧 만료 → 나머지가 이것 하나로 선다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { plainTitleOf } from '../block/page.ts'
import { readPageIcon, type PageIcon } from '../block/page-icon.ts'
import { withReadTransaction } from '../db/tx.ts'
import { matchesName, type VerifiedState } from '../nav/library.ts'
import { readableScopes } from '../permissions/effective.ts'
import { notTemplateRow } from '../search/template-rows.ts'
import { toVerificationCell, verificationLabel } from './verification-cell.ts'
import { editedAfterVerified } from './verification-ui.ts'

/** 한 번에 읽는 상한 — 넘으면 `truncated`. */
export const VERIFIED_PAGES_LIMIT = 5000
/** "곧 만료" 의 창. */
const SOON_MS = 7 * 24 * 60 * 60 * 1000

export type VerifiedPage = {
  readonly id: string
  readonly title: string
  readonly icon: PageIcon | null
  readonly state: VerifiedState
  /** 배지의 글 그대로 — 검증 뒤에 고쳤으면 "검증 뒤 고침" 을 덧붙인다. */
  readonly label: string
  /** 소유자 칸의 첫 사람(+ 외 N명) · 비었으면 검증한 사람. */
  readonly owner: string
  /** 데이터베이스 이름 — 그 데이터베이스를 볼 수 없으면 null(검색의 경로와 같은 규칙). */
  readonly database: string | null
}

export type VerifiedPages = {
  /** `state` · `query` 까지 거른 것. */
  readonly items: readonly VerifiedPage[]
  /** 상태마다의 수 — `mine` · `query` 로 거른 뒤, `state` 로 거르기 전(링크를 누르면 보게 될 수). */
  readonly counts: Readonly<Record<VerifiedState | 'all', number>>
  /** 이름으로 찾기 전의 수(`mine` · `state` 만). */
  readonly total: number
  readonly truncated: boolean
}

export function verifiedStateOf(expiresAt: string | null, now: Date): VerifiedState {
  if (expiresAt === null) return 'valid'
  const left = new Date(expiresAt).getTime() - now.getTime()
  return left <= 0 ? 'expired' : left <= SOON_MS ? 'soon' : 'valid'
}

type Row = {
  id: string
  properties: { title?: unknown } | null
  page_icon: unknown
  value: unknown
  owners: unknown
  last_edited_at: Date
  database: { title?: unknown } | null
}

const ownerIds = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.flatMap((p) => (typeof (p as { id?: unknown })?.id === 'string' ? [(p as { id: string }).id] : [])) : []

export async function listVerifiedPages(
  ctx: SessionContext,
  input: { readonly state: VerifiedState | null; readonly mine: boolean; readonly query?: string; readonly now: Date },
): Promise<VerifiedPages> {
  const { rows, names } = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return { rows: [] as Row[], names: new Map<string, string>() }
    // "내가 맡은 것" — 만료 알림(⑤)을 받는 사람과 같은 말: 소유자 칸에 내가 있거나, 소유자 칸이 비었고 검증한 사람이 나
    const rows = await tx.query<Row>(
      // 검증 칸을 먼저 모은다(MATERIALIZED) — 색인 · 블록은 검증된 행만큼만 찾는다(표의 모든 행마다 찾으면 5,000 / 25,000줄에서 한 번 반 느리다)
      `WITH cell AS MATERIALIZED (
         SELECT v.page_id, v.value, vp.config ->> 'owner_property_id' AS owner_property, d.properties AS database, d.perm_scope_id AS database_scope
           FROM block d
           JOIN data_source ds ON ds.owner_database_id = d.id AND ds.lifecycle = 'live'
           JOIN property vp ON vp.data_source_id = ds.id AND vp.type = 'verification' AND vp.deleted_at IS NULL
           JOIN page p ON p.data_source_id = ds.id
           JOIN page_property_value v ON v.page_id = p.id AND v.property_id = vp.id AND v.value ->> 'state' = 'verified'
          WHERE d.workspace_id = $1 AND d.type = 'database' AND d.lifecycle = 'live')
       SELECT b.id, b.properties, b.format -> 'page_icon' AS page_icon, c.value, o.value -> 'people' AS owners, b.last_edited_at,
              CASE WHEN c.database_scope = ANY($2::uuid[]) THEN c.database END AS database
         FROM cell c
         JOIN search_document s ON s.doc_id = c.page_id
         JOIN block b ON b.id = c.page_id AND b.lifecycle = 'live'
         LEFT JOIN page_property_value o ON o.page_id = c.page_id AND o.property_id = c.owner_property
        WHERE s.workspace_id = $1
          AND s.perm_scope_id = ANY($2::uuid[])   -- ★ 권한. 후처리가 아니다
          AND s.in_trash = false
          AND ${notTemplateRow('s.doc_id')}
          AND (NOT $3::boolean OR CASE WHEN jsonb_array_length(coalesce(o.value -> 'people', '[]'::jsonb)) > 0
                                       THEN o.value -> 'people' @> jsonb_build_array(jsonb_build_object('id', $4::text))
                                       ELSE c.value ->> 'verified_by' = $4::text END)
        ORDER BY (c.value ->> 'expires_at')::timestamptz ASC NULLS LAST, s.title_text, b.id
        LIMIT $5`,
      [ctx.workspaceId, scopes, input.mine, ctx.userId, VERIFIED_PAGES_LIMIT + 1],
    )
    const ids = new Set<string>()
    for (const row of rows) {
      const owner = ownerIds(row.owners)[0] ?? (row.value as { verified_by?: string }).verified_by
      if (owner !== undefined) ids.add(owner)
    }
    const users = await tx.query<{ id: string; name: string }>(`SELECT id, name FROM "user" WHERE id = ANY($1::uuid[])`, [[...ids]])
    return { rows, names: new Map(users.map((u) => [u.id, u.name])) }
  })

  const all = rows.slice(0, VERIFIED_PAGES_LIMIT).flatMap((row): VerifiedPage[] => {
    const cell = toVerificationCell(row.value, input.now)
    if (cell === null) return []
    const owners = ownerIds(row.owners)
    const first = names.get(owners[0] ?? cell.verified_by) ?? ''
    const label = verificationLabel(cell, input.now)
    return [
      {
        id: row.id,
        title: plainTitleOf(row.properties),
        icon: readPageIcon(row.page_icon),
        state: verifiedStateOf(cell.expires_at, input.now),
        label: editedAfterVerified(row.last_edited_at.toISOString(), cell) ? `${label} · 검증 뒤 고침` : label,
        owner: owners.length > 1 ? `${first} 외 ${owners.length - 1}명` : first,
        database: row.database === null ? null : plainTitleOf(row.database),
      },
    ]
  })

  const named = all.filter((page) => matchesName(page, input.query ?? ''))
  const counts = { all: named.length, expired: 0, soon: 0, valid: 0 }
  for (const page of named) counts[page.state] += 1
  const picked = (page: VerifiedPage) => input.state === null || page.state === input.state
  return {
    items: named.filter(picked),
    counts,
    total: all.filter(picked).length,
    truncated: rows.length > VERIFIED_PAGES_LIMIT,
  }
}
