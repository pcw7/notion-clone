/**
 * 끌어다 머무르면 펼친다 — 접힌 토글의 줄 위에 `SPRING_MS` 머무는가를 센다 (TG-1 · F-01-13 · DOM 없음)
 *
 * 화면(`block-gutter.tsx`)이 포인터가 있는 접힌 토글의 id 를 `hover` 로 알려 준다. 같은 줄에 머무는 동안은 셈이 이어지고, 줄이 바뀌거나
 * 벗어나면(`null`) 버린다. 펼친 것은 기억해 두었다가 끌기를 취소하면 모두 다시 접고, 놓으면 놓은 자리의 조상(`keep`)만 남긴다.
 */

export const SPRING_MS = 600

export type SpringDeps = {
  readonly expand: (blockId: string) => void
  readonly collapse: (blockId: string) => void
  /** 펼친 뒤 — 화면이 줄의 자리를 다시 잰다. */
  readonly onOpened: () => void
  readonly setTimer?: (fn: () => void, ms: number) => unknown
  readonly clearTimer?: (handle: unknown) => void
}

export type SpringOpen = {
  /** 지금 포인터가 있는 **접힌** 토글의 줄 — 그런 줄이 아니면 null. */
  hover(blockId: string | null): void
  /** 끌기를 그만뒀다 — 끌기가 펼친 것을 모두 다시 접는다. */
  cancel(): void
  /** 놓았다 — `keep` 에 있는 것만 펼친 채로 두고 나머지는 다시 접는다. */
  drop(keep: ReadonlySet<string>): void
}

export function createSpringOpen(deps: SpringDeps): SpringOpen {
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms))
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  let waiting: { readonly id: string; readonly timer: unknown } | null = null
  const opened: string[] = []

  const stop = (): void => {
    if (waiting === null) return
    clearTimer(waiting.timer)
    waiting = null
  }

  const end = (keep: ReadonlySet<string>): void => {
    stop()
    for (const id of opened.splice(0).reverse()) if (!keep.has(id)) deps.collapse(id)
  }

  return {
    hover(blockId) {
      if (waiting?.id === blockId) return
      stop()
      if (blockId === null) return
      const timer = setTimer(() => {
        waiting = null
        opened.push(blockId)
        deps.expand(blockId)
        deps.onOpened()
      }, SPRING_MS)
      waiting = { id: blockId, timer }
    },
    cancel: () => end(new Set()),
    drop: end,
  }
}
