/**
 * 페이지에 활동이 남았다는 신호의 허브 — Next 서버 프로세스 하나에 LISTEN 하나 (열린 업데이트 패널 UP-3 · F-11-04)
 *
 * 정본: 00-canonical-data-model.md §3.7 런타임 구독 레지스트리("구독 시점 권한검사 + 권한 회수 시 서버 강제 unsubscribe") ·
 *       §3.8 [보강 UP-3] · 본보기 `database/row-feed.ts`(2k-1)
 *
 * 열린 패널마다 SSE 연결(`…/pages/[pageId]/activity/stream`)이 여기 구독한다. Postgres 연결은 프로세스에 하나다.
 *
 *   activity(페이지)   `subpages` 를 끈 구독은 **그 페이지** 신호만 받는다 · 켠 구독은 모든 페이지의 신호를 받아(어느 페이지가 하위인지는 허브가
 *                      모른다 · 신호에 사람 · 워크스페이스가 없다) 라우트가 **볼 수 있는 하위**인지 거른다
 *   access(워크스페이스)  권한이 바뀌었을 수 있다 — 구독이 다시 확인하고 잃었으면 닫는다
 *   session(사용자)     세션이 끝났을 수 있다 — 구독이 닫고 받는 쪽이 다시 붙어 다시 확인받는다
 *
 * 구독 수에 상한이 있다(`ACTIVITY_FEED_MAX`) — 넘으면 `ActivityFeedFullError`. 개발 서버의 모듈 다시 읽기에서도 허브가 하나로 남도록
 * `globalThis` 에 둔다.
 */

import { ACCESS_CHANNEL, ACTIVITY_CHANNEL, openChangeFeed, type ChangeFeed, type CollabSignal } from '../collab/change-feed.ts'

/** 한 프로세스의 열린 구독 수 상한 — 연결마다 타이머 · 소켓 하나다. */
export const ACTIVITY_FEED_MAX = 2000

/** 같은 연결에 몰려오는 신호를 하나로 접는 시간(ms). */
export const ACTIVITY_FOLD_MS = 500

export class ActivityFeedFullError extends Error {
  constructor() {
    super('activity feed is full')
    this.name = 'ActivityFeedFullError'
  }
}

export type ActivityFeedListener = {
  readonly workspaceId: string
  readonly userId: string
  readonly pageId: string
  /** "하위 페이지 포함" — 켜면 다른 페이지의 신호도 받는다(라우트가 거른다). */
  readonly includeSubpages: boolean
  /** 신호가 온 페이지 — 다시 읽을지는 받는 쪽이 정한다. 신호를 잃었을 수 있으면(다시 붙었다) 자기 페이지로 부른다. */
  onActivity(pageId: string): void
  onAccess(): void
  onSession(): void
}

type Hub = {
  feed: Promise<ChangeFeed> | null
  readonly listeners: Set<ActivityFeedListener>
}

const HUB_KEY = Symbol.for('notion-clone.activity-feed')

function hub(): Hub {
  const g = globalThis as { [HUB_KEY]?: Hub }
  return (g[HUB_KEY] ??= { feed: null, listeners: new Set() })
}

/** 신호 하나를 그 범위의 구독에게. 시험이 연결 없이 부를 수 있게 내보낸다. */
export function dispatchActivitySignal(signal: CollabSignal, listeners: Iterable<ActivityFeedListener>): void {
  for (const l of listeners) {
    if (signal.kind === 'activity') {
      // 하위 포함 구독도 **같은 워크스페이스**의 신호만 받는다 — 서버 전체의 활동이 무거운 범위 계산을 돌리지 않게
      if (l.pageId === signal.pageId || (l.includeSubpages && l.workspaceId === signal.workspaceId)) l.onActivity(signal.pageId)
    } else if (signal.kind === 'access' && l.workspaceId === signal.workspaceId) l.onAccess()
    else if (signal.kind === 'session' && l.userId === signal.userId) l.onSession()
  }
}

