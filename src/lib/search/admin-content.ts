/**
 * 관리자 콘텐츠 검색 — 우회 질의 · 허가 · 감사 (74번 트랙 CS-1 · F-07-15 · F-11-06 나머지)
 *
 * 정본: 00-canonical-data-model.md [보강 CS-1] · §3.3 A2 · A9
 *       07-search-navigation.md F-07-15 *"관리자 콘텐츠 검색 · 감사는 `effective()` 의 항이 아니라 별도 경로"*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 우회는 타입으로 가른다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 일반 검색(`searchPages`)은 `readableScopes` 로 거른다 — 볼 수 없는 페이지는 결과에 없다. 여기는 **그 거름이 없다**: 이 워크스페이스의
 * `type='page'` 블록 전부를 메타데이터로 찾는다(소유자가 남의 비공개 페이지를 "있다는 사실"까지는 볼 수 있어야 감사 · 정리가 된다).
 * 그래서 우회가 새는 길을 타입으로 막는다.
 *
 *   · `openAdminContentGrant(ctx)` 만이 브랜디드 값 `AdminContentGrant` 를 발급한다(리터럴로 못 만든다 — `SessionContext` 와 같은 꼴).
 *     게이트: **소유자 · 로그인 세션만**(위임 · 개인 토큰은 안 된다) → `forbidden` · 요금제 `admin.content_search`(Enterprise 만) → `plan_required`.
 *   · 우회 질의 함수는 **`AdminContentGrant` 만 받는다.** `SessionContext` 를 받지 않는다 — 실수로 일반 세션을 넘길 수 없다.
 *   · 이 허가는 `SessionContext` 의 발급자가 아니다(세션에서 파생한 허가일 뿐 · `effective()` 에 넣을 수 없다 · 셋째 발급자를 만들지 않는다).
 *   · 일반 검색 경로는 이 파일을 import 하지 않는다 — `admin-content.test.ts` 가 소스를 훑어 막는다.
 *
 * 결과는 **메타데이터만**이다 — 본문 조각을 싣지 않는다(본문이 걸렸다는 사실만). 검색마다 · CSV 마다 감사 한 줄(질의 글 200자 · 필터 · 수 —
 * 제목 · 본문은 싣지 않는다)을 **같은 트랜잭션에서** 쌓는다 — 감사가 안 쌓이면 결과도 돌려주지 않는다.
 *
 * 공개 범위(audience)는 SQL 이 모으고(`ancestor_path` 로 상속 포함 · 상속 절단을 따른다) 사다리는 `admin-content-model.ts` 의
 * `audienceOf` 와 같은 말이다. 웹 게시는 공개 경로의 판정(`chainOpens`)과 같은 조건 — 사슬이 모두 살아 있음 · 막는 모더레이션 없음 · 템플릿 아님 ·
 * 게시 루트 아래에서 상속이 끊기지 않음 · 요금제 정책이 게시를 허용함.
 * (규칙 부여 — 행의 `created_by` · 사람 속성 — 는 공유 항목으로 세지 않는다. 직접 걸린 ACL 만이다.)
 */

import type { SessionContext } from '../auth/session-context.ts'
import { hasAdminCap, loginSessionIdOf } from '../auth/session-context.ts'
import { entitlement } from '../billing/entitlement.ts'
import { recordAuditIn } from '../audit/audit.ts'
import { plainTitleOf } from '../block/page.ts'
import { decodeCursor, encodeCursor } from '../contracts/pagination.ts'
import { withTransaction, type Tx } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readTimeZoneSettingFor } from '../settings/locale-read.ts'
import { parseQuery } from './query.ts'
import { detectScript, minQueryLength } from './script.ts'
import { normalizeQuery } from './search.ts'
import { notTemplateRow } from './template-rows.ts'
import {
  ADMIN_CONTENT_CSV_MAX,
  ADMIN_CONTENT_PAGE,
  ADMIN_QUERY_AUDIT_MAX,
  NO_ADMIN_CONTENT_FILTERS,
  adminContentCsv,
  audienceOf,
  isDayOnly,
  normalizeAdminContentFilters,
  type AdminAudience,
  type AdminContentFilters,
  type AdminContentItem,
  type AdminContentStatus,
} from './admin-content-model.ts'

// ── 허가 ──────────────────────────────────────────────────────────────

