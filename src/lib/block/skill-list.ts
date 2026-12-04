/**
 * 내가 볼 수 있는 스킬의 목록 — MCP 의 `search-skills` 와 설정의 "스킬" 절이 **같은 읽기**를 쓴다 (68번 트랙 SK-1 · SK-2 · F-10-19)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-1] ③ ④ · SK-2
 *
 * **찾는 길**: 앱의 검색(`searchPages`)은 쓰지 않는다 — 그 색인은 제목 · 본문이고 스킬의 설명(`skill_description`)을 모르며, "스킬만" 거르는 술어도
 * 없다. 대신 같은 권한 스코프(`readableScopes` — 볼 수 있는 것만 `WHERE` 안에) · 같은 템플릿 행 제외 · 같은 제목 색인(`search_document.title_text`)을
 * 읽고, 부분 일치를 `LIKE likequery()`(pg_bigm 의 이스케이프 — `%` `_` 가 와일드카드가 되지 않는다)로 건다. 부분 인덱스 `ix_block_skill` 이 워크스페이스의
 * 스킬만 남기므로 부분 일치는 그 몇 행에만 돈다(bigm GIN 이 필요 없다). 낱말은 공백으로 나눠 **모두** 제목 · 설명 어딘가에 있어야 한다(대소문자 무시).
 * 질의가 없으면 최근 고친 순서다. 볼 수 없는 스킬은 없는 것과 같다(있는지 새지 않는다).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction } from '../db/tx.ts'
import { readableScopes } from '../permissions/effective.ts'
import { notTemplateRow } from '../search/template-rows.ts'

export type SkillRow = { id: string; properties: { title?: unknown } | null; skill_description: string | null; last_edited_at: Date }

/** 스킬 목록을 보는 사람 — 게스트가 아닌 멤버(화면 표시용 · 읽기 자체는 페이지 권한이 거른다). */
export function canSeeSkillList(role: SessionContext['role']): boolean {
  return role !== 'guest'
}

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