/**
 * 다시 읽을지 — 받은 신호의 페이지들(`signaled`) 중 이 페이지거나 볼 수 있는 하위(`scope`)가 있으면 참. `scope` 가 null 이면(아직 모르거나
 * 이 페이지도 볼 수 없다) 이 페이지만 본다. **볼 수 없는 하위의 신호는 참을 만들지 않는다.**
 */
export function shouldNotify(signaled: ReadonlySet<string>, pageId: string, scope: ReadonlySet<string> | null): boolean {
  if (signaled.has(pageId)) return true
  if (scope === null) return false
  for (const id of signaled) if (scope.has(id)) return true
  return false
}

/** 하위 범위를 다시 계산하는 간격의 하한(ms) — 범위 밖 페이지의 신호가 와도 이만큼은 건너뛴다(그 사이 신호는 다음 계산 때 함께 본다). */
export const SCOPE_REFRESH_MIN_MS = 10_000

/** 범위를 다시 계산해도 되기까지 남은 ms — 한 번도 안 했으면(`lastAt` null) 0. 시계는 부르는 쪽이 넣는다(시험). */
export function scopeRefreshDelay(lastAt: number | null, now: number, minMs: number = SCOPE_REFRESH_MIN_MS): number {
  if (lastAt === null) return 0
  return Math.max(0, lastAt + minMs - now)
}

/** 몰려오는 신호를 `ms` 안에 하나로 접는다 — 첫 신호가 시계를 켜고, 시계가 울리면 모인 페이지 id 를 한 번에 넘긴다. */
export function createFold(ms: number, flush: (signaled: ReadonlySet<string>) => void): { push(pageId: string): void; cancel(): void } {
  let pending: Set<string> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  return {
    push(pageId) {
      if (pending === null) pending = new Set()
      pending.add(pageId)
      if (timer !== null) return
      timer = setTimeout(() => {
        timer = null
        const batch = pending
        pending = null
        if (batch !== null) flush(batch)
      }, ms)
    },
    cancel() {
      if (timer !== null) clearTimeout(timer)
      timer = null
      pending = null
    },
  }
}

/**
 * 구독한다 — 돌려준 함수로 끊는다. 처음 붙기가 실패하면 던지고 다음 구독이 다시 연다. 상한이 차 있으면 `ActivityFeedFullError`.
 * 처음 붙을 때의 "다시 읽어라"는 주지 않는다 — 구독하는 쪽은 방금 읽었다. 끊겼다 다시 붙으면 모두에게 자기 페이지로 부른다.
 */
export async function subscribeActivity(listener: ActivityFeedListener): Promise<() => void> {
  const h = hub()
  if (h.listeners.size >= ACTIVITY_FEED_MAX) throw new ActivityFeedFullError()
  if (h.feed === null) {
    let first = true
    h.feed = openChangeFeed(
      {
        onSignal: (signal) => dispatchActivitySignal(signal, h.listeners),
        onResync: () => {
          if (first) {
            first = false
            return
          }
          for (const l of h.listeners) l.onActivity(l.pageId)
        },
      },
      { channels: [ACTIVITY_CHANNEL, ACCESS_CHANNEL], applicationName: 'notion-clone-activity-feed' },
    )
    h.feed.catch(() => {
      h.feed = null
    })
  }
  await h.feed
  if (h.listeners.size >= ACTIVITY_FEED_MAX) throw new ActivityFeedFullError()
  h.listeners.add(listener)
  return () => {
    h.listeners.delete(listener)
  }
}

/** 시험용 — 지금 구독 수. 시험이 끊긴 연결이 정리됐는지 본다. */
export function activityFeedListenerCount(): number {
  return hub().listeners.size
}

/** 시험용 — 허브의 연결을 닫고 구독을 비운다. 시험이 끝날 때 부른다(열린 LISTEN 이 프로세스를 붙잡지 않게). */
export async function closeActivityFeed(): Promise<void> {
  const h = hub()
  const feed = h.feed
  h.feed = null
  h.listeners.clear()
  if (feed !== null) await (await feed.catch(() => null))?.close()
}
