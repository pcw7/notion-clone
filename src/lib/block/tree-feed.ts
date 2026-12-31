/**
 * 사이드바 트리가 바뀌었다는 신호의 허브 — Next 서버 프로세스 하나에 LISTEN 하나 (사이드바 트리의 실시간 갱신 ST-1 · FX-15 · F-07-16 · F-05-01)
 *
 * 정본: 00-canonical-data-model.md §3.7 · [보강 ST-1] ⑧ · 본보기 `database/row-feed.ts`(2k-1 — 구독이 붙기 전의 틈)
 *
 * **상시 연결이 없다(FX-15).** 열린 탭이 SSE 를 늘 붙들면 브라우저의 호스트당 연결 6개가 차서 그 브라우저의 다른 요청이 멈춘다. 그래서 화면이 보이는
 * 동안만 `GET /api/workspaces/[id]/tree/changes?since=` 로 묻고(`tree-live-connect.ts`), 이 허브는 **신호를 받은 시각만 기억한다**.
 * Postgres 연결은 프로세스에 하나다 — 첫 물음에 LISTEN 을 걸고 계속 둔다(여러 프로세스여도 각자 듣는다).
 *
 *   tree(워크스페이스)    마지막으로 "바뀌었다"를 받은 시각 — 신호는 "바뀌었다"뿐이다(0204). 받는 쪽이 자기 권한으로 다시 읽는다
 *   access(워크스페이스)  마지막으로 권한이 바뀌었을 수 있다는 신호를 받은 시각 — 사이드바에 새로 보이거나 사라지는 페이지가 생겼을 수 있다
 *   session(사용자)       마지막으로 그 사용자의 세션이 바뀌었을 수 있다는 신호를 받은 시각 — 묻는 쪽은 매 물음마다 0단계 게이트를 다시 지난다
 *
 * **묻기의 판정(`treeStatusSince`)** — `since` 이후에 셋 중 하나라도 있으면 "바뀌었다". **듣기 시작한 시각보다 앞의 `since` 는 모른다 — 바뀐 것으로
 * 친다**(서버 재시작 · 다른 프로세스 · LISTEN 이 끊겼다 다시 걸림 · 놓치느니 한 번 더 읽는다). 거짓 양성은 허용하고 거짓 음성은 허용하지 않는다.
 * `since` 는 같은 프로세스의 시계(`treeFeedClock`)여야 한다 — 서버 화면이 트리를 읽기 전의 시각 · 물음의 답 `at`.
 *
 * 기억하는 수에 상한이 있다(`REMEMBER_CAP`) — 넘으면 비우고 듣기 시작한 시각을 지금으로 한다(그 앞의 `since` 는 "바뀌었을 수 있다"가 된다 · 보수적).
 * 개발 서버의 모듈 다시 읽기에서도 허브가 하나로 남도록 `globalThis` 에 둔다.
 */

import { ACCESS_CHANNEL, TREE_CHANNEL, openChangeFeed, type ChangeFeed, type CollabSignal } from '../collab/change-feed.ts'

type Hub = {
  feed: Promise<ChangeFeed> | null
  /** LISTEN 이 (다시) 걸린 시각 — 이보다 앞의 신호는 받지 못했을 수 있다. 아직 듣지 않았으면 null. */
  listeningSince: number | null
  /** 워크스페이스마다 마지막으로 "바뀌었다"를 받은 시각. */
  readonly lastChanged: Map<string, number>
  /** 워크스페이스마다 마지막으로 권한 신호를 받은 시각. */
  readonly lastAccess: Map<string, number>
  /** 사용자마다 마지막으로 세션 신호를 받은 시각. */
  readonly lastSession: Map<string, number>
}

/** 허브의 시계 — 신호를 받은 시각 · 듣기 시작한 시각 · 서버 화면이 읽기 전의 시각 · 물음의 답이 모두 이것을 쓴다(같은 프로세스의 시계 하나). */
export const treeFeedClock = (): number => Date.now()

