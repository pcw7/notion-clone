/**
 * GET /api/workspaces/[workspaceId]/databases/[databaseId]/screen?v=<뷰>&q=<검색어>&m=<달>&w=<주> — 본문 안의 표가 한 번에 받는 묶음 (IB-1a · F-04-14 ·
 * 정본 §3.5 [보강 IB-1])
 *
 *   200 `{ state: 'ok', cursor, renderedAt, databaseId, name, icon, lock, views, viewId, contentKey, toolbar, notices, shape: 'table', table }` — 표 · 목록
 *       (처음 10행 · `toolbar` 는 도구줄의 값 · `notices` 는 지운 속성의 조건을 뺐다는 알림 — IB-3)
 *   200 `{ …같다, shape: 'grouped', grouped }` — 그룹이 걸린 표 · 목록(그룹마다 처음 몇 행 — `inlineGroupRows`)
 *   200 `{ …같다, shape: 'board', board }` — 보드(열마다 처음 몇 장 · 하위 그룹이면 `board.sub` 에 가로줄 · 그룹 속성이 지워졌으면 `board: null` — IB-5a)
 *   200 `{ …같다, shape: 'gallery', gallery }` · `{ …같다, shape: 'grouped_gallery', groupedGallery }` — 갤러리(처음 11장) · 그룹마다의 갤러리(IB-5a)
 *   200 `{ …같다, shape: 'calendar', calendar }` — 캘린더(청한 달 · 주의 행 — `m` 은 `YYYY-MM` · `w` 는 `YYYY-MM-DD`) · 같은 모양으로 `timeline`(오늘 근처의
 *       창) · `chart`(그룹 요약) · `map`(핀 · 타일 주소). 그릴 속성(날짜 · X축 · 장소)이 지워졌으면 그 값이 null 이다(IB-5b)
 *   200 `{ state: 'unsupported', reason: 'view_type', …머리 }` — 본문 안에서 그리지 않는 뷰(폼 · 대시보드 — 행을 읽지 않는다)
 *   200 `{ state: 'no_views', …머리 }` — 뷰가 하나도 남지 않았다(연결한 원본이 휴지통 등)
 *   200 `{ state: 'no_access', …머리 }` — 고른 뷰의 원본을 볼 수 없다(이름 · 컬럼 · 행을 싣지 않는다)
 *   404 `not_found` — 없거나 볼 수 없거나 휴지통의 데이터베이스(가르지 않는다 · uuid 가 아니어도 같다)
 *
 * 판정 · 차례(커서를 먼저)는 `readScreenBundle`. `v` 가 없거나 목록에 없으면 데이터베이스 화면과 같은 규칙으로 기본 뷰를 고르고, `q` 는 같은 규칙으로 다듬는다
 * (앞뒤 공백 · 길이 — 거부하지 않는다). `m` · `w` 가 날짜의 모양이 아니면 없는 것과 같다(이번 달 · 이번 주). 응답은 그 사람의 것이라
 * 쓸 때마다 다시 묻게 한다(`private, no-cache`). `no-store` 가 아니다 — 화면이 불러 그리는 답이 `no-store` 면 Chrome 이 그 페이지를 뒤로 가기 캐시에
 * 넣지 않는다(정본 [보강 ST-2] ⑧ FX-17 · IB-1b 부터 본문이 이 길을 부른다).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readScreenBundle } from '@/lib/database/screen-bundle'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/databases/[databaseId]/screen'>

const PRIVATE = { 'cache-control': 'private, no-cache' }

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, databaseId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  const params = new URL(request.url).searchParams
  const ask = { v: params.get('v'), q: params.get('q'), m: params.get('m'), w: params.get('w') }
  const read = await readScreenBundle(session.ctx, databaseId, ask, { readTimeZone: () => readViewerTimeZone(session.ctx) })
  if (!read.ok) return Response.json({ error: read.reason }, { status: 404, headers: PRIVATE })
  return Response.json(read.value, { headers: PRIVATE })
}
