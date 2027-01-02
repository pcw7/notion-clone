/**
 * `@` 자동완성의 후보와, 멘션 노드가 그릴 이름 — 둘 다 **권한으로 거른다** (F-07-08 · 코멘트 5b조각)
 *
 * 정본: 07-search-navigation.md F-07-08 — *"권한 없는 페이지 → 자동완성 후보에서 제외 (대표적 권한 누출 지점)"*,
 *       *"자동완성 전용 경량 엔드포인트 … 제목 인덱스만 조회"*, *"후보 조회는 반드시 상한(예: 20건)"*
 *       05-collaboration-sync.md F-05-09 — *"멘션된 페이지에 내가 접근 불가 → 제목 노출은 정보 누출 → 마스킹"*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 후보 — 제목 색인에서, 검색과 같은 권한 규칙으로
 * ──────────────────────────────────────────────────────────────────────
 *
 * 페이지 후보는 `search_document.title_text` 에서 찾는다(본문은 보지 않는다 — 07: *"검색 대상은 페이지 제목"*).
 * 권한은 검색 · 사이드바와 같은 규칙으로 **쿼리 안에서** 거른다(`perm_scope_id = ANY(readableScopes)` · §3.3-32) —
 * 후처리로 거르면 상한 20건이 권한으로 빠진 만큼 줄고, 무엇보다 한 곳만 잊으면 제목이 샌다.
 *
 * 사람 후보는 워크스페이스 멤버 목록이다(`listMembers` — 나간 사람은 빠진다). 이름 · 이메일 부분 일치.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 차례 (10n-71 · HANDOFF §3.2-304)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 07 *"최근 항목이 기본 노출"*. 페이지는 ① 글자가 있으면 제목이 그 글자로 시작하는 것 먼저 ② **내가 최근 연 순서**(`recent_visit` —
 * 사이드바의 최근과 같은 기록) ③ 연 적 없으면 최근 고친 순서. 사람은 그 글자로 시작하는 이름 먼저 · 이름순이고 몇 명까지만 앞에 선다
 * (`mention-rank.ts` — 사람이 상한을 다 채우면 페이지가 안 보인다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 이름 맵 — 노드에는 id 뿐이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 멘션 노드는 표시 텍스트를 싣지 않는다(정본 §3.9 `link_edge` 절). 그리는 쪽이 이 맵에서 읽는다 — 하위 페이지 참조의
 * 제목(`pageRefTitles`)과 같은 규칙, 같은 이유(§3.2-22).
 *
 *   · 사람: 이 워크스페이스의 멤버였던 사람이면 이름(나간 사람도 — 05: *"칩 유지, 비활성 사용자로 표시"*). 아니면 null
 *   · 페이지: 볼 수 있는 살아 있는 페이지면 제목. **볼 수 없거나 없거나 휴지통이면 전부 null** — 셋을 가르면 볼 수 없는
 *     페이지가 "있다"는 것을 알려주게 된다. 07 의 "삭제된 페이지" 표시는 그래서 하지 않는다
 *   · 커스텀 이모지(7c-3a): 이 워크스페이스의 것이면 `{ name, deleted }` — **지운 것도 이름을 준다**(정본 §3.4 [보강] 커스텀 이모지
 *     ③ · ⑦ — 지운 이모지는 `:이름:` 글자로 그린다). 권한 필터가 없다(이모지 목록은 워크스페이스의 누구나 본다). 아니면 null
 */

import type { SessionContext } from '../auth/session-context.ts'
import { customEmojiIdOfRun, mentionTarget } from '../contracts/rich-text.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { isUuid } from '../ids.ts'
import { readableScopes } from '../permissions/effective.ts'
import { notTemplateRow } from '../search/template-rows.ts'
import { verificationBadgeSql } from '../database/verification-state.ts'
import { canListMembers, listMembers } from '../workspace/list.ts'
import { emojiLabelsIn } from '../emoji/custom-emoji.ts'
import { plainTitleOf } from './page.ts'
import { readPageIcon, type PageIcon } from './page-icon.ts'
import { mentionPeopleCap, rankMentionPeople } from './mention-rank.ts'
import { linkTargetOfBlock } from './link-to-page-block.ts'

/** 07 F-07-08: "후보 조회는 반드시 상한(예: 20건)". */
export const MENTION_CANDIDATE_LIMIT = 20
/** 한 번에 물을 수 있는 id 수 — 본문 하나의 멘션이 이보다 많으면 나머지는 다음 요청이다. */
export const MENTION_LABEL_LIMIT = 200

