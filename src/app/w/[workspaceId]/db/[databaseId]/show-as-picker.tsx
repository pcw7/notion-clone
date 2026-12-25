'use client'

/**
 * "보이기" 고르개 — 숫자 · 막대 · 고리 (NG-1 · 03 F-03-03 · 정본 [보강 NG-1])
 *
 * 속성 메뉴와 "속성" 패널이 같이 쓴다. 숫자 형식과 따로 연다 — 형식 아홉 아래에 붙이면 보통 높이의 창에서도 굴려야 막대의 설정이 보인다.
 * 모양과 키보드는 `format-picker.tsx`(숫자 · 날짜 형식과 같은 뼈대). 처음 열 때 받는다(`editors-lazy.tsx`).
 */

import { useState } from 'react'

import type { GaugeChoice } from '@/lib/database/derived-format'
import { DEFAULT_GAUGE_COLOR, type ShowAs, type ShowAsType } from '@/lib/database/gauge'
import { FormatPicker } from './format-picker'
// 게이지의 그림도 함께 받는다 — 처음 고른 순간 칸이 비었다가 차지 않게
import './gauge-view'
import { ShowAsControls } from './show-as-controls'

const ITEMS = [
  { value: 'number', label: '숫자', example: '42' },
  { value: 'bar', label: '막대', example: '▰▰▱' },
  { value: 'ring', label: '고리', example: '◔' },
]

/** 일을 받은 차례로 하나씩 — 앞의 저장이 끝난 뒤에 다음을 보낸다. */
function createQueue(): (task: () => Promise<void>) => void {
  let tail: Promise<unknown> = Promise.resolve()
  return (task) => {
    tail = tail.then(task, task)
  }
}

export function ShowAsPicker({
  gauge,
  busy,
  onShowAs,
}: {
  gauge: GaugeChoice
  busy: boolean
  /** 저장한다 — 실패하면 까닭(글 · `false`). */
  onShowAs: (showAs: ShowAs | null) => Promise<unknown>
}) {
  // 열려 있는 동안은 여기 든 것이 지금 설정이다 — 잇달아 고쳐도 앞의 것을 잃지 않는다. 저장은 고른 차례로 줄 세운다
  const [showAs, setShowAs] = useState<ShowAs | null>(gauge.value)
  const [inOrder] = useState(createQueue)
  const save = (next: ShowAs | null) => {
    const before = showAs
    setShowAs(next)
    inOrder(async () => {
      const result = await onShowAs(next)
      if (result === false || typeof result === 'string') setShowAs(before)
    })
  }

  return (
    <FormatPicker
      testId="db-show-as-list"
      busy={busy}
      groups={[
        {
          label: '보이기',
          testId: 'db-show-as',
          value: showAs?.type ?? 'number',
          items: ITEMS,
          onPick: (type) => {
            if (type === (showAs?.type ?? 'number')) return
            if (type === 'number') return save(null)
            const base = showAs ?? { divide_by: gauge.defaultDivideBy, color: DEFAULT_GAUGE_COLOR, show_number: true }
            save({ ...base, type: type as ShowAsType })
          },
        },
      ]}
    >
      {showAs !== null && <ShowAsControls value={showAs} fixedDivide={gauge.fixedDivide} onChange={save} />}
    </FormatPicker>
  )
}