declare const adminContentGrantBrand: unique symbol

/**
 * 관리자 콘텐츠 검색을 해도 된다는 증명 — `openAdminContentGrant` 만 발급한다(타입을 캐스팅해야 만들 수 있고 그건 리뷰에서 보인다).
 * 우회 질의가 받는 것은 이것뿐이다.
 */
export type AdminContentGrant = {
  readonly [adminContentGrantBrand]: true
  readonly workspaceId: string
  /** 소유자의 사용자 id — 감사의 행위자. */
  readonly ownerUserId: string
  /** 로그인 세션 id — 감사의 IP 를 읽는다. */
  readonly sessionId: string | null
  /** 조치(`admin-content-actions.ts`)를 해도 되는 허가인가 — `content.moderate` 를 물어 발급했을 때만 참(AR-1). 열람만 한 허가로는 조치가 거부된다. */
  readonly moderate: boolean
}

export type AdminContentGateFailure =
  /** 소유자도 그 관리 권한을 받은 멤버도 아니다(멤버 관리자 · 멤버 · 위임 · 개인 토큰 컨텍스트도 — AR-1). */
  | 'forbidden'
  /** 이 워크스페이스의 요금제가 관리자 콘텐츠 검색을 열지 않는다(`admin.content_search` — Enterprise 만). */
  | 'plan_required'

/** 설정의 절이 설지 정한다(요금제는 따로 말한다). 판정은 `openAdminContentGrant` 가 다시 한다. */
export function canOpenAdminContent(ctx: SessionContext): boolean {
  return hasAdminCap(ctx, 'content.read') // owner ∨ 관리 역할의 `content.read`(AR-1) — 로그인 세션만
}

/** 조치(공유 회수 · 게시 취소 · 즉시 영구 삭제)를 할 수 있는가 — owner ∨ 관리 역할의 `content.moderate`(그 역할은 `content.read` 도 가진다 · AR-1). */
export function canModerateAdminContent(ctx: SessionContext): boolean {
  return hasAdminCap(ctx, 'content.moderate')
}

/** 게이트 — `forbidden` 먼저 · `plan_required` 다음(감사 로그와 같은 순서). `moderate` 면 조치의 권한까지 묻는다. */
export async function openAdminContentGrant(
  ctx: SessionContext,
  options: { readonly moderate?: boolean } = {},
): Promise<{ readonly ok: true; readonly value: AdminContentGrant } | { readonly ok: false; readonly reason: AdminContentGateFailure }> {
  if (!canOpenAdminContent(ctx)) return { ok: false, reason: 'forbidden' }
  if (options.moderate === true && !canModerateAdminContent(ctx)) return { ok: false, reason: 'forbidden' }
  if (!(await entitlement(ctx.workspaceId, 'admin.content_search'))) return { ok: false, reason: 'plan_required' }
  const grant = {
    workspaceId: ctx.workspaceId,
    ownerUserId: ctx.userId, // 행위자 — 소유자 또는 관리 역할을 받은 멤버(이름이 굳어 그대로 둔다)
    sessionId: loginSessionIdOf(ctx),
    moderate: options.moderate === true,
  } as unknown as AdminContentGrant // 브랜드는 이 한 곳에서만 붙는다
  return { ok: true, value: grant }
}

// ── 입력 ──────────────────────────────────────────────────────────────

export type AdminContentSearchInput = {
  /** 질의 글 — 빈 글이면 필터만으로 목록. uuid 면 페이지 id 와 정확히 같은 것. */
  readonly query?: unknown
  readonly filters?: unknown
  readonly cursor?: unknown
  /**
   * 보는 사람의 시간대(IANA · 라우트가 `readViewerTimeZone` 으로 준다) — 필터의 **날**(`YYYY-MM-DD`)이 이 시간대의 하루가 된다(LR-1). 안 주면 소유자의
   * `account.time_zone` 설정 · 그것도 `auto` 면 UTC. DB 가 모르는 이름이어도 UTC.
   */
  readonly timeZone?: unknown
}

/**
 * 날의 경계를 잡을 시간대 — 주어진 것 > 소유자의 설정 > UTC 중 DB(`pg_timezone_names`)가 아는 첫 이름. 필터에 **날**(`YYYY-MM-DD`)이 없으면 시간대가
 * 쓰이지 않으므로 묻지 않는다(`pg_timezone_names` 는 시간대 파일을 훑는 느린 뷰다).
 */
