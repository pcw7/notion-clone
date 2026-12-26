'use client'

/**
 * 날짜 칸의 고르개 — DE-1 (F-03-06 · 정본 [보강 DE-1])
 *
 * 글 칸 · 한 달 달력 · 끝 날짜 · 시각 · 시간대 · 비우기. 고르는 동안은 초안이고 **저장은 표가 편집을 닫을 때 한 번**이다(`handle.commit()` —
 * Enter · 옆 칸 · 바깥 누름이 지금 칸의 길 그대로 온다). 셈은 `database/date-picker.ts` · 글 읽기는 `database/date-input.ts` 에 있다.
 *
 * 키 — 팝오버 안에서 쓴 키는 표의 규칙을 타지 않는다. 표에 넘기는 것은 둘뿐이다: 글 · 시각 칸의 Enter(저장하고 아랫줄), 팝오버의 끝에서
 * 나가는 Tab(저장하고 옆 칸). Esc 는 여기서 끝낸다 — 치다 만 글은 그 글만 버리고, 고른 것은 저장하고 닫는다.
 *
 * ★ 포커스가 든 요소가 사라지면 Chrome 은 `blur` 를 내고 표는 그것을 "편집을 떠났다"로 읽는다 — 무언가를 접는 단추는 먼저 제게 포커스를 둔다.
 */

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent, type Ref } from 'react'

import { readDateText } from '@/lib/database/date-input'
import {
  applyRead,
  calendarKey,
  inMonth,
  openPicker,
  pickDay,
  pickerMeaning,
  pickerResult,
  pickerText,
  setEndOn,
  setTimeOn,
  wallClock,
  type PickerState,
} from '@/lib/database/date-picker'
import { monthGrid, shiftMonth, weekdayLabels } from '@/lib/database/calendar'
import type { ParseResult } from '@/lib/database/cell-format'
import type { CellValue } from '@/lib/database/property-types'
import type { DateValue } from '@/lib/database/property-types'
import { allTimeZones, searchTimeZones, timeZoneLabel } from '@/lib/settings/time-zone-list'
import { useViewerTimeZone, useViewerWeekStart } from '@/lib/settings/viewer-locale-client'
import { AnchoredLayer } from '../../anchored-layer'

export type DatePickerHandle = {
  /** 지금 초안을 저장할 값으로(칸의 `parseDraft` 와 같은 모양) — 바꾼 것이 없으면 `previous` 그대로. */
  readonly commit: (previous: CellValue) => ParseResult
}

const UNREADABLE = '날짜로 읽을 수 없습니다'
const WEEKDAYS = '일월화수목금토'

/** 날의 이름 — `2026년 10월 15일 목요일`. */
function dayName(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  return `${y}년 ${m}월 ${d}일 ${WEEKDAYS[new Date(`${day}T00:00:00Z`).getUTCDay()]}요일`
}

const BUTTON = 'rounded px-1.5 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800'
const FIELD = 'w-full rounded border border-neutral-300 bg-transparent px-2 py-1 outline-none focus:border-blue-500 dark:border-neutral-700 dark:[color-scheme:dark]'

function Switch({ label, on, testId, onToggle }: { label: string; on: boolean; testId: string; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      data-testid={testId}
      onClick={(e) => {
        e.currentTarget.focus()
        onToggle()
      }}
      className={`flex items-center justify-between gap-2 ${BUTTON}`}
    >
      {label}
      <span aria-hidden className={`flex h-4 w-7 rounded-full p-0.5 ${on ? 'justify-end bg-blue-600' : 'justify-start bg-neutral-300 dark:bg-neutral-600'}`}>
        <span className="size-3 rounded-full bg-white" />
      </span>
    </button>
  )
}

