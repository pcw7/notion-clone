/**
 * AI 대화의 "스킬" 고르개 — GET `/api/workspaces/[workspaceId]/ai/chat/skills?q=` (SK-3 · F-10-19)
 *
 * 내가 볼 수 있는 스킬의 이름 · 한 줄 설명(본문은 싣지 않는다 — 보낼 때 서버가 읽는다). 설정의 "스킬" 절 · MCP 의 `search-skills` 와 같은 읽기
 * (`listVisibleSkills`)다 — 권한 스코프가 `WHERE` 안에 있다. AI 를 쓸 수 있는 사람(게스트가 아닌 로그인 세션)만 — 아니면 403.
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-3] ①
 */

import { canUseAi } from '@/lib/ai/usage'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { plainTitleOf } from '@/lib/block/page'
import { listVisibleSkills } from '@/lib/block/skill-list'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/ai/chat/skills'>

/** 고르개에 싣는 스킬 수 · 찾는 글의 낱말 수 · 글자 수. */
const SKILL_PICK_LIMIT = 20
const SKILL_PICK_TERMS = 5

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!canUseAi(session.ctx)) return Response.json({ ok: false, error: 'forbidden' }, { status: 403 })

  const q = (new URL(request.url).searchParams.get('q') ?? '').slice(0, 100)
  const terms = q.split(/\s+/).filter((t) => t !== '').slice(0, SKILL_PICK_TERMS)
  const rows = await listVisibleSkills(session.ctx, terms, SKILL_PICK_LIMIT)
  return Response.json({
    ok: true,
    skills: rows.map((r) => ({ id: r.id, title: plainTitleOf(r.properties), description: r.skill_description })),
  })
}
