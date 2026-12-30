'use client'

/**
 * select 칸 편집기 — F-03-04
 *
 *   *"셀 클릭 → 팝오버 열림 → 검색창 + 기존 옵션 목록. 텍스트 입력 → 일치 옵션
 *    필터링 + `"XXX" 생성` 항목 표시 → 클릭 시 옵션이 스키마에 추가되고 동시에
 *    셀에 할당된다."*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 이 목록이 쓴 키는 표의 규칙을 타지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * ↑↓ 와 Enter 는 여기서 쓰고 `preventDefault()` 한다. 표의 키 처리기는
 * `defaultPrevented` 인 이벤트를 건너뛴다. 그 둘은 **같은 이벤트**이고 입력칸이 표
 * 안에 있어서 버블링으로 반드시 표에 닿는다 — 검색 오버레이처럼 포커스 격리가 막아
 * 주지 않는다(슬래시 메뉴에서 겪은 것과 같은 모양, HANDOFF §6).
 *
 * 반사실로 확인한 실제 증상: 가드를 빼면 **기존 옵션을 Enter 로 고른 뒤 편집기가
 * 다시 열린다.** 고르는 순간 칸이 "선택" 상태가 되고, 같은 Enter 가 표에 닿아
 * "선택 칸의 Enter = 편집 시작"이 되기 때문이다. 옵션 **만들기**는 비동기라 결과만
 * 보면 같아 보인다 — 표가 선택을 아래 칸으로 옮기지만 요청이 끝난 뒤 되돌아온다.
 * e2e 는 그래서 기존 옵션 고르기로 이 가드를 본다.
 *
 * Esc 와 Tab 은 쓰지 않는다. 표에 맡기면 Esc 는 편집 취소(= 닫기), Tab 은 고르지 않고
 * 옆 칸이다.
 *
 * 옵션을 누를 때 `mousedown` 의 기본 동작을 막는다. 막지 않으면 입력칸이 먼저 포커스를
 * 잃고, 표가 그것을 "편집을 떠났다"로 읽어 편집기를 닫아서 `click` 이 도착할 곳이
 * 사라진다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 옵션 고치기 (10n-6 · 03 F-03-04 시나리오 4)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 스키마를 고칠 수 있으면(`edit`) 옵션 줄마다 `···` 가 선다. 누르면 같은 층 안에서 목록 대신 고치기 판이 선다 — 이름(Enter 로
 * 저장 · Esc 로 목록) · 색 · 지우기. 지우기는 그 옵션을 쓰는 행 수를 먼저 받아 "N개 행에서 이 값이 빠집니다" 라고 한 번 더 묻는다
 * (지우면 서버가 그 셀을 비운다 — 정본 [보강] 옵션 고치기 · 지우기 ②). 판의 이름 칸도 층 안이라 표는 편집을 닫지 않는다
 * (`containsAcrossLayers`). 판의 Esc 는 목록으로 돌아가고(`preventDefault` — 표의 Esc 는 편집 취소다) 표에 닿지 않는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 옵션 순서 바꾸기 (OP-1 · 정본 §3.5 [보강 OP-1])
 * ──────────────────────────────────────────────────────────────────────
 *
 * 스키마를 고칠 수 있으면 줄 왼쪽에 손잡이(`⋮⋮`)가 서서 **끌어서** 옮긴다(찾는 말이 비었을 때만 — 걸러진 목록에선 자리를 가늠할 수 없다).
 * 키보드 · 끌기를 못 쓰는 사람은 고치기 판의 "위로 · 아래로 옮기기" 를 쓴다(맨 위 · 맨 아래에선 꺼진다). status 는 같은 그룹 안에서만 옮긴다 —
 * 다른 그룹의 줄에 놓으면 그 그룹의 끝 · 처음으로 접힌다(`option-order.ts`). 실패하면 부르는 쪽(표)이 원래 자리로 되돌리고 알린다.
 * 손잡이의 click 은 줄의 click(고르기)에 닿지 않게 막는다 — 끌고 놓은 뒤에도 click 이 따라온다.
 *
 * 목록 머리의 "이름순으로" 는 전부를 한 번에 늘어놓고, 이미 이름순이면 "이름 거꾸로" 가 된다(OP-2 · 정본 §3.5 [보강 OP-2]).
 */

