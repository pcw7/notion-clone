/**
 * 표의 "다시 읽기"가 실패했을 때의 다시 묻기(FX-41) — 1초 · 3초 · 10초 뒤 세 번까지. 그래도 안 되면 그만두고 다음 신호 · 화면으로 돌아옴 ·
 * `online` 을 기다린다(그때 다시 실패하면 처음부터 센다). 4xx(권한 없음 · 지움)는 다시 묻지 않는다. 예약은 하나뿐이다(겹쳐 묻지 않는다).
 */

export const RELOAD_RETRY_DELAYS_MS: readonly number[] = [1000, 3000, 10_000]

/** 다시 물어볼 만한 실패인가 — 상태가 없으면(연결 끊김) 또는 5xx. */
export const retryableStatus = (status: number | undefined): boolean => status === undefined || status >= 500

export type ReloadRetry = {
  /** 읽기가 실패했다 — 다시 물어볼 만하면 예약한다(이미 예약돼 있으면 그대로). */
  failed(status: number | undefined): void
  /** 읽기에 성공했다 — 예약을 거두고 처음부터 센다. */
  succeeded(): void
  /** 화면을 떠난다 — 예약을 거둔다. */
  cancel(): void
}

export function createReloadRetry(deps: {
  readonly schedule: (run: () => void, ms: number) => unknown
  readonly unschedule: (handle: unknown) => void
  /** 예약한 때가 됐다 — 다시 읽기를 청한다. */
  readonly run: () => void
}): ReloadRetry {
  let attempts = 0
  let handle: { readonly value: unknown } | null = null
  const cancel = (): void => {
    if (handle !== null) deps.unschedule(handle.value)
    handle = null
  }
  const succeeded = (): void => {
    cancel()
    attempts = 0
  }
  return {
    failed(status) {
      if (!retryableStatus(status)) {
        succeeded()
        return
      }
      if (handle !== null) return
      const delay = RELOAD_RETRY_DELAYS_MS[attempts]
      if (delay === undefined) {
        attempts = 0
        return
      }
      attempts += 1
      handle = {
        value: deps.schedule(() => {
          handle = null
          deps.run()
        }, delay),
      }
    },
    succeeded,
    cancel,
  }
}
