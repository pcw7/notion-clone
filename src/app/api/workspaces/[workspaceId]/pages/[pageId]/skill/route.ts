/**
 * PUT /api/workspaces/[workspaceId]/pages/[pageId]/skill — 페이지의 스킬 표시 · 설명 (SK-2 · F-10-19)
 *
 * 몸체: `{ isSkill?: boolean, description?: string | null }` — 하나는 있어야 한다. 서버 명령은 SK-1 의 `setPageSkill` 하나다(MCP 의
 * `create-pages` · `update-page` 의 `is_skill` 과 같은 명령 — 같은 판정: 편집 권한 · 게스트 아님 · 잠기지 않음 · 워크스페이스 설정).
 *
 *   not_found     → 404   볼 수 없거나 없는 페이지(없는 것과 같다)
 *   forbidden     → 403   고칠 수 없다 · 게스트 · "관리자만" 설정(끄기는 늘 된다)
 *   locked        → 409   잠긴 페이지
 *   invalid_skill → 400   설명이 300자를 넘는다 · 스킬이 아닌 페이지에 설명만 주었다
 */

import { asBlockId } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { PageError } from '@/lib/block/page'
import { setPageSkill, type SkillPatch } from '@/lib/block/page-skill'

export async function PUT(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/skill'>): Promise<Response> {
  const { workspaceId, pageId: raw } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(raw)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  const body = (typeof parsed.body === 'object' && parsed.body !== null ? parsed.body : {}) as { isSkill?: unknown; description?: unknown }
  const hasSkill = body.isSkill !== undefined
  const hasDescription = body.description !== undefined
  if (!hasSkill && !hasDescription) {
    return Response.json({ error: 'invalid_input', message: 'isSkill · description 중 하나는 있어야 합니다' }, { status: 400 })
  }
  if (hasSkill && typeof body.isSkill !== 'boolean') {
    return Response.json({ error: 'invalid_input', message: 'isSkill 은 true · false 여야 합니다' }, { status: 400 })
  }
  if (hasDescription && body.description !== null && typeof body.description !== 'string') {
    return Response.json({ error: 'invalid_input', message: 'description 은 글이거나 null 이어야 합니다' }, { status: 400 })
  }
  const patch: SkillPatch = {
    ...(hasSkill ? { isSkill: body.isSkill as boolean } : {}),
    ...(hasDescription ? { description: body.description as string | null } : {}),
  }

  try {
    const result = await setPageSkill(session.ctx, pageId, patch)
    return Response.json({ ok: true, isSkill: result.isSkill, description: result.description, changed: result.changed })
  } catch (e) {
    if (e instanceof PageError) {
      const status = e.code === 'not_found' ? 404 : e.code === 'forbidden' ? 403 : e.code === 'locked' ? 409 : 400
      return Response.json({ error: e.code, message: e.message }, { status })
    }
    throw e
  }
}