export type MentionCandidate = {
  readonly kind: 'user' | 'page' | 'group'
  readonly id: string
  readonly label: string
  /** 그룹 후보의 멤버 수(GM-1) — 화면이 "멤버 12명" 을 보인다. 그룹 후보만 있다. */
  readonly memberCount?: number
  /** 페이지 후보의 아이콘(8c-2) — 후보는 이미 권한으로 걸렀다. 사람 · 아이콘 없는 페이지는 null. */
  readonly icon: PageIcon | null
  /** 데이터베이스 후보(DM-1) — `kind` 는 `page` 그대로(노드 모양은 같다 · 멘션 런의 `page.id`)이고 화면이 표 글리프 · `/db/` 주소로 가른다. */
  readonly database?: true
  /** 사람 후보의 프로필 사진(AC-5) — 페이지 후보는 없다. */
  readonly avatarUrl?: string | null
}

/** `%` · `_` · `\` 를 이스케이프한 부분 일치 패턴. 사용자 입력이 패턴 문법으로 읽히지 않게 한다. */
function containsPattern(query: string): string {
  return `%${escapeLike(query)}%`
}

/** 그 글자로 시작하는 패턴(10n-71 — 차례의 첫 열쇠). */
function prefixPattern(query: string): string {
  return `${escapeLike(query)}%`
}

function escapeLike(query: string): string {
  return query.replace(/[\\%_]/g, (c) => `\\${c}`)
}

/**
 * `@` 뒤의 쿼리로 후보를 찾는다. 빈 쿼리면 사람 몇 명과 내가 최근 연 페이지다 — 07: *"최근 항목이 기본 노출"*(차례는 머리말).
 */
export async function searchMentionCandidates(
  ctx: SessionContext,
  rawQuery: string,
  limit = MENTION_CANDIDATE_LIMIT,
  /** `[[` · `+` (WL-1) — 페이지 · 데이터베이스만. 사람 · 그룹은 묻지도 않는다. */
  pagesOnly = false,
): Promise<MentionCandidate[]> {
  const query = rawQuery.trim().toLowerCase()
  const cap = Math.min(Math.max(limit, 1), MENTION_CANDIDATE_LIMIT)
  const withPeople = !pagesOnly && canListMembers(ctx.role)

  // 게스트는 사람 후보를 받지 않는다(7d-2) — 멤버 목록을 받을 수 없는 사람에게 `@` 가 그 목록을 흘리면 안 된다. 페이지 후보는
  // 원래 권한으로 거른다(아래).
  const members = rankMentionPeople(withPeople ? await listMembers(ctx.workspaceId) : [], query)
    .slice(0, Math.min(cap, mentionPeopleCap(query)))
    .map((m): MentionCandidate => ({ kind: 'user', id: m.userId, label: m.name, icon: null, avatarUrl: m.avatarUrl }))

  const pages = await withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    if (scopes.length === 0) return []
    const rows = await tx.query<{ doc_id: string; title_text: string | null; page_icon: unknown; type: string }>(
      `SELECT s.doc_id, s.title_text, s.type,
              CASE WHEN s.type = 'database'
                   THEN (SELECT d.icon FROM database d WHERE d.id = s.doc_id)   -- 데이터베이스의 아이콘은 \`database.icon\`(8c-3b)
                   ELSE (SELECT b.format -> 'page_icon' FROM block b WHERE b.id = s.doc_id) END AS page_icon
         FROM search_document s
         -- 내가 최근 연 기록(10n-71) — 차례에만 쓴다(거르지 않는다)
         LEFT JOIN recent_visit rv ON rv.user_id = $6 AND rv.workspace_id = s.workspace_id AND rv.block_id = s.doc_id
        WHERE s.workspace_id = $1
          AND s.perm_scope_id = ANY($2::uuid[])   -- ★ 권한. 후처리가 아니다
          AND s.in_trash = false
          AND ${notTemplateRow('s.doc_id')}   -- 템플릿 행은 후보가 아니다(R1 · 10p-1)
          -- 페이지 · 데이터베이스(DM-1 · 정본 §3.9 [보강] 데이터베이스 자신의 이름 색인 ⑤) — 0108 부터 색인에 데이터베이스도 있고,
          -- 칩이 이제 종류를 안다(이름 맵의 \`databases\` · \`database: true\` 후보). 권한은 위의 같은 조건이다
          AND s.type IN ('page', 'database')
          AND ($3 = '' OR s.title_text ILIKE $4)
        ORDER BY ($3 <> '' AND s.title_text ILIKE $7) DESC,   -- 그 글자로 시작하는 제목 먼저
                 rv.last_visited_at DESC NULLS LAST,          -- 내가 최근 연 순서
                 coalesce(s.last_edited_at, s.created_at, 'epoch'::timestamptz) DESC, s.doc_id
        LIMIT $5`,
      [ctx.workspaceId, scopes, query, containsPattern(query), cap, ctx.userId, prefixPattern(query)],
    )
    return rows.map(
      (r): MentionCandidate => ({
        kind: 'page',
        id: r.doc_id,
        label: r.title_text ?? '',
        icon: readPageIcon(r.page_icon),
        ...(r.type === 'database' ? { database: true as const } : {}),
      }),
    )
  })

  // 그룹(GM-1) — 이름이 검색어를 담는 살아 있는 그룹 최대 5개. 빈 `@` 에는 싣지 않는다(최근 항목이 기본 노출 · 그룹이 자리를 채우지 않게).
  // **게스트에게는 주지 않는다** — 게스트는 그룹 목록을 보지 못한다(멤버 목록과 같은 까닭 · `canListMembers`).
  const groups = query === '' || !withPeople ? [] : await groupCandidates(ctx, query)

  // 07: `@` 는 사람 우선이다("사람, 페이지, 날짜 … `@`는 사람 우선"). 그룹은 사람 다음 · 페이지 앞.
  return [...members, ...groups, ...pages].slice(0, cap)
}

