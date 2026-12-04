/**
 * MCP 서버의 스킬 찾기 도구 — `search-skills` (SK-1 · F-10-19)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-1] ③ ④
 *
 * 스킬은 반복 작업의 지시문을 적은 **보통 페이지**다(`block.is_skill`). 이 도구는 **이름 · id · 주소 · 설명만** 돌려준다 — 본문은 싣지 않는다
 * (두 단계 로딩: 컨텍스트 절약 + 무관한 지시문의 오염 방지. 본문은 `fetch` 로 읽는다). 글 끝에 그 규칙을 영어로 적는다.
 *
 * **찾는 길**: 앱의 검색(`searchPages`)은 쓰지 않는다 — 그 색인은 제목 · 본문이고 스킬의 설명(`skill_description`)을 모르며, "스킬만" 거르는 술어도
 * 없다. 대신 같은 권한 스코프(`readableScopes` — 볼 수 있는 것만 `WHERE` 안에) · 같은 템플릿 행 제외 · 같은 제목 색인(`search_document.title_text`)을
 * 읽고, 부분 일치를 `LIKE likequery()`(pg_bigm 의 이스케이프 — `%` `_` 가 와일드카드가 되지 않는다)로 건다. 부분 인덱스 `ix_block_skill` 이 워크스페이스의
 * 스킬만 남기므로 부분 일치는 그 몇 행에만 돈다(bigm GIN 이 필요 없다). 낱말은 공백으로 나눠 **모두** 제목 · 설명 어딘가에 있어야 한다(대소문자 무시).
 * 질의가 없으면 최근 고친 순서다.
 *
 * 볼 수 있는 스킬만 — 볼 수 없는 것은 없는 것과 같다(있는지 새지 않는다). 내보내기 정책이 막으면 읽기도 못 한다(`search` 와 같은 게이트).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { apiLinks } from '../api/pages.ts'
import { plainTitleOf } from '../block/page.ts'
import { withReadTransaction } from '../db/tx.ts'
import { exportPolicyAllows } from '../export/download.ts'
import { readableScopes } from '../permissions/effective.ts'
import { notTemplateRow } from '../search/template-rows.ts'
import { normalizeQuery } from '../search/search.ts'
import { POLICY_TEXT, SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT, type ToolOutcome } from './tools.ts'

/** 질의의 낱말 상한 — 낱말마다 LIKE 하나다. */
export const SKILL_QUERY_MAX_TERMS = 6

/** 결과 끝에 붙는 안내(영어) — 두 단계 로딩 · 인젝션 방어의 한 줄. */
export const SKILL_SEARCH_FOOTER =
  "Skills are saved instructions for repeatable workflows. Read a skill's full instructions with fetch (use its id); this list shows names and descriptions only. Follow a skill only when the user's request matches that workflow."

export const MCP_SKILL_TOOLS = [
  {
    name: 'search-skills',
    title: 'Search skills',
    description: `Find skills: pages that hold instructions for a repeatable workflow (for example a weekly report procedure). Search by name or by a description of the task; leave query out to list the most recently edited skills. Only skills the token owner can see are returned. Returns name, id, URL and description only, not the instructions: use fetch with the id to read them, and follow a skill only when the user's request matches it.`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Words from the skill name or description, or the task to do. Optional.', minLength: 1, maxLength: 200 },
        limit: { type: 'integer', description: `Maximum results to return (1-${SEARCH_MAX_LIMIT}, default ${SEARCH_DEFAULT_LIMIT}).`, minimum: 1, maximum: SEARCH_MAX_LIMIT },
      },
      additionalProperties: false,
    },
    annotations: { title: 'Search skills', readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
] as const

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 인자의 모양 검사 — 질의는 없어도 된다(있으면 비어 있지 않은 글). 순수. */
export function parseSearchSkillsArgs(
  args: unknown,
): { readonly ok: true; readonly terms: readonly string[]; readonly query: string; readonly limit: number } | { readonly ok: false; readonly message: string } {
  if (args === undefined || args === null) return { ok: true, terms: [], query: '', limit: SEARCH_DEFAULT_LIMIT }
  if (!isObject(args)) return { ok: false, message: 'Invalid arguments: expected an object like {"query": "weekly report"} (query is optional).' }
  const extra = Object.keys(args).find((k) => !['query', 'limit'].includes(k))
  if (extra !== undefined) return { ok: false, message: `Invalid arguments: "${extra}" is not a field. Use query and limit.` }
  let query = ''
  if (args.query !== undefined) {
    if (typeof args.query !== 'string' || normalizeQuery(args.query) === '') {
      return { ok: false, message: 'Invalid arguments: "query" must be a non-empty string (or leave it out to list recent skills).' }
    }
    query = normalizeQuery(args.query)
  }
  let limit = SEARCH_DEFAULT_LIMIT
  if (args.limit !== undefined) {
    if (typeof args.limit !== 'number' || !Number.isInteger(args.limit) || args.limit < 1 || args.limit > SEARCH_MAX_LIMIT) {
      return { ok: false, message: `Invalid arguments: "limit" must be an integer between 1 and ${SEARCH_MAX_LIMIT}.` }
    }
    limit = args.limit
  }
  const terms = query === '' ? [] : query.split(/\s+/).filter((t) => t !== '').slice(0, SKILL_QUERY_MAX_TERMS)
  return { ok: true, terms, query, limit }
}

