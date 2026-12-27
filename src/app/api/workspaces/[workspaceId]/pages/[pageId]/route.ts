/**
 * PATCH /api/workspaces/[workspaceId]/pages/[pageId] — 제목 · 아이콘 · 커버 변경
 *
 * 본문(블록) 저장은 여기가 아니다 — 본문을 쓰는 길은 협업 서버 하나다(CRDT 6e).
 *
 * 몸체: `{ title?: string, icon?: { type: 'emoji', emoji } | { type: 'file', file_id } | { type: 'external', url } |
 * { type: 'custom_emoji', custom_emoji: { id } } | null }` — 하나는 있어야 한다(이미지 아이콘은 8c-4 — 올린 파일은 먼저 `POST …/files` 로
 * 올린 id · 커스텀 이모지는 7c-2a — 이 워크스페이스의 살아 있는 이모지). 아이콘(8c-1)은 제목과 따로 쓴다 — DB 행은
 * 아이콘만 이 길로 고친다(행의 제목은 셀이다 · `renamePage`). 둘 다 오면 아이콘을 먼저 쓰고 제목을 쓴다(각자 트랜잭션 — 제목이 거부되면
 * 아이콘은 이미 바뀌었다. 화면은 둘을 함께 보내지 않는다).
 *
 * 커버(PC-1 · PC-2 · `cover`)는 `{ type: 'gallery', gallery } | { type: 'external', url } | { type: 'file', file_id } | null` — 올린 이미지는
 * 먼저 `POST …/files` 로 올린 id. 아이콘 다음 · 제목 앞에 쓴다(각자 트랜잭션).
 * 커버의 위치(PC-3 · `coverPosition`)는 0~1 의 수 — 커버 다음에 쓴다(그림 커버일 때만).
 * 모습(PL-1 · `appearance`)은 `{ font?: 'default' | 'serif' | 'mono', smallText?: boolean, fullWidth?: boolean, hideToc?: boolean }` — 준 칸만 바꾼다.
 */

import { asBlockId } from '@/lib/ids'
import { readJsonBody, requireWorkspaceSession } from '@/lib/auth/route-session'
import { renamePage, setPageAppearance, setPageCover, setPageCoverPosition, setPageIcon, titleFromPlainText, PageError } from '@/lib/block/page'
import { parsePageAppearancePatch } from '@/lib/block/page-appearance'
import { parsePageCoverInput, type PageCover } from '@/lib/block/page-cover'
import { parsePageIconInput, type PageIcon } from '@/lib/block/page-icon'

export async function PATCH(
  request: Request,
  ctx: RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]'>,
): Promise<Response> {
  const { workspaceId, pageId: rawPageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let pageId
  try {
    pageId = asBlockId(rawPageId)
  } catch {
    return Response.json({ error: 'not_found' }, { status: 404 })
  }

  const parsed = await readJsonBody(request)
  if (!parsed.ok) return parsed.response
  // 객체가 아닌 몸체(문자열 · 숫자)에 `in` 을 쓰면 던진다 — 빈 몸체와 같이 다룬다.
  const body = (typeof parsed.body === 'object' && parsed.body !== null ? parsed.body : {}) as { title?: unknown; icon?: unknown; cover?: unknown; coverPosition?: unknown; appearance?: unknown }

  if (body.title === undefined && !('icon' in body) && !('cover' in body) && !('coverPosition' in body) && !('appearance' in body)) {
    return Response.json({ error: 'invalid_input', message: 'title · icon · cover · coverPosition · appearance 중 하나는 있어야 합니다' }, { status: 400 })
  }
  if (body.title !== undefined && typeof body.title !== 'string') {
    return Response.json({ error: 'invalid_input', message: 'title 은 문자열이어야 합니다' }, { status: 400 })
  }
  // 아이콘은 명령(`setPageIcon`)도 같은 함수로 다시 검사한다 — 여기서 먼저 거르는 것은 이중 방어다. ⚠ **증명하지 못한 방어** — 빼도
  // 명령의 `invalid_icon` 이 같은 400 이 된다(8c-1 반사실 s11). 이 길로 오는 몸체를 명령 전에 다른 곳에 쓰게 되면 그때 뜻이 생긴다.
  let icon: PageIcon | null | undefined
  if ('icon' in body) {
    icon = parsePageIconInput(body.icon)
    if (icon === undefined) {
      return Response.json(
        {
          error: 'invalid_icon',
          message:
            'icon 은 이모지 한 글자({ type: "emoji", emoji }) · 올린 이미지({ type: "file", file_id }) · 이미지 주소({ type: "external", url }) · 커스텀 이모지({ type: "custom_emoji", custom_emoji: { id } }) 이거나 null 이어야 합니다',
        },
        { status: 400 },
      )
    }
  }

  let cover: PageCover | null | undefined
  if ('cover' in body) {
    cover = parsePageCoverInput(body.cover)
    if (cover === undefined) {
      return Response.json(
        { error: 'invalid_cover', message: 'cover 는 내장 커버({ type: "gallery", gallery }) · 이미지 주소({ type: "external", url }) · 올린 이미지({ type: "file", file_id }) 이거나 null 이어야 합니다' },
        { status: 400 },
      )
    }
  }

  try {
    const saved = icon === undefined ? undefined : await setPageIcon(session.ctx, pageId, icon)
    const savedCover = cover === undefined ? undefined : await setPageCover(session.ctx, pageId, cover)
    // 위치는 명령이 검사한다(0~1 의 수 · 그림 커버) — 수가 아니면 명령의 invalid_cover_position 이 400 이 된다
    const savedPosition = 'coverPosition' in body ? await setPageCoverPosition(session.ctx, pageId, body.coverPosition as number) : undefined
    let savedAppearance
    if ('appearance' in body) {
      const appearancePatch = parsePageAppearancePatch(body.appearance)
      if (appearancePatch === null) {
        return Response.json({ error: 'invalid_appearance', message: "appearance 는 { font?: 'default' | 'serif' | 'mono', smallText?: boolean, fullWidth?: boolean, hideToc?: boolean } 이어야 합니다" }, { status: 400 })
      }
      savedAppearance = await setPageAppearance(session.ctx, pageId, appearancePatch)
    }
    if (typeof body.title !== 'string') {
      const onlyCover = cover !== undefined || savedPosition !== undefined || savedAppearance !== undefined
      return Response.json({
        ok: true,
        page: {
          id: pageId,
          ...(!onlyCover || 'icon' in body ? { icon: saved ?? null } : {}),
          ...(savedCover === undefined ? {} : { cover: savedCover }),
          ...(savedPosition === undefined ? {} : { coverPosition: savedPosition }),
          ...(savedAppearance === undefined ? {} : { appearance: savedAppearance }),
        },
      })
    }
    const page = await renamePage(session.ctx, pageId, titleFromPlainText(body.title))
    return Response.json({ ok: true, page: { id: page.id, title: page.plainTitle, icon: page.icon, version: page.version } })
  } catch (e) {
    if (e instanceof PageError) {
      // 볼 수 없으면 없는 페이지와 같다(404) · 볼 수만 있으면 403 · 잠겼으면 409(입력은 맞는데 지금 상태가 허락하지 않는다).
      const status = e.code === 'not_found' ? 404 : e.code === 'forbidden' ? 403 : e.code === 'locked' ? 409 : 400 // invalid_title · invalid_icon · invalid_cover · invalid_cover_position · invalid_appearance
      return Response.json({ error: e.code, message: e.message }, { status })
    }
    throw e
  }
}
