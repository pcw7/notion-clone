/**
 * 버튼이 실행하기 전의 확인 창 (CQ-1 · F-08-07) — 누른 뒤에만 받는다
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 CQ-1]
 *
 * 버튼 속성의 칸(`button-press.ts`)과 버튼 블록(`[pageId]/button-block-press.ts`)이 **이 파일 하나**를 쓴다. 버튼 블록의 노드 뷰는 React 가 아니라
 * 여기도 DOM 으로 만든다. `<dialog>` 의 `showModal` 이 맨 위 층 · 뒤의 비활성 · Tab 가두기를 준다. 창의 키 · 누르기는 창 밖으로 보내지 않는다 —
 * 표의 화살표 · 행 미리보기의 Esc 가 함께 먹지 않게.
 *
 * 처음 포커스는 취소 · Esc · 바깥 누르기 · 취소는 아무 일도 없다 · 닫으면 누른 단추로 돌아간다.
 */

/** 서버가 묻는 것(`automation/confirmation.ts` 와 같은 모양). */
export type ConfirmPrompt = { readonly text: string; readonly confirmLabel: string; readonly cancelLabel: string; readonly token: string }

/** 묻는 자리 — 누른 단추와 그 화면의 사정. */
export type ConfirmHost = {
  /** 창의 제목 — 버튼 이름. */
  readonly title: string
  /** 닫으면 포커스가 돌아갈 단추. */
  readonly opener: HTMLElement | null
  /** 누른 자리가 사라지면(화면을 옮겼다) 창을 닫는다 — 취소와 같다. */
  readonly signal: AbortSignal
  /** 물음을 띄우기 직전 · 확인해서 다시 보내기 직전 — "실행 중" 표시를 걷고 세운다. */
  readonly asking: () => void
  readonly running: () => void
}

const BUTTON = 'rounded border px-3 py-1'

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, testId: string, text = ''): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag)
  el.className = className
  el.setAttribute('data-testid', testId)
  el.textContent = text
  return el
}

/** 묻는다 — 확인이면 true. */
function ask(prompt: ConfirmPrompt, host: ConfirmHost): Promise<boolean> {
  return new Promise((resolve) => {
    if (host.signal.aborted) return resolve(false)
    const dialog = element(
      'dialog',
      'm-auto w-[min(24rem,calc(100vw-2rem))] rounded-lg border border-neutral-200 bg-white p-0 text-neutral-900 shadow-xl backdrop:bg-black/30 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100',
      'button-confirm',
    )
    dialog.setAttribute('role', 'alertdialog')
    dialog.setAttribute('aria-labelledby', 'button-confirm-title')
    dialog.setAttribute('aria-describedby', 'button-confirm-text')
    const title = element('h2', 'text-sm font-semibold [overflow-wrap:anywhere]', 'button-confirm-title', host.title)
    title.id = 'button-confirm-title'
    const text = element('p', 'max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-sm [overflow-wrap:anywhere]', 'button-confirm-text', prompt.text)
    text.id = 'button-confirm-text'
    const cancel = element('button', `${BUTTON} border-neutral-300 hover:bg-neutral-100 dark:border-neutral-600 dark:hover:bg-neutral-800`, 'button-confirm-cancel', prompt.cancelLabel)
    const ok = element('button', `${BUTTON} border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900`, 'button-confirm-ok', prompt.confirmLabel)
    cancel.type = 'button'
    ok.type = 'button'
    const actions = element('div', 'flex flex-wrap justify-end gap-2 text-sm', 'button-confirm-actions')
    actions.append(cancel, ok)
    const box = element('div', 'flex flex-col gap-3 p-4', 'button-confirm-box')
    box.append(title, text, actions)
    dialog.append(box)

    let done = false
    const finish = (confirmed: boolean): void => {
      if (done) return
      done = true
      host.signal.removeEventListener('abort', abort)
      dialog.close()
      dialog.remove()
      if (host.opener?.isConnected) host.opener.focus()
      resolve(confirmed)
    }
    const abort = (): void => finish(false)
    host.signal.addEventListener('abort', abort)

    cancel.addEventListener('click', () => finish(false))
    ok.addEventListener('click', () => finish(true))
    dialog.addEventListener('cancel', (e) => {
      e.preventDefault()
      finish(false)
    })
    dialog.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key !== 'Escape') return
      e.preventDefault()
      finish(false)
    })
    // 바깥(가림막) 누르기 — 안에서 누른 채 밖에서 뗀 것은 아니다. 가림막의 누르기는 `target` 이 창 자신이다(안은 상자가 다 덮는다)
    let pressedOutside = false
    dialog.addEventListener('pointerdown', (e) => {
      e.stopPropagation()
      pressedOutside = e.target === dialog
    })
    dialog.addEventListener('mousedown', (e) => e.stopPropagation())
    dialog.addEventListener('click', (e) => {
      e.stopPropagation()
      if (pressedOutside && e.target === dialog) finish(false)
    })

    document.body.append(dialog)
    dialog.showModal()
    cancel.focus()
  })
}

/**
 * 누른 답에 물음이 있으면 묻고, 확인하면 그 token 을 실어 다시 보낸다(그사이 물음이 바뀌었으면 새 물음이 온다). 취소하면 null.
 */
export async function confirmAndSend<R extends { readonly confirm?: ConfirmPrompt }>(
  send: (confirmed?: string) => Promise<R>,
  host: ConfirmHost,
): Promise<R | null> {
  let answer = await send()
  while (answer.confirm !== undefined) {
    host.asking()
    if (!(await ask(answer.confirm, host))) return null
    host.running()
    answer = await send(answer.confirm.token)
  }
  return answer
}
