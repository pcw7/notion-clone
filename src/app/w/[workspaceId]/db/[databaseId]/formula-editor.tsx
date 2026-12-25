'use client'

/**
 * 식 편집기 — 속성 추가 폼과 머리 메뉴의 "식 고치기"가 함께 쓴다 (수식 2i-3b조각 · F-03-12)
 *
 *   *"편집기에서 컴파일 에러"* (03 F-03-12 · 타입 불일치)
 *
 * 치는 동안 **서버가 저장할 때 쓰는 그 함수**로 식을 읽는다(`checkFormulaDraft`). 틀리면 이유와 몇 번째 글자인지, 그리고 식 아래에
 * 그 자리를 밑줄로 다시 보인다(입력칸 위에 겹쳐 그리지 않는다 — 글꼴 · 줄바꿈 · 스크롤을 맞출 일이 없다). 맞으면 결과 타입과 **첫 행의
 * 값**을 미리 보인다. 다른 수식을 거쳐 돌아오는 고리 · 깊이는 화면이 보지 못한다 — 저장할 때 서버가 이유를 준다(부르는 쪽이 그린다).
 *
 * "속성 · 함수 넣기" — 누르면 캐럿 자리에 `prop("이름")` · `함수(` 를 넣는다. 함수 설명은 함수 표(`functions.ts`)의 한 줄이다.
 *
 * 자동완성(FA-1) — 글을 치면 입력칸 바로 아래(겹치지 않고 흐름 안)에 권고 목록이 선다. 낱말(**한글 포함** — `수` 를 치면 `prop("수량")`)
 * 이나 `prop("…` 의 글 안에서 뜨고, 규칙은 `complete.ts`(순수 함수)에 있다. 입력칸이 포커스를 쥔 채 고른다 — ↑↓ · Enter · Tab 이 넣고
 * Esc 는 **목록만** 닫는다(머리 메뉴 · 속성 추가 폼으로 번지지 않게 막는다). 목록은 글을 쳤을 때만 연다. 한글 조합 중에는 키를 가로채지
 * 않는다. 목록이 닫혀 있고 캐럿이 함수의 괄호 안이면 그 함수의 설명 한 줄(인자 도움말). Ctrl/Cmd+Enter 는 폼을 저장한다(저장할 수
 * 없으면 아무 일도 없다). 남은 것: 구문 강조 · 괄호 짝 · 함수 문서 패널.
 */

import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'

import type { DerivedLook } from './cell-view'
import { cellText } from '@/lib/database/cell-format'
import { formatNumber } from '@/lib/database/number-format'
import { formatDateAs, hasPickedLook } from '@/lib/database/date-format'
import { roundForFormat } from '@/lib/database/derived-format'
import { checkFormulaDraft, formulaCell, type FormulaDraftCheck, type FormulaPlan } from '@/lib/database/formula-plan'
import { formulaTypeOfCell } from '@/lib/database/formula-schema'
import { TYPE_LABEL } from '@/lib/database/property-type-label'
import { applyCompletion, completionAt, completionsFor, enclosingCall, quoted, type CompletionItem } from '@/lib/formula/complete'
import { functionNamed, FUNCTIONS } from '@/lib/formula/functions'
import type { FormulaType, FormulaValue } from '@/lib/formula/formula'

const RESULT_LABEL: Readonly<Record<FormulaType, string>> = { number: '숫자', text: '텍스트', boolean: '참/거짓', date: '날짜' }
const CATEGORIES = ['수', '글', '논리', '날짜', '변환'] as const

const FIELD =
  'rounded border border-neutral-300 bg-transparent px-2 py-1 text-neutral-900 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:text-neutral-100'
const CHIP = 'rounded border border-neutral-200 px-1.5 py-0.5 font-mono text-[11px] hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800'

/**
 * 미리보기의 글자 — 빈 값은 "빈 값"(0 이 아니다) · 참거짓은 말로. 나머지는 칸과 같은 모양(`cellText`) — 고치는 속성의 표시 형식(DF-2)이
 * 있으면 그 모양.
 */
export function previewText(value: FormulaValue | undefined, look: DerivedLook = {}): string {
  if (value === null || value === undefined) return '빈 값'
  if (value.type === 'boolean') return value.value ? '참' : '거짓'
  const cell = formulaCell(value)
  if (cell === null) return '빈 값'
  if (cell.type === 'number' && cell.number !== null) return formatNumber(roundForFormat(cell.number, look.numberFormat), look.numberFormat)
  if (cell.type === 'date' && cell.date !== null && hasPickedLook(look)) return formatDateAs(cell.date, { date: look.dateFormat, time: look.timeFormat })
  return cellText(cell)
}