export const MENTION_GROUP_LIMIT = 5

async function groupCandidates(ctx: SessionContext, query: string): Promise<MentionCandidate[]> {
  const rows = await withReadTransaction((tx) =>
    tx.query<{ id: string; name: string; member_count: string }>(
      `SELECT g.id, g.name,
              (SELECT count(*) FROM group_member gm
                 JOIN workspace_member wm ON wm.user_id = gm.user_id AND wm.workspace_id = g.workspace_id AND wm.status = 'active'
                WHERE gm.group_id = g.id AND gm.removed_at IS NULL) AS member_count
         FROM "group" g
        WHERE g.workspace_id = $1 AND g.deleted_at IS NULL AND g.name ILIKE $2
        ORDER BY (g.name ILIKE $3) DESC, lower(g.name), g.id
        LIMIT $4`,
      [ctx.workspaceId, containsPattern(query), prefixPattern(query), MENTION_GROUP_LIMIT],
    ),
  )
  return rows.map((r): MentionCandidate => ({ kind: 'group', id: r.id, label: r.name, icon: null, memberCount: Number(r.member_count) }))
}

export type MentionLabels = {
  /** 사용자 id → 이름. 멤버였던 적이 없으면 null. */
  readonly users: Readonly<Record<string, string | null>>
  /** 페이지 id → 제목. 볼 수 없거나 없거나 휴지통이면 null(가르지 않는다). */
  readonly pages: Readonly<Record<string, string | null>>
  /** 그룹 id → 이름(GM-1). 지웠거나 이 워크스페이스에 없으면 null("알 수 없는 그룹"). 사람 이름과 같이 게스트에게도 준다 — 본문의 칩이 그리는 글자다. */
  readonly groups: Readonly<Record<string, string | null>>
  /** 페이지 id → 아이콘(8c-2) — **볼 수 있고 아이콘이 있는 것만**(제목과 같은 필터). */
  readonly pageIcons: Readonly<Record<string, PageIcon>>
  /** 페이지 id → true(VF-4) — **볼 수 있고 지금 검증된 것만**(제목과 같은 필터 · 만료는 빠진다). */
  readonly pageVerified: Readonly<Record<string, true>>
  /** 페이지 멘션이 가리키는 id 중 **데이터베이스인 것**(DM-1) — 볼 수 있는 것만(제목과 같은 필터). 칩이 표 글리프 · `/db/` 주소로 간다. */
  readonly databases: Readonly<Record<string, true>>
  /** 커스텀 이모지 id → 이름 · 지웠는가(7c-3a). 이 워크스페이스에 없으면 null. */
  readonly emoji: Readonly<Record<string, { readonly name: string; readonly deleted: boolean } | null>>
}

/** 본문에 나오는 사람 · 페이지 멘션 · 커스텀 이모지의 id — 그릴 이름을 물을 때 쓴다. */
export function mentionIdsOf(doc: EditorDoc): { userIds: string[]; pageIds: string[]; groupIds: string[]; emojiIds: string[] } {
  const users = new Set<string>()
  const pages = new Set<string>()
  const groups = new Set<string>()
  const emoji = new Set<string>()
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      // 페이지 링크(LB-1)의 이름은 멘션의 길로 — 같은 권한 거르기
      const linked = linkTargetOfBlock(block)
      if (linked !== null) pages.add(linked)
      for (const run of block.title) {
        const emojiId = customEmojiIdOfRun(run)
        if (emojiId !== null) emoji.add(emojiId)
        const target = mentionTarget(run)
        if (target === null) continue
        ;(target.kind === 'user' ? users : target.kind === 'group' ? groups : pages).add(target.id)
      }
      if (block.children !== undefined) walk(block.children)
    }
  }
  walk(doc.blocks)
  return { userIds: [...users], pageIds: [...pages], groupIds: [...groups], emojiIds: [...emoji] }
}

