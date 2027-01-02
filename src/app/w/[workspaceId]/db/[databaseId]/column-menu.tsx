'use client'

/**
 * 컬럼 머리 메뉴 — F-04-02 · F-04-12 · F-03-02
 *
 *   *"헤더 `···` → `Wrap column` / `Freeze up to column` / `Hide in view`"* (F-04-02)
 *
 * 정렬 · 이름 바꾸기 · 보기에서 숨기기 · 속성 삭제 · 줄바꿈 · 왼쪽 · 오른쪽으로 옮기기(CW-1 — 폭은 머리 칸의 손잡이, 순서는 머리를
 * 끌어서도 바꾼다 · 이 둘이 키보드 대안이다). "여기까지 고정" · "고정 풀기"(FZ-1 — 이 컬럼의 속성이 고정 경계가 된다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 삭제는 메뉴 안에서 한 번 더 묻는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 서버의 삭제는 soft delete 라 값이 남고(`deleteProperty`), "속성" 패널의 "지운 속성"에서
 * 되살린다(PR-1). 그래도 컬럼이 사라지는 일이라 확인을 받는다. `window.confirm` 을 쓰지 않는 이유: 페이지 전체를 멈추고,
 * 키보드 사용자는 메뉴가 있던 자리에서 끝낼 수 없다.
 *
 * 제목 속성에는 숨기기 · 삭제가 없다(F-04-12 · 불변식 P1). 서버도 막는다.
 *
 * 고유 ID 속성에는 "접두사 바꾸기"가 선다(2a-2 · F-03-09 시나리오 3 *"`속성 편집` → 접두사 입력"*). 비우면 번호만 보인다.
 *
 * "유형 바꾸기"(2c-2 · F-03-14) — 바꿀 수 있는 타입(글 · 숫자 · 선택 · 체크박스 · 날짜)의 속성에만 선다. 값이 사라지는 칸이 있으면 서버가
 * 센 개수로 **한 번 더 묻는다**("N개 칸의 값이 사라집니다") — 노션은 묻지 않고 되돌릴 수도 없다(03). 30일 안에는 되돌릴 수 있고(UC-1),
 * 고를 수 있으면 목록 맨 위에 "되돌리기" 줄이 선다.
 *
 * 지우기 · 유형 바꾸기를 열면 **이 속성을 읽는 수식 · 롤업**을 읽어 알린다(2j-1 · F-03-13 — `loadDependents`). 막지는 않는다 — 지우면 그
 * 칸이 오류가 되고(되살리면 돌아온다), 유형을 바꾸면 맞지 않는 것이 오류가 된다. 누르기 전에 무엇이 깨지는지 말한다. 다른 표의 롤업은 그
 * 표를 볼 수 있을 때만 이름이 있다(아니면 개수만).
 *
 * "식 고치기"(2i-3b · F-03-12) — 수식 속성에만 선다. 편집기는 표가 그린다(`formulaEdit` — 계산 계획 · 첫 행을 표가 갖고 있다). 메뉴는
 * 그 자리를 넓혀 담기만 한다.
 *
 * "버튼 설정"(자동화 5a-3 · F-03-15) — 버튼 속성에만 선다. 식 고치기와 같은 꼴이다(`buttonEdit` — 편집기는 표가 그린다).
 *
 * "계산 바꾸기"(10n-31 · F-03-11) — 롤업 속성에만 선다. 대상 타입이 고를 수 있는 함수 목록 · 지금 것이 눌려 있다.
 *
 * "AI 자동 채우기"(AF-1 · F-10-05) — 텍스트 · 선택 · 다중 선택 · 숫자 · 날짜 속성(AF-3)에만 선다. 설정 · 모든 행 채우기 패널은 표가 그린다
 * (`autofillEdit` — 열 때 받는다). 켜져 있으면
 * 항목 끝에 ✦ 가 선다.
 *
 * 이 메뉴는 `edit_structure` 가 있을 때만 그려진다(표가 정한다).
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import type { SortKey } from '@/lib/database/filter'
import type { PropertyDependents } from '@/lib/database/property-dependents'
import { AnchoredLayer } from '../../anchored-layer'
import { nextMenuIndex } from '@/lib/ui/menu-nav'
import type { NumberFormat } from '@/lib/database/number-format'
import type { GaugeChoice, NumberFormatChoice } from '@/lib/database/derived-format'
import type { ShowAs } from '@/lib/database/gauge'
import type { DateLook } from '@/lib/database/date-look'
import { CONVERSION_UNDO_DAYS } from '@/lib/database/type-conversion'
import { DateFormatPickerLazy, NumberFormatPickerLazy, ShowAsPickerLazy } from './editors-lazy'

export function ColumnMenu({
  name,
  isTitle,
  sortable,
  prefix,
  convertTo,
  onConvert,
  loadUndo,
  onSort,
  onRename,
  onPrefix,
  onHide,
  onDelete,
  wrap,
  onWrap,
  frozen,
  onFreeze,
  canMove,
  onMove,
  formulaEdit,
  buttonEdit,
  rollupFunctions,
  rollupFunction,
  onRollupFunction,
  rollupSourceEdit,
  relationLimitOne,
  onRelationLimit,
  loadDependents,
  autofillEdit,
  autofillOn,
  numberFormat,
  onNumberFormat,
  gauge,
  onShowAs,
  dateLook,
  onDateLook,
  onFilter,
  onInsert,
  onDuplicate,
  description,
  descriptionEdit,
  canEditProperty = true,
  defaultOpen = false,
}: {
  /** 속성 설명(DD-1) — 고칠 수 없는 사람의 메뉴에는 글로 선다(좁은 열에서는 머리의 ⓘ 를 감춘다). */
  description?: string
  /** "설명" 의 입력칸(DD-1) — 저장했으면 `saved`, 취소 · Esc 면 `back`(메뉴로 돌아간다). */
  descriptionEdit?: (saved: () => void, back: () => void) => ReactNode
  /** "이 속성으로 필터"(HM-1) — 도구줄의 필터 패널을 연다. 없으면(거를 수 없는 종류 · 제안 모드) 항목이 서지 않는다. */
  onFilter?: (from: Element | null) => void
  /** 속성 끼워 넣기(HM-1) — 폼을 연다(표가 그 열 머리 곁에 그린다). 맨 앞 열의 왼쪽 · 맨 끝 열의 오른쪽도 설 자리다(옮기기와 다르다). */
  onInsert?: (side: 'left' | 'right') => void
  /** "속성 복제"(HM-1) — 복제할 수 있는 종류에만. 실패 이유 또는 `null`. */
  onDuplicate?: () => Promise<string | null>
  /** 연 채로 마운트한다 — 지연 로드한 몸이 껍데기(`column-controls-lazy.tsx`)의 누름을 이어받는다(BD-4). */
  defaultOpen?: boolean
  /**
   * 속성 자체를 고칠 수 있나(OV-2) — 이름 · 유형 · 접두사 · 식 · 버튼 · 계산 · 관계 · 자동 채우기 · 삭제는 모두에게 닿는 표의 구조다. 거짓이면(나만 보는 뷰를 볼 수만
   * 있는 사람) 이 뷰의 설정(정렬 · 줄바꿈 · 고정 · 옮기기 · 숨기기)만 선다. 없으면 전과 같다.
   */
  canEditProperty?: boolean
  name: string
  isTitle: boolean
  /** 고유 ID 속성의 지금 접두사(없으면 빈 글자). 고유 ID 가 아니면 `undefined` — 접두사 항목이 서지 않는다. */
  prefix?: string
  /** 바꿀 수 있는 다른 타입들(2c-2). 비었거나 없으면 "유형 바꾸기"가 서지 않는다. */
  convertTo?: readonly { readonly type: string; readonly label: string }[]
  /** 타입을 바꾼다 — 바뀌었으면 `done`, 값이 사라지는 칸이 있으면 그 개수(`lost` — 확인을 받아 다시 부른다), 실패면 이유. */
  onConvert?: (type: string, confirmLoss: boolean) => Promise<{ readonly done: true } | { readonly lost: number; readonly undo?: boolean } | { readonly error: string }>
  /** 되돌릴 수 있는 앞의 바꾸기(UC-1) — 타입 고르기의 맨 위 줄. 누르면 그 타입으로 바꾸기다. */
  loadUndo?: () => Promise<UndoChoice | null>
  /** relation · rollup · 사람은 정렬할 수 없다(`view-columns.ts` 의 `isSortable` — select · status 는 10n-46 부터 옵션의 순서로 정렬한다). */
  sortable: boolean
  /** 실패하면 사람이 읽을 이유를, 성공하면 `null` 을 돌려준다. 정렬 · 이름 · 숨기기 · 삭제는 볼 수만 있는 사람에게는 없다(HM-1 — 필터만). */
  onSort?: (direction: SortKey['direction']) => Promise<string | null>
  onRename?: (name: string) => Promise<string | null>
  onPrefix?: (prefix: string) => Promise<string | null>
  onHide?: () => Promise<string | null>
  onDelete?: () => Promise<string | null>
  /** 이 뷰에서 이 열을 줄바꿈하는가(CW-1). 없으면 항목이 서지 않는다. */
  wrap?: boolean
  onWrap?: (wrap: boolean) => Promise<string | null>
  /** 이 컬럼이 지금 고정 범위 안인가 · 고정 경계를 이 컬럼으로(`true`) 또는 풀기(`false`)(FZ-1). `onFreeze` 가 없으면 항목이 서지 않는다. */
  frozen?: boolean
  onFreeze?: (freeze: boolean) => Promise<string | null>
  /** 한 칸 왼쪽 · 오른쪽으로 옮긴다(CW-1) — 갈 곳이 없는 쪽(양 끝)은 `false`(항목은 서되 비활성). `onMove` 가 없으면 두 항목이 서지 않는다. */
  canMove?: { readonly left: boolean; readonly right: boolean }
  onMove?: (direction: 'left' | 'right') => Promise<string | null>
  /** 수식 속성의 "식 고치기"(2i-3b) — 편집기를 그린다. 끝나면(저장 · 취소) `close` 를 부른다. 없으면 항목이 서지 않는다. */
  formulaEdit?: (close: () => void) => ReactNode
  /** 버튼 속성의 "버튼 설정"(5a-3) — 편집기를 그린다. 끝나면(저장 · 취소) `close` 를 부른다. 없으면 항목이 서지 않는다. */
  buttonEdit?: (close: () => void) => ReactNode
  /** 이 속성을 읽는 수식 · 롤업(2j-1). 못 읽으면 null(알리지 못할 뿐 지우기 · 바꾸기는 그대로). 없으면 묻지 않는다. */
  loadDependents?: () => Promise<PropertyDependents | null>
  /** 롤업의 고를 수 있는 계산(10n-31). 없으면 "계산 바꾸기" 가 서지 않는다. */
  rollupFunctions?: readonly { readonly value: string; readonly label: string }[]
  /** 지금 계산. */
  rollupFunction?: string
  onRollupFunction?: (fn: string) => Promise<string | null>
  /** 롤업의 "관계 · 대상 바꾸기"(10n-39) — 편집기를 그린다. 끝나면(바꿈 · 취소) `close` 를 부른다. 없으면 항목이 서지 않는다. */
  rollupSourceEdit?: (close: () => void) => ReactNode
  /** relation 이 "하나만" 연결하는가(10n-42). 없으면(relation 이 아니다 · 하위 항목 · 종속 관계의 짝) 항목이 서지 않는다. */
  relationLimitOne?: boolean
  /** 켜고 끈다 — 실패하면 이유, 성공하면 null. */
  onRelationLimit?: (one: boolean) => Promise<string | null>
  /** "AI 자동 채우기"(AF-1) — 설정 패널을 그린다. 끝나면 `close` 를 부른다. 없으면 항목이 서지 않는다(텍스트 속성만). */
  autofillEdit?: (close: () => void) => ReactNode
  /** 자동 채우기가 켜져 있는가 — 항목 끝의 ✦. */
  autofillOn?: boolean
  /** 숫자 속성의 지금 표시 형식(NF-1). 없으면(숫자가 아니다) "숫자 형식" 이 서지 않는다. */
  numberFormat?: NumberFormatChoice
  onNumberFormat?: (format: NumberFormat | null) => Promise<string | null>
  /**
   * 막대 · 고리(NG-1) — 지금 설정과 기본 나눌 값. 없으면(결과가 수 · 퍼센트가 아니다) "보이기" 가 서지 않는다. 골라도 메뉴를 닫지 않는다.
   */
  gauge?: GaugeChoice
  onShowAs?: (showAs: ShowAs | null) => Promise<string | null>
  /** 날짜 · 만든 · 고친 시각 열의 지금 표시 형식(DF-1). 없으면(그 타입이 아니다) "날짜 형식" 이 서지 않는다. 뷰의 설정이라 줄바꿈과 같은 권한이다. */
  dateLook?: DateLook
  onDateLook?: (look: DateLook) => Promise<string | null>
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [step, setStep] = useState<
    'menu' | 'description' | 'rename' | 'prefix' | 'convert' | 'confirm-loss' | 'delete' | 'formula' | 'button' | 'rollup' | 'rollup-source' | 'autofill' | 'number-format' | 'show-as' | 'date-format'
  >('menu')
  /** 손실 확인을 기다리는 변환 — 고른 타입과 서버가 센 칸 수 · 되돌리는 길인가. */
  const [pending, setPending] = useState<{ type: string; label: string; lost: number; undo: boolean } | null>(null)
  /** 타입 고르기의 "되돌리기" 줄 — `undefined` 는 읽는 중. 다 읽고 목록을 세운다(뒤늦게 맨 위에 끼면 누르려던 항목이 밀린다). */
  const [undoChoice, setUndoChoice] = useState<UndoChoice | null | undefined>(null)
  const [draft, setDraft] = useState(name)
  const [prefixDraft, setPrefixDraft] = useState(prefix ?? '')
  const prefixRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  /** 이 속성을 읽는 것 — `undefined` 는 아직 읽는 중(또는 묻지 않음), `null` 은 못 읽었다. */
  const [dependents, setDependents] = useState<PropertyDependents | null | undefined>(undefined)

  /** 지우기 · 유형 바꾸기로 들어간다 — 들어갈 때마다 다시 읽는다(그사이 수식이 생겼을 수 있다). */
  const enter = (next: 'delete' | 'convert') => {
    setStep(next)
    if (next === 'convert' && loadUndo !== undefined) {
      setUndoChoice(undefined)
      void loadUndo().then(setUndoChoice)
    }
    if (loadDependents === undefined) return
    setDependents(undefined)
    void loadDependents().then(setDependents)
  }

  const panelRef = useRef<HTMLDivElement>(null)
  /** 연 단추 — 메뉴가 닫히면 포커스를 돌려받는다(10n-43 · 안 돌려주면 Esc 뒤 포커스가 문서 처음으로 간다). */
  const triggerRef = useRef<HTMLButtonElement>(null)
  // 닫히면(열려 있다가 꺼지면) 연 단추로 돌려준다 — 메뉴는 바깥을 눌러 닫히지 않는다(단추 · Esc · 항목 실행)라 늘 돌려줘도 된다. `close` 는 렌더 중에
  // 편집기에 넘겨지므로 거기서 ref 를 읽지 않고 여기서 한다
  const wasOpen = useRef(false)
  useEffect(() => {
    if (wasOpen.current && !open) triggerRef.current?.focus()
    wasOpen.current = open
  }, [open])
  useEffect(() => {
    if (!open) return
    // '메뉴' 단계는 첫 항목으로(10n-43 · ARIA 메뉴 단추) — 전에는 포커스가 연 단추에 남아 패널의 Esc 가 닿지 않았고, 열린 패널이 첫 행의 칸을
    // 덮은 채 남았다(#424 의 e2e 가 겪었다)
    if (step === 'menu') {
      // "설명" 에서 돌아왔으면 그 항목에 이미 있다(아래의 layout effect)
      if (!document.activeElement?.matches('[role^="menuitem"]') || !panelRef.current?.contains(document.activeElement)) panelRef.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus()
    } else if (step === 'rename') inputRef.current?.focus()
    else if (step === 'prefix') prefixRef.current?.focus()
    // 입력칸이 없는 단계(지우기 · 유형 바꾸기 · 손실 확인)는 누른 항목이 사라지면서 포커스가 패널 밖(body)으로 간다 — 그러면 패널의
    // Escape 가 닿지 않아 키보드로 닫을 수 없다(2j-1 의 검사가 찾았다). 패널로 옮긴다. 식 고치기는 편집기가 스스로 잡는다.
    // 숫자 · 날짜 형식 고르개(NF-1 · DF-1)는 서면서 지금 것에 스스로 포커스를 둔다 — 조각을 이미 받았으면 그 효과가 먼저 돌아, 여기서 옮기면 뺏는다
    else if (step !== 'description' && step !== 'formula' && step !== 'button' && step !== 'rollup-source' && step !== 'number-format' && step !== 'show-as' && step !== 'date-format') panelRef.current?.focus()
  }, [open, step])
  // 설명(DD-1) — 입력칸은 서면서 스스로 포커스를 둔다. 조각을 아직 못 받았으면 패널이 받아 Esc 가 닿게 하고, 돌아오면 누른 항목에 둔다
  const fromDescription = useRef(false)
  useLayoutEffect(() => {
    if (!open) {
      fromDescription.current = false
      return
    }
    if (step === 'description') {
      fromDescription.current = true
      if (!panelRef.current?.contains(document.activeElement)) panelRef.current?.focus({ preventScroll: true })
    } else if (step === 'menu' && fromDescription.current) {
      fromDescription.current = false
      panelRef.current?.querySelector<HTMLElement>('[data-testid="db-column-description"]')?.focus({ preventScroll: true })
    }
  }, [open, step])

  // 실패하면(단추가 꺼졌다 켜지며 포커스가 문서로 떨어진다) 패널로 돌려 Esc 가 닿게 한다
  useEffect(() => {
    if (open && !busy && error !== null && document.activeElement === document.body) panelRef.current?.focus()
  }, [open, busy, error])

  /** 메뉴를 닫되 연 단추로 포커스를 돌려주지 않는다 — 누른 일이 다른 곳(폼 · 필터 패널)으로 포커스를 보낸다. */
  const handOff = (action: () => void) => {
    wasOpen.current = false
    close()
    action()
  }

  const duplicate = async () => {
    if (busy || onDuplicate === undefined) return
    await run(onDuplicate)
  }

  const close = () => {
    setOpen(false)
    setStep('menu')
    setDraft(name)
    setPrefixDraft(prefix ?? '')
    setPending(null)
    setError(null)
    setDependents(undefined)
  }

  // 날짜 형식(DF-1)은 골라도 닫히지 않는다 — 바깥을 누르면 닫는다(메뉴의 다른 단계는 전처럼 단추 · Esc · 항목으로만)
  const closeRef = useRef(close)
  useEffect(() => {
    closeRef.current = close
  })
  useEffect(() => {
    // 골라도 닫지 않는 고르개(날짜 형식 · 막대 · 고리)는 바깥을 누르면 닫는다
    if (!open || (step !== 'date-format' && step !== 'show-as')) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) closeRef.current()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => document.removeEventListener('pointerdown', onDown, true)
  }, [open, step])

  /** 고른 뒤에도 메뉴를 둔다(DF-1) — 날짜 형식과 시간 형식을 이어 고른다. */
  const pickDateLook = async (look: DateLook) => {
    if (onDateLook === undefined) return
    setBusy(true)
    setError(null)
    const failure = await onDateLook(look)
    setBusy(false)
    setError(failure)
  }

  /** 막대 · 고리(NG-1) — 메뉴를 둔다. 바쁨을 세우지 않는다(고르개가 저장을 줄 세운다). */
  const pickShowAs = async (showAs: ShowAs | null) => {
    if (onShowAs === undefined) return null
    setError(null)
    const failure = await onShowAs(showAs)
    setError(failure)
    return failure
  }

  const convert = async (type: string, label: string, confirmLoss: boolean) => {
    if (onConvert === undefined) return
    setBusy(true)
    setError(null)
    const result = await onConvert(type, confirmLoss)
    setBusy(false)
    if ('done' in result) close()
    else if ('lost' in result) {
      setPending({ type, label, lost: result.lost, undo: result.undo === true })
      setStep('confirm-loss')
    } else setError(result.error)
  }

  const run = async (action: () => Promise<string | null>) => {
    setBusy(true)
    setError(null)
    const failure = await action()
    setBusy(false)
    if (failure === null) close()
    else setError(failure)
  }

  return (
    <span className="relative flex-none">
      <button
        ref={triggerRef}
        type="button"
        aria-label={`${name} 속성 메뉴`}
        aria-expanded={open}
        data-testid="db-column-menu"
        onClick={() => (open ? close() : setOpen(true))}
        className="rounded px-1 text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
      >
        ⋯
      </button>

      {open && (
        <AnchoredLayer align="end">
        <div
          ref={panelRef}
          tabIndex={-1}
          role="menu"
          aria-label={`${name} 속성 메뉴`}
          data-testid="db-column-menu-panel"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              close()
              return
            }
            // 항목 사이의 ↑↓ · Home · End(10n-43) — 포커스가 항목에 있을 때만(입력칸 · 편집기의 키는 그대로 둔다)
            const items = [...(panelRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? [])]
            const at = items.indexOf(document.activeElement as HTMLElement)
            if (at < 0) return
            const next = nextMenuIndex(at, items.length, e.key)
            if (next === null) return
            e.preventDefault()
            items[next]?.focus()
          }}
          className={`flex ${
            step === 'formula' || step === 'autofill' || step === 'description' ? 'w-80' : step === 'button' ? 'w-96 max-w-[calc(100vw-1rem)]' : step === 'date-format' ? 'w-64' : 'w-56'
          } flex-col popover-surface p-1 text-left text-sm font-normal text-neutral-800 dark:text-neutral-100`}
        >
          {step === 'menu' && (
            <>
              {/* 고칠 수 없는 사람 — 설명을 읽는 자리(DD-1) */}
              {!canEditProperty && description !== undefined && (
                <p data-testid="db-column-description-text" className="max-h-40 overflow-y-auto px-2 py-1 text-xs whitespace-pre-wrap wrap-anywhere text-neutral-500">
                  {description}
                </p>
              )}
              {sortable && onSort !== undefined && (
                <MenuItem testId="db-column-sort-asc" disabled={busy} onClick={() => void run(() => onSort('asc'))}>
                  ↑ 오름차순 정렬
                </MenuItem>
              )}
              {sortable && onSort !== undefined && (
                <MenuItem testId="db-column-sort-desc" disabled={busy} onClick={() => void run(() => onSort('desc'))}>
                  ↓ 내림차순 정렬
                </MenuItem>
              )}
              {onFilter !== undefined && (
                <MenuItem testId="db-column-filter" disabled={busy} onClick={() => handOff(() => onFilter(triggerRef.current))}>
                  이 속성으로 필터
                </MenuItem>
              )}
              {canEditProperty && (
                <MenuItem testId="db-column-rename" disabled={busy} onClick={() => setStep('rename')}>
                  이름 바꾸기
                </MenuItem>
              )}
              {canEditProperty && descriptionEdit !== undefined && (
                <MenuItem testId="db-column-description" disabled={busy} onClick={() => setStep('description')}>
                  설명
                </MenuItem>
              )}
              {canEditProperty && numberFormat !== undefined && onNumberFormat !== undefined && (
                <MenuItem testId="db-column-number-format" disabled={busy} onClick={() => setStep('number-format')}>
                  숫자 형식
                </MenuItem>
              )}
              {canEditProperty && gauge !== undefined && onShowAs !== undefined && (
                <MenuItem testId="db-column-show-as" disabled={busy} onClick={() => setStep('show-as')}>
                  보이기
                </MenuItem>
              )}
              {dateLook !== undefined && onDateLook !== undefined && (
                <MenuItem testId="db-column-date-format" disabled={busy} onClick={() => setStep('date-format')}>
                  날짜 형식
                </MenuItem>
              )}
              {canEditProperty && convertTo !== undefined && convertTo.length > 0 && onConvert !== undefined && (
                <MenuItem testId="db-column-convert" disabled={busy} onClick={() => enter('convert')}>
                  유형 바꾸기
                </MenuItem>
              )}
              {canEditProperty && prefix !== undefined && onPrefix !== undefined && (
                <MenuItem testId="db-column-prefix" disabled={busy} onClick={() => setStep('prefix')}>
                  접두사 바꾸기
                </MenuItem>
              )}
              {canEditProperty && formulaEdit !== undefined && (
                <MenuItem testId="db-column-formula" disabled={busy} onClick={() => setStep('formula')}>
                  식 고치기
                </MenuItem>
              )}
              {canEditProperty && buttonEdit !== undefined && (
                <MenuItem testId="db-column-button" disabled={busy} onClick={() => setStep('button')}>
                  버튼 설정
                </MenuItem>
              )}
              {canEditProperty && rollupFunctions !== undefined && rollupFunctions.length > 0 && onRollupFunction !== undefined && (
                <MenuItem testId="db-column-rollup-function" disabled={busy} onClick={() => setStep('rollup')}>
                  계산 바꾸기
                </MenuItem>
              )}
              {canEditProperty && relationLimitOne !== undefined && onRelationLimit !== undefined && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={relationLimitOne}
                  data-testid="db-column-relation-limit"
                  disabled={busy}
                  onClick={() => void run(() => onRelationLimit(!relationLimitOne))}
                  className="rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  {relationLimitOne ? '✓ ' : ''}하나만 연결
                </button>
              )}
              {canEditProperty && rollupSourceEdit !== undefined && (
                <MenuItem testId="db-column-rollup-source" disabled={busy} onClick={() => setStep('rollup-source')}>
                  관계 · 대상 바꾸기
                </MenuItem>
              )}
              {canEditProperty && autofillEdit !== undefined && (
                <MenuItem testId="db-column-autofill" disabled={busy} onClick={() => setStep('autofill')}>
                  AI 자동 채우기{autofillOn === true ? ' ✦' : ''}
                </MenuItem>
              )}
              {wrap !== undefined && onWrap !== undefined && (
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={wrap}
                  data-testid="db-column-wrap"
                  disabled={busy}
                  onClick={() => void run(() => onWrap(!wrap))}
                  className="rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  {wrap ? '✓ ' : ''}줄바꿈
                </button>
              )}
              {/* 이미 고정 범위 안의 컬럼이면 "고정 풀기" · 아니면 "여기까지 고정" */}
              {onFreeze !== undefined && frozen === true && (
                <MenuItem testId="db-column-unfreeze" disabled={busy} onClick={() => void run(() => onFreeze(false))}>
                  고정 풀기
                </MenuItem>
              )}
              {onFreeze !== undefined && frozen !== true && (
                <MenuItem testId="db-column-freeze" disabled={busy} onClick={() => void run(() => onFreeze(true))}>
                  여기까지 고정
                </MenuItem>
              )}
              {canEditProperty && onInsert !== undefined && (
                <>
                  <MenuItem testId="db-column-insert-left" disabled={busy} onClick={() => handOff(() => onInsert('left'))}>
                    왼쪽에 속성 추가
                  </MenuItem>
                  <MenuItem testId="db-column-insert-right" disabled={busy} onClick={() => handOff(() => onInsert('right'))}>
                    오른쪽에 속성 추가
                  </MenuItem>
                </>
              )}
              {canMove !== undefined && onMove !== undefined && (
                <>
                  <MenuItem testId="db-column-move-left" disabled={busy || !canMove.left} onClick={() => void run(() => onMove('left'))}>
                    왼쪽으로 옮기기
                  </MenuItem>
                  <MenuItem testId="db-column-move-right" disabled={busy || !canMove.right} onClick={() => void run(() => onMove('right'))}>
                    오른쪽으로 옮기기
                  </MenuItem>
                </>
              )}
              {onDuplicate !== undefined && (
                // `disabled` 가 아니라 `aria-disabled` — 보내는 동안 끄면 포커스가 사라져 Esc 가 닿지 않는다
                <button
                  type="button"
                  role="menuitem"
                  data-testid="db-column-duplicate"
                  aria-disabled={busy || undefined}
                  onClick={() => void duplicate()}
                  className="rounded px-2 py-1 text-left hover:bg-neutral-100 aria-disabled:opacity-40 dark:hover:bg-neutral-800"
                >
                  속성 복제
                </button>
              )}
              {!isTitle && onHide !== undefined && (
                <MenuItem testId="db-column-hide" disabled={busy} onClick={() => void run(onHide)}>
                  보기에서 숨기기
                </MenuItem>
              )}
              {canEditProperty && !isTitle && (
                <MenuItem testId="db-column-delete" disabled={busy} danger onClick={() => enter('delete')}>
                  속성 삭제
                </MenuItem>
              )}
            </>
          )}

          {step === 'rename' && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void run(() => onRename?.(draft) ?? Promise.resolve(null))
              }}
              className="flex flex-col gap-1 p-1"
            >
              <input
                ref={inputRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                aria-label="속성 새 이름"
                maxLength={200}
                autoComplete="off"
                className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700"
              />
              <button
                type="submit"
                data-testid="db-column-rename-save"
                disabled={busy || draft.trim() === ''}
                className="self-end rounded-md border border-neutral-300 px-2 py-0.5 text-sm disabled:opacity-40 dark:border-neutral-700"
              >
                바꾸기
              </button>
            </form>
          )}

          {step === 'description' && descriptionEdit !== undefined && descriptionEdit(close, () => setStep('menu'))}

          {step === 'convert' && convertTo !== undefined && (
            <div className="flex flex-col p-1" data-testid="db-column-convert-list">
              <p className="px-1 pb-1 text-xs text-neutral-500">바꿀 유형</p>
              {undoChoice === undefined && <p className="px-1 pb-1 text-xs text-neutral-400">확인하는 중…</p>}
              {undoChoice && (
                <MenuItem testId="db-column-convert-undo" disabled={busy} onClick={() => void convert(undoChoice.type, undoChoice.label, false)}>
                  {undoLine(undoChoice)}
                </MenuItem>
              )}
              {undoChoice !== undefined &&
                convertTo.map((option) => (
                  <MenuItem
                    key={option.type}
                    testId={`db-column-convert-${option.type}`}
                    disabled={busy}
                    onClick={() => void convert(option.type, option.label, false)}
                  >
                    {option.label}
                  </MenuItem>
                ))}
              {/* 목록 아래 — 알림이 서면서 고를 항목이 움직이지 않게(지우기와 같은 이유) */}
              {loadDependents !== undefined && <DependentsNote dependents={dependents} effect="유형을 바꾸면 맞지 않는 것은 오류가 됩니다." />}
            </div>
          )}
          {step === 'confirm-loss' && pending !== null && (
            <div className="flex flex-col gap-1 p-1" data-testid="db-column-convert-confirm">
              <p className="text-xs text-neutral-600 dark:text-neutral-300">
                ‘{name}’ 속성을 {pending.label}(으)로 바꾸면 <strong>{pending.lost.toLocaleString('ko-KR')}개 칸의 값이 사라집니다.</strong>{' '}
                {pending.undo ? '바꾼 뒤에 고친 칸이라 되돌릴 수 없습니다.' : `${CONVERSION_UNDO_DAYS}일 안에는 되돌릴 수 있습니다.`}
              </p>
              <div className="flex justify-end gap-1">
                <button type="button" onClick={close} className="rounded px-2 py-0.5 text-sm text-neutral-500">
                  취소
                </button>
                <button
                  type="button"
                  data-testid="db-column-convert-confirm-button"
                  disabled={busy}
                  onClick={() => void convert(pending.type, pending.label, true)}
                  className="rounded-md border border-red-300 px-2 py-0.5 text-sm text-red-700 disabled:opacity-40 dark:border-red-800 dark:text-red-300"
                >
                  그래도 바꾸기
                </button>
              </div>
            </div>
          )}
          {step === 'prefix' && onPrefix !== undefined && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void run(() => onPrefix(prefixDraft))
              }}
              className="flex flex-col gap-1 p-1"
            >
              <input
                ref={prefixRef}
                value={prefixDraft}
                onChange={(e) => setPrefixDraft(e.target.value)}
                aria-label="ID 접두사"
                placeholder="비우면 번호만"
                maxLength={7}
                autoComplete="off"
                className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700"
              />
              <p className="text-xs text-neutral-500">영숫자 2~7자 · 대문자로 보입니다.</p>
              <button
                type="submit"
                data-testid="db-column-prefix-save"
                disabled={busy}
                className="self-end rounded-md border border-neutral-300 px-2 py-0.5 text-sm disabled:opacity-40 dark:border-neutral-700"
              >
                바꾸기
              </button>
            </form>
          )}
          {step === 'rollup' && rollupFunctions !== undefined && onRollupFunction !== undefined && (
            <div className="flex flex-col p-1" data-testid="db-column-rollup-list">
              <p className="px-1 pb-1 text-xs text-neutral-500">계산</p>
              {rollupFunctions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={option.value === rollupFunction}
                  data-testid={`db-column-rollup-fn-${option.value}`}
                  disabled={busy || option.value === rollupFunction}
                  onClick={() => void run(() => onRollupFunction(option.value))}
                  className={`rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:cursor-default dark:hover:bg-neutral-800 ${
                    option.value === rollupFunction ? 'font-medium' : ''
                  }`}
                >
                  {option.value === rollupFunction ? '✓ ' : ''}
                  {option.label}
                </button>
              ))}
            </div>
          )}
          {step === 'number-format' && numberFormat !== undefined && onNumberFormat !== undefined && (
            <NumberFormatPickerLazy
              choice={numberFormat}
              busy={busy}
              onPick={(format) => (format === numberFormat.value ? close() : void run(() => onNumberFormat(format)))}
            />
          )}
          {step === 'show-as' && gauge !== undefined && <ShowAsPickerLazy gauge={gauge} busy={busy} onShowAs={pickShowAs} />}
          {step === 'date-format' && dateLook !== undefined && <DateFormatPickerLazy value={dateLook} busy={busy} onPick={(look) => void pickDateLook(look)} />}
          {step === 'formula' && formulaEdit !== undefined && formulaEdit(close)}
          {step === 'button' && buttonEdit !== undefined && buttonEdit(close)}
          {step === 'rollup-source' && rollupSourceEdit !== undefined && rollupSourceEdit(close)}
          {step === 'autofill' && autofillEdit !== undefined && autofillEdit(close)}
          {step === 'delete' && (
            <div className="flex flex-col gap-1 p-1">
              <p className="text-xs text-neutral-500">
                ‘{name}’ 속성과 모든 행의 이 칸이 표에서 사라집니다. ‘속성’ 패널의 ‘지운 속성’에서 되살릴 수 있습니다.
              </p>
              <div className="flex justify-end gap-1">
                <button type="button" onClick={() => setStep('menu')} className="rounded px-2 py-0.5 text-sm text-neutral-500">
                  취소
                </button>
                <button
                  type="button"
                  data-testid="db-column-delete-confirm"
                  disabled={busy}
                  onClick={() => onDelete !== undefined && void run(onDelete)}
                  className="rounded border border-red-300 px-2 py-0.5 text-sm text-danger disabled:opacity-40 dark:border-red-900"
                >
                  삭제
                </button>
              </div>
              {/* 단추 **아래**에 둔다 — 위에 두면 읽는 중 줄이 사라지거나 알림이 서면서 단추가 움직여 누르려던 자리를 빗나간다(전체 e2e 가 잡았다) */}
              {loadDependents !== undefined && <DependentsNote dependents={dependents} effect="지우면 그 칸이 오류가 됩니다(속성을 되살리면 돌아옵니다)." />}
            </div>
          )}

          {error && (
            <p role="alert" className="px-2 py-1 text-xs text-danger">
              {error}
            </p>
          )}
        </div>
        </AnchoredLayer>
      )}
    </span>
  )
}