/** 목록 줄의 오른쪽 글 — 함수는 설명 한 줄에서 "이름(인자) — " 앞을 떼고(이름은 왼쪽에 있다), 속성은 타입 이름. */
function detailText(item: CompletionItem): string {
  if (item.kind === 'prop') return item.detail
  const dash = item.detail.indexOf(' — ')
  return dash === -1 ? item.detail : item.detail.slice(dash + 3)
}

export function FormulaEditor({
  plan,
  value,
  onChange,
  check,
  selfId,
  autoFocus,
  look,
}: {
  /** 고치는 수식의 표시 형식(DF-2) — 첫 행의 미리 보기. */
  look?: DerivedLook
  plan: FormulaPlan
  value: string
  onChange: (next: string) => void
  /** 부르는 쪽이 `checkFormulaDraft` 로 낸 것 — 저장 단추를 막을지도 그것으로 정한다. */
  check: FormulaDraftCheck
  /** 고치는 수식 — 넣을 속성 목록에서 뺀다(자기 자신을 읽을 수 없다). */
  selfId?: string
  autoFocus?: boolean
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const listId = useId()
  // 캐럿 · 고른 범위 · 목록이 열렸는가(글을 쳤을 때만 연다) · 고른 줄
  const [caret, setCaret] = useState(0)
  const [ranged, setRanged] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const [active, setActive] = useState(0)
  // 넣은 뒤 캐럿 자리 — 새 글이 DOM 에 들어간 **그 커밋의 레이아웃 단계**에서 옮긴다. 다음 프레임(requestAnimationFrame)에 옮기면 그 사이에
  // 빠르게 이어 친 글자가 옛 캐럿(글 끝)에 들어간다.
  const pendingCaret = useRef<number | null>(null)
  const [moved, setMoved] = useState(0)

  useLayoutEffect(() => {
    const at = pendingCaret.current
    if (at === null) return
    pendingCaret.current = null
    const el = ref.current
    if (el === null) return
    el.focus()
    el.setSelectionRange(at, at)
  }, [moved])

  /** 새 글로 바꾸고 캐럿을 `at` 으로 — 목록은 닫는다. */
  const commit = (next: string, at: number) => {
    pendingCaret.current = at
    setMoved((n) => n + 1)
    setCaret(at)
    setRanged(false)
    setListOpen(false)
    onChange(next)
  }

  /** 캐럿 자리(고른 글자가 있으면 그것 대신)에 넣고 캐럿을 넣은 글 뒤로. */
  const insert = (text: string) => {
    const el = ref.current
    const start = el?.selectionStart ?? value.length
    const end = el?.selectionEnd ?? value.length
    commit(value.slice(0, start) + text + value.slice(end), start + text.length)
  }

  // 수식이 읽을 수 있는 속성만 — 칸 타입과 다른 수식(`formula-schema.ts` 머리말). relation · rollup · 고유 ID 는 아직이다.
  const properties = useMemo(
    () => plan.sources.filter((p) => p.id !== selfId && (p.type === 'formula' || formulaTypeOfCell(p.type) !== null)),
    [plan, selfId],
  )
  const choices = useMemo(
    () => ({
      properties: properties.map((p) => ({ name: p.name, type: (TYPE_LABEL as Readonly<Record<string, string>>)[p.type] ?? p.type })),
      functions: FUNCTIONS.map((f) => ({ name: f.name, description: f.description, max: f.max })),
    }),
    [properties],
  )
  const at = Math.min(caret, value.length)
  const found = useMemo(() => (ranged ? null : completionAt(value, at)), [ranged, value, at])
  const items = useMemo(() => (found === null ? [] : completionsFor(found, choices)), [found, choices])
  const shown = listOpen && found !== null && items.length > 0
  const current = shown ? Math.min(active, items.length - 1) : -1
  // 인자 도움말 — 목록이 닫혀 있고 캐럿이 함수의 괄호 안일 때(`prop` 은 목록이 돕는다)
  const call = shown || ranged ? null : enclosingCall(value, at)
  const hint = call === null || call.name === 'prop' ? undefined : functionNamed(call.name)

  /** 입력칸의 캐럿 · 고른 범위를 읽는다 — 권고 자리가 없어지면 목록을 닫는다(열지는 않는다). */
  const sync = (el: HTMLTextAreaElement) => {
    const range = el.selectionStart !== el.selectionEnd
    setCaret(el.selectionStart)
    setRanged(range)
    if (range || completionAt(el.value, el.selectionStart) === null) setListOpen(false)
  }

  const apply = (item: CompletionItem) => {
    if (found === null) return
    const result = applyCompletion(value, found, item)
    commit(result.source, result.caret)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 한글 조합 중에는 가로채지 않는다(조합을 끝내는 Enter 가 권고를 넣으면 안 된다)
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      // 저장할 수 있는지는 폼이 이미 검사한다(저장 단추와 같은 조건) — 못 하면 아무 일도 없다. 줄바꿈도 넣지 않는다.
      e.preventDefault()
      e.currentTarget.form?.requestSubmit()
      return
    }
    if (!shown) return
    if (e.key === 'Escape') {
      // 목록만 닫는다 — 머리 메뉴 · 속성 추가 폼의 Escape(React onKeyDown)로 번지지 않게 한다
      e.preventDefault()
      e.stopPropagation()
      setListOpen(false)
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((current + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    } else if ((e.key === 'Enter' && !e.altKey) || (e.key === 'Tab' && !e.shiftKey && !e.altKey)) {
      e.preventDefault()
      const item = items[current]
      if (item !== undefined) apply(item)
    }
  }

  return (
    <div className="flex flex-col gap-1" data-testid="db-formula-editor">
      <textarea
        ref={ref}
        value={value}
        onChange={(e) => {
          onChange(e.target.value)
          setCaret(e.target.selectionStart)
          setRanged(e.target.selectionStart !== e.target.selectionEnd)
          setActive(0)
          // 글을 쳤을 때만 연다(자리가 없으면 목록이 서지 않는다 — `shown`)
          setListOpen(true)
        }}
        onSelect={(e) => sync(e.currentTarget)}
        onFocus={(e) => sync(e.currentTarget)}
        onBlur={() => setListOpen(false)}
        onKeyDown={onKeyDown}
        placeholder={'prop("수량") * prop("단가")'}
        aria-label="수식"
        aria-invalid={check.kind === 'error' || undefined}
        aria-autocomplete="list"
        aria-controls={shown ? listId : undefined}
        aria-activedescendant={shown ? `${listId}-${current}` : undefined}
        data-testid="db-formula-expression"
        rows={3}
        spellCheck={false}
        autoComplete="off"
        autoFocus={autoFocus}
        className={`${FIELD} resize-y font-mono text-xs`}
      />

      {shown && (
        // 흐름 안의 목록(겹쳐 띄우지 않는다 — 머리 메뉴의 상자가 자른다) · 눌러도 입력칸의 포커스를 잃지 않는다
        <ul
          id={listId}
          role="listbox"
          aria-label="수식 자동완성"
          data-testid="db-formula-complete"
          onMouseDown={(e) => e.preventDefault()}
          className="flex max-h-44 flex-col overflow-y-auto rounded border border-neutral-200 py-0.5 text-xs dark:border-neutral-700"
        >
          {items.map((item, i) => (
            <li
              key={`${item.kind}:${item.name}:${i}`}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === current}
              data-testid="db-formula-complete-item"
              data-kind={item.kind}
              data-name={item.name}
              onMouseEnter={() => setActive(i)}
              onClick={() => apply(item)}
              className={`flex cursor-pointer items-baseline gap-2 px-2 py-0.5 ${i === current ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
            >
              <span className="shrink-0 font-mono text-neutral-900 dark:text-neutral-100">{item.name}</span>
              <span className="min-w-0 truncate text-neutral-500">{detailText(item)}</span>
            </li>
          ))}
        </ul>
      )}
      {hint !== undefined && (
        <p data-testid="db-formula-hint" data-fn={hint.name} className="text-[11px] text-neutral-500">
          {hint.description}
        </p>
      )}

      {check.kind === 'empty' && <p className="text-xs text-neutral-500">속성은 prop(&quot;이름&quot;)으로 읽습니다. 같은 행의 값으로 계산합니다.</p>}
      {check.kind === 'error' && (
        <>
          <p role="status" data-testid="db-formula-check" className="text-xs text-red-600">
            {check.error.message} ({check.error.start + 1}번째 글자)
          </p>
          {/* 틀린 자리를 식 아래에 다시 보인다. 끝에서 틀렸으면(빈 자리) 빈칸 표시를 밑줄 친다. */}
          <pre
            data-testid="db-formula-mark"
            className="whitespace-pre-wrap break-all rounded bg-neutral-50 px-1.5 py-1 font-mono text-[11px] text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300"
          >
            {value.slice(0, check.error.start)}
            <mark className="bg-transparent text-red-600 underline decoration-red-500 decoration-wavy">
              {value.slice(check.error.start, check.error.end) || '␣'}
            </mark>
            {value.slice(check.error.end)}
          </pre>
        </>
      )}
      {check.kind === 'ok' && (
        <p role="status" data-testid="db-formula-check" className="text-xs text-neutral-500">
          결과: {RESULT_LABEL[check.resultType]}
          {check.preview !== undefined && <span data-testid="db-formula-preview"> · 첫 행: {previewText(check.preview, look)}</span>}
        </p>
      )}

      <details data-testid="db-formula-insert" className="text-xs">
        <summary className="cursor-pointer select-none text-neutral-500">속성 · 함수 넣기</summary>
        <div className="mt-1 flex max-h-48 flex-col gap-1.5 overflow-y-auto">
          {properties.length > 0 && (
            <div className="flex flex-col gap-0.5">
              <p className="text-neutral-400">속성</p>
              <div className="flex flex-wrap gap-1">
                {properties.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    data-testid="db-formula-insert-prop"
                    data-name={p.name}
                    onClick={() => insert(`prop(${quoted(p.name)})`)}
                    className={CHIP}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {CATEGORIES.map((category) => (
            <div key={category} className="flex flex-col gap-0.5">
              <p className="text-neutral-400">{category}</p>
              <div className="flex flex-wrap gap-1">
                {FUNCTIONS.filter((f) => f.category === category).map((f) => (
                  <button
                    key={f.name}
                    type="button"
                    data-testid="db-formula-insert-fn"
                    data-fn={f.name}
                    title={f.description}
                    onClick={() => insert(`${f.name}(`)}
                    className={CHIP}
                  >
                    {f.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      </details>
    </div>
  )
}

/**
 * 머리 메뉴의 "식 고치기" — 지금 식(사람이 읽는 모양)으로 연다. 화면의 검사가 틀렸다면 저장을 막고, 서버가 거부하면(다른 수식을 거친
 * 고리 · 깊이) 그 이유를 그 자리에 보인다. 저장하면 부르는 쪽이 다시 읽는다(계산 계획이 새로 서야 한다).
 */
export function FormulaEditForm({
  plan,
  selfId,
  initial,
  previewCells,
  onSave,
  onDone,
  look,
}: {
  look?: DerivedLook
  plan: FormulaPlan
  selfId: string
  initial: string
  previewCells: Readonly<Record<string, unknown>> | null
  /** 실패하면 사람이 읽을 이유를, 성공하면 `null`. */
  onSave: (expression: string) => Promise<string | null>
  onDone: () => void
}) {
  const [draft, setDraft] = useState(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const check = useMemo(() => checkFormulaDraft(plan, draft, { selfId, previewCells }), [plan, draft, selfId, previewCells])

  return (
    <form
      data-testid="db-formula-edit"
      onSubmit={async (e) => {
        e.preventDefault()
        // Ctrl/Cmd+Enter 가 `requestSubmit()` 으로 들어온다 — 저장 단추가 막히는 조건과 같아야 한다(`disabled` 는 이 길을 막지 못한다)
        if (busy || check.kind !== 'ok' || draft === initial) return
        setBusy(true)
        setError(null)
        const failure = await onSave(draft)
        setBusy(false)
        if (failure === null) onDone()
        else setError(failure)
      }}
      className="flex flex-col gap-1 p-1"
    >
      <FormulaEditor
        plan={plan}
        value={draft}
        onChange={(next) => {
          setDraft(next)
          setError(null)
        }}
        check={check}
        selfId={selfId}
        look={look}
        autoFocus
      />
      <div className="flex justify-end gap-1">
        <button type="button" onClick={onDone} className="rounded px-2 py-0.5 text-sm text-neutral-500">
          취소
        </button>
        <button
          type="submit"
          data-testid="db-formula-save"
          disabled={busy || check.kind !== 'ok' || draft === initial}
          className="rounded-md border border-neutral-300 px-2 py-0.5 text-sm disabled:opacity-40 dark:border-neutral-700"
        >
          {busy ? '저장하는 중…' : '저장'}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
    </form>
  )
}
