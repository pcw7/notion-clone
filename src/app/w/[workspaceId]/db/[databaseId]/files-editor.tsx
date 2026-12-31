'use client'

/**
 * 파일 칸 편집기 — 파일과 미디어 속성 PT-4 (F-03-04)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 PT-1] ⑧ · ⑨
 *
 * 링크 넣기(EF-1) — 주소 칸 + "넣기"(Enter). 열면 포커스가 주소 칸에 선다(키보드로 편집기 안에 들어올 길). 주소 칸이 비었을 때의 Enter 는
 * 표의 것(저장 · 아래 칸)이고, Tab 은 편집기 안에서 돈다(표로 새지 않는다) · Esc 는 표가 닫는다.
 *
 * 올리기(파일 고르기 · 끌어 놓기)와 빼기(×). 올린 파일은 파일 블록과 같은 길(`uploadFileOf` — kind `file`)로 올라가고, 칸에 든 파일은
 * 장부(`file.ref_count`)에 센다(DB 트리거 · 0139). 고르는 순간마다 저장한다(사람 칸과 같다 — 초안이 없다). 닫는 것은 표다(Esc · 칸 밖).
 *
 * 올리는 동안 다른 곳에서 칸이 바뀔 수 있으므로 **끝난 때의 최신 목록**에 더한다(`latest`).
 */

import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'

import { fileDisplayName, linkFileName } from '@/lib/database/file-chip'
import { fileLinkFromInput } from '@/lib/database/file-link'
import { MAX_FILES_PER_CELL, type FileRef } from '@/lib/database/property-types'
import { uploadFileOf } from '@/lib/file/upload-client'
import { AnchoredLayer } from '../../anchored-layer'

