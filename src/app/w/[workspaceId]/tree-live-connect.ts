/**
 * 사이드바 트리의 실시간 갱신 — 보이는 탭만 가볍게 묻는다 (ST-1 · ST-4 · FX-15 · F-07-16 · F-05-01)
 *
 * 정본: [보강 ST-1] ⑧ · [보강 ST-4] · 서버는 `/api/workspaces/[id]/tree/changes?since=`(바로 답한다 — 상시 연결이 아니다)
 *
 * **왜 SSE 가 아닌가** — 모든 `/w/` 탭이 연결을 늘 열어 두면 HTTP/1.1 의 호스트당 연결 6개가 차서(표 화면은 표 변경 SSE 도 연다) 그 브라우저의
 * 다른 요청이 멈춘다(RT-3 e2e 가 거기서 멈췄다). 그래서 **화면이 보이는 동안만** `TREE_POLL_MS`(5초)마다 묻는다 — 늦음은 최대 약 5초,
 * 요청은 보이는 탭마다 분당 12번 · 숨은 탭은 0.
 *
 *   changed     트리가 바뀌었다 — 답에 **이 사람의 권한으로 읽은 사이드바 데이터**가 실려 온다. **`router.refresh()` 가 아니다**(화면 전체를 다시
 *               읽으면 표 편집의 포커스가 날아간다 — ST-4): `nc:tree-changed` 를 알리고(열린 편집기가 자기 이름 맵만 받는다) 받은 데이터를
 *               `nc:sidebar-live` 로 알린다. 바뀌지 않았으면 데이터를 싣지 않는다
 *   revoked     더 이 워크스페이스에 들어올 수 없다(401 · 403 · 404) — 멈추고 **그때만** 화면을 다시 읽는다(`onRevoked` — 서버 레이아웃이 "밖의 사람"
 *               틀을 보인다 · 다시 묻지 않는다)
 *   실패        물러선다 — 두 배씩 최대 60초(`pollDelayMs`). 다시 보이게 되거나 온라인이 되면 바로 한 번 묻는다
 *
 * **숨은 탭은 묻지 않는다** — 보이게 되면 바로 한 번 묻는다. **뒤로 가기 캐시(bfcache)에 들면 멈추고 돌아오면 바로 한 번 묻는다**(얼어 있는 화면이
 * 요청을 만들지 않게 · 그 사이를 놓쳤을 수 있다).
 *
 * 첫 물음은 마운트 때 바로 — 서버 레이아웃이 준 렌더 시각(`since` — 트리를 읽기 전의 시각)을 실어 레이아웃과 구독 사이의 틈을 메운다. 그 뒤로는
 * 매번 지난 답의 `at` 을 싣는다. 일정의 순수 부분은 `tree-poll-schedule.ts`. 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있어 번들 예산이
 * 빠듯하다 — 이 모듈은 마운트 뒤에 **지연 로드**한다(`tree-live.tsx`).
 */

import { SIDEBAR_LIVE_EVENT, TREE_CHANGED_EVENT } from './tree-live-events'
import { pollDelayMs, shouldPoll } from './tree-poll-schedule'

export { TREE_POLL_MS } from './tree-poll-schedule'

/** 묻기가 "더는 들어올 수 없다"를 말하는 상태 — 401(세션 없음) · 403(SSO) · 404(멤버가 아니다 · 떠났다 · 지웠다). */
const GONE_STATUS = new Set([401, 403, 404])

export function connectTreeChanges(workspaceId: string, since: number | undefined, onRevoked: () => void): () => void {
  let lastAt = since
  let revoked = false
  let stopped = false
  let frozen = false
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  /** 묻는 중이다 — 한 번에 하나만. */
  let inflight = false

  const visible = () => document.visibilityState === 'visible'
  const active = () => shouldPoll({ visible: visible(), frozen, stopped: stopped || revoked })
  const clear = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const arm = () => {
    clear()
    if (active()) timer = setTimeout(() => void poll(), pollDelayMs(failures))
  }
  const gone = () => {
    revoked = true
    clear()
    onRevoked()
  }
  const poll = async (): Promise<void> => {
    clear()
    if (!active() || inflight) return
    inflight = true
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/tree/changes${lastAt === undefined ? '' : `?since=${Math.floor(lastAt)}`}`, { cache: 'no-store' })
      if (stopped) return
      if (GONE_STATUS.has(res.status)) return gone()
      if (!res.ok) throw new Error(`status ${res.status}`)
      const data = (await res.json()) as { changed?: unknown; at?: unknown; sidebar?: { at?: unknown } }
      if (stopped) return
      if (typeof data.at !== 'number') throw new Error('bad answer')
      failures = 0
      lastAt = data.at
      if (data.changed === true) {
        // 화면 전체를 다시 읽지 않는다(ST-4) — 사이드바는 답에 실린 데이터로, 열린 편집기는 이름 맵만(`nc:tree-changed`) 새로 받는다
        window.dispatchEvent(new Event(TREE_CHANGED_EVENT))
        if (data.sidebar !== undefined && typeof data.sidebar.at === 'number') window.dispatchEvent(new CustomEvent(SIDEBAR_LIVE_EVENT, { detail: data.sidebar }))
      }
    } catch {
      failures += 1
    } finally {
      inflight = false
      if (!stopped && !revoked) arm()
    }
  }

  const onVisible = () => {
    if (!visible()) return clear()
    void poll()
  }
  const onHide = (event: PageTransitionEvent) => {
    if (!event.persisted) return
    frozen = true
    clear()
  }
  const onShow = (event: PageTransitionEvent) => {
    if (!event.persisted) return
    frozen = false
    failures = 0
    void poll()
  }
  const onOnline = () => {
    failures = 0
    void poll()
  }

  window.addEventListener('pagehide', onHide)
  window.addEventListener('pageshow', onShow)
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  void poll()
  return () => {
    stopped = true
    window.removeEventListener('pagehide', onHide)
    window.removeEventListener('pageshow', onShow)
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisible)
    clear()
  }
}