/** 기억하는 키의 수(맵마다) — 넘으면 비운다. */
const REMEMBER_CAP = 10_000

const HUB_KEY = Symbol.for('notion-clone.tree-feed')

function hub(): Hub {
  const g = globalThis as { [HUB_KEY]?: Hub }
  return (g[HUB_KEY] ??= { feed: null, listeningSince: null, lastChanged: new Map(), lastAccess: new Map(), lastSession: new Map() })
}

function remember(h: Hub, map: Map<string, number>, key: string, at: number): void {
  if (map.size >= REMEMBER_CAP && !map.has(key)) {
    map.clear()
    h.listeningSince = at
  }
  map.set(key, at)
}

/** 신호 하나를 기억한다. 시험이 연결 없이 부를 수 있게 내보낸다. */
export function recordTreeSignal(signal: CollabSignal, at: number): void {
  const h = hub()
  if (signal.kind === 'tree') remember(h, h.lastChanged, signal.workspaceId, at)
  else if (signal.kind === 'access') remember(h, h.lastAccess, signal.workspaceId, at)
  else if (signal.kind === 'session') remember(h, h.lastSession, signal.userId, at)
}

/**
 * 허브의 연결을 연다(이미 열렸으면 그대로) — 처음 붙기가 실패하면 던지고, 다음 물음이 다시 연다. 끝나면 LISTEN 이 걸려 있다
 * (그 시각이 `listeningSince`).
 */
export async function ensureTreeFeed(): Promise<void> {
  const h = hub()
  if (h.feed === null) {
    h.feed = openChangeFeed(
      {
        onSignal: (signal) => recordTreeSignal(signal, treeFeedClock()),
        // LISTEN 이 (다시) 걸렸다 — 이 앞의 신호는 받지 못했을 수 있다(머리말)
        onResync: () => {
          h.listeningSince = treeFeedClock()
        },
      },
      { channels: [TREE_CHANNEL, ACCESS_CHANNEL], applicationName: 'notion-clone-tree-feed' },
    )
    h.feed.catch(() => {
      h.feed = null
    })
  }
  await h.feed
}

/**
 * `since`(같은 프로세스의 시계) 뒤에 이 사람이 보는 이 워크스페이스의 사이드바가 바뀌었을 수 있는가. 그 시각에 허브가 듣고 있지 않았으면
 * 모른다 — 참이다. 같은 시각이면 바뀐 것으로 친다(`>=` — 거짓 양성).
 */
export function treeChangedSince(workspaceId: string, userId: string, since: number): boolean {
  const h = hub()
  if (h.listeningSince === null || since < h.listeningSince) return true
  const NEVER = Number.NEGATIVE_INFINITY
  return (
    (h.lastChanged.get(workspaceId) ?? NEVER) >= since ||
    (h.lastAccess.get(workspaceId) ?? NEVER) >= since ||
    (h.lastSession.get(userId) ?? NEVER) >= since
  )
}

/**
 * 묻기에 답한다 — 허브를 열고(첫 물음이면 LISTEN 을 건다) 판정한다. `at` 은 다음 물음의 `since` 다: **판정 전에** 읽은 시각이라 판정 뒤에 온 신호를
 * 놓치지 않는다. `since` 가 없으면(처음) 바뀐 것으로 친다.
 */
export async function answerTreePoll(workspaceId: string, userId: string, since: number | null): Promise<{ readonly changed: boolean; readonly at: number }> {
  await ensureTreeFeed()
  const at = treeFeedClock()
  return { changed: since === null || treeChangedSince(workspaceId, userId, since), at }
}

/** 시험용 — 허브의 연결을 닫고 기억을 비운다. 시험이 끝날 때 부른다(열린 LISTEN 이 프로세스를 붙잡지 않게). */
export async function closeTreeFeed(): Promise<void> {
  const h = hub()
  const feed = h.feed
  h.feed = null
  h.listeningSince = null
  h.lastChanged.clear()
  h.lastAccess.clear()
  h.lastSession.clear()
  if (feed !== null) await (await feed.catch(() => null))?.close()
}
