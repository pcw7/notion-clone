'use client'

/**
 * 표의 고정 컬럼 오프셋 (FZ-1 · F-04-02) — 표 상자의 폭과 화면 폭을 읽어 `frozenOffsets` 에 묻는다.
 *
 * 서버 렌더와 하이드레이션 첫 그리기는 상자를 재지 못하므로 null(고정 없음)이다 — 붙은 뒤 한 번 재고 선다. 상자 폭 · 화면 폭이 바뀔 때마다
 * 다시 잰다(좁은 화면 · 60% 규칙이 그때그때 맞는다).
 */

import { useEffect, useMemo, useState, type RefObject } from 'react'

import { FROZEN_MIN_VIEWPORT, frozenOffsets } from '@/lib/database/frozen-columns'

export function useFrozenOffsets(
  boxRef: RefObject<HTMLElement | null>,
  widths: readonly number[],
  frozen: number,
): readonly number[] | null {
  const [measured, setMeasured] = useState<{ readonly box: number; readonly wide: boolean } | null>(null)

  useEffect(() => {
    const el = boxRef.current
    if (frozen <= 0 || el === null) return
    const media = window.matchMedia(`(min-width: ${FROZEN_MIN_VIEWPORT}px)`)
    const read = () => setMeasured({ box: el.clientWidth, wide: media.matches })
    read()
    const observer = new ResizeObserver(read)
    observer.observe(el)
    media.addEventListener('change', read)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', read)
    }
  }, [boxRef, frozen])

  // 폭 배열은 렌더마다 새로 만들어지므로 값으로 비교한다
  const key = widths.join(',')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `widths` 는 `key` 로 대신 본다
  return useMemo(() => (measured === null || frozen <= 0 ? null : frozenOffsets(widths, frozen, measured.box, measured.wide)), [key, frozen, measured])
}
