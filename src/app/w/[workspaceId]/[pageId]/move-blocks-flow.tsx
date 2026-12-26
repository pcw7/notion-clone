'use client'

/**
 * 블록을 다른 페이지로 옮기기의 화면 (MV-1 · F-01-08) — 고르는 창(페이지 옮기기의 고르개를 다시 쓴다) · 서버 명령 · 옮긴 뒤의 알림(열기 · 되돌리기).
 *
 * 열 때만 받는다(`body-popups-lazy.tsx`). 편집기는 로컬에 아무것도 하지 않는다 — 서버가 바꾼 두 본문이 동기화로 온다. `Ctrl+Z` 로는 돌아가지 않아
 * 알림에 "되돌리기" 를 둔다(같은 명령을 거꾸로 — 서버가 답에 실어 준 옛 자리로).
 */

import { useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import Link from '@/app/link'

import { MovePicker } from './move-picker'

type Place = { id: string; parentId: string; afterId: string | null }
type Done = { readonly toPageId: string; readonly title: string; readonly places: readonly Place[] }

/** "으로" · "로" — 받침이 없거나 ㄹ 받침이면 "로". 숫자는 읽는 소리로(영 · 삼 · 육은 "으로"). 그 밖의 글자는 "로". */
export function towards(word: string): string {
  if (/[036]$/.test(word)) return '으로'
  const code = word.charCodeAt(word.length - 1) - 0xac00
  if (code < 0 || code > 11171) return '로'
  const final = code % 28
  return final === 0 || final === 8 ? '로' : '으로'
}

export function MoveBlocksFlow({
  workspaceId,
  pageId,
  blockIds,
  confirm,
  focusEditor,
  onClose,
}: {
  workspaceId: string
  pageId: string
  blockIds: readonly string[]
  /** 밀린 편집이 서버에 쌓일 때까지 — 못 쌓으면 던진다. */
  confirm: () => Promise<void>
  /** 옮긴 뒤 창이 사라진다 — 포커스를 편집기로(알림의 링크 · 단추는 Tab 으로 닿는다). */
  focusEditor: () => void
  /** 창 · 알림을 닫는다. `restoreFocus` 면 편집기로 포커스를 돌려준다. */
  onClose: (restoreFocus: boolean) => void
}) {
  const [filter, setFilter] = useState('')
  const [done, setDone] = useState<Done | null>(null)
  const [undo, setUndo] = useState<'idle' | 'busy' | 'undone' | { error: string }>('idle')
  const dialog = useRef<HTMLDivElement>(null)

  /** 요청 하나 — 성공이면 답, 아니면 까닭. */
  async function request(from: string, body: object): Promise<{ ok: true; value: Done } | { ok: false; message: string }> {
    try {
      await confirm()
    } catch {
      return { ok: false, message: '연결이 끊겨 옮기지 못했습니다. 연결이 돌아오면 다시 시도해 주세요.' }
    }
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${from}/move-blocks`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as Partial<Done> & { message?: unknown }
      if (res.ok && typeof data.toPageId === 'string' && Array.isArray(data.places)) {
        return { ok: true, value: { toPageId: data.toPageId, title: data.title ?? '', places: data.places } }
      }
      return { ok: false, message: typeof data.message === 'string' && data.message !== '' ? data.message : '블록을 옮기지 못했습니다.' }
    } catch {
      return { ok: false, message: '연결에 실패해 블록을 옮기지 못했습니다.' }
    }
  }

  const pick = async (target: { id: string }): Promise<string | null> => {
    const result = await request(pageId, { blockIds, toPageId: target.id })
    if (!result.ok) return result.message
    setDone(result.value)
    focusEditor()
    return null
  }

  const revert = async (moved: Done): Promise<void> => {
    setUndo('busy')
    const result = await request(moved.toPageId, { blockIds: moved.places.map((p) => p.id), toPageId: pageId, places: moved.places })
    setUndo(result.ok ? 'undone' : { error: result.message })
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.stopPropagation()
      onClose(true)
      return
    }
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : event.key === 'Tab' ? (event.shiftKey ? -1 : 1) : 0
    if (step === 0) return
    // 검색칸 ↔ 목록 — 화살표 · Tab 은 창 안에서 돈다
    const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('input, button:not([disabled])') ?? [])]
    if (stops.length === 0) return
    event.preventDefault()
    const at = stops.indexOf(document.activeElement as HTMLElement)
    stops[(at + step + stops.length) % stops.length]!.focus()
  }

  if (done === null) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh]"
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onClose(false)
        }}
      >
        <div ref={dialog} role="dialog" aria-modal="true" aria-label="다른 페이지로 옮기기" data-testid="move-blocks-dialog" onKeyDown={onKeyDown}>
          <MovePicker
            bare
            blocks={{ pick }}
            workspaceId={workspaceId}
            pageId={pageId}
            kind="page"
            inMenu={false}
            currentParentId={null}
            currentTeamspaceId={null}
            currentPrivate={false}
            teamspaces={[]}
            filter={filter}
            onFilter={setFilter}
            onDone={() => onClose(true)}
          />
        </div>
      </div>
    )
  }

  const name = done.title === '' ? '제목 없음' : done.title
  return (
    <div
      role="status"
      data-testid="move-blocks-notice"
      className="popover-surface fixed bottom-6 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-3 px-3 py-2 text-sm"
    >
      <span>{undo === 'undone' ? '되돌렸습니다.' : `‘${name}’${towards(name)} 옮겼습니다`}</span>
      {undo !== 'undone' && (
        <>
          <Link href={`/w/${workspaceId}/${done.toPageId}#${done.places[0]?.id ?? ''}`} className="underline" data-testid="move-blocks-open">
            열기
          </Link>
          <button type="button" className="underline disabled:opacity-40" disabled={undo === 'busy'} onClick={() => void revert(done)} data-testid="move-blocks-undo">
            되돌리기
          </button>
        </>
      )}
      {typeof undo === 'object' && (
        <span role="alert" className="text-red-600">
          {undo.error}
        </span>
      )}
      <button type="button" aria-label="알림 닫기" onClick={() => onClose(true)}>
        ×
      </button>
    </div>
  )
}