import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'

import { colorLabel } from '@/lib/editor/color-names'
import { OPTION_COLORS, STATUS_GROUP_KINDS, STATUS_GROUP_LABEL, type OptionColor, type SelectOption, type StatusGroupKind } from '@/lib/database/property-types'
import { nextNameDirection, type NameDirection } from '@/lib/database/option-name-order'
import { AnchoredLayer } from '../../anchored-layer'
import { OptionChip } from './cell-view'
import { OPTION_DRAG_THRESHOLD_PX, optionDropAt, stepPlace, type OptionPlace } from './option-order'

/** 옵션 고치기 — 부르는 쪽(표)이 서버에 보내고 목록 · 칸을 갈아 끼운다. 실패하면 false(null)이고 표가 이유를 말한다. */
export type OptionEditActions = {
  readonly rename: (optionId: string, name: string) => Promise<boolean>
  readonly recolor: (optionId: string, color: OptionColor) => Promise<boolean>
  /** status 옵션의 그룹을 바꾼다(10n-20) — 새 그룹의 맨 뒤에 선다. status 칸에만 준다. */
  readonly regroup?: (optionId: string, group: StatusGroupKind) => Promise<boolean>
  /** status 의 기본 옵션(새 행의 초깃값)으로 둔다(10n-21). status 칸에만 준다. */
  readonly makeDefault?: (optionId: string) => Promise<boolean>
  /** 그 옵션을 쓰는 살아 있는 행 수. */
  readonly usage: (optionId: string) => Promise<number | null>
  readonly remove: (optionId: string) => Promise<boolean>
  /** 옵션을 기준 옵션의 앞 · 뒤로(OP-1) — 화면은 부르는 쪽이 먼저 새 차례로 그리고, 거절되면 되돌린다. */
  readonly move: (optionId: string, place: OptionPlace) => Promise<boolean>
  /** 옵션 전부를 이름순 · 거꾸로(OP-2) — `move` 와 같이 화면을 먼저 그린다. */
  readonly sort: (direction: NameDirection) => Promise<boolean>
}