export function DatePicker({
  value,
  label,
  align,
  inputRef,
  handle,
  onClose,
}: {
  /** 연 순간의 값. */
  value: DateValue | null
  /** 속성의 이름. */
  label: string
  align: 'left' | 'right'
  /** 글 칸 — 표가 편집을 열며 여기에 포커스를 둔다. */
  inputRef: Ref<HTMLInputElement>
  handle: Ref<DatePickerHandle>
  /** 닫는다 — `save` 면 저장하고. */
  onClose: (save: boolean) => void
}) {
  const zone = useViewerTimeZone()
  const weekStart = useViewerWeekStart(null, 'sunday')
  const [original] = useState(value)
  const [initial] = useState(() => openPicker(value, zone))
  const [today] = useState(() => wallClock(zone, new Date()).day)

  const [state, setState] = useState<PickerState>(initial)
  /** 치는 중인 글 — null 이면 글 칸은 초안을 그대로 보인다. */
  const [typed, setTyped] = useState<string | null>(null)
  // 표가 같은 사건 안에서 `commit()` 을 부른다 — 그리기를 기다리지 않는 사본
  const stateRef = useRef(state)
  const typedRef = useRef(typed)
  const put = (next: PickerState) => {
    stateRef.current = next
    typedRef.current = null
    setState(next)
    setTyped(null)
    setError(null)
  }
  const type = (text: string) => {
    typedRef.current = text
    setTyped(text)
    setError(null)
  }
  const [error, setError] = useState<string | null>(null)

  const [month, setMonth] = useState(() => (initial.start ?? today).slice(0, 7))
  const [focusDay, setFocusDay] = useState(initial.start ?? today)
  const [zoneQuery, setZoneQuery] = useState<string | null>(null)
  const zones = useMemo(() => (zoneQuery === null ? [] : allTimeZones()), [zoneQuery])
  const rootRef = useRef<HTMLDivElement>(null)
  const gridRef = useRef<HTMLDivElement>(null)
  const zoneButtonRef = useRef<HTMLButtonElement>(null)
  /** 키로 날을 옮겼다 — 그린 뒤에 그 날에 포커스를 둔다. */
  const wantDay = useRef(false)
  useEffect(() => {
    if (!wantDay.current) return
    wantDay.current = false
    gridRef.current?.querySelector<HTMLElement>(`[data-day="${focusDay}"]`)?.focus()
  }, [focusDay, month])

  /** 친 글을 넣은 초안 — 읽지 못하면 null. */
  const applyText = (base: PickerState, text: string | null): PickerState | null => {
    if (text === null) return base
    if (text.trim() === '') return { ...base, start: null, end: null, endOn: false }
    const read = readDateText(text, { today, weekStart })
    return read === null ? null : applyRead(base, read, today)
  }
  const withTyped = () => applyText(stateRef.current, typedRef.current)
  const result = () => {
    const next = withTyped()
    return next === null ? ({ kind: 'error', message: UNREADABLE } as const) : pickerResult(initial, next, original)
  }
  useImperativeHandle(handle, () => ({
    commit: (previous) => {
      const r = result()
      if (r.kind === 'error') {
        setError(r.message)
        return { ok: false, message: r.message }
      }
      return { ok: true, value: r.kind === 'unchanged' ? previous : { type: 'date', date: r.date } }
    },
  }))

  /** 달력 · 스위치를 만지기 전에 — 친 글이 읽히면 먼저 넣고, 아니면 버린다. */
  const act = (change: (s: PickerState) => PickerState): PickerState => {
    const next = change(withTyped() ?? stateRef.current)
    put(next)
    return next
  }

  const choose = (day: string) => {
    const next = act((s) => pickDay(s, day))
    setFocusDay(day)
    setMonth(day.slice(0, 7))
    // 끝도 시각도 없으면 날 하나로 끝이다 — 클릭 두 번
    if (!next.endOn && !next.timeOn) onClose(true)
  }

  const goMonth = (delta: number) => {
    const next = shiftMonth(month, delta)
    setMonth(next)
    setFocusDay(inMonth(focusDay, next))
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const stop = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    if (event.nativeEvent.isComposing) {
      event.stopPropagation()
      return
    }
    if (event.key === 'Escape') {
      stop()
      if (zoneQuery !== null) {
        zoneButtonRef.current?.focus()
        setZoneQuery(null)
      } else if (typedRef.current !== null && typedRef.current !== pickerText(stateRef.current)) {
        put(stateRef.current)
      } else onClose(result().kind !== 'error')
      return
    }
    const leaving = () => {
      const r = result()
      if (r.kind !== 'error') return // 표가 받는다 — `commit()` 이 같은 답을 낸다
      stop()
      setError(r.message)
    }
    if (event.key === 'Enter') {
      if (target.dataset.zoneSearch !== undefined) {
        stop()
        const first = searchTimeZones(zones, zoneQuery ?? '', new Date(), 1)[0]
        if (first !== undefined) pickZone(first)
      } else if (target instanceof HTMLInputElement) leaving()
      else event.stopPropagation() // 단추 — 브라우저가 누른다
      return
    }
    if (event.key === 'Tab') {
      const inside = [...(rootRef.current?.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])') ?? [])]
      if (target === (event.shiftKey ? inside[0] : inside[inside.length - 1])) leaving()
      else event.stopPropagation()
    }
  }

  const onGridKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    const next = calendarKey(focusDay, event.key, weekStart)
    if (next === null) return
    event.preventDefault()
    wantDay.current = true
    setFocusDay(next)
    setMonth(next.slice(0, 7))
  }

  const pickZone = (name: string) => {
    zoneButtonRef.current?.focus()
    setZoneQuery(null)
    act((s) => ({ ...s, zone: name }))
  }

  const grid = monthGrid(month, weekStart)
  const [year, monthNumber] = month.split('-').map(Number) as [number, number]
  // 달을 넘겨 포커스 날이 격자에 없으면 그 달의 1일이 Tab 자리다
  const tabDay = grid.weeks.some((week) => week.includes(focusDay)) ? focusDay : `${month}-01`
  const rangeEnd = state.endOn ? state.end : null
  const partOf = (day: string): 'start' | 'end' | 'between' | undefined => {
    if (day === state.start) return 'start'
    if (day === rangeEnd) return 'end'
    return state.start !== null && rangeEnd !== null && day > state.start && day < rangeEnd ? 'between' : undefined
  }
  const preview = typed === null ? null : applyText(state, typed)

  const times = (which: 'start' | 'end') => {
    const day = which === 'start' ? state.start : state.end
    const name = which === 'start' ? '시작' : '끝'
    return (
      <label className="flex items-center gap-2 px-1.5">
        <span className="w-8 shrink-0 text-xs text-neutral-500">{name}</span>
        <span className="min-w-0 flex-1 truncate text-xs tabular-nums">{day ?? '날 없음'}</span>
        <input
          type="time"
          aria-label={`${name} 시각`}
          data-testid={`db-date-time-${which}`}
          value={which === 'start' ? state.startTime : state.endTime}
          onChange={(e) => {
            const time = e.target.value
            act((s) => (which === 'start' ? { ...s, startTime: time } : { ...s, endTime: time }))
          }}
          className={`${FIELD} !w-32`}
        />
      </label>
    )
  }

  return (
    <AnchoredLayer align={align === 'right' ? 'end' : 'start'} className="popover-surface w-72 max-w-[calc(100vw-16px)]" testId="db-date-picker">
      <div
        ref={rootRef}
        role="dialog"
        aria-label={`${label} 날짜 고르기`}
        onKeyDown={onKeyDown}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
        className="flex flex-col gap-1.5 p-2 text-left text-sm font-normal whitespace-normal"
      >
        <input
          ref={inputRef}
          type="text"
          value={typed ?? pickerText(state)}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' || e.nativeEvent.isComposing) return
            e.preventDefault()
            gridRef.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
          }}
          aria-label={`${label} 편집`}
          aria-describedby={typed === null ? undefined : 'db-date-meaning'}
          data-testid="db-cell-input"
          data-select-all=""
          autoComplete="off"
          placeholder="내일 오후 3시 · 10/15 ~ 10/20"
          className={FIELD}
        />
        {typed !== null && (
          <p id="db-date-meaning" data-testid="db-date-meaning" aria-live="polite" className="px-1.5 text-xs text-neutral-500">
            {preview === null ? UNREADABLE : pickerMeaning(preview, today)}
          </p>
        )}
        {error !== null && (
          <p role="alert" data-testid="db-date-error" className="px-1.5 text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}

        <div className="flex items-center gap-1">
          <span className="flex-1 px-1.5 font-medium" aria-live="polite" data-testid="db-date-month">
            {year}년 {monthNumber}월
          </span>
          <button type="button" className={`${BUTTON} text-xs`} data-testid="db-date-today" onClick={() => {
            setMonth(today.slice(0, 7))
            setFocusDay(today)
          }}>
            오늘
          </button>
          <button type="button" className={`${BUTTON} w-7`} aria-label="앞 달" data-testid="db-date-prev" onClick={() => goMonth(-1)}>
            ‹
          </button>
          <button type="button" className={`${BUTTON} w-7`} aria-label="다음 달" data-testid="db-date-next" onClick={() => goMonth(1)}>
            ›
          </button>
        </div>
        <div ref={gridRef} role="grid" aria-label={`${year}년 ${monthNumber}월`} aria-multiselectable={state.endOn} onKeyDown={onGridKeyDown}>
          <div role="row" className="grid grid-cols-7 text-center text-xs text-neutral-400">
            {weekdayLabels(weekStart, true).map((name) => (
              <span key={name} role="columnheader">
                {name}
              </span>
            ))}
          </div>
          {/* 칸의 열쇠는 자리다 — 달을 넘겨도 포커스를 든 단추가 사라지지 않는다 */}
          {grid.weeks.map((week, w) => (
            <div key={w} role="row" className="grid grid-cols-7">
              {week.map((day, d) => {
                const part = partOf(day)
                return (
                  <button
                    key={d}
                    type="button"
                    role="gridcell"
                    tabIndex={day === tabDay ? 0 : -1}
                    data-day={day}
                    data-span={part} // `data-range` 는 못 쓴다 — 표의 칸 범위(CB-1)의 CSS 가 `gridcell` 에 바탕을 덮는다
                    aria-label={dayName(day)}
                    aria-selected={part !== undefined}
                    aria-current={day === today ? 'date' : undefined}
                    onClick={() => choose(day)}
                    className={`h-8 border-y tabular-nums ${
                      part === 'start' || part === 'end'
                        ? 'rounded border-blue-600 bg-blue-600 font-bold text-white'
                        : part === 'between'
                          ? 'border-blue-500 bg-blue-500/15'
                          : 'rounded border-transparent hover:bg-neutral-100 dark:hover:bg-neutral-800'
                    } ${day === today ? 'underline decoration-2 underline-offset-4' : ''} ${day.startsWith(month) || part !== undefined ? '' : 'text-neutral-400 dark:text-neutral-600'}`}
                  >
                    {Number(day.slice(8))}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        <div className="flex flex-col border-t border-neutral-200 pt-1 dark:border-neutral-800">
          <Switch label="끝 날짜" on={state.endOn} testId="db-date-end" onToggle={() => act((s) => setEndOn(s, !s.endOn))} />
          <Switch label="시각" on={state.timeOn} testId="db-date-time" onToggle={() => act((s) => setTimeOn(s, !s.timeOn, wallClock(s.zone, new Date()).time))} />
          {state.timeOn && (
            <>
              {times('start')}
              {state.endOn && times('end')}
              <button
                ref={zoneButtonRef}
                type="button"
                aria-expanded={zoneQuery !== null}
                data-testid="db-date-zone"
                onClick={(e) => {
                  e.currentTarget.focus()
                  setZoneQuery(zoneQuery === null ? '' : null)
                }}
                className={`flex items-center gap-2 text-left ${BUTTON}`}
              >
                <span className="shrink-0 text-neutral-500">시간대</span>
                <span className="min-w-0 flex-1 truncate text-right text-xs">{timeZoneLabel(state.zone, new Date())}</span>
              </button>
              {zoneQuery !== null && (
                <div className="flex flex-col gap-1">
                  <input
                    autoFocus
                    type="text"
                    value={zoneQuery}
                    onChange={(e) => setZoneQuery(e.target.value)}
                    aria-label="시간대 찾기"
                    data-zone-search=""
                    data-testid="db-date-zone-search"
                    autoComplete="off"
                    placeholder="Seoul · +09 · new york"
                    className={FIELD}
                  />
                  <ul className="max-h-40 overflow-y-auto">
                    {searchTimeZones(zones, zoneQuery, new Date()).map((name) => (
                      <li key={name}>
                        <button type="button" data-testid="db-date-zone-option" data-zone={name} onClick={() => pickZone(name)} className={`w-full text-left text-xs ${BUTTON}`}>
                          {timeZoneLabel(name, new Date())}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
          <button
            type="button"
            data-testid="db-date-clear"
            onClick={() => {
              put({ ...stateRef.current, start: null, end: null, endOn: false })
              onClose(true)
            }}
            className={`text-left ${BUTTON}`}
          >
            비우기
          </button>
        </div>
      </div>
    </AnchoredLayer>
  )
}