async function zoneFor(tx: Tx, grant: AdminContentGrant, given: unknown, filters: { readonly createdFrom: string | null; readonly createdTo: string | null }): Promise<string> {
  const usesDay = (filters.createdFrom !== null && isDayOnly(filters.createdFrom)) || (filters.createdTo !== null && isDayOnly(filters.createdTo))
  if (!usesDay) return 'UTC'
  const candidates = [given, await readTimeZoneSettingFor(tx, grant.ownerUserId)]
  for (const name of candidates) {
    if (typeof name !== 'string' || name.length === 0 || name.length > 64) continue
    const known = await tx.queryMaybe<{ name: string }>(`SELECT name FROM pg_timezone_names WHERE name = $1`, [name])
    if (known !== null) return known.name
  }
  return 'UTC'
}

export type AdminContentSearchFailure = 'query_too_short' | 'invalid_filter'

type Normalized = { readonly query: string; readonly filters: AdminContentFilters }

function normalizeInput(input: AdminContentSearchInput): Normalized | AdminContentSearchFailure {
  const query = normalizeQuery(input.query)
  const filters = normalizeAdminContentFilters(input.filters)
  if (filters === null) return 'invalid_filter'
  if (query !== '' && !isUuid(query)) {
    const parsed = parseQuery(query)
    if (query.length < minQueryLength(detectScript(query)) || parsed.clauses.length === 0) return 'query_too_short'
  }
  return { query, filters }
}

export type AdminContentPage = {
  readonly items: readonly AdminContentItem[]
  readonly nextCursor: string | null
}

// ── 질의 ──────────────────────────────────────────────────────────────

type Row = {
  id: string
  ancestor_path: string[]
  lifecycle: AdminContentStatus
  properties: { title?: unknown } | null
  created_by: string | null
  created_by_name: string | null
  created_at: Date | null
  last_edited_by: string | null
  last_edited_by_name: string | null
  last_edited_at: Date | null
  title_hit: boolean
  body_hit: boolean
  published: boolean
  publish_root_id: string | null
  has_external: boolean
  has_internal: boolean
  direct_n: string
  inherited_n: string
  sort_key: string
}

/** 질의 글의 축 — 일반 검색과 같은 정규화 · 같은 문법(라틴은 tsvector · CJK 는 bigm LIKE). 찾는 말이 걸린 곳(제목 · 본문)도 함께 읽는다. */
function matchOf(query: string, p: (value: unknown) => string): { match: string; titleHit: string; bodyHit: string } {
  if (query === '') return { match: 'true', titleHit: 'false', bodyHit: 'false' }
  if (isUuid(query)) return { match: `s.doc_id = ${p(query.toLowerCase())}::uuid`, titleHit: 'false', bodyHit: 'false' }
  const parsed = parseQuery(query)
  if (detectScript(query) === 'latin') {
    const q = p(query)
    return {
      match: `s.tsv @@ websearch_to_tsquery('simple', ${q})`,
      titleHit: `to_tsvector('simple', coalesce(s.title_text, '')) @@ websearch_to_tsquery('simple', ${q})`,
      bodyHit: `to_tsvector('simple', coalesce(s.body_text, '')) @@ websearch_to_tsquery('simple', ${q})`,
    }
  }
  const clauses = parsed.clauses.map((alternatives) => alternatives.map((term) => ({ term, q: `likequery(${p(term)})` })))
  const match = clauses.map((alts) => `(${alts.map((a) => `s.title_text LIKE ${a.q} OR s.body_text LIKE ${a.q}`).join(' OR ')})`)
  const excluded = parsed.exclude.map((term) => {
    const q = `likequery(${p(term)})`
    return `NOT (coalesce(s.title_text, '') LIKE ${q} OR coalesce(s.body_text, '') LIKE ${q})`
  })
  const hit = (column: string): string => clauses.map((alts) => `(${alts.map((a) => `coalesce(${column}, '') LIKE ${a.q}`).join(' OR ')})`).join(' AND ')
  return { match: [...match, ...excluded].join(' AND '), titleHit: hit('s.title_text'), bodyHit: hit('s.body_text') }
}

