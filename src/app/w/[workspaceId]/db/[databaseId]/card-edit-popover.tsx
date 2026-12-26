'use client'

/**
 * 카드에서 속성 고치기(EC-1 · F-04-03 · F-04-05 · 정본 [보강 EC-1]) — 보드 · 갤러리 카드의 연필이 여는 팝오버 (캘린더의 카드 · 타임라인의 줄도 같다 — DP-1)
 *
 * 새 편집기가 아니다 — 행 페이지의 속성 묶음이 모든 종류의 칸을 고치는 그 **레코드**(`DatabaseTable variant="record"` · 한 행 · 이름이 위)를
 * 카드 곁에 띄운다. 저장 · 권한 · 옵션 만들기 · 관계 고르개 · 사람 고르개 · 키보드가 그대로 온다. 이 파일은 `next/dynamic` 으로 첫 사용에만
 * 받는다(`editors-lazy.tsx`) — 보드 · 갤러리의 처음 받는 JS 를 늘리지 않는다.
 *
 * 자리 — 보드는 가로로 굴러가는 상자라 안에 두면 잘린다. 몸(body)으로 내보내 `position: fixed` 로 세운다(`placeLayer` — 아래가 모자라면 위로
 * 뒤집는다). 카드를 다시 찾아 따라간다(스크롤 · 창 크기) — 카드가 필터 밖으로 나가 사라져도 마지막 자리에 남는다. 열린 행은 카드가 아니라
 * 보드 · 갤러리가 들고 있어서(`useCardEdit`) 보드가 다시 그려져도 닫히지 않는다.
 *
 * 닫기 — 바깥 누르기 · Esc · 머리의 "완료". Esc 는 안의 칸 편집기(`[data-editing]` · 편집기 층)가 열려 있으면 그것이 먼저 받는다(그 Esc 는 여기서
 * 보지 않는다). 닫기 전에 포커스를 풀어 편집 중이던 칸이 저장되게 한다(표의 blur 저장). Esc · "완료" 로 닫으면 포커스를 그 카드로 돌려 준다 — 바깥을
 * 눌러 닫았으면 돌려 주지 않는다(포커스는 방금 누른 것의 몫이다). 그 저장의 답은 닫힌 뒤에 온다 — 실패하면 `onLateFailure` 로 카드가 되돌리고 말한다.
 * 칸 편집기의 팝오버(선택 · 사람 · 관계)는 `AnchoredLayer` 라 몸으로 나가 이 팝오버에 잘리지 않는다 — 바깥 누르기는 `containsAcrossLayers` 로 거른다.
 */

import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

import type { RowJson } from '@/lib/database/http'
import type { ViewColumn } from '@/lib/database/view'
import { placeLayer } from '@/lib/ui/anchor-position'
import { containsAcrossLayers } from '../../anchored-layer'
import { DatabaseTable } from './database-table'

type TableProps = Parameters<typeof DatabaseTable>[0]

