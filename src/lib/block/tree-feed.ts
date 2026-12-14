/**
 * 사이드바 트리가 바뀌었다는 신호의 허브 — Next 서버 프로세스 하나에 LISTEN 하나 (사이드바 트리의 실시간 갱신 ST-1 · F-07-16 · F-05-01)
 *
 * 정본: 00-canonical-data-model.md §3.7 런타임 구독 레지스트리("구독 시점 권한검사 + 권한 회수 시 서버 강제 unsubscribe") ·
 *       [보강 ST-1] · 본보기 `database/row-feed.ts`(2k-1 — 구독이 붙기 전의 틈) · `notification/activity-feed.ts`(UP-3)
 *
 * 열린 사이드바마다 SSE 연결(`/api/workspaces/[id]/tree/changes`)이 여기 구독한다. Postgres 연결은 프로세스에 하나다.
 *
 *   tree(워크스페이스)    그 워크스페이스의 구독 모두에게 `onChanged` — 신호는 "바뀌었다"뿐이다(0204). 받는 쪽이 자기 권한으로 다시 읽는다
 *   access(워크스페이스)  그 워크스페이스의 구독에게 `onAccess` — 사이드바에 새로 보이거나 사라지는 페이지가 생겼을 수 있다. 구독이 멤버십을
 *                       다시 확인하고, 잃었으면 닫는다(정본 §3.7 *"권한 회수 시 서버 강제 unsubscribe"*)
 *   session(사용자)       그 사용자의 구독에게 `onSession` — 세션이 끝났을 수 있다. 구독이 닫고 받는 쪽이 다시 붙어 다시 확인받는다
 *
 * **구독이 붙기 전의 틈**(row-feed 와 같다) — 서버 레이아웃이 트리를 읽은 뒤 구독이 붙기까지의 신호는 지나갔다. 허브가 워크스페이스마다 마지막
 * 신호를 받은 시각과 **듣기 시작한 시각**을 기억하고, 구독이 렌더 시각을 들고 오면 `treeChangedSince` 가 그 사이에 바뀌었는가를 답한다 —
 * 모르면(그때 듣고 있지 않았으면) "바뀌었다"다. 끊겼다 다시 붙으면 모두에게 "바뀌었다"를 준다(그 사이의 신호는 잃었을 수 있다).
 *
 * 구독 수에 상한이 있다(`TREE_FEED_MAX`) — 넘으면 `TreeFeedFullError`. 개발 서버의 모듈 다시 읽기에서도 허브가 하나로 남도록 `globalThis` 에 둔다.
 */

import { ACCESS_CHANNEL, TREE_CHANNEL, openChangeFeed, type ChangeFeed, type CollabSignal } from '../collab/change-feed.ts'

/** 한 프로세스의 열린 구독 수 상한 — 연결마다 타이머 · 소켓 하나다. */
export const TREE_FEED_MAX = 2000

export class TreeFeedFullError extends Error {
  constructor() {
    super('tree feed is full')
    this.name = 'TreeFeedFullError'
  }
}

export type TreeFeedListener = {
  readonly workspaceId: string
  readonly userId: string
  /** 그 워크스페이스의 트리가 바뀌었다 — 다시 읽을지 · 언제 읽을지는 받는 쪽이 정한다. 신호를 잃었을 수 있으면(다시 붙었다) 이것으로도 부른다. */
  onChanged(): void
  onAccess(): void
  onSession(): void
}

type Hub = {
  feed: Promise<ChangeFeed> | null
  readonly listeners: Set<TreeFeedListener>
  /** LISTEN 이 (다시) 걸린 시각 — 이보다 앞의 신호는 받지 못했을 수 있다. 아직 듣지 않았으면 null. */
  listeningSince: number | null
  /** 워크스페이스마다 마지막으로 "바뀌었다"를 받은 시각. */
  readonly lastChanged: Map<string, number>
}

/** 허브의 시계 — 신호를 받은 시각 · 듣기 시작한 시각 · 서버 화면이 읽기 전의 시각이 모두 이것을 쓴다(같은 프로세스의 시계 하나). */
export const treeFeedClock = (): number => Date.now()

/** 기억하는 워크스페이스의 수 — 넘으면 비우고 듣기 시작한 시각을 지금으로 한다(그 앞의 렌더는 "바뀌었을 수 있다"가 된다 · 보수적). */
const LAST_CHANGED_CAP = 10_000

