/**
 * 열린 업데이트 패널에 새 활동을 알린다 — GET `/api/workspaces/[workspaceId]/pages/[pageId]/activity/stream?subpages=1` (SSE · UP-3 · F-11-04)
 *
 * 정본: 00-canonical-data-model.md §3.7 런타임 구독 레지스트리("구독 시점 권한검사 + 권한 회수 시 서버 강제 unsubscribe") · §3.8 [보강 UP-3]
 *       본보기: 표 변경 알림(`data-sources/[id]/changes`)
 *
 * **"바뀌었다"만** 보낸다 — 무엇이 · 누가는 싣지 않는다(받는 화면이 활동 읽기 길 `…/activity` 로 다시 읽고, 그 길이 권한을 본다).
 *
 *   event: ready     구독했다 — `{ pageId }`
 *   event: changed   이 페이지에(또는 `subpages=1` 이면 **읽는 사람이 볼 수 있는 하위 페이지**에) 활동이 남았다. 500ms 안에 몰린 신호는 하나로 접는다.
 *                    볼 수 없는 하위 페이지의 신호는 **보내지 않는다** — 언제 무언가 일어났는지도 새는 정보다
 *   event: revoked   더 볼 수 없다 — 닫는다(다시 붙지 마라)
 *   event: reconnect 세션이 바뀌었다 · 신호에 붙지 못했다 · 구독이 가득 찼다 — 닫는다(다시 붙으면 다시 확인한다)
 *   : ping           25초마다
 *
 * 이 페이지를 볼 수 없으면 404(활동 읽기와 같은 판정 — 존재를 알리지 않는다).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { activityScopePageIds } from '@/lib/notification/page-activity'
import { ACTIVITY_FOLD_MS, createFold, scopeRefreshDelay, shouldNotify, subscribeActivity } from '@/lib/notification/activity-feed'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/pages/[pageId]/activity/stream'>

const HEARTBEAT_MS = 25_000

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, pageId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const sessionCtx = session.ctx
  const includeSubpages = new URL(request.url).searchParams.get('subpages') === '1'
  // 구독 때 보는 판정 — 이 페이지를 볼 수 없거나 없으면 404
  if ((await activityScopePageIds(sessionCtx, pageId, false)) === null) return Response.json({ error: 'not_found' }, { status: 404 })

  const encoder = new TextEncoder()
  let stop: () => void = () => undefined

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      let unsubscribe: (() => void) | null = null
      const write = (chunk: string) => {
        if (closed) return
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          close()
        }
      }
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
      const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS)
      const revoke = () => {
        send('revoked', {})
        close()
      }
      // 하위 범위(이 페이지 + 볼 수 있는 하위) — 구독 때 한 번 계산해 들고 있는다. 범위 밖 페이지의 신호(새 하위일 수 있다)는 `deferred` 에 모았다가
      // 범위를 다시 계산할 때 함께 본다 — 계산은 `SCOPE_REFRESH_MIN_MS` 에 한 번까지, `access` 신호는 바로(버리지 않는다)
      let scope: ReadonlySet<string> | null = null
      let scopeAt: number | null = null
      let deferred = new Set<string>()
      let refreshTimer: ReturnType<typeof setTimeout> | null = null
      const recompute = async (): Promise<void> => {
        scopeAt = Date.now()
        const next = await activityScopePageIds(sessionCtx, pageId, includeSubpages)
        if (closed) return
        if (next === null) return revoke() // 이 페이지를 잃었다
        scope = next
        const pending = deferred
        deferred = new Set()
        if (pending.size > 0 && shouldNotify(pending, pageId, scope)) send('changed', { pageId })
      }
      const scheduleRecompute = () => {
        if (refreshTimer !== null || closed) return
        refreshTimer = setTimeout(() => {
          refreshTimer = null
          recompute().catch(() => undefined)
        }, scopeRefreshDelay(scopeAt, Date.now()))
      }
      const fold = createFold(ACTIVITY_FOLD_MS, (signaled) => {
        // 이 페이지 · 들고 있는 범위의 페이지가 있으면 바로. 범위 밖뿐이면 새 하위일 수 있다 — 모아 두고 범위를 다시 계산한다
        if (shouldNotify(signaled, pageId, scope)) return send('changed', { pageId })
        if (!includeSubpages) return
        for (const id of signaled) deferred.add(id)
        scheduleRecompute()
      })
      const close = () => {
        if (closed) return
        closed = true
        fold.cancel()
        if (refreshTimer !== null) clearTimeout(refreshTimer)
        clearInterval(heartbeat)
        unsubscribe?.()
        try {
          controller.close()
        } catch {
          // 이미 닫혔다(받는 쪽이 끊었다)
        }
      }
      stop = close
      request.signal.addEventListener('abort', close)

      try {
        unsubscribe = await subscribeActivity({
          workspaceId: sessionCtx.workspaceId,
          userId: sessionCtx.userId,
          pageId,
          includeSubpages,
          onActivity: (signaledPageId) => fold.push(signaledPageId),
          onAccess() {
            // 권한이 바뀌었을 수 있다 — 다시 본다. 잃었으면 닫는다(정본 §3.7 "권한 회수 시 서버 강제 unsubscribe")
            // 범위도 함께 다시 계산한다 — 잃으면 닫고, 범위가 줄었으면 줄어든 것으로(볼 수 없게 된 하위는 더 보내지 않는다)
            recompute().catch(() => undefined)
          },
          onSession() {
            // 세션이 바뀌었다 — 닫고 다시 붙게 한다(붙을 때 다시 확인한다)
            send('reconnect', {})
            close()
          },
        })
      } catch {
        // 신호에 붙지 못했다(또는 구독이 가득 찼다) — 알림 없이 열어 두면 화면이 "실시간"이라고 믿는다. 닫아서 받는 쪽이 다시 붙게 한다
        send('reconnect', {})
        close()
        return
      }
      if (closed) {
        unsubscribe()
        return
      }
      // 구독이 붙은 뒤에 범위를 처음 계산한다(그 사이의 신호는 아직 접는 중이라 `scope` 가 정해진 뒤 판정된다)
      try {
        await recompute()
      } catch {
        send('reconnect', {})
        close()
        return
      }
      if (closed) return
      send('ready', { pageId })
    },
    cancel() {
      stop()
    },
  })

  return new Response(stream, {
    headers: {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    },
  })
}