/**
 * 이 페이지를 지금 웹에서 여는 **게시 루트**의 id(없으면 NULL) — 공개 경로의 사슬 조건(`chainOpens`)과 같다. 가장 가까운 루트(이 페이지에서 가장 가까운 조상)다.
 * `$policy` 는 정책이 게시를 허용하는가. NULL 이 아니면 웹 게시 중이다(CS-3 — "게시 취소" 가 이 루트를 끈다).
 */
const PUBLISH_ROOT_SQL = (policy: string): string => `(
  SELECT r.node_id
    FROM unnest(c.ancestor_path || c.id) WITH ORDINALITY AS r(node_id, pos)
    JOIN public_link pl ON pl.node_id = r.node_id AND pl.enabled AND (pl.expires_at IS NULL OR pl.expires_at > now())
    JOIN block rb ON rb.id = r.node_id AND rb.type IN ('page', 'database')
   WHERE ${policy}
     AND NOT EXISTS (
       SELECT 1
         FROM unnest(c.ancestor_path || c.id) WITH ORDINALITY AS k(node_id, pos2)
         JOIN block cb ON cb.id = k.node_id
         LEFT JOIN block_acl_meta cm ON cm.node_id = k.node_id
         LEFT JOIN page cp ON cp.id = k.node_id
        WHERE cb.lifecycle <> 'live'
           OR cb.moderation_state IN ('taken_down', 'restricted')
           OR coalesce(cp.is_template, false)
           OR (k.pos2 > r.pos AND NOT coalesce(cm.inherits_from_parent, true))
     )
   ORDER BY r.pos DESC
   LIMIT 1
)`

async function loadPolicyAllows(tx: Tx, workspaceId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ allow: boolean }>(
    `SELECT (coalesce(sp.allow_publish_sites_and_forms, true) AND w.publishing_blocked_at IS NULL) AS allow
       FROM workspace w LEFT JOIN security_policy sp ON sp.workspace_id = w.id
      WHERE w.id = $1`,
    [workspaceId],
  )
  return row?.allow ?? false
}

