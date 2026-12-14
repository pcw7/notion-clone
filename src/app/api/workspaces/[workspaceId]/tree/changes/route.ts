/**
 * 사이드바 트리가 바뀌었다는 알림 — GET `/api/workspaces/[workspaceId]/tree/changes` (SSE · ST-1 · F-07-16 · F-05-01)
 *
 * 정본: 00-canonical-data-model.md §3.7 런타임 구독 레지스트리("구독 시점 권한검사 + 권한 회수 시 서버 강제 unsubscribe") · [보강 ST-1] /
 *       본보기: 표 변경 알림(`data-sources/[id]/changes`) · 활동 알림(`activity/stream`)
 *
 * **"바뀌었다"만** 보낸다 — 무엇이 · 누가는 싣지 않는다(받는 화면이 서버 레이아웃을 다시 읽고, 그 길이 그 사람의 권한으로 트리를 만든다). 그래서
 * 이 연결로는 볼 수 없는 페이지가 새지 않는다 — 새는 것은 "이 워크스페이스의 트리가 바뀌었다"는 사실 하나이고, 그것도 이 워크스페이스에 들어올 수
 * 있는 사람에게만 간다(0단계 게이트 — `requireWorkspaceSession`).
 *
 *   event: ready     구독했다 — `{ workspaceId }`. 주소의 `?since=`(서버 레이아웃이 트리를 읽기 전의 시각 ms)가 있고 그 뒤로 바뀌었으면(구독이 붙기 전의 틈 —
 *                    `treeChangedSince`) 곧바로 `changed` 가 따른다
 *   event: changed   이 워크스페이스의 트리가 바뀌었다(250ms 모아서 한 번) 또는 권한이 바뀌어 사이드바에 새로 보이거나 사라지는 페이지가 있을 수 있다
 *   event: revoked   더 이 워크스페이스에 들어올 수 없다 — 닫는다(다시 붙지 마라)
 *   event: reconnect 세션이 바뀌었다 · 신호에 붙지 못했다 · 구독이 가득 찼다 — 닫는다(다시 붙으면 다시 확인한다)
 *   : ping           25초마다 — 중간 장치가 조용한 연결을 끊지 않게
 */

import { asWorkspaceId } from '@/lib/ids'
import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { readSessionToken } from '@/lib/auth/session-cookie'
import { resolveSessionContext } from '@/lib/auth/session-context'
import { subscribeTree, treeChangedSince } from '@/lib/block/tree-feed'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/tree/changes'>

/** 신호를 모으는 시간 — 한 트랜잭션이 아닌 연달은 변경(여러 페이지를 옮기기)도 한 번으로. */
const COALESCE_MS = 250
const HEARTBEAT_MS = 25_000

/** `?since=` — 0 이상의 정수(ms)만. 아니면 없는 것으로 본다. */
function sinceOf(request: Request): number | null {
  const raw = new URL(request.url).searchParams.get('since')
  return raw !== null && /^\d{1,16}$/.test(raw) ? Number(raw) : null
}

export async function GET(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  const sessionCtx = session.ctx
  const since = sinceOf(request)
  // 권한이 바뀌었을 때 다시 확인하는 길 — 같은 게이트(`resolveSessionContext`)를 다시 부른다. 토큰은 스트림이 열리기 전에 읽어 둔다(쿠키는 응답이 시작되면 못 읽는다)
  const token = await readSessionToken()
  const stillMember = async (): Promise<boolean> => (await resolveSessionContext(token, asWorkspaceId(workspaceId))).ok

  const encoder = new TextEncoder()
  let stop: () => void = () => undefined

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false
      let coalesce: ReturnType<typeof setTimeout> | null = null
      let unsubscribe: (() => void) | null = null
      // `ready` 를 보낸 뒤에 열린다 — 구독이 붙은 뒤 `ready` 를 보내기까지 온 신호의 `changed` 가 앞지르지 않게
      let openReadyGate: () => void = () => undefined
      const readyGate = new Promise<void>((resolve) => (openReadyGate = resolve))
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
      const close = () => {
        if (closed) return
        closed = true
        if (coalesce !== null) clearTimeout(coalesce)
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

      const changed = () => {
        if (coalesce !== null) return
        coalesce = setTimeout(() => {
          coalesce = null
          void readyGate.then(() => send('changed', { workspaceId }))
        }, COALESCE_MS)
      }

      try {
        unsubscribe = await subscribeTree({
          workspaceId: sessionCtx.workspaceId,
          userId: sessionCtx.userId,
          onChanged: changed,
          onAccess() {
            // 권한이 바뀌었을 수 있다 — 다시 본다. 잃었으면 닫는다(정본 §3.7 "권한 회수 시 서버 강제 unsubscribe"). 아니면 사이드바에 새로 보이거나
            // 사라지는 페이지가 있을 수 있으니 "바뀌었다"로 친다(받는 쪽이 자기 권한으로 다시 읽는다)
            void stillMember().then(
              (still) => {
                if (!still) {
                  send('revoked', {})
                  close()
                } else changed()
              },
              () => undefined,
            )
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
      // 화면이 읽은 뒤 · 이 구독이 붙기 전에 바뀌었나 — 구독을 붙인 **뒤에** 묻는다(그 뒤의 커밋은 위의 구독이 신호로 받는다)
      send('ready', { workspaceId })
      if (since !== null && treeChangedSince(workspaceId, since)) send('changed', { workspaceId })
      openReadyGate()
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
