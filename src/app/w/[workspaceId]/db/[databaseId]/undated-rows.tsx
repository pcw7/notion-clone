'use client'

/**
 * 날짜 없는 행의 목록 — 캘린더(`database-calendar.tsx`)와 타임라인(`database-timeline.tsx`)의 "날짜 없음 N" 이 함께 쓰는 몸통 (HC-13)
 *
 * 열 때마다 처음부터 읽고(`…/calendar/undated` · 50개씩) "더 보기"로 이어 읽는다. 항목은 누르면 그 행을 열고, 4px 넘게 끌어 날짜 자리에 놓으면
 * 그 날을 쓴다. 단추 · 층의 머리 · 포커스를 옮기는 규칙은 화면마다 달라 각 화면에 남긴다.
 */

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'

import Link from '@/app/link'
import type { RowJson } from '@/lib/database/http'

import { containsAcrossLayers } from '../../anchored-layer'
import { PageIconView } from '../../page-icon-view'
import type * as api from './table-api'

/** 누르기와 끌기를 가르는 문턱(px) — 막대 끌기와 목록 항목 끌기가 같다. */
export const DRAG_THRESHOLD_PX = 4

/**
 * 항목을 끌어 날짜 주기 — `start` 가 칸을 재 "그 자리의 날" 함수를 주고, `hover` 가 놓일 칸을 표시하고, `drop` 이 그 날을 쓴다. 없으면(고칠 수
 * 없다) 끌리지 않는다.
 */
export type UndatedPlace = {
  readonly start: () => (x: number, y: number) => string | null
  readonly hover: (day: string | null) => void
  readonly drop: (row: RowJson, day: string) => void
}

export function useUndatedRows(load: (cursor: string | null) => Promise<api.ApiResult<api.RowPage>>, place: UndatedPlace | undefined) {
  const [open, setOpen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [rows, setRows] = useState<readonly RowJson[] | null>(null)
  const [next, setNext] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const boxRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  /** 끈 뒤에 따라오는 누르기는 삼킨다(행을 열지 않는다). */
  const swallowClick = useRef(false)

  /** 항목을 누르면 창에서 움직임을 듣는다 — 문턱을 넘게 움직이면 끌기 · 아니면 누르기(행을 연다). */
  const onItemPointerDown = (row: RowJson, event: ReactPointerEvent<HTMLAnchorElement>) => {
    swallowClick.current = false
    if (place === undefined || event.button !== 0) return
    const locate = place.start()
    const sx = event.clientX
    const sy = event.clientY
    let moved = false
    let target: string | null = null
    const onMove = (e: PointerEvent) => {
      if (!moved) {
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < DRAG_THRESHOLD_PX) return
        moved = true
        setDragging(true)
      }
      const day = locate(e.clientX, e.clientY)
      if (day !== target) {
        target = day
        place.hover(day)
      }
    }
    const stop = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      place.hover(null)
      setDragging(false)
    }
    const onUp = () => {
      stop()
      if (!moved) return
      swallowClick.current = true
      if (target === null) return
      setOpen(false)
      place.drop(row, target)
    }
    const onCancel = () => stop()
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (boxRef.current === null || !containsAcrossLayers(boxRef.current, e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const fetchPage = async (cursor: string | null) => {
    setBusy(true)
    setError(null)
    const result = await load(cursor)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setRows((current) => (cursor === null ? result.value.rows : [...(current ?? []), ...result.value.rows]))
    setNext(result.value.hasMore ? result.value.nextCursor : null)
  }

  const toggle = () => {
    if (open) {
      setOpen(false)
      return
    }
    // 열 때마다 처음부터 — 그사이 날짜가 생긴 행이 남지 않게
    setRows(null)
    setNext(null)
    setOpen(true)
    void fetchPage(null)
  }

  return { open, setOpen, dragging, rows, next, busy, error, boxRef, buttonRef, swallowClick, onItemPointerDown, fetchPage, toggle }
}

/** 목록의 몸 — 불러오는 중 · 오류 · 항목 · 없음 · "더 보기". `testId` 는 `data-testid` 의 앞 글(`…-item` · `…-more`). */
export function UndatedItems({ list, testId, hrefOf, untitled }: { list: ReturnType<typeof useUndatedRows>; testId: string; hrefOf: (rowId: string) => string; untitled: string }) {
  const { rows, next, busy, error, swallowClick, setOpen, onItemPointerDown, fetchPage } = list
  return (
    <>
      {rows === null && busy && (
        <p role="status" className="px-2 py-1.5 text-neutral-400">
          불러오는 중…
        </p>
      )}
      {error && (
        <p role="alert" className="px-2 py-1.5 text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {rows?.map((row) => (
        <Link
          key={row.id}
          href={hrefOf(row.id)}
          scroll={false}
          data-testid={`${testId}-item`}
          data-row-id={row.id}
          // 끌기(D-1) — 링크의 기본 끌기(주소 끌기)를 막는다 · 끈 뒤의 누르기는 행을 열지 않는다
          draggable={false}
          onDragStart={(e) => e.preventDefault()}
          onPointerDown={(e) => onItemPointerDown(row, e)}
          onClick={(e) => {
            if (swallowClick.current) {
              swallowClick.current = false
              e.preventDefault()
              return
            }
            setOpen(false)
          }}
          className="flex min-w-0 items-center gap-1 rounded px-2 py-1.5 hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800"
        >
          <PageIconView icon={row.icon} fallback />
          <span className={`truncate ${row.title ? '' : 'text-neutral-400'}`}>{row.title || untitled}</span>
        </Link>
      ))}
      {rows !== null && rows.length === 0 && <p className="px-2 py-1.5 text-neutral-400">날짜 없는 행이 없습니다</p>}
      {next !== null && (
        <button
          type="button"
          data-testid={`${testId}-more`}
          disabled={busy}
          onClick={() => void fetchPage(next)}
          className="mt-0.5 w-full rounded px-2 py-1.5 text-left text-neutral-500 hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
        >
          {busy ? '불러오는 중…' : '더 보기'}
        </button>
      )}
    </>
  )
}
