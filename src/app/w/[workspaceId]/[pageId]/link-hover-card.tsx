/**
 * 링크에 올려놓으면 뜨는 창 — 주소(이 앱의 페이지면 제목) · 복사 · 고치기 · 링크 떼기 (LH-1 · F-01-03 · 정본 [보강 LH-1])
 *
 * 늦게 받는다(`body-popups-lazy.tsx`). 언제 서고 접히는지는 `link-hover-watch.ts` 가, 링크의 범위와 고치는 트랜잭션은
 * `lib/editor/link-range.ts` 가 정한다. 뜰 때 포커스를 빼앗지 않는다 — 단추는 누르는 순간의 기본 동작을 막는다. 고칠 수 없으면 주소와
 * 복사만. 제안 모드에서는 서식 툴바의 링크처럼 편집기가 막고 까닭을 말한다(여기서 따로 가르지 않는다).
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import { copyText } from '@/lib/editor/copy-text'
import { normalizeLinkInput } from '@/lib/editor/format-toolbar'
import { appPageIdOf, editLinkTransaction, findLinkRange, linkInputError, shortenUrl } from '@/lib/editor/link-range'
import { asOneUndoStep } from '@/lib/editor/replace-in-page'
import type { LinkCard } from './link-hover-watch'

const BUTTON = 'flex-none rounded px-1.5 py-1 text-xs hover:bg-neutral-100 dark:hover:bg-neutral-800'
const FIELD =
  'min-w-0 flex-1 rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700'

/** 이 앱의 페이지를 가리키면 그 제목 — 볼 수 있을 때만(멘션 칩과 같은 읽기). 아니면 null. */
function useAppPageTitle(href: string, workspaceId: string): string | null {
  const [found, setFound] = useState<{ href: string; title: string } | null>(null)
  useEffect(() => {
    const id = appPageIdOf(href, window.location.origin, workspaceId)
    if (id === null) return
    const stop = new AbortController()
    void fetch(`/api/workspaces/${workspaceId}/mention-labels?pages=${id}`, { signal: stop.signal })
      .then(async (res) => {
        const title = res.ok ? ((await res.json()) as { pages?: Record<string, string | null> }).pages?.[id] : null
        if (typeof title === 'string') setFound({ href, title: title === '' ? '제목 없음' : title })
      })
      .catch(() => undefined)
    return () => stop.abort()
  }, [href, workspaceId])
  return found?.href === href ? found.title : null
}

export function LinkHoverCard({ card, editable, workspaceId }: { card: LinkCard; editable: boolean; workspaceId: string }) {
  const { view, ref, actions } = card
  const rootRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState<boolean | null>(null)
  const [error, setError] = useState<string | null>(null)
  const title = useAppPageTitle(ref.href, workspaceId)
  const editing = card.editing && editable

  // 화면 밖으로 나가지 않게 — 옆은 안으로 밀고, 아래에 자리가 없으면 링크 위로 올린다
  useLayoutEffect(() => {
    const root = rootRef.current
    if (root === null) return
    root.style.marginLeft = ''
    root.style.top = `${card.at.bottom + 4}px`
    const { left, right, bottom, height } = root.getBoundingClientRect()
    const over = right - (document.documentElement.clientWidth - 8)
    if (left < 8 || over > 0) root.style.marginLeft = `${Math.max(-over, 8 - left)}px`
    if (bottom > window.innerHeight - 8) root.style.top = `${card.at.top - height - 4}px`
  })

  useEffect(() => {
    if (editing) (card.plain ? textRef : urlRef).current?.focus({ preventScroll: true })
  }, [editing, card.plain])

  /** 저장 · 떼기 — 자리는 지금 다시 찾는다. 남이 지웠으면 아무것도 하지 않고 닫는다. */
  const apply = (text: string, href: string | null) => {
    const range = findLinkRange(view.state.doc, ref)
    const tr = range === null || !view.editable ? null : editLinkTransaction(view.state, range, text, href)
    if (tr !== null) asOneUndoStep(view.state, () => view.dispatch(tr))
    actions.close(true)
  }

  const save = () => {
    const raw = urlRef.current?.value ?? ''
    const text = textRef.current?.value ?? ref.text
    // 손대지 않은 주소는 그대로 둔다 — 상대 주소에 `https://` 를 붙이지 않는다
    const url = raw === ref.href ? ({ ok: true, href: raw } as const) : normalizeLinkInput(raw)
    if (!url.ok) return setError(linkInputError(url.reason))
    if (card.plain && text === '') return setError('글을 넣으세요.')
    apply(text, url.href)
  }

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    event.preventDefault()
    save()
  }

  const copy = () => {
    void copyText(ref.href.startsWith('/') ? new URL(ref.href, window.location.origin).href : ref.href).then(setCopied)
  }

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-label="링크"
      data-link-card
      data-testid="link-card"
      onMouseEnter={() => actions.hold(true)}
      onMouseLeave={() => actions.hold(false)}
      onMouseDown={(event) => {
        if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}
      style={{ left: card.at.left }}
      className="absolute z-30 w-max max-w-[min(26rem,calc(100vw-16px))] popover-surface p-1 text-sm"
    >
      {editing ? (
        <div className="flex w-[min(20rem,calc(100vw-32px))] flex-col gap-1.5 p-1.5">
          <label className="flex items-center gap-2">
            <span className="flex-none text-xs text-neutral-500">글</span>
            <input
              ref={textRef}
              type="text"
              defaultValue={card.plain ? ref.text : ''}
              disabled={!card.plain}
              placeholder={card.plain ? undefined : '멘션 · 수식이 섞인 글은 그대로 둔다'}
              onKeyDown={onFieldKey}
              onChange={() => setError(null)}
              className={FIELD}
            />
          </label>
          <label className="flex items-center gap-2">
            <span className="flex-none text-xs text-neutral-500">주소</span>
            <input ref={urlRef} type="text" defaultValue={ref.href} onKeyDown={onFieldKey} onChange={() => setError(null)} className={FIELD} />
          </label>
          {error !== null && (
            <span role="alert" className="text-xs text-red-700 dark:text-red-300">
              {error}
            </span>
          )}
          <span className="text-xs text-neutral-500">Enter 저장 · Esc 취소 · 주소를 비우면 링크를 뗀다</span>
        </div>
      ) : (
        <div className="flex items-center gap-0.5">
          <span data-testid="link-card-address" title={ref.href} className="min-w-0 flex-1 truncate px-1.5 text-xs text-neutral-500">
            {title ?? shortenUrl(ref.href)}
          </span>
          <button type="button" className={BUTTON} onClick={copy}>
            {copied === null ? '복사' : copied ? '복사함' : '복사 실패'}
          </button>
          {editable && (
            <>
              <button type="button" className={BUTTON} onClick={actions.edit}>
                고치기
              </button>
              <button type="button" className={BUTTON} onClick={() => apply(ref.text, null)}>
                링크 떼기
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