/** 조상 제목 경로 — 권한으로 거르지 않는다(우회 경로 안에서만). */
async function loadLocations(tx: Tx, workspaceId: string, rows: readonly Row[]): Promise<Map<string, { id: string; title: string }[]>> {
  const ids = new Set<string>()
  for (const row of rows) for (const id of row.ancestor_path) ids.add(id)
  const titles = new Map<string, string>()
  if (ids.size > 0) {
    const found = await tx.query<{ id: string; properties: { title?: unknown } | null }>(
      `SELECT id, properties FROM block WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
      [workspaceId, [...ids]],
    )
    for (const f of found) titles.set(f.id, plainTitleOf(f.properties))
  }
  const out = new Map<string, { id: string; title: string }[]>()
  for (const row of rows) {
    out.set(
      row.id,
      row.ancestor_path.filter((id) => titles.has(id)).map((id) => ({ id, title: titles.get(id)! })),
    )
  }
  return out
}

const iso = (d: Date | null): string | null => (d === null ? null : d.toISOString())

/** 한 번 질의한다 — `limit + 1` 줄을 읽어 다음 쪽이 있는지 본다. 같은 트랜잭션에서 부른다(감사와 함께 커밋된다). */
async function queryItems(
  tx: Tx,
  grant: AdminContentGrant,
  norm: Normalized,
  cursor: { readonly sortKey: string; readonly id: string } | null,
  limit: number,
  zone: string = 'UTC',
): Promise<AdminContentPage> {
  const params: unknown[] = [grant.workspaceId]
  const p = (value: unknown): string => {
    params.push(value)
    return `$${params.length}`
  }
  const { filters } = norm
  const { match, titleHit, bodyHit } = matchOf(norm.query, p)
  const policy = p(await loadPolicyAllows(tx, grant.workspaceId))
  const conditions: string[] = []
  // 만든 때 — 시각(ISO)은 그대로, 날(`YYYY-MM-DD`)은 보는 사람의 시간대로 그날의 처음 · 끝(`workspace-content.ts` 와 같은 `AT TIME ZONE` 꼴 — LR-1)
  if (filters.createdFrom !== null) {
    conditions.push(
      isDayOnly(filters.createdFrom)
        ? `b.created_at >= (${p(filters.createdFrom)}::date::timestamp AT TIME ZONE ${p(zone)})`
        : `b.created_at >= ${p(filters.createdFrom)}::timestamptz`,
    )
  }
  if (filters.createdTo !== null) {
    conditions.push(
      isDayOnly(filters.createdTo)
        ? `b.created_at < ((${p(filters.createdTo)}::date + 1)::timestamp AT TIME ZONE ${p(zone)})`
        : `b.created_at <= ${p(filters.createdTo)}::timestamptz`,
    )
  }
  if (filters.createdBy !== null) conditions.push(`b.created_by = ${p(filters.createdBy)}::uuid`)
  if (filters.statuses.length > 0) conditions.push(`b.lifecycle::text = ANY(${p([...filters.statuses])}::text[])`)
  // 마지막 거름 — 공개 범위는 모은 뒤에야 알고 · 커서는 정렬 키 뒤다
  const outer: string[] = []
  if (filters.audiences.length > 0) outer.push(`l.audience = ANY(${p([...filters.audiences])}::text[])`)
  if (cursor !== null) outer.push(`(l.sort_key COLLATE "C", l.id) < (${p(cursor.sortKey)}::text COLLATE "C", ${p(cursor.id)}::uuid)`)
  const limitParam = p(limit + 1)

  const sql = `
    WITH cand AS (
      SELECT b.id, b.workspace_id, b.ancestor_path, b.lifecycle, b.properties, b.parent_type, b.parent_id,
             b.created_by, b.created_at, b.last_edited_by, b.last_edited_at,
             coalesce(b.last_edited_at, b.created_at, 'epoch'::timestamptz) AS edited_at,
             (${titleHit}) AS title_hit, (${bodyHit}) AS body_hit
        FROM search_document s
        JOIN block b ON b.id = s.doc_id
       WHERE s.workspace_id = $1 AND b.workspace_id = $1
         AND s.type = 'page'
         AND b.lifecycle <> 'purged'               -- 영구 삭제된 것은 없다(색인에서도 내려갔다)
         AND ${notTemplateRow('s.doc_id')}         -- 템플릿 행은 항목이 아니다(R1)
         AND (${match})
         ${conditions.map((c) => `AND ${c}`).join('\n         ')}
    ), facts AS (
      SELECT c.*,
             to_char(c.edited_at AT TIME ZONE 'UTC', 'YYYYMMDDHH24MISSUS') AS sort_key,
             f.direct_n, f.inherited_n, f.has_external, f.has_internal,
             ${PUBLISH_ROOT_SQL(`${policy}::boolean`)} AS publish_root_id
        FROM cand c
        CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM block_acl_meta m WHERE m.node_id = c.id AND NOT m.inherits_from_parent) AS cut) pc
        LEFT JOIN LATERAL (
          SELECT CASE
                   WHEN cardinality(c.ancestor_path) = 0 THEN CASE WHEN c.parent_type = 'teamspace' THEN c.parent_id END
                   ELSE (SELECT CASE WHEN rb.parent_type = 'teamspace' THEN rb.parent_id END FROM block rb WHERE rb.id = c.ancestor_path[1])
                 END AS id
        ) ts ON true
        CROSS JOIN LATERAL (
          SELECT count(*) FILTER (WHERE e.src = 'direct') AS direct_n,
                 count(*) FILTER (WHERE e.src <> 'direct') AS inherited_n,
                 coalesce(bool_or(e.ptype = 'user' AND e.pid IS DISTINCT FROM c.created_by AND (wm.role IS NULL OR wm.role = 'guest')), false) AS has_external,
                 coalesce(bool_or(e.ptype IN ('group', 'teamspace', 'workspace_everyone')
                                  OR (e.ptype = 'user' AND e.pid IS DISTINCT FROM c.created_by AND wm.role IS NOT NULL AND wm.role <> 'guest')), false) AS has_internal
            FROM (
              SELECT 'direct'::text AS src, a.principal_type AS ptype, a.principal_id AS pid
                FROM acl_entry a WHERE a.node_kind = 'block' AND a.node_id = c.id
              UNION ALL
              -- 상속 — 절단(inherits_from_parent = false)한 노드를 만나면 그 위는 닿지 않는다(그 노드 자신의 항목은 센다)
              SELECT 'inherited'::text, a.principal_type, a.principal_id
                FROM unnest(c.ancestor_path) WITH ORDINALITY AS anc(node_id, i)
                JOIN acl_entry a ON a.node_kind = 'block' AND a.node_id = anc.node_id
               WHERE NOT pc.cut
                 AND NOT EXISTS (
                   SELECT 1 FROM unnest(c.ancestor_path) WITH ORDINALITY AS later(node_id, j)
                     JOIN block_acl_meta lm ON lm.node_id = later.node_id AND NOT lm.inherits_from_parent
                    WHERE later.j > anc.i)
              UNION ALL
              -- 팀스페이스의 항목 — 사슬이 끊기지 않았을 때만
              SELECT 'inherited'::text, a.principal_type, a.principal_id
                FROM acl_entry a
               WHERE a.node_kind = 'teamspace' AND a.node_id = ts.id AND NOT pc.cut
                 AND NOT EXISTS (SELECT 1 FROM block_acl_meta lm WHERE lm.node_id = ANY(c.ancestor_path) AND NOT lm.inherits_from_parent)
            ) e
            -- 활성 멤버십만 — 내보낸 사람의 행은 남아 있지만(30일 안에 돌아온다) 그동안은 비멤버다(외부)
            LEFT JOIN workspace_member wm ON wm.workspace_id = c.workspace_id AND e.ptype = 'user' AND wm.user_id = e.pid AND wm.status = 'active'
        ) f
    ), ladder AS (
      SELECT facts.*,
             (publish_root_id IS NOT NULL) AS published,
             CASE WHEN publish_root_id IS NOT NULL THEN 'public' WHEN has_external THEN 'external' WHEN has_internal THEN 'internal' ELSE 'private' END AS audience
        FROM facts
    )
    SELECT l.id, l.ancestor_path, l.lifecycle, l.properties,
           l.created_by, cu.name AS created_by_name, l.created_at,
           l.last_edited_by, eu.name AS last_edited_by_name, l.last_edited_at,
           l.title_hit, l.body_hit, l.published, l.publish_root_id, l.has_external, l.has_internal, l.direct_n, l.inherited_n, l.sort_key
      FROM ladder l
      LEFT JOIN "user" cu ON cu.id = l.created_by
      LEFT JOIN "user" eu ON eu.id = l.last_edited_by
     WHERE ${outer.length > 0 ? outer.join(' AND ') : 'true'}
     ORDER BY l.sort_key COLLATE "C" DESC, l.id DESC
     LIMIT ${limitParam}`

  const rows = await tx.query<Row>(sql, params)
  const hasMore = rows.length > limit
  const page = hasMore ? rows.slice(0, limit) : rows
  const locations = await loadLocations(tx, grant.workspaceId, page)
  const rootIds = [...new Set(page.flatMap((row) => (row.publish_root_id === null ? [] : [row.publish_root_id])))]
  const rootTitles = new Map<string, string>()
  if (rootIds.length > 0) {
    const found = await tx.query<{ id: string; properties: { title?: unknown } | null }>(
      `SELECT id, properties FROM block WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
      [grant.workspaceId, rootIds],
    )
    for (const f of found) rootTitles.set(f.id, plainTitleOf(f.properties))
  }
  const items = page.map<AdminContentItem>((row) => ({
    pageId: row.id,
    title: plainTitleOf(row.properties),
    location: locations.get(row.id) ?? [],
    status: row.lifecycle,
    createdBy: row.created_by === null ? null : { userId: row.created_by, name: row.created_by_name },
    createdAt: iso(row.created_at),
    lastEditedBy: row.last_edited_by === null ? null : { userId: row.last_edited_by, name: row.last_edited_by_name },
    lastEditedAt: iso(row.last_edited_at),
    audience: audienceOf({ published: row.published, external: row.has_external, internal: row.has_internal }),
    directShares: Number(row.direct_n),
    inheritedShares: Number(row.inherited_n),
    publishRootId: row.publish_root_id,
    publishRootTitle: row.publish_root_id === null ? null : (rootTitles.get(row.publish_root_id) ?? ''),
    matched: { title: row.title_hit, body: row.body_hit },
  }))
  const last = page[page.length - 1]
  return { items, nextCursor: hasMore && last !== undefined ? encodeCursor({ sortKey: last.sort_key, id: last.id }) : null }
}

