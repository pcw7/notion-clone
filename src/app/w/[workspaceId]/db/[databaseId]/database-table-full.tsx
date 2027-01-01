'use client'

/**
 * 표 · 목록 모양의 `DatabaseTable` — 만들기 단추 · 열 집계 · 폭 손잡이 · 칸 범위(CB-1)를 함께 싣는다 (LN-1 때 갈랐다 · 번들 예산)
 *
 * `database-table.tsx` 는 이것들을 **값으로 import 하지 않는다** — 행 하나를 세로로 펼치는 `variant="record"`(템플릿 편집 화면 · 행 페이지의 속성 ·
 * 카드의 편집 창)는 그것들을 그리지 않는데, 정적으로 얽혀 있으면 그 화면의 처음 받는 JS 에 실린다. 지연 로드가 아니라 **넣어 주기**라서 표의
 * 화면에서는 전과 같이 첫 렌더에 선다.
 *
 * 표 · 목록을 그리는 곳은 여기서, 행 모양만 그리는 곳은 `database-table` 을 `chrome={null}` 로 쓴다.
 */

import type { ComponentProps } from 'react'

import { CalculationCell } from './calculation-cell'
import { ColumnResizeHandle } from './column-resize-handle'
import { DatabaseTable, type TableChrome } from './database-table'
import { NewRowMenu } from './new-row-menu'
import { useCellRange } from './use-cell-range'
import { useRowColors } from './use-row-colors'

/** 관련 데이터베이스 탭(LT-4)은 "새로 만들기"만 갈아 끼워 쓴다. */
export const CHROME: TableChrome = { NewRowMenu, CalculationCell, ColumnResizeHandle, useCellRange, useRowColors }

export function TableWithChrome(props: Omit<ComponentProps<typeof DatabaseTable>, 'chrome'>) {
  return <DatabaseTable {...props} chrome={CHROME} />
}