export async function loadMentionLabels(
  ctx: SessionContext,
  ids: {
    readonly userIds: readonly string[]
    readonly pageIds: readonly string[]
    readonly groupIds?: readonly string[]
    readonly emojiIds?: readonly string[]
  },
): Promise<MentionLabels> {
  const userIds = [...new Set(ids.userIds.filter(isUuid))].slice(0, MENTION_LABEL_LIMIT)
  const groupIds = [...new Set((ids.groupIds ?? []).filter(isUuid))].slice(0, MENTION_LABEL_LIMIT)
  const pageIds = [...new Set(ids.pageIds.filter(isUuid))].slice(0, MENTION_LABEL_LIMIT)
  const emojiIds = [...new Set((ids.emojiIds ?? []).filter(isUuid).map((id) => id.toLowerCase()))].slice(0, MENTION_LABEL_LIMIT)
  return withReadTransaction(async (tx) => {
    const pages = await pageLabels(tx, ctx, pageIds)
    return {
      users: await userLabels(tx, ctx, userIds),
      pages: pages.titles,
      groups: await groupLabels(tx, ctx, groupIds),
      pageIcons: pages.icons,
      pageVerified: pages.verified,
      databases: pages.databases,
      emoji: await emojiLabelsIn(tx, ctx.workspaceId, emojiIds),
    }
  })
}

/** 그룹 id → 이름(GM-1) — 이 워크스페이스의 살아 있는 그룹만. 지웠거나 남의 워크스페이스 · 없는 id 는 null(가르지 않는다). */
async function groupLabels(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = Object.fromEntries(ids.map((id) => [id, null]))
  if (ids.length === 0) return out
  const rows = await tx.query<{ id: string; name: string }>(
    `SELECT id, name FROM "group" WHERE workspace_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])`,
    [ctx.workspaceId, ids],
  )
  for (const r of rows) out[r.id] = r.name
  return out
}

async function userLabels(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = Object.fromEntries(ids.map((id) => [id, null]))
  if (ids.length === 0) return out
  // 나간 사람(status = removed)도 이름을 준다 — 칩은 남고 "비활성"으로 그린다(05 F-05-09). 멤버였던 적이 없으면 null.
  const rows = await tx.query<{ user_id: string; name: string }>(
    `SELECT m.user_id, u.name FROM workspace_member m JOIN "user" u ON u.id = m.user_id
      WHERE m.workspace_id = $1 AND m.user_id = ANY($2::uuid[])`,
    [ctx.workspaceId, ids],
  )
  for (const r of rows) out[r.user_id] = r.name
  return out
}

async function pageLabels(
  tx: Tx,
  ctx: SessionContext,
  ids: readonly string[],
): Promise<{
  titles: Record<string, string | null>
  icons: Record<string, PageIcon>
  verified: Record<string, true>
  databases: Record<string, true>
}> {
  const titles: Record<string, string | null> = Object.fromEntries(ids.map((id) => [id, null]))
  const icons: Record<string, PageIcon> = {}
  const verified: Record<string, true> = {}
  const databases: Record<string, true> = {}
  if (ids.length === 0) return { titles, icons, verified, databases }
  const scopes = await readableScopes(tx, ctx)
  if (scopes.length === 0) return { titles, icons, verified, databases }
  // 데이터베이스를 가리키는 멘션도 이름을 받는다 — 그 아이콘은 `database.icon` 이다(8c-3b · 블록의 `format` 은 페이지 행만 갖는다).
  const rows = await tx.query<{ id: string; type: string; properties: { title?: unknown }; page_icon: unknown; verification: string | null }>(
    `SELECT b.id, b.type, b.properties,
            CASE WHEN b.type = 'database' THEN d.icon ELSE b.format -> 'page_icon' END AS page_icon,
            ${verificationBadgeSql('b.id')} AS verification
       FROM block b
       LEFT JOIN database d ON b.type = 'database' AND d.id = b.id
      WHERE b.id = ANY($1::uuid[]) AND b.workspace_id = $2 AND b.type IN ('page', 'database')
        AND b.lifecycle = 'live' AND b.perm_scope_id = ANY($3::uuid[])`,
    [ids, ctx.workspaceId, scopes],
  )
  for (const r of rows) {
    titles[r.id] = plainTitleOf(r.properties)
    const icon = readPageIcon(r.page_icon)
    if (icon !== null) icons[r.id] = icon
    if (r.verification === 'verified') verified[r.id] = true
    if (r.type === 'database') databases[r.id] = true
  }
  return { titles, icons, verified, databases }
}