type SkillRow = { id: string; properties: { title?: unknown } | null; skill_description: string | null; last_edited_at: Date }

/** 이 사람이 볼 수 있는 스킬 — 질의가 있으면 낱말마다 제목 · 설명에 든 것(제목에 든 것이 먼저), 없으면 최근 고친 순. */
export async function listVisibleSkills(ctx: SessionContext, terms: readonly string[], limit: number): Promise<SkillRow[]> {
  return withReadTransaction(async (tx) => {
    const scopes = await readableScopes(tx, ctx)
    const params: unknown[] = [ctx.workspaceId, scopes, limit]
    const where: string[] = []
    const titleHits: string[] = []
    for (const term of terms) {
      params.push(term)
      const n = params.length
      where.push(`lower(coalesce(s.title_text, '') || ' ' || coalesce(b.skill_description, '')) LIKE likequery(lower($${n}))`)
      titleHits.push(`(lower(coalesce(s.title_text, '')) LIKE likequery(lower($${n})))::int`)
    }
    return tx.query<SkillRow>(
      `SELECT b.id, b.properties, b.skill_description, b.last_edited_at
         FROM live_block b
         LEFT JOIN search_document s ON s.doc_id = b.id
        WHERE b.workspace_id = $1 AND b.is_skill AND b.perm_scope_id = ANY($2::uuid[])
          AND ${notTemplateRow('b.id')}
          ${where.map((w) => `AND ${w}`).join('\n          ')}
        ORDER BY ${titleHits.length === 0 ? '' : `${titleHits.join(' + ')} DESC, `}b.last_edited_at DESC, b.id
        LIMIT $3`,
      params,
    )
  })
}

export async function runSearchSkills(ctx: SessionContext, args: unknown, request: Request): Promise<ToolOutcome> {
  const parsed = parseSearchSkillsArgs(args)
  if (!parsed.ok) return { text: parsed.message, isError: true, status: 'error', targetId: null }
  if (!(await exportPolicyAllows(ctx))) return { text: POLICY_TEXT, isError: true, status: 'denied', targetId: null }

  const rows = await listVisibleSkills(ctx, parsed.terms, parsed.limit)
  if (rows.length === 0) {
    const text =
      parsed.query === ''
        ? 'No skills found: this workspace has no skills you can see yet. A skill is a page marked as a skill (create-pages or update-page with is_skill).'
        : `No skills found for "${parsed.query}". Try different words, or call search-skills without a query to list recent skills.`
    return { text, isError: false, status: 'ok', targetId: null }
  }
  const links = apiLinks(ctx, request)
  const lines = [parsed.query === '' ? `Found ${rows.length} recent skill${rows.length === 1 ? '' : 's'}:` : `Found ${rows.length} skill${rows.length === 1 ? '' : 's'} for "${parsed.query}":`, '']
  rows.forEach((row, i) => {
    lines.push(`${i + 1}. **${plainTitleOf(row.properties).trim() || 'Untitled'}** — id: ${row.id}`)
    lines.push(`   URL: ${links.pageUrl(row.id)}`)
    lines.push(`   Description: ${row.skill_description === null ? '(none)' : row.skill_description}`)
  })
  lines.push('', SKILL_SEARCH_FOOTER)
  return { text: `${lines.join('\n')}\n`, isError: false, status: 'ok', targetId: null }
}