export function CardEditPopover({
  row,
  anchor,
  columns,
  tableProps,
  onRowChange,
  onSaving,
  onOutOfView,
  onLateFailure,
  onClose,
}: {
  /** 연 순간의 카드 행 — 레코드가 이것으로 시작한다(그 뒤의 편집은 레코드가 들고 `onRowChange` 로 알린다). */
  row: RowJson
  /** 연 카드의 자리를 찾는 기준 — 카드를 못 찾으면(필터 밖으로 나갔다) 마지막으로 잰 자리에 남는다. */
  anchor: HTMLElement | null
  /** 카드가 배지로 세우는 컬럼 전부(값이 빈 것 포함 · 뷰 순서). */
  columns: ViewColumn[]
  /** 레코드가 받는 나머지(권한 · 라벨 · 롤업 · 수식 계획 …). */
  tableProps: Omit<TableProps, 'chrome' | 'columns' | 'rows' | 'hasMore' | 'nextCursor' | 'sorts' | 'variant' | 'recordAxis' | 'tableName' | 'onRowChange' | 'onSaving' | 'onOutOfView' | 'onLateFailure'>
  onRowChange: (row: RowJson) => void
  onSaving: NonNullable<TableProps['onSaving']>
  onOutOfView: () => void
  onLateFailure: NonNullable<TableProps['onLateFailure']>
  onClose: () => void
}) {
  const rootRef = useRef<HTMLDivElement>(null)
  const rect = useRef<{ left: number; top: number; right: number; bottom: number } | null>(null)
  const closing = useRef(false)
  const title = row.title || '제목 없음'

  const cardOf = () => {
    if (anchor !== null && anchor.isConnected) return anchor
    // 이 팝오버 안의 레코드 행(`tr[data-row-id]`)이 아니라 카드만 — 카드가 사라졌을 때 자기 자신에게 붙지 않게. 캘린더의 막대(날짜를 고쳐 다른 칸으로 갔다 ·
    // 여러 주에 걸치면 첫 조각)와 타임라인의 왼쪽 표 줄(DP-1)도 카드다
    const id = CSS.escape(row.id)
    return document.querySelector<HTMLElement>(
      ['db-board-card', 'db-gallery-card', 'db-cal-event', 'timeline-table-row'].map((testId) => `[data-testid="${testId}"][data-row-id="${id}"]`).join(', '),
    )
  }

  /** 닫는다 — 편집 중이던 칸이 저장되게 포커스를 먼저 풀고(표의 blur 저장) 한 틱 뒤에 내린다. `refocus` 면 닫은 뒤 포커스는 카드로. */
  const finish = (refocus: boolean) => {
    if (closing.current) return
    closing.current = true
    const root = rootRef.current
    const active = document.activeElement
    if (root !== null && active instanceof HTMLElement && containsAcrossLayers(root, active)) active.blur()
    setTimeout(() => {
      onClose()
      if (!refocus) return
      requestAnimationFrame(() => {
        // 그리는 사이 카드가 새로 설 수 있다(다른 칸으로 갔다) — 그린 뒤에 찾는다(FX-22)
        const card = cardOf()
        if (card === null) return
        const target = card.matches('[tabindex]')
          ? card
          : (card.querySelector<HTMLElement>('[data-testid="db-gallery-open"]') ?? card.querySelector<HTMLElement>('a[href], button'))
        target?.focus()
      })
    }, 0)
  }
  const finishRef = useRef(finish)
  useEffect(() => {
    finishRef.current = finish
  })

  // 자리 — 카드 곁(아래 · 모자라면 위) · 스크롤 · 창 크기 · 크기 변화를 따라간다
  useLayoutEffect(() => {
    const root = rootRef.current
    if (root === null) return
    let side: 'below' | 'above' | undefined
    let frame = 0
    const update = () => {
      frame = 0
      const card = cardOf()
      if (card !== null) {
        const box = card.getBoundingClientRect()
        rect.current = { left: box.left, top: box.top, right: box.right, bottom: box.bottom }
      }
      const base = rect.current
      if (base === null) return
      const view = document.documentElement
      const placed = placeLayer(base, { width: root.offsetWidth, height: root.scrollHeight }, { width: view.clientWidth, height: view.clientHeight }, { align: 'start', gap: 4, margin: 8, side })
      side = placed.side
      root.style.top = `${placed.top}px`
      root.style.left = `${placed.left}px`
      root.style.maxHeight = `${placed.maxHeight}px`
      root.style.visibility = 'visible'
      root.dataset.side = placed.side
    }
    const schedule = () => {
      if (frame === 0) frame = requestAnimationFrame(update)
    }
    update()
    window.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    const observer = new ResizeObserver(schedule)
    observer.observe(root)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      observer.disconnect()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 자리는 열 때의 카드로 잡는다(cardOf 는 그 카드를 다시 찾는다)
  }, [])

  // 처음 포커스는 팝오버로 — 키보드가 바로 안의 칸으로 이어진다
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true })
  }, [])

  // 바깥 누르기 · Esc
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const root = rootRef.current
      const target = event.target
      if (root === null || !(target instanceof Node)) return
      if (containsAcrossLayers(root, target)) return
      // 연필(같은 것이든 다른 카드의 것이든)은 스스로 열고 닫는다 — 여기서 먼저 닫으면 곧바로 다시 열린다
      if (target instanceof Element && target.closest('[data-testid="db-card-edit"]') !== null) return
      finishRef.current(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      const root = rootRef.current
      if (root === null) return
      // 안의 칸 편집기가 열려 있으면 그것이 먼저 닫힌다(표 · 편집기가 이 키를 받는다)
      if (root.querySelector('[data-editing]') !== null) return
      for (const layer of document.querySelectorAll('[data-anchored-layer]')) {
        if (!root.contains(layer) && containsAcrossLayers(root, layer)) return
      }
      event.preventDefault()
      event.stopPropagation()
      finishRef.current(true)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('keydown', onKeyDown, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [])

  return createPortal(
    <div
      ref={rootRef}
      role="dialog"
      aria-label={`${title} 속성 고치기`}
      data-testid="db-card-edit-popover"
      data-row-id-editing={row.id}
      tabIndex={-1}
      style={{ position: 'fixed', top: 0, left: 0, visibility: 'hidden', overflowY: 'auto', scrollbarGutter: 'stable' }}
      className="popover-surface z-50 flex w-80 max-w-[calc(100vw-16px)] flex-col gap-1 p-2 text-sm outline-none"
    >
      <header className="flex items-center gap-2 px-1">
        <span className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-500">{title}</span>
        <button
          type="button"
          data-testid="db-card-edit-done"
          onClick={() => finish(true)}
          className="rounded px-1.5 py-0.5 text-xs text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
        >
          완료
        </button>
      </header>
      <DatabaseTable
        key={row.id}
        {...tableProps}
        chrome={null}
        tableName={`${title} 속성`}
        columns={columns}
        rows={[row]}
        hasMore={false}
        nextCursor={null}
        sorts={[]}
        variant="record"
        // 이름이 위 · 칸이 줄을 다 쓴다 — `column`(이름이 왼쪽)은 표가 칸 폭의 합(600px 남짓)으로 서서 320px 팝오버를 넘친다
        recordAxis="module"
        onRowChange={onRowChange}
        onSaving={onSaving}
        onOutOfView={onOutOfView}
        onLateFailure={onLateFailure}
      />
    </div>,
    document.body,
  )
}
