/**
 * 남이 바꾼 칸의 칠(HC-11 — `database-table.tsx` 에서 옮겼다 · RT-4 · 정본 X-5 의 단계 ⑳) — 칠하기 · 흐리기 · 2초 뒤 떼기 · 낭독기의 한 줄.
 */

import { useEffect, useRef, useState, type RefObject } from 'react'

import type { RowJson } from '@/lib/database/http'
import { flashedKeys, markFlashed, ownWrites, remoteChanges, REMOTE_FLASH_MS, unmarkFlashed } from '@/lib/database/remote-cells'
import { isCellColumn, type ViewColumn } from '@/lib/database/view-columns'
import { reducesMotion } from '@/lib/settings/device-preferences'

export function useRemoteFlash({
  columns,
  scrollRef,
}: {
  columns: ViewColumn[]
  /** 표의 가로 스크롤 틀 — 새로 칠한 칸을 여기서 찾는다. */
  scrollRef: RefObject<HTMLDivElement | null>
}) {
  /** 칠한 칸(`행 id/속성 id` → 칠한 차례) — 칸의 `data-remote-changed` 가 그 차례다. */
  const [remoteCells, setRemoteCells] = useState<ReadonlyMap<string, number>>(new Map())
  const [remoteSummary, setRemoteSummary] = useState('')
  const [flashStamp, setFlashStamp] = useState(0)
  const flashSeq = useRef(0)
  const flashTimers = useRef(new Set<number>())
  useEffect(() => {
    const timers = flashTimers.current
    return () => {
      for (const timer of timers) window.clearTimeout(timer)
    }
  }, [])
  /**
   * 합치기 앞뒤를 견줘 남이 바꾼 칸을 칠한다 — 값이 저장되고 보이는 칸만(수식 · rollup · 고유 ID · 만든 · 고친 것 · 버튼은 따라 바뀐다) ·
   * 이 탭이 쓴 칸은 빼고 · 너무 많으면(대량) 칠하지 않는다(`remote-cells.ts`). 2초 뒤 뗀다.
   */
  const flashRemote = (previous: readonly RowJson[], next: readonly RowJson[]) => {
    const propertyIds = columns.filter((c) => isCellColumn(c) || c.type === 'relation' || c.type === 'verification').map((c) => c.propertyId)
    const found = remoteChanges({ previous, next, propertyIds, isOwn: ownWrites.isOwn })
    if (found.size === 0) return
    flashSeq.current += 1
    const stamp = flashSeq.current
    const keys = flashedKeys(found)
    setRemoteCells((current) => markFlashed(current, keys, stamp))
    setFlashStamp(stamp)
    // 화면 낭독기에는 칸마다 알리지 않고 한 줄로(polite)
    setRemoteSummary(`다른 곳에서 바뀐 칸 ${keys.length}개`)
    const timer = window.setTimeout(() => {
      flashTimers.current.delete(timer)
      setRemoteCells((current) => unmarkFlashed(current, keys, stamp))
      setRemoteSummary((text) => (flashSeq.current === stamp ? '' : text))
    }, REMOTE_FLASH_MS)
    flashTimers.current.add(timer)
  }
  /** 흐리는 중인 칸 → 그 애니메이션. */
  const fading = useRef(new Map<HTMLElement, Animation>())
  // 새로 칠한 칸을 흐린다 — 움직임 줄이기면 가만히 둔다(바탕색은 칸의 클래스 · 떼는 것은 위의 시계)
  useEffect(() => {
    if (flashStamp === 0) return
    if (reducesMotion(document.documentElement.dataset.motion, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)) return
    for (const cell of scrollRef.current?.querySelectorAll<HTMLElement>(`td[data-remote-changed="${flashStamp}"]`) ?? []) {
      if (typeof cell.animate !== 'function') continue
      for (const running of cell.getAnimations()) running.cancel()
      // 제 바탕으로 돌아간다 — 조건부 색(RC-1 · 반짝이는 동안 바뀌어도 따라간다) · 고정 열의 불투명한 바탕 · 없으면 투명
      const rest = cell.dataset.frozen === undefined ? 'var(--paint, transparent)' : 'var(--paint, var(--background))'
      const fade = cell.animate([{ backgroundColor: getComputedStyle(cell).backgroundColor }, { backgroundColor: rest }], {
        duration: REMOTE_FLASH_MS,
        easing: 'ease-in',
        fill: 'forwards',
      })
      fading.current.set(cell, fade)
    }
    // `scrollRef` 는 표의 ref 객체라 늘 같다 — 칠한 차례가 바뀔 때만 흐린다
  }, [flashStamp, scrollRef])
  // 표시가 떨어진 칸은 붙든 바탕도 놓는다 — 붙들어 두면 뒤에 바뀐 바탕(칸 색 · 고정 열)이 가려진다
  useEffect(() => {
    for (const [cell, fade] of fading.current) {
      if (cell.hasAttribute('data-remote-changed')) continue
      fade.cancel()
      fading.current.delete(cell)
    }
  }, [remoteCells])

  return { flashRemote, remoteCells, remoteSummary }
}