/** 감사에 싣는 필터 — 정규화한 값 그대로(실제로 건 것과 같다). */
function auditFilters(filters: AdminContentFilters): Record<string, unknown> {
  return {
    createdFrom: filters.createdFrom,
    createdTo: filters.createdTo,
    createdBy: filters.createdBy,
    audiences: filters.audiences,
    statuses: filters.statuses,
  }
}

/**
 * 관리자 콘텐츠 검색 한 쪽(50건) — 권한으로 거르지 않는다. **감사 한 줄이 같은 트랜잭션에서 쌓인다**(질의 글 200자 · 필터 · 이 쪽의 결과 수 ·
 * 제목 · 본문은 싣지 않는다).
 */
export async function searchAdminContent(
  grant: AdminContentGrant,
  input: AdminContentSearchInput = {},
): Promise<{ readonly ok: true; readonly value: AdminContentPage } | { readonly ok: false; readonly reason: AdminContentSearchFailure }> {
  const norm = normalizeInput(input)
  if (typeof norm === 'string') return { ok: false, reason: norm }
  const cursor = input.cursor === undefined || input.cursor === null ? null : decodeCursor(input.cursor)
  const value = await withTransaction(async (tx) => {
    const result = await queryItems(tx, grant, norm, cursor, ADMIN_CONTENT_PAGE, await zoneFor(tx, grant, input.timeZone, norm.filters))
    await recordAuditIn(tx, {
      type: 'admin.content_searched',
      workspaceId: grant.workspaceId,
      actorUserId: grant.ownerUserId,
      sessionId: grant.sessionId,
      target: { type: 'workspace', id: grant.workspaceId },
      metadata: {
        query: norm.query.slice(0, ADMIN_QUERY_AUDIT_MAX),
        filters: auditFilters(norm.filters),
        resultCount: result.items.length,
        hasMore: result.nextCursor !== null,
        paged: cursor !== null,
      },
    })
    return result
  })
  return { ok: true, value }
}

