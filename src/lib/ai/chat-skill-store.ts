/**
 * AI 대화에서 쓸 스킬을 읽는다 — 판정 · 스냅숏 · 가리킨 스킬 따라가기 · 다시 열 때의 제목 (SK-3 · F-10-19 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-3] ② ⑥ ⑦
 *
 * **읽는 사람의 `view` 로만** — 스킬 글도 가리킨 스킬도 `readAskPage`(살아 있는 페이지 · `view` · 제안 마크 밖의 원문)로 읽는다. 순서는 `view` 먼저,
 * 그다음 `is_skill`: 볼 수 없는 페이지가 스킬인지는 말하지 않는다(있는지 새지 않는다 — 404 `skill_not_found`). 볼 수 있는데 스킬이 아니면 400
 * `not_a_skill`. **보낼 때 한 번** 읽는다 — 이것이 실행 시점 스냅숏이고 같은 턴 안에서 다시 읽지 않는다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction } from '../db/tx.ts'
import { readAskPage } from './ask-context.ts'
import type { AskPage } from './ask-prompt.ts'
import { CHAT_SKILL_MAX } from './chat-shared.ts'
import { assembleSkill, CHAT_SKILL_DEPTH_MAX, CHAT_SKILLS_MAX, skillMentionIds, skillTextOf, type SkillSection } from './chat-skill.ts'

export type ChatSkillRefusal = 'skill_not_found' | 'not_a_skill' | 'skill_empty'

/** 이 턴에 싣는 스킬 — 제목(고른 것) · 글(고른 것 + 가리킨 것 · `CHAT_SKILL_MAX` 안) · 잘렸는가. */
export type ChatSkill = { readonly pageId: string; readonly title: string; readonly text: string; readonly truncated: boolean }

export type ChatSkillRead = { readonly ok: true; readonly skill: ChatSkill } | { readonly ok: false; readonly reason: ChatSkillRefusal }

/** 스킬 페이지 하나 — 볼 수 있는 살아 있는 페이지여야 하고(아니면 `skill_not_found`) 스킬이어야 한다(아니면 `not_a_skill`). */
async function readSkillPage(ctx: SessionContext, pageId: string): Promise<{ readonly ok: true; readonly page: AskPage } | { readonly ok: false; readonly reason: 'skill_not_found' | 'not_a_skill' }> {
  const page = await readAskPage(ctx, pageId)
  if (page === null) return { ok: false, reason: 'skill_not_found' }
  const row = await withReadTransaction((tx) => tx.queryMaybe<{ is_skill: boolean }>(`SELECT is_skill FROM block WHERE id = $1 AND workspace_id = $2`, [pageId, ctx.workspaceId]))
  return row?.is_skill === true ? { ok: true, page } : { ok: false, reason: 'not_a_skill' }
}

/**
 * 고른 스킬을 읽는다 — 거절이면 AI 를 부르지 않는다(부르는 쪽이 예약 전에 막는다). 스킬 글 속 페이지 멘션이 가리킨 **스킬**도 싣는다: 깊이
 * `CHAT_SKILL_DEPTH_MAX` · 방문 집합(고른 스킬에서 시작 — 순환이 끊긴다 · 스킬이 아니거나 볼 수 없는 것도 방문한 것으로 센다) · 모두
 * `CHAT_SKILLS_MAX` 까지 · 볼 수 없거나 스킬이 아닌 것은 **조용히** 뺀다. 이어 붙인 글은 `CHAT_SKILL_MAX` 안.
 */
export async function readChatSkill(ctx: SessionContext, pageId: string): Promise<ChatSkillRead> {
  const picked = await readSkillPage(ctx, pageId)
  if (!picked.ok) return picked
  const text = skillTextOf(picked.page)
  if (text.trim() === '') return { ok: false, reason: 'skill_empty' }

  const sections: SkillSection[] = [{ title: picked.page.title, text, depth: 0 }]
  const visited = new Set<string>([pageId])
  const follow = async (page: AskPage, depth: number): Promise<void> => {
    if (depth >= CHAT_SKILL_DEPTH_MAX) return
    for (const id of skillMentionIds(page.doc)) {
      if (sections.length >= CHAT_SKILLS_MAX) return
      if (visited.has(id)) continue
      visited.add(id)
      const found = await readSkillPage(ctx, id)
      if (!found.ok) continue
      const body = skillTextOf(found.page)
      if (body.trim() !== '') sections.push({ title: found.page.title, text: body, depth: depth + 1 })
      await follow(found.page, depth + 1)
    }
  }
  await follow(picked.page, 0)

  const assembled = assembleSkill(sections, CHAT_SKILL_MAX)
  return { ok: true, skill: { pageId, title: picked.page.title, text: assembled.text, truncated: assembled.truncated } }
}
