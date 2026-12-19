/**
 * 본문 안의 표들 중 변경 알림을 구독할 하나를 고른다 (IB-1c · F-04-24 · F-04-14 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 IB-1] ⑪ ~ ⑬
 *
 * 표마다 구독을 열면 본문 하나가 호스트당 연결 수(HTTP/1.1 은 6 — 탭이 나눠 쓴다)를 다 차지한다(10n-7 과 같은 까닭). 그래서 **한 페이지에 하나만**
 * 켠다. 고르는 규칙은 `chooseLive` 하나이고, `createLiveChooser` 는 그것을 언제 다시 묻고 언제 바꾸는지만 안다:
 *   - 사람이 든 표(포커스 · 누름)는 **곧바로** 켠다 — 막 고치려는 표다
 *   - 그 밖(굴림 · 표가 새로 섰다 · 내려갔다 · 포커스가 떠났다)은 새 답이 `LIVE_DWELL_MS` 동안 그대로일 때 바꾼다 — 굴리는 동안 여닫지 않게
 *
 * 열쇠(`K`)는 표의 자리(요소)다 — 데이터베이스 id 가 아니다(옆 창의 본문도 같은 고르는 이를 쓴다).
 */

/** 굴려서 바뀐 답이 이만큼 그대로여야 바꾼다. */
export const LIVE_DWELL_MS = 400

export type LiveCandidate<K> = {
  readonly key: K
  /** 지금 화면에 든다. */
  readonly visible: boolean
  /** 그 안에서 치고 있다(열린 입력칸 · 층). */
  readonly editing: boolean
}

/**
 * 켤 표 하나 — 없으면 null. `candidates` 는 본문의 차례(위에서 아래) · `touched` 는 마지막으로 포커스나 누름이 든 표.
 * 치고 있는 표(화면 밖이어도) → 마지막으로 든 표(화면에 있으면) → 화면에 보이는 것 중 맨 위.
 */
export function chooseLive<K>(candidates: readonly LiveCandidate<K>[], touched: K | null): K | null {
  const found =
    candidates.find((c) => c.editing) ?? candidates.find((c) => c.visible && c.key === touched) ?? candidates.find((c) => c.visible)
  return found?.key ?? null
}

/** 서 있는 표 하나 — 표가 서지 않은 자리(읽는 중 · 읽기 전용 미리보기)는 앉지 않는다. */
export type LiveSeat = {
  /** 보고 있는 데이터 소스 — 같은 것을 보는 옆 표에 신호를 나눠 준다. */
  readonly source: string
  readonly visible: boolean
  readonly editing: () => boolean
  /** 같은 소스를 보는 켜진 표가 신호를 받았다 — 이 표는 꺼져 있다. */
  readonly onSignal: () => void
}

export type LiveChooser<K> = {
  /** 표가 섰다 · 모양이 바뀌었다(다시 부르면 고쳐 적는다). */
  seat(key: K, seat: LiveSeat): void
  /** 표가 내려갔다 — 켜져 있었으면 곧바로 꺼진다. */
  leave(key: K): void
  /** 포커스나 누름이 들었다. */
  touch(key: K): void
  /** 포커스가 떠났다 — 치던 것이 끝났을 수 있다. */
  review(): void
  /** 켜진 표가 변경 신호를 받았다 — 같은 소스를 보는 다른 표들에 알린다. */
  signal(key: K): void
  live(): K | null
  subscribe(listener: () => void): () => void
}

export function createLiveChooser<K>(order: (a: K, b: K) => number): LiveChooser<K> {
  const seats = new Map<K, LiveSeat>()
  const listeners = new Set<() => void>()
  let live: K | null = null
  let touched: K | null = null
  /** 머무는 중인 답 — 같은 답이면 시계를 다시 감지 않는다. */
  let waiting: { readonly key: K | null; readonly timer: ReturnType<typeof setTimeout> } | null = null

  const pick = (): K | null =>
    chooseLive(
      [...seats].sort(([a], [b]) => order(a, b)).map(([key, { visible, editing }]) => ({ key, visible, editing: editing() })),
      touched,
    )
  const set = (key: K | null): void => {
    if (waiting !== null) clearTimeout(waiting.timer)
    waiting = null
    if (key === live) return
    live = key
    for (const listener of listeners) listener()
  }
  const review = (): void => {
    const key = pick()
    if (key === live) return set(key)
    if (waiting !== null) {
      if (waiting.key === key) return
      clearTimeout(waiting.timer)
    }
    waiting = { key, timer: setTimeout(() => set(pick()), LIVE_DWELL_MS) }
  }

  return {
    seat: (key, seat) => {
      seats.set(key, seat)
      review()
    },
    leave: (key) => {
      seats.delete(key)
      if (touched === key) touched = null
      if (live === key) set(null)
      review()
    },
    touch: (key) => {
      touched = key
      if (pick() === key) set(key)
      else review()
    },
    review,
    signal: (key) => {
      const source = seats.get(key)?.source
      for (const [other, seat] of seats) if (other !== key && seat.source === source) seat.onSignal()
    },
    live: () => live,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
