/**
 * 사이드바 트리의 실시간 갱신 — SSE 를 열고, 신호가 오면 몰아서 한 번 새로 받는다 (ST-1 · ST-4 · F-07-16 · F-05-01)
 *
 * 정본: [보강 ST-1] · [보강 ST-4] · 서버는 `/api/workspaces/[id]/tree/changes` · 본보기 `db/[databaseId]/use-table-changes.ts`
 *
 *   changed     트리가 바뀌었다(서버가 250ms 모아서 보낸다) — 여기서 1초 더 몰아 **한 번** 받는다. **`router.refresh()` 가 아니다**(화면 전체를 다시 읽으면
 *               표 편집의 포커스가 날아간다 — ST-4): `nc:tree-changed` 를 알리고(열린 편집기가 자기 이름 맵만 받는다) `GET /sidebar` 를 불러 그 결과를
 *               `nc:sidebar-live` 로 알린다. 자기 변경의 신호도 오지만 다시 받아도 결과가 같다(낙관 표시와 싸우지 않는다)
 *   revoked     더 이 워크스페이스에 들어올 수 없다 — 닫고 **그때만** 화면을 다시 읽는다(`onRevoked` — 서버 레이아웃이 "밖의 사람" 틀을 보인다 · 다시 붙지 않는다).
 *               `GET /sidebar` 가 401 · 403 · 404 를 말해도 같다
 *   reconnect   서버가 닫는다 — 브라우저가 알아서 다시 붙는다(`EventSource` 의 기본)
 *   ready       붙었다 — **두 번째부터는** 끊긴 사이의 신호를 잃었을 수 있으니 "바뀌었다"로 친다
 *
 * **숨은 탭은 미룬다** — 다시 읽을 때가 됐는데 탭이 숨어 있으면 표시만 해 두고, 보이게 되면 한 번 읽는다(몇 번 바뀌었든 한 번).
 *
 * **뒤로 가기 캐시(bfcache)에 들면 닫고 돌아오면 다시 연다**(10n-7 과 같은 까닭 — 얼어 있는 화면이 연결을 차지하지 않게). 돌아오면 그 사이를
 * 잃었을 수 있으니 한 번 읽는다. 오프라인에서 돌아와도 같다.
 *
 * 첫 구독이 붙기 전의 틈 — 서버 레이아웃이 준 렌더 시각(`since` — 트리를 읽기 전의 시각)을 주소에 실으면 서버가 그 사이에 바뀌었을 때 `ready` 바로
 * 뒤에 `changed` 를 보낸다. 렌더 시각은 **마운트 때의 것**만 쓴다.
 *
 * 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있어 번들 예산이 빠듯하다 — 이 모듈은 마운트 뒤에 **지연 로드**한다(`tree-live.tsx`).
 */

import { SIDEBAR_LIVE_EVENT, TREE_CHANGED_EVENT } from './tree-live-events'

/** 신호를 몰아 한 번에 읽는 시간(ms). */
export const TREE_REFRESH_FOLD_MS = 1000

/** `GET /sidebar` 가 "더는 들어올 수 없다"를 말하는 상태 — 401(세션 없음) · 403(SSO) · 404(멤버가 아니다 · 떠났다 · 지웠다). SSE 의 `revoked` 와 같은 뜻. */
const GONE_STATUS = new Set([401, 403, 404])

export function connectTreeChanges(workspaceId: string, since: number | undefined, onRevoked: () => void): () => void {
  if (typeof EventSource === 'undefined') return () => undefined
  let source: EventSource | null = null
  let revoked = false
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | null = null
  /** 읽어야 하는데 탭이 숨어 있어 미뤘다. */
  let deferred = false
  /** 사이드바 데이터를 받는 중이다 — 겹치면 끝난 뒤 한 번 더(한 번에 하나만). */
  let loading = false
  let loadAgain = false

  const gone = () => {
    revoked = true
    source?.close()
    source = null
    onRevoked()
  }
  const load = async (): Promise<void> => {
    if (loading) {
      loadAgain = true
      return
    }
    loading = true
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/sidebar`, { cache: 'no-store' })
      if (stopped) return
      if (GONE_STATUS.has(res.status)) return gone()
      if (!res.ok) return
      const data = (await res.json()) as { at?: unknown }
      if (stopped || typeof data.at !== 'number') return
      window.dispatchEvent(new CustomEvent(SIDEBAR_LIVE_EVENT, { detail: data }))
    } catch {
      // 다음 신호가 오면 다시 받는다
    } finally {
      loading = false
      if (loadAgain && !stopped && !revoked) {
        loadAgain = false
        void load()
      }
    }
  }

  const fire = () => {
    timer = null
    if (document.visibilityState !== 'visible') {
      deferred = true
      return
    }
    // 화면 전체를 다시 읽지 않는다(ST-4) — 사이드바는 자기 데이터만, 열린 편집기는 이름 맵만(`nc:tree-changed`) 새로 받는다
    window.dispatchEvent(new Event(TREE_CHANGED_EVENT))
    void load()
  }
  const schedule = () => {
    if (timer !== null) return
    timer = setTimeout(fire, TREE_REFRESH_FOLD_MS)
  }

  const open = (at: number | undefined) => {
    const opened = new EventSource(`/api/workspaces/${workspaceId}/tree/changes${at === undefined ? '' : `?since=${Math.floor(at)}`}`)
    let readyCount = 0
    opened.addEventListener('ready', () => {
      readyCount += 1
      if (readyCount > 1) schedule()
    })
    opened.addEventListener('changed', schedule)
    opened.addEventListener('revoked', () => {
      opened.close()
      gone()
    })
    source = opened
  }
  const reopen = () => {
    source?.close()
    open(undefined)
    schedule()
  }
  const onHide = (event: PageTransitionEvent) => {
    if (!event.persisted || source === null) return
    source.close()
    source = null
  }
  const onShow = (event: PageTransitionEvent) => {
    if (!event.persisted || revoked || source !== null) return
    open(undefined)
    schedule()
  }
  const onOnline = () => {
    if (revoked) return
    if (source === null || source.readyState !== EventSource.OPEN) reopen()
    else schedule()
  }
  const onVisible = () => {
    if (document.visibilityState !== 'visible' || revoked) return
    // 끊긴 채 숨었던 탭 — 브라우저가 다시 붙기를 포기했다. 새로 열고 그 사이를 한 번 읽는다
    if (source === null || source.readyState === EventSource.CLOSED) return reopen()
    if (deferred) {
      deferred = false
      schedule()
    }
  }

  open(since)
  window.addEventListener('pagehide', onHide)
  window.addEventListener('pageshow', onShow)
  window.addEventListener('online', onOnline)
  document.addEventListener('visibilitychange', onVisible)
  return () => {
    stopped = true
    window.removeEventListener('pagehide', onHide)
    window.removeEventListener('pageshow', onShow)
    window.removeEventListener('online', onOnline)
    document.removeEventListener('visibilitychange', onVisible)
    if (timer !== null) clearTimeout(timer)
    source?.close()
  }
}