const HUB_KEY = Symbol.for('notion-clone.tree-feed')

function hub(): Hub {
  const g = globalThis as { [HUB_KEY]?: Hub }
  return (g[HUB_KEY] ??= { feed: null, listeners: new Set(), listeningSince: null, lastChanged: new Map() })
}

function recordTreeSignal(h: Hub, signal: CollabSignal, at: number): void {
  if (signal.kind !== 'tree') return
  if (h.lastChanged.size >= LAST_CHANGED_CAP && !h.lastChanged.has(signal.workspaceId)) {
    h.lastChanged.clear()
    h.listeningSince = at
  }
  h.lastChanged.set(signal.workspaceId, at)
}

/**
 * `since`(서버 화면이 트리를 읽기 **전**의 시각 — 같은 서버 프로세스의 시계) 뒤에 이 워크스페이스의 트리가 바뀌었을 수 있는가. 그 시각에 허브가
 * 듣고 있지 않았으면 모른다 — 참이다. 거짓 양성(이미 읽은 것을 한 번 더 읽음)은 허용한다 — 읽기 전의 시각을 쓰므로 읽은 뒤의 변경을 놓치지 않는다.
 */
export function treeChangedSince(workspaceId: string, since: number): boolean {
  const h = hub()
  if (h.listeningSince === null || since < h.listeningSince) return true
  return (h.lastChanged.get(workspaceId) ?? Number.NEGATIVE_INFINITY) >= since
}

/** 신호 하나를 그 범위의 구독에게. 시험이 연결 없이 부를 수 있게 내보낸다. */
export function dispatchTreeSignal(signal: CollabSignal, listeners: Iterable<TreeFeedListener>): void {
  for (const l of listeners) {
    if (signal.kind === 'tree' && l.workspaceId === signal.workspaceId) l.onChanged()
    else if (signal.kind === 'access' && l.workspaceId === signal.workspaceId) l.onAccess()
    else if (signal.kind === 'session' && l.userId === signal.userId) l.onSession()
  }
}

/**
 * 구독한다 — 돌려준 함수로 끊는다. 허브의 연결은 처음 구독할 때 연다(처음 붙기가 실패하면 던지고, 다음 구독이 다시 연다). 상한이 차 있으면
 * `TreeFeedFullError`. 처음 붙을 때의 "다시 읽어라"는 주지 않는다 — 구독하는 쪽은 방금 읽었다.
 */
export async function subscribeTree(listener: TreeFeedListener): Promise<() => void> {
  const h = hub()
  if (h.listeners.size >= TREE_FEED_MAX) throw new TreeFeedFullError()
  if (h.feed === null) {
    let first = true
    h.feed = openChangeFeed(
      {
        onSignal: (signal) => {
          recordTreeSignal(h, signal, treeFeedClock())
          dispatchTreeSignal(signal, h.listeners)
        },
        onResync: () => {
          // LISTEN 이 (다시) 걸렸다 — 이 앞의 신호는 받지 못했을 수 있다(머리말 "구독이 붙기 전의 틈")
          h.listeningSince = treeFeedClock()
          if (first) {
            first = false
            return
          }
          for (const l of h.listeners) l.onChanged()
        },
      },
      { channels: [TREE_CHANNEL, ACCESS_CHANNEL], applicationName: 'notion-clone-tree-feed' },
    )
    h.feed.catch(() => {
      h.feed = null
    })
  }
  await h.feed
  if (h.listeners.size >= TREE_FEED_MAX) throw new TreeFeedFullError()
  h.listeners.add(listener)
  return () => {
    h.listeners.delete(listener)
  }
}

/** 지금 구독 수 — 시험이 끊긴 연결이 정리됐는지 본다. */
export function treeFeedListenerCount(): number {
  return hub().listeners.size
}

/** 허브의 연결을 닫고 구독을 비운다 — 시험이 끝날 때 부른다(열린 LISTEN 이 프로세스를 붙잡지 않게). */
export async function closeTreeFeed(): Promise<void> {
  const h = hub()
  const feed = h.feed
  h.feed = null
  h.listeners.clear()
  h.listeningSince = null
  h.lastChanged.clear()
  if (feed !== null) await (await feed.catch(() => null))?.close()
}
