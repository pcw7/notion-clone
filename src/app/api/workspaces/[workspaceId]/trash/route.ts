/**
 * GET /api/workspaces/[workspaceId]/trash?q=&by=&editor=&in=&teamspace=&cursor= — 휴지통 목록의 한 쪽 (F-11-05 · TF-1)
 *
 * **삭제 루트만** 나온다. 자손 수천 개가 목록에 쏟아지면 안 된다. 한 번에 50줄 · 다음 쪽은 `nextCursor` 를 그대로 `cursor` 에.
 * `by`(지운 사람) · `editor`(마지막 편집자)는 `me` 또는 사람 id · `in` 은 `private` · `workspace` · 페이지 id · 모르는 매개변수 · 모양이
 * 아닌 값은 400. 권한은 `listTrashPage` 의 질의 안에서 거른다 — 부모를 볼 수 없는 줄에는 자리(`place`)가 없다.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { listTrashPage } from '@/lib/block/trash'
import { parseTrashParams } from '@/lib/block/trash-query'

export async function GET(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/trash'>,
): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const asked = parseTrashParams(new URL(request.url).searchParams)
  if (asked === null) return Response.json({ error: 'invalid_request', message: '휴지통을 거르는 값이 올바르지 않습니다.' }, { status: 400 })

  const page = await listTrashPage(session.ctx, asked.filters, asked.cursor)
  return Response.json({
    ok: true,
    entries: page.entries.map((e) => ({
      id: e.id,
      // 페이지인가 data source 인가(8e-3a) — 되살리기 · 영구 삭제의 주소가 다르다.
      kind: e.kind,
      databaseName: e.databaseName,
      title: e.title,
      icon: e.icon,
      trashedAt: e.trashedAt.toISOString(),
      purgeAfter: e.purgeAfter?.toISOString() ?? null,
      descendantCount: e.descendantCount,
      deletedBy: e.deletedBy,
      place: e.place,
    })),
    nextCursor: page.nextCursor,
  })
}