/**
 * 같은 질의의 CSV — 처음부터 10,000줄까지(`ADMIN_CONTENT_CSV_MAX`) · 감사 한 줄(필터 · 줄 수). 모든 칸에 수식 막기.
 * `truncated` — 상한에 걸려 더 있다(화면이 필터로 나누라고 말한다).
 */
export async function exportAdminContentCsv(
  grant: AdminContentGrant,
  input: AdminContentSearchInput = {},
): Promise<
  | { readonly ok: true; readonly csv: string; readonly rowCount: number; readonly truncated: boolean }
  | { readonly ok: false; readonly reason: AdminContentSearchFailure }
> {
  const norm = normalizeInput(input)
  if (typeof norm === 'string') return { ok: false, reason: norm }
  return withTransaction(async (tx) => {
    const result = await queryItems(tx, grant, norm, null, ADMIN_CONTENT_CSV_MAX, await zoneFor(tx, grant, input.timeZone, norm.filters))
    await recordAuditIn(tx, {
      type: 'admin.content_exported',
      workspaceId: grant.workspaceId,
      actorUserId: grant.ownerUserId,
      sessionId: grant.sessionId,
      target: { type: 'workspace', id: grant.workspaceId },
      metadata: {
        query: norm.query.slice(0, ADMIN_QUERY_AUDIT_MAX),
        filters: auditFilters(norm.filters),
        rowCount: result.items.length,
        truncated: result.nextCursor !== null,
      },
    })
    return { ok: true as const, csv: adminContentCsv(result.items), rowCount: result.items.length, truncated: result.nextCursor !== null }
  })
}

/**
 * 한 페이지의 지금 줄(메타데이터) — 동작(CS-3)이 허가를 받은 트랜잭션 안에서 대상의 현재 상태를 읽는다. **감사를 쌓지 않는다**(동작이 자기 감사를 쌓는다 ·
 * 검색이 아니다). 이 워크스페이스의 살아 있음 · 휴지통 페이지가 아니면(없음 · 영구 삭제 · 다른 워크스페이스 · 템플릿 · 페이지 아님) null.
 */
export async function adminItemIn(tx: Tx, grant: AdminContentGrant, pageId: string): Promise<AdminContentItem | null> {
  if (!isUuid(pageId)) return null
  const norm = normalizeInput({ query: pageId })
  if (typeof norm === 'string') return null
  const page = await queryItems(tx, grant, norm, null, 1)
  return page.items[0] ?? null
}

export type { AdminAudience, AdminContentFilters, AdminContentItem, AdminContentStatus }
export { NO_ADMIN_CONTENT_FILTERS }