export function SelectEditor({
  options,
  currentId,
  currentIds,
  canCreate,
  isStatus = false,
  defaultOptionId = null,
  align = 'left',
  edit,
  onPick,
  onCreate,
}: {
  options: readonly SelectOption[]
  currentId: string | null
  /**
   * 다중 선택(PT-1)이면 고른 옵션 id 들(고른 차례). 있으면 여러 개 고르기다 — 옵션 줄은 체크(✓)를 달고 누르면 넣거나 뺀다(`onPick` 이 토글) ·
   * 찾기 칸이 비었을 때 Backspace 는 마지막 칩을 뺀다 · "선택 지우기" 는 없다.
   */
  currentIds?: readonly string[]
  /** 새 옵션을 만들 수 있는가(`edit_structure`). 없으면 "만들기" 항목을 그리지 않는다. */
  canCreate: boolean
  /**
   * status 칸인가. 목록을 그룹 머리(할 일 · 진행 중 · 완료)로 구획하고(F-03-05 시나리오 2), 새 옵션의 "만들기" 줄을
   * 그룹마다 하나씩 세운다(10n-22 · 시나리오 3 — 첫 줄이 할 일). 옵션은 이미 그룹 순서로 온다(`options.ts`) — 여기서는 그룹이
   * 바뀌는 자리에 머리만 끼운다.
   * 머리는 옵션이 아니라서 ↑↓ 의 색인에 들지 않는다.
   */
  isStatus?: boolean
  /** status 의 기본 옵션(10n-21) — 그 줄에 "기본" 을 표시하고 고치기 판의 단추가 눌린 채 선다. */
  defaultOptionId?: string | null
  /** 팝오버를 칸의 어느 쪽에 맞춰 여는가. List 의 속성 칸은 오른쪽에 붙어 있어 `right` 다. */
  align?: 'left' | 'right'
  /** 옵션 고치기(10n-6) — 있으면 옵션 줄마다 `···`(`edit_structure`). 없으면 고르기만 한다. */
  edit?: OptionEditActions
  onPick: (optionId: string | null) => void
  /** 새 옵션 — status 면 고른 그룹(10n-22). select 는 그룹 없이. */
  onCreate: (name: string, group?: StatusGroupKind) => void
}) {
  const multi = currentIds !== undefined
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  /** 고치는 옵션 — 있으면 목록 대신 고치기 판이 선다. */
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  /** 지우기를 묻는 중 — 그 옵션을 쓰는 행 수. */
  const [asking, setAsking] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const editing = editingId === null ? undefined : options.find((o) => o.id === editingId)
  // 끌어서 옮기기(OP-1) — 잡은 줄 · 잡은 y · 끌기가 시작됐는가, 그리고 지금 놓일 자리(표시선)
  const listRef = useRef<HTMLUListElement>(null)
  const grab = useRef<{ id: string; startY: number; active: boolean } | null>(null)
  const [drag, setDrag] = useState<{ id: string; drop: ReturnType<typeof optionDropAt> } | null>(null)

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // 판이 서면 이름 칸에 · 목록으로 돌아오면 찾기 칸에 포커스
  useEffect(() => {
    if (editingId !== null) nameRef.current?.select()
    else inputRef.current?.focus()
  }, [editingId])

  const openEdit = (option: SelectOption) => {
    setEditingId(option.id)
    setDraftName(option.name)
    setAsking(null)
  }
  const closeEdit = () => {
    setEditingId(null)
    setAsking(null)
  }
  const run = async (task: () => Promise<boolean>) => {
    setBusy(true)
    try {
      return await task()
    } finally {
      setBusy(false)
    }
  }

  const dropFor = (id: string, y: number) => {
    const spans = [...(listRef.current?.querySelectorAll<HTMLElement>('li[data-option-id]') ?? [])].map((el) => {
      const rect = el.getBoundingClientRect()
      return { id: el.dataset.optionId ?? '', top: rect.top, bottom: rect.bottom }
    })
    return optionDropAt(options, spans, id, y)
  }
  const onGripDown = (e: ReactPointerEvent<HTMLElement>, id: string) => {
    if (e.button !== 0 || busy) return
    e.currentTarget.setPointerCapture(e.pointerId)
    grab.current = { id, startY: e.clientY, active: false }
  }
  const onGripMove = (e: ReactPointerEvent<HTMLElement>) => {
    const g = grab.current
    if (g === null) return
    if (!g.active && Math.abs(e.clientY - g.startY) < OPTION_DRAG_THRESHOLD_PX) return
    g.active = true
    setDrag({ id: g.id, drop: dropFor(g.id, e.clientY) })
  }
  const endGrip = (e: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const g = grab.current
    grab.current = null
    if (g === null) return
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setDrag(null)
    if (!g.active || cancelled || edit === undefined) return
    const drop = dropFor(g.id, e.clientY)
    if (drop === null) return // 제자리 — 요청하지 않는다
    void run(() => edit.move(g.id, drop.place))
  }

  const q = query.trim()
  const lower = q.toLowerCase()
  const matches = useMemo(
    () => (lower === '' ? options : options.filter((o) => o.name.toLowerCase().includes(lower))),
    [options, lower],
  )
  // 이름 유니크는 대소문자 무시다(`ux_select_option_name`). 같은 이름이 있으면
  // "만들기"를 보여주지 않는다 — 눌러도 서버가 기존 옵션으로 수렴시킬 뿐이다.
  const exact = options.some((o) => o.name.toLowerCase() === lower)
  const showCreate = canCreate && q !== '' && !exact
  // "만들기" 줄 — status 는 그룹마다 하나(10n-22 · 첫 줄이 할 일이라 Enter 만 누르면 전과 같다) · select 는 하나
  const createGroups: readonly (StatusGroupKind | undefined)[] = showCreate ? (isStatus ? STATUS_GROUP_KINDS : [undefined]) : []
  const count = matches.length + createGroups.length
  const active = count === 0 ? -1 : Math.min(index, count - 1)
  // 이름순 단추(OP-2) — 걸러진 목록에선 세우지 않는다(손잡이와 같다)
  const nameDirection = edit !== undefined && q === '' ? nextNameDirection(options) : null

  const choose = (i: number) => {
    if (i < 0) return
    if (i < matches.length) onPick(matches[i].id)
    else onCreate(q, createGroups[i - matches.length])
  }

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // IME 조합 중의 Enter · 화살표는 한글 입력의 몫이다.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (count === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setIndex((active + step + count) % count)
    } else if (event.key === 'Enter') {
      // ★ 표의 Enter(저장하고 아래 칸)가 아니라 이 목록의 Enter 다(머리말).
      event.preventDefault()
      choose(active)
    } else if (event.key === 'Backspace' && multi && query === '' && currentIds.length > 0) {
      // 다중 선택 — 마지막 칩 빼기(토글이 곧 빼기다)
      event.preventDefault()
      onPick(currentIds[currentIds.length - 1])
    }
  }

  if (edit !== undefined && editing !== undefined) {
    const onNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.nativeEvent.isComposing) return
      if (event.key === 'Enter') {
        // ★ 표의 Enter 가 아니다 — 이름을 저장하고 목록으로
        event.preventDefault()
        const name = draftName.trim()
        if (name === '' || name === editing.name) return closeEdit()
        void run(() => edit.rename(editing.id, name)).then((ok) => {
          if (ok) closeEdit()
        })
      } else if (event.key === 'Escape') {
        // 표의 Esc(편집 취소)가 아니라 목록으로 돌아간다
        event.preventDefault()
        closeEdit()
      }
    }
    return (
      <AnchoredLayer
        testId="db-select-editor"
        align={align === 'right' ? 'end' : 'start'}
        className="w-64 popover-surface p-2"
      >
        <div data-testid="db-option-edit" data-option-id={editing.id} className="flex flex-col gap-2">
          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="옵션 목록으로"
              data-testid="db-option-edit-back"
              onMouseDown={(e) => e.preventDefault()}
              onClick={closeEdit}
              className="rounded px-1 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              ←
            </button>
            <span className="text-xs text-neutral-500">옵션 고치기</span>
          </div>
          <input
            ref={nameRef}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={onNameKeyDown}
            aria-label="옵션 이름"
            data-testid="db-option-name"
            autoComplete="off"
            // disabled 가 아니다 — 포커스가 있는 칸을 끄면 포커스가 빠지고 표가 "편집을 떠났다" 로 읽어 고르개를 닫는다
            readOnly={busy}
            className="w-full rounded border border-neutral-200 bg-transparent px-2 py-1 text-sm outline-none focus:border-neutral-400 dark:border-neutral-700"
          />
          <div role="group" aria-label="색" className="grid grid-cols-5 gap-1">
            {OPTION_COLORS.map((color) => (
              <button
                key={color}
                type="button"
                aria-label={colorLabel(color)}
                aria-pressed={editing.color === color}
                data-testid="db-option-color"
                data-color={color}
                disabled={busy}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void run(() => edit.recolor(editing.id, color))}
                className={`flex justify-center rounded p-1 ${editing.color === color ? 'ring-2 ring-neutral-400' : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}
              >
                <OptionChip option={{ ...editing, name: '가', color }} />
              </button>
            ))}
          </div>
          <div role="group" aria-label="순서" className="flex gap-1">
            {(['up', 'down'] as const).map((direction) => {
              const place = stepPlace(options, editing.id, direction)
              return (
                <button
                  key={direction}
                  type="button"
                  data-testid={`db-option-move-${direction}`}
                  disabled={busy || place === undefined}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => place !== undefined && void run(() => edit.move(editing.id, place))}
                  className="flex-1 rounded px-1.5 py-1 text-xs hover:bg-neutral-100 disabled:cursor-default disabled:text-neutral-300 disabled:hover:bg-transparent dark:hover:bg-neutral-800 dark:disabled:text-neutral-600"
                >
                  {direction === 'up' ? '위로 옮기기' : '아래로 옮기기'}
                </button>
              )
            })}
          </div>
          {isStatus && edit.regroup !== undefined && editing.group !== undefined && (
            <div role="group" aria-label="그룹" className="flex flex-col gap-1">
              <span className="text-xs text-neutral-500">그룹</span>
              <div className="flex gap-1">
                {STATUS_GROUP_KINDS.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={editing.group === kind}
                    data-testid="db-option-group"
                    data-group={kind}
                    disabled={busy || editing.group === kind}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void run(() => edit.regroup!(editing.id, kind))}
                    className={`flex-1 rounded px-1.5 py-1 text-xs ${editing.group === kind ? 'bg-neutral-200 font-medium dark:bg-neutral-700' : 'hover:bg-neutral-100 dark:hover:bg-neutral-800'}`}
                  >
                    {STATUS_GROUP_LABEL[kind]}
                  </button>
                ))}
              </div>
            </div>
          )}
          {isStatus && edit.makeDefault !== undefined && (
            <button
              type="button"
              aria-pressed={editing.id === defaultOptionId}
              data-testid="db-option-default"
              disabled={busy || editing.id === defaultOptionId}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void run(() => edit.makeDefault!(editing.id))}
              className="rounded px-2 py-1 text-left text-xs hover:bg-neutral-100 disabled:cursor-default disabled:text-neutral-400 disabled:hover:bg-transparent dark:hover:bg-neutral-800"
            >
              {editing.id === defaultOptionId ? '새 행의 기본값입니다' : '새 행의 기본값으로'}
            </button>
          )}
          {asking === null ? (
            <button
              type="button"
              data-testid="db-option-delete"
              disabled={busy}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() =>
                void run(async () => {
                  const rows = await edit.usage(editing.id)
                  if (rows === null) return false
                  setAsking(rows)
                  return true
                })
              }
              className="rounded px-2 py-1 text-left text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
            >
              옵션 지우기
            </button>
          ) : (
            <div role="alert" data-testid="db-option-delete-ask" className="flex flex-col gap-1 rounded bg-red-50 p-2 text-xs dark:bg-red-950">
              <p>{asking > 0 ? `${asking}개 행에서 이 값이 빠집니다. 지울까요?` : '이 옵션을 쓰는 행이 없습니다. 지울까요?'}</p>
              <div className="flex gap-1">
                <button
                  type="button"
                  data-testid="db-option-delete-confirm"
                  disabled={busy}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() =>
                    void run(() => edit.remove(editing.id)).then((ok) => {
                      if (ok) closeEdit()
                    })
                  }
                  className="rounded bg-red-600 px-2 py-0.5 text-white hover:bg-red-700"
                >
                  지우기
                </button>
                <button
                  type="button"
                  data-testid="db-option-delete-cancel"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setAsking(null)}
                  className="rounded px-2 py-0.5 hover:bg-white dark:hover:bg-neutral-900"
                >
                  취소
                </button>
              </div>
            </div>
          )}
        </div>
      </AnchoredLayer>
    )
  }

  return (
    // 몸으로 내보낸 층(10j-3a) — 표가 자기 틀 안에서 흘러도 잘리지 않는다. 기준은 칸(위치를 가진 가장 가까운 조상)
    <AnchoredLayer
      testId="db-select-editor"
      align={align === 'right' ? 'end' : 'start'}
      className="w-64 popover-surface p-1"
    >
      <input
        ref={inputRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={onKeyDown}
        placeholder={canCreate ? '옵션 검색 또는 만들기' : '옵션 검색'}
        aria-label="옵션 검색"
        data-testid="db-select-input"
        autoComplete="off"
        className="mb-1 w-full rounded border border-neutral-200 bg-transparent px-2 py-1 text-sm outline-none focus:border-neutral-400 dark:border-neutral-700"
      />

      {edit !== undefined && nameDirection !== null && (
        <div className="flex justify-end">
          <button
            type="button"
            data-testid="db-option-sort"
            data-direction={nameDirection}
            // disabled 가 아니다 — 포커스를 받은 단추를 끄면 표가 "편집을 떠났다" 로 읽는다
            aria-disabled={busy}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              if (!busy) void run(() => edit.sort(nameDirection))
            }}
            className="rounded px-1.5 py-0.5 text-xs text-neutral-500 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            {nameDirection === 'asc' ? '이름순으로' : '이름 거꾸로'}
          </button>
        </div>
      )}

      <ul ref={listRef} role="listbox" aria-label="옵션" className="max-h-56 overflow-auto">
        {matches.map((option, i) => (
          <Fragment key={option.id}>
          {isStatus && option.group !== undefined && option.group !== matches[i - 1]?.group && (
            <li
              role="presentation"
              data-testid="db-status-group"
              className="px-2 pb-0.5 pt-1.5 text-[11px] font-medium text-neutral-400"
            >
              {STATUS_GROUP_LABEL[option.group]}
            </li>
          )}
          <li
            role="option"
            aria-selected={i === active}
            data-testid="db-option"
            data-option-id={option.id}
            data-dragging={drag?.id === option.id ? 'true' : undefined}
            data-drop={drag?.drop?.markId === option.id ? drag.drop.side : undefined}
            onMouseEnter={() => setIndex(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(i)}
            className={`flex cursor-pointer items-center justify-between gap-2 rounded px-2 py-1 ${
              i === active ? 'bg-neutral-100 dark:bg-neutral-800' : ''
            } ${drag?.id === option.id ? 'opacity-50' : ''} ${
              drag?.drop?.markId === option.id
                ? drag.drop.side === 'before'
                  ? 'shadow-[inset_0_2px_0_0_#3b82f6]'
                  : 'shadow-[inset_0_-2px_0_0_#3b82f6]'
                : ''
            }`}
          >
            <span className="flex min-w-0 items-center gap-1">
              {edit !== undefined && q === '' && options.length > 1 && (
                <button
                  type="button"
                  aria-label={`${option.name} 옮기기`}
                  data-testid="db-option-grip"
                  onPointerDown={(e) => onGripDown(e, option.id)}
                  onPointerMove={onGripMove}
                  onPointerUp={(e) => endGrip(e, false)}
                  onPointerCancel={(e) => endGrip(e, true)}
                  // 끌고 놓은 뒤에도 click 이 따라온다 — 줄의 click(고르기)에 닿지 않게
                  onClick={(e) => e.stopPropagation()}
                  className="flex-none cursor-grab touch-none select-none rounded px-0.5 text-xs leading-none text-neutral-300 hover:bg-neutral-200 hover:text-neutral-600 dark:text-neutral-600 dark:hover:bg-neutral-700 dark:hover:text-neutral-300"
                >
                  ⋮⋮
                </button>
              )}
              <OptionChip option={option} />
            </span>
            <span className="flex flex-none items-center gap-1">
              {isStatus && option.id === defaultOptionId && (
                <span data-testid="db-option-default-mark" title="새 행의 기본값" className="text-xs text-neutral-400">
                  기본
                </span>
              )}
              {multi
                ? currentIds.includes(option.id) && (
                    <span data-testid="db-option-checked" aria-label="선택됨" className="text-xs text-neutral-500">
                      ✓
                    </span>
                  )
                : option.id === currentId && <span className="text-xs text-neutral-400">선택됨</span>}
              {edit !== undefined && (
                <button
                  type="button"
                  aria-label={`${option.name} 고치기`}
                  data-testid="db-option-menu"
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                  }}
                  onClick={(e) => {
                    // 줄의 click(고르기)에 닿지 않게
                    e.stopPropagation()
                    openEdit(option)
                  }}
                  className="rounded px-1 text-xs text-neutral-400 hover:bg-neutral-200 hover:text-neutral-700 dark:hover:bg-neutral-700 dark:hover:text-neutral-200"
                >
                  ···
                </button>
              )}
            </span>
          </li>
          </Fragment>
        ))}

        {createGroups.map((group, k) => (
          <li
            key={group ?? 'plain'}
            role="option"
            aria-selected={active === matches.length + k}
            data-testid="db-create-option"
            data-group={group}
            onMouseEnter={() => setIndex(matches.length + k)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose(matches.length + k)}
            className={`cursor-pointer rounded px-2 py-1 text-sm ${
              active === matches.length + k ? 'bg-neutral-100 dark:bg-neutral-800' : ''
            }`}
          >
            ‘{q}’ 만들기{group !== undefined ? ` — ${STATUS_GROUP_LABEL[group]} 그룹에` : ''}
          </li>
        ))}

        {count === 0 && (
          <li className="px-2 py-1 text-sm text-neutral-400">
            {options.length === 0 ? '옵션이 없습니다' : '일치하는 옵션이 없습니다'}
          </li>
        )}
      </ul>

      {!multi && currentId !== null && (
        <button
          type="button"
          data-testid="db-select-clear"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(null)}
          className="mt-1 w-full rounded px-2 py-1 text-left text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          선택 지우기
        </button>
      )}
    </AnchoredLayer>
  )
}