export function FilesEditor({
  workspaceId,
  current,
  align = 'left',
  onChange,
}: {
  workspaceId: string
  /** 칸에 든 파일(순서대로). */
  current: readonly FileRef[]
  align?: 'left' | 'right'
  onChange: (next: readonly FileRef[]) => void
}) {
  const latest = useRef(current)
  // 렌더 중에 ref 를 쓰지 않는다 — 칸이 바뀐 뒤(효과)에 최신 목록을 맞춘다
  useEffect(() => {
    latest.current = current
  }, [current])
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(0)
  const [message, setMessage] = useState<string | null>(null)
  const [over, setOver] = useState(false)
  const linkRef = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState('')
  useEffect(() => {
    linkRef.current?.focus({ preventScroll: true })
  }, [])

  const change = (next: readonly FileRef[]) => {
    latest.current = next
    onChange(next)
  }

  const addLink = () => {
    const url = fileLinkFromInput(draft)
    if (url === null) return setMessage('http 또는 https 주소를 넣어 주세요.')
    if (latest.current.length >= MAX_FILES_PER_CELL) return setMessage(`파일은 ${MAX_FILES_PER_CELL}개까지 넣을 수 있습니다.`)
    if (latest.current.some((f) => 'url' in f && f.url === url)) return setMessage('이미 넣은 링크입니다.')
    setMessage(null)
    setDraft('')
    change([...latest.current, { url, name: linkFileName(url) }])
  }

  // 표의 키 규칙(`handleGridKey`)으로 새지 않게 — 편집기의 사건은 포털을 넘어 React 트리를 따라 표까지 오른다
  const onPopoverKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && event.target instanceof HTMLButtonElement) event.stopPropagation()
    if (event.key !== 'Tab') return
    event.preventDefault()
    event.stopPropagation()
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input[type="text"]')]
    const at = stops.indexOf(event.target as HTMLElement)
    stops[(at + (event.shiftKey ? stops.length - 1 : 1)) % stops.length]?.focus()
  }

  const upload = async (picked: readonly File[]) => {
    setMessage(null)
    for (const file of picked) {
      if (latest.current.length >= MAX_FILES_PER_CELL) {
        setMessage(`파일은 ${MAX_FILES_PER_CELL}개까지 넣을 수 있습니다.`)
        return
      }
      setBusy((n) => n + 1)
      const outcome = await uploadFileOf(workspaceId, file, {}, 'file')
      setBusy((n) => n - 1)
      if (!outcome.ok) {
        setMessage(outcome.message)
        continue
      }
      // 끝난 때의 최신 목록에 더한다 — 올리는 사이 다른 쪽이 칸을 바꿨을 수 있다
      if (latest.current.length >= MAX_FILES_PER_CELL || latest.current.some((f) => 'id' in f && f.id === outcome.fileId)) continue
      change([...latest.current, { id: outcome.fileId, name: fileDisplayName(file.name) }])
    }
  }

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    void upload([...event.dataTransfer.files])
  }

  return (
    <AnchoredLayer align={align === 'right' ? 'end' : 'start'}>
      <div
        data-testid="db-files-editor"
        data-over={over || undefined}
        // 누름이 칸의 포커스를 빼앗지 않게 — 주소 칸만은 포커스 · 캐럿을 받아야 한다
        onMouseDown={(e) => {
          if (e.target !== linkRef.current) e.preventDefault()
        }}
        onKeyDown={onPopoverKeyDown}
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={onDrop}
        className={`w-72 popover-surface p-1 ${over ? 'outline-2 outline-blue-500' : ''}`}
      >
        {current.length > 0 && (
          <ul aria-label="칸에 든 파일" className="mb-1 flex flex-col gap-0.5 px-1 pt-1" data-testid="db-files-current">
            {current.map((file) => (
              <li key={'id' in file ? file.id : file.url} className="flex items-center gap-1 rounded bg-neutral-100 pl-1.5 text-xs dark:bg-neutral-800">
                {'url' in file && <span aria-hidden="true" className="flex-none text-neutral-400">↗</span>}
                <span className="min-w-0 flex-1 truncate" title={'url' in file ? file.url : undefined}>
                  {file.name}
                </span>
                <button
                  type="button"
                  aria-label={`${file.name} 빼기`}
                  data-testid="db-files-remove"
                  onClick={() => {
                    // 원소는 차례대로 다시 그려진 같은 객체가 아닐 수 있다 — 열쇠(id · 주소)로 뺀다
                    change(latest.current.filter((f) => ('id' in file ? !('id' in f) || f.id !== file.id : !('url' in f) || f.url !== file.url)))
                    // 누른 단추가 사라진다 — 포커스가 몸으로 빠지면 편집기가 닫힌다
                    linkRef.current?.focus({ preventScroll: true })
                  }}
                  className="rounded px-1.5 py-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={inputRef}
          type="file"
          multiple
          tabIndex={-1}
          aria-label="파일 고르기"
          data-testid="db-files-input"
          className="hidden"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])]
            e.target.value = ''
            void upload(picked)
          }}
        />
        <button
          type="button"
          data-testid="db-files-add"
          disabled={current.length >= MAX_FILES_PER_CELL}
          onClick={() => inputRef.current?.click()}
          className="w-full rounded px-2 py-1.5 text-left text-sm hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
        >
          파일 올리기
        </button>
        <p className="px-2 pb-1 text-[11px] text-neutral-400">여기에 파일을 끌어 놓을 수도 있습니다.</p>
        <div className="flex items-center gap-1 px-1 pb-1">
          <input
            ref={linkRef}
            type="text"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            aria-label="링크 주소"
            placeholder="링크 넣기 — https://…"
            data-testid="db-files-link-input"
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value)
              setMessage(null)
            }}
            onKeyDown={(e) => {
              // 조합 중의 Enter 는 넘긴다 · 빈 칸의 Enter 는 표의 것(저장 · 아래 칸)
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || draft.trim() === '') return
              e.preventDefault()
              e.stopPropagation()
              addLink()
            }}
            className="min-w-0 flex-1 rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700"
          />
          <button
            type="button"
            data-testid="db-files-link-add"
            onClick={addLink}
            className="flex-none rounded px-2 py-1 text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
          >
            넣기
          </button>
        </div>
        {busy > 0 && (
          <p role="status" data-testid="db-files-busy" className="px-2 pb-1 text-xs text-neutral-500">
            올리는 중…
          </p>
        )}
        {message !== null && (
          <p role="alert" data-testid="db-files-message" className="px-2 pb-1 text-xs text-red-600">
            {message}
          </p>
        )}
      </div>
    </AnchoredLayer>
  )
}
