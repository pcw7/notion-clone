'use client'

/**
 * 페이지 안 찾기 · 바꾸기 막대 — 플랫폼 잔여 10b · FR-1 (F-07-05)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강] 페이지 안 찾기 ④ ⑤ · [보강 FR-1]
 *
 * 찾는 것은 편집기의 플러그인(`find-in-page.ts`)이고, 여닫기 · 옮기기는 본문 편집기가 한다. 바꾸기의 거래는 `replace-in-page.ts` 가 짓고
 * 여기서 보낸다(늦게 받는 조각). 찾는 입력의 키: `Enter` 다음 · `Shift+Enter` 이전. 바꿀 말 입력의 `Enter` 는 지금 것을 바꾸고 다음으로.
 * 둘 다 `Esc` 닫기(IME 조합 중의 Enter 는 후보 확정이라 가로채지 않는다). 0건이면 `0/0` 과 붉은 테두리.
 *
 * 단추는 `disabled` 로 끄지 않고 `aria-disabled` — 매칭이 0개가 되는 순간 포커스가 body 로 떨어지지 않게.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { EditorView } from '@tiptap/pm/view'

import { MAX_FIND_QUERY, findStateOf, setFindQuery } from '@/lib/editor/find-in-page'
import { MAX_REPLACE_ALL, applyReplaceAll, asOneUndoStep, planReplaceAll, replaceCurrent } from '@/lib/editor/replace-in-page'

const BUTTON =
  'shrink-0 rounded px-1.5 py-0.5 text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800 aria-disabled:cursor-default aria-disabled:opacity-40 dark:hover:bg-neutral-800 dark:hover:text-neutral-200'
const INPUT = 'min-w-0 rounded border bg-transparent px-1.5 py-0.5 outline-none'
const INPUT_PLAIN = 'border-neutral-200 focus:border-neutral-400 dark:border-neutral-700'

export function FindBar({
  inputRef,
  viewRef,
  query,
  counter,
  empty,
  canReplace,
  suggesting,
  onQuery,
  onStep,
  onReveal,
  onClose,
}: {
  inputRef: RefObject<HTMLInputElement | null>
  viewRef: RefObject<EditorView | null>
  query: string
  /** `n/N` · `0/0` · 빈 말(검색어 없음). */
  counter: string
  /** 검색어가 있는데 0건. */
  empty: boolean
  /** 본문을 고칠 수 있는가 — 아니면 바꾸기가 없다. */
  canReplace: boolean
  /** 제안 모드 — 바꾸기 줄이 꺼지고 까닭을 말한다. */
  suggesting: boolean
  onQuery: (query: string) => void
  onStep: (step: 1 | -1) => void
  /** 지금 매칭을 화면에 보인다. */
  onReveal: () => void
  onClose: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  /** 대소문자 구분 — 저장하지 않는다. 막대를 닫으면 꺼진다(닫기가 플러그인의 것도 끈다). */
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [replacement, setReplacement] = useState('')
  /** 바꾼 뒤의 말 — 그때의 검색어 · 대소문자일 때만 보인다. */
  const [said, setSaid] = useState<{ readonly text: string; readonly query: string; readonly caseSensitive: boolean } | null>(null)
  /** 마지막 포커스가 바꾸기의 것(접기 단추 · 둘째 줄)이었는가. */
  const inReplace = useRef(false)

  // 누가 권한 · 잠금을 바꿔 바꾸기가 사라지면, 거기 있던 포커스는 찾는 입력으로(body 로 떨어지지 않게)
  useEffect(() => {
    if (canReplace || !inReplace.current) return
    inReplace.current = false
    if (document.activeElement === null || document.activeElement === document.body) inputRef.current?.focus()
  }, [canReplace, inputRef])

  const open = expanded && canReplace
  const off = suggesting || query === '' || empty
  const status = suggesting
    ? '제안 모드에서는 바꿀 수 없습니다'
    : said !== null && said.query === query && said.caseSensitive === caseSensitive
      ? said.text
      : ''
  const say = (text: string) => setSaid(text === '' ? null : { text, query, caseSensitive })

  /** 대소문자 구분을 켜고 끈다 — 지금 매칭 자리부터 다시 찾는다. */
  const toggleCase = () => {
    setCaseSensitive(!caseSensitive)
    const view = viewRef.current
    if (!view) return
    const found = findStateOf(view.state)
    const near = found.matches[found.current]?.from ?? view.state.selection.from
    view.dispatch(setFindQuery(view.state.tr, query, near, !caseSensitive))
    onReveal()
  }

  const replaceOne = () => {
    const view = viewRef.current
    if (off || !view || !view.editable) return
    const result = replaceCurrent(view.state, replacement)
    if (result.kind === 'none') return
    if (result.kind === 'replaced') asOneUndoStep(view.state, () => view.dispatch(result.tr))
    else view.dispatch(result.tr)
    say(result.kind === 'suggestion' ? '제안이 걸린 글자는 바꿀 수 없습니다' : '')
    onReveal()
  }

  const replaceEvery = () => {
    const view = viewRef.current
    if (off || !view || !view.editable) return
    const plan = planReplaceAll(view.state, replacement)
    if (plan.kind === 'none') return
    if (plan.kind === 'too_many') return say(`매칭이 ${MAX_REPLACE_ALL.toLocaleString('ko-KR')}개를 넘어 바꾸지 않았습니다`)
    if (plan.kind === 'too_large') return say('한 번에 바꿀 양이 너무 커서 바꾸지 않았습니다')
    let count = 0
    asOneUndoStep(view.state, () => {
      count = applyReplaceAll(view, plan)
    })
    say(`${count.toLocaleString('ko-KR')}개를 바꿨습니다${plan.skipped > 0 ? ` · 제안이 걸린 ${plan.skipped.toLocaleString('ko-KR')}개는 그대로입니다` : ''}`)
  }

  const keys = (onEnter: (shift: boolean) => void) => (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter') {
      event.preventDefault()
      onEnter(event.shiftKey)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
  }

  return (
    // 높이 0 의 sticky 줄 — 본문을 밀지 않고 굴려도 위에 남는다. 옆 보기 피크가 오른쪽을 덮으면 그 왼쪽에 선다(`editor.css` · IB-4)
    <div data-beside-peek className="sticky top-2 z-30 h-0">
      <div
        role="search"
        aria-label="페이지 안 찾기"
        data-testid="find-bar"
        className="absolute right-0 top-0 flex max-w-full flex-col gap-1 popover-surface px-2 py-1 text-sm"
        onFocus={(event) => {
          inReplace.current = (event.target as HTMLElement).closest('[data-replace]') !== null
        }}
        onKeyDown={(event) => {
          // 입력 밖(단추)의 Esc 도 닫는다 — 입력은 자기가 먼저 받는다
          if (event.key !== 'Escape' || event.defaultPrevented) return
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }}
      >
        <div className="flex min-w-0 items-center gap-1">
          {canReplace && (
            <button
              type="button"
              data-replace
              aria-label="바꾸기"
              aria-expanded={open}
              data-testid="find-replace-toggle"
              onClick={() => setExpanded((value) => !value)}
              className={BUTTON}
            >
              {open ? '▾' : '▸'}
            </button>
          )}
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            onKeyDown={keys((shift) => onStep(shift ? -1 : 1))}
            placeholder="페이지에서 찾기"
            aria-label="페이지에서 찾기"
            aria-invalid={empty || undefined}
            data-testid="find-input"
            autoComplete="off"
            className={`w-48 ${INPUT} ${empty ? 'border-red-400 dark:border-red-500' : INPUT_PLAIN}`}
          />
          <button
            type="button"
            aria-label="대소문자 구분"
            title="대소문자 구분"
            aria-pressed={caseSensitive}
            data-testid="find-case"
            onClick={toggleCase}
            className={`${BUTTON} aria-pressed:bg-neutral-200 aria-pressed:text-neutral-900 dark:aria-pressed:bg-neutral-700 dark:aria-pressed:text-neutral-100`}
          >
            Aa
          </button>
          <span data-testid="find-count" aria-live="polite" className="min-w-[3.5rem] shrink-0 text-center text-xs tabular-nums text-neutral-500">
            {counter}
          </span>
          <button type="button" aria-label="이전" data-testid="find-prev" disabled={counter === '' || empty} onClick={() => onStep(-1)} className={BUTTON}>
            ↑
          </button>
          <button type="button" aria-label="다음" data-testid="find-next" disabled={counter === '' || empty} onClick={() => onStep(1)} className={BUTTON}>
            ↓
          </button>
          <button type="button" aria-label="찾기 닫기" data-testid="find-close" onClick={onClose} className={BUTTON}>
            ×
          </button>
        </div>
        {open && (
          // `w-0 min-w-full` — 긴 말이 막대를 넓히지 않고 첫 줄의 너비 안에서 접힌다
          <div data-replace data-testid="replace-row" className="flex w-0 min-w-full flex-col gap-0.5">
            <div className="flex items-center gap-1">
              <input
                type="text"
                value={replacement}
                maxLength={MAX_FIND_QUERY}
                readOnly={suggesting}
                aria-disabled={suggesting || undefined}
                onChange={(event) => {
                  setReplacement(event.target.value)
                  setSaid(null)
                }}
                onKeyDown={(event) => keys(replaceOne)(event)}
                placeholder="바꿀 말"
                aria-label="바꿀 말"
                data-testid="replace-input"
                autoComplete="off"
                className={`flex-1 ${INPUT} ${INPUT_PLAIN} aria-disabled:opacity-40`}
              />
              <button type="button" aria-disabled={off || undefined} data-testid="replace-one" onClick={replaceOne} className={`${BUTTON} whitespace-nowrap`}>
                바꾸기
              </button>
              <button type="button" aria-disabled={off || undefined} data-testid="replace-all" onClick={replaceEvery} className={`${BUTTON} whitespace-nowrap`}>
                모두 바꾸기
              </button>
            </div>
            <p data-testid="replace-status" aria-live="polite" className="text-xs text-neutral-500 empty:hidden">
              {status}
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
