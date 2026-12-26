'use client'

/**
 * 행 · 칸의 조건부 색을 들고 있는다 (RC-1 · 정본 §3.6 [보강 RC-1])
 *
 * 색은 행에 없다 — 서버가 규칙을 판정한다(`row-colors.ts`). 첫 값은 서버 렌더가 함께 주고(색 없는 첫 그림이 없다), 그 뒤는 **바뀐 행만** 묻는다:
 *   - 새 행이 보인다(더 보기 · 하위 항목 펼치기 · 남의 새 행)
 *   - 행의 `version` 이 달라졌다(내 저장 · 델타). 버전이 그대로인 행은 낙관적으로 칠한 값이라 묻지 않는다
 * 규칙(또는 그 속성의 타입)이 바뀌었거나 보는 사람의 오늘이 바뀌면 전부 다시 묻는다. 규칙이 없는 뷰는 아무것도 묻지 않는다.
 * 늦게 온 답은 버린다(차례 번호 · 물은 때의 버전). 실패하면 옛 색을 두고 다음에 행이 바뀔 때 다시 묻는다.
 *
 * 다른 행에 기대는 값(관계 대상의 이름 · 다른 행의 수식)이 바뀐 것은 다시 열 때 따라온다 — rollup 과 같은 한계.
 *
 * 표 · 목록은 `database-table-full.tsx` 가 넣어 주고(행 모양만 그리는 화면의 처음 받는 JS 에 싣지 않는다), 보드 · 캘린더 · 타임라인(RC-2)은
 * 직접 쓴다. 이 훅은 색을 읽기만 한다 — 행의 값 · 자리에 손대지 않는다.
 */

import { useEffect, useRef, useState } from 'react'

import { MAX_ROW_COLOR_IDS, type RowColors } from '@/lib/database/row-color-rules'
import { base, call, type ApiResult } from './table-api'
import { useViewerTodayValue } from './viewer-today-value'

/** 그 행들의 조건부 색 — 맞는 규칙이 없는 행은 답에 없다. 훅 곁에 둔다(표 · 목록을 세우는 화면만 싣는다). */
function loadRowColors(workspaceId: string, viewId: string, rowIds: readonly string[], today: string | null): Promise<ApiResult<RowColors>> {
  return call(
    `${base(workspaceId)}/views/${viewId}/row-colors`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rowIds, ...(today === null ? {} : { today }) }) },
    (body) => (body.colors as RowColors) ?? {},
  )
}

/** 서버 렌더가 준 것 — `key` 는 규칙과 그 속성 타입의 열쇠(빈 글이면 규칙이 없다) · `today` 는 판정에 쓴 오늘. */
export type ServerRowColors = { readonly key: string; readonly today: string; readonly colors: RowColors }

type Row = { readonly id: string; readonly version: string | number }

const NONE: RowColors = {}

export function useRowColors(workspaceId: string, viewId: string, server: ServerRowColors | undefined, rows: readonly Row[]): RowColors {
  const key = server?.key ?? ''
  const today = useViewerTodayValue(key !== '') ?? server?.today ?? null
  const [page, setPage] = useState<RowColors>(server?.colors ?? NONE)
  const [seen, setSeen] = useState(key)
  // 규칙이 바뀌었다(저장 뒤의 서버 렌더) — 서버가 셈한 것을 먼저 받는다. 나머지 행은 아래의 효과가 다시 묻는다
  if (seen !== key) {
    setSeen(key)
    setPage(server?.colors ?? NONE)
  }

  /** 물은 행 → 그때의 버전. 서버 렌더가 계산해 준 행으로 시작한다. */
  const [asked] = useState(() => new Map<string, Row['version']>(key === '' ? [] : rows.map((row) => [row.id, row.version])))
  const basis = useRef({ key, today: server?.today ?? null })
  const generation = useRef(0)

  useEffect(() => {
    if (basis.current.key !== key || basis.current.today !== today) {
      basis.current = { key, today }
      asked.clear()
      generation.current += 1
    }
    if (key === '') return
    const missing = rows.filter((row) => asked.get(row.id) !== row.version)
    if (missing.length === 0) return
    for (const row of missing) asked.set(row.id, row.version)
    const mine = generation.current
    for (let at = 0; at < missing.length; at += MAX_ROW_COLOR_IDS) {
      const chunk = missing.slice(at, at + MAX_ROW_COLOR_IDS)
      void loadRowColors(workspaceId, viewId, chunk.map((row) => row.id), today).then((result) => {
        if (generation.current !== mine) return
        // 그사이 더 새 버전을 물은 행은 그 답을 기다린다
        const current = chunk.filter((row) => asked.get(row.id) === row.version)
        if (!result.ok) {
          for (const row of current) asked.delete(row.id)
          return
        }
        setPage((before) => {
          const next = { ...before }
          for (const row of current) {
            const color = result.value[row.id]
            if (color === undefined) delete next[row.id]
            else next[row.id] = color
          }
          return next
        })
      })
    }
  }, [rows, key, today, workspaceId, viewId, asked])

  return key === '' ? NONE : page
}