type UndoChoice = { readonly type: string; readonly label: string; readonly lost: number; readonly expiresAt: string }

/** "되돌리기 — 텍스트 (3칸이 비었던 바꾸기 · 1월 31일까지)" */
function undoLine({ label, lost, expiresAt }: UndoChoice): string {
  const until = `${new Date(expiresAt).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })}까지`
  return `되돌리기 — ${label} (${lost > 0 ? `${lost.toLocaleString('ko-KR')}칸이 비었던 바꾸기 · ${until}` : until})`
}

const KIND_LABEL = { formula: '수식', rollup: '롤업' } as const

/**
 * 이 속성을 읽는 수식 · 롤업(2j-1) — 읽는 중이면 그렇다고, 없으면 아무것도 그리지 않는다. 못 읽었으면 말하지 않는다(지우기를 막을
 * 이유가 아니다 — 알림일 뿐이다).
 */
function DependentsNote({ dependents, effect }: { dependents: PropertyDependents | null | undefined; effect: string }) {
  if (dependents === undefined) {
    return (
      <p data-testid="db-column-dependents-loading" className="px-1 pb-1 text-xs text-neutral-400">
        이 속성을 읽는 수식 · 롤업을 확인하는 중…
      </p>
    )
  }
  if (dependents === null || (dependents.dependents.length === 0 && dependents.hidden === 0)) return null
  return (
    <div
      data-testid="db-column-dependents"
      className="mb-1 rounded border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p>이 속성을 읽는 것:</p>
      <ul className="list-disc pl-4">
        {dependents.dependents.map((d) => (
          <li key={d.id} data-testid="db-column-dependent">
            ‘{d.name}’ {KIND_LABEL[d.type]}
            {d.tableName !== null && <span className="text-warning"> · {d.tableName}</span>}
          </li>
        ))}
        {dependents.hidden > 0 && <li data-testid="db-column-dependents-hidden">볼 수 없는 표의 롤업 {dependents.hidden}개</li>}
      </ul>
      <p>{effect}</p>
    </div>
  )
}

function MenuItem({
  testId,
  disabled,
  danger,
  onClick,
  children,
}: {
  testId: string
  disabled?: boolean
  danger?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      role="menuitem"
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className={`rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800 ${
        danger ? 'text-danger' : ''
      }`}
    >
      {children}
    </button>
  )
}
