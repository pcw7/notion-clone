/**
 * 맞춘 목록을 화면에 올리기(HC-16 — `database-table.tsx` 에서 옮겼다 · RT-4) — 남이 바꾼 칸을 칠하고, 선택 · 편집 칸의 자리를 행을 따라 옮긴다.
 *
 * 표와 나누는 법: 행의 상태와 그 사본은 표가 갖는다(`put` 으로 넣는다). 여기는 새 목록이 올 때의 차례와 새 키(`rowGen`)만 안다.
 * 부르는 것은 `use-row-sync.ts` 다.
 */

import { useState } from 'react'
import { flushSync } from 'react-dom'

import { bumpRowGen, crossedAbove, rowIndexAfter } from '@/lib/database/delta-merge'
import type { GridMode } from '@/lib/database/grid-nav'
import type { RowJson } from '@/lib/database/http'

export type ApplyRows = (next: RowJson[], nextOutside: Set<string>, options: { readonly quiet: boolean; readonly now: boolean; readonly more?: () => void }) => void

/** 맞춘 목록을 화면에 올리는 길 — 선택 · 편집 칸의 자리를 함께 옮긴다. */
export function useApplyRows({
  mode,
  setMode,
  renumbered,
  keepSelection,
  flashRemote,
  rowsNow,
  put,
}: {
  mode: () => GridMode
  setMode: (next: GridMode) => void
  /** 편집 칸의 행 번호만 옮긴다 — 캐럿을 끝으로 보내지 않게 표에 알린다. */
  renumbered: () => void
  keepSelection: (next: readonly RowJson[]) => void
  flashRemote: (previous: readonly RowJson[], next: readonly RowJson[]) => void
  rowsNow: () => readonly RowJson[]
  /** 행과 "조건 밖" 을 표의 상태 · 사본에 넣는다. */
  put: (next: RowJson[], nextOutside: Set<string>) => void
}) {
  /** 붙든 행을 위로 건너간 행의 새 키(RT-4 ⑲ ⓔ) — 키가 바뀌면 React 가 그 줄을 새로 넣고 붙든 행의 줄을 옮기지 않는다. */
  const [rowGen, setRowGen] = useState<ReadonlyMap<string, number>>(new Map())

  /**
   * 맞춘 목록을 화면에 — 델타 · 다시 읽기 · 놓기가 같이 쓴다(RT-4). 남이 바꾼 칸을 칠하고(`quiet` 면 아니다 · ⑳), 선택 · 편집 칸은 행으로
   * 지키고, 붙든 행을 위로 건너간 행은 새로 그린다(⑲ ⓔ). `more` 는 같이 그릴 다른 상태. 맞추기(비동기)에서는 한 번에 그린다 — 행 번호가
   * 바뀐 목록과 편집 칸이 따로 그려지는 틈에 친 키가 옛 번호로 다른 행을 고치지 않게(놓기는 효과 안이라 그대로 둔다).
   */
  const applyRows: ApplyRows = (next, nextOutside, options) => {
    const write = () => {
      const previous = rowsNow()
      if (!options.quiet) flashRemote(previous, next)
      const current = mode()
      if (current.kind === 'editing') {
        const id = previous[current.at.row]?.id
        const at = rowIndexAfter(previous, next, current.at.row)
        const crossed = id === undefined ? [] : crossedAbove(previous, next, id)
        if (crossed.length > 0) setRowGen((gen) => bumpRowGen(gen, crossed))
        // 편집하던 행이 빠졌다 — 붙드는 화면에서는 생기지 않는다(다른 화면은 편집 중에 맞추지 않는다)
        if (at < 0) setMode({ kind: 'idle' })
        else if (at !== current.at.row) {
          renumbered()
          setMode({ kind: 'editing', at: { row: at, col: current.at.col } })
        }
      } else keepSelection(next)
      put(next, nextOutside)
      options.more?.()
    }
    if (options.now) flushSync(write)
    else write()
  }

  return { applyRows, rowGen }
}
