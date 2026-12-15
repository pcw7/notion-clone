/**
 * 트리 묻기의 일정 — 순수 함수 (FX-15 · ST-1 · F-07-16)
 *
 * `tree-live-connect.ts`(지연 로드)가 쓴다. 가져오는 것이 없어 노드 시험이 그대로 돈다.
 */

/** 보이는 탭이 트리가 바뀌었는지 묻는 간격(ms). 숨은 탭은 묻지 않는다. */
export const TREE_POLL_MS = 5000

/** 실패했을 때 물러서는 최대 간격(ms). */
export const TREE_POLL_MAX_MS = 60_000

/** 다음 물음까지의 시간 — 정상이면 `TREE_POLL_MS`, 연달아 실패하면 두 배씩 최대 `TREE_POLL_MAX_MS`. */
export function pollDelayMs(failures: number): number {
  const n = Number.isFinite(failures) ? Math.max(0, Math.floor(failures)) : 0
  return Math.min(TREE_POLL_MS * 2 ** Math.min(n, 10), TREE_POLL_MAX_MS)
}

/** 지금 묻는가 — 보이고 · 뒤로 가기 캐시에 얼어 있지 않을 때만. 숨은 탭은 요청이 0 이다. */
export function shouldPoll(state: { readonly visible: boolean; readonly frozen: boolean; readonly stopped: boolean }): boolean {
  return state.visible && !state.frozen && !state.stopped
}
