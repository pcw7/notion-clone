'use client'

/**
 * 댓글의 파일 — CA-1 (F-05-08): 입력칸에 붙이는 조각(`useCommentFiles` · `CommentFilePicker`)과 댓글 아래의 보이기(`CommentFileList`)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 CA-1]
 *
 * 고르면 곧바로 올린다(`uploadFileOf` — kind `file`). 임시 보관에는 파일을 담지 않는다 — 올리기만 하고 남기지 않은 파일은 7일 뒤 청소된다.
 * ⚠ 늦게 받는 코멘트 패널 · 창만 부른다(첫 JS 에 들이지 않는다).
 */

import { useCallback, useEffect, useRef, useState, type ComponentType } from 'react'

import { formatFileSize } from '@/lib/block/file-block'
import { MAX_COMMENT_FILES, type CommentFile } from '@/lib/comment/comment-files'
import { fileContentHref, fileDisplayName } from '@/lib/database/file-chip'
import { isAllowedMime } from '@/lib/file/limits'
import { uploadFileOf } from '@/lib/file/upload-client'
import type { ViewerImage } from '@/app/image-viewer'

/** 입력칸의 파일 하나. */
type DraftCommentFile = {
  readonly key: string
  readonly name: string
  readonly mime: string
  readonly size: number
} & (
  | { readonly state: 'uploading'; readonly progress: number; readonly file: File }
  | { readonly state: 'ready'; readonly id: string }
  /** `retry` — 같은 파일을 다시 보내면 될 수 있으면 그 파일(크기 · 형식 거절은 없다). */
  | { readonly state: 'failed'; readonly message: string; readonly retry: File | null }
)

export type CommentFilesHandle = {
  readonly items: readonly DraftCommentFile[]
  /** 셋을 넘어 붙이지 않은 수(방금 고른 것에서). */
  readonly dropped: number
  /** 올라간 파일의 id — 차례대로. */
  readonly ids: string[]
  /** 올라가는 중이거나 실패한 조각이 있다 — 남기지 못한다(말없이 빠지지 않게). */
  readonly pending: boolean
  add: (files: readonly File[]) => void
  remove: (key: string) => void
  retry: (key: string) => void
  /** 비우거나(보낸 뒤) 이미 붙어 있는 것으로 채운다(고치기). */
  reset: (existing?: readonly CommentFile[]) => void
}

export function useCommentFiles(workspaceId: string): CommentFilesHandle {
  const [items, setItems] = useState<readonly DraftCommentFile[]>([])
  const [dropped, setDropped] = useState(0)
  /** 올리기의 끝 · 잇단 붙여넣기가 늘 최신 목록을 보게 한다. */
  const held = useRef<readonly DraftCommentFile[]>([])
  const aborts = useRef(new Map<string, AbortController>())
  const commit = useCallback((next: readonly DraftCommentFile[]) => {
    held.current = next
    setItems(next)
  }, [])

  const upload = useCallback(
    (key: string, file: File) => {
      const abort = new AbortController()
      aborts.current.set(key, abort)
      /** 그 조각이 아직 있으면 바꾼다. */
      const patch = (next: (item: DraftCommentFile) => DraftCommentFile): void => {
        if (!abort.signal.aborted) commit(held.current.map((item) => (item.key === key ? next(item) : item)))
      }
      void uploadFileOf(
        workspaceId,
        file,
        {
          signal: abort.signal,
          onProgress: (progress) => patch((item) => (item.state === 'uploading' ? { ...item, progress } : item)),
        },
        'file',
      ).then((outcome) =>
        patch(({ name, mime, size }) =>
          outcome.ok
            ? { key, name, mime, size, state: 'ready', id: outcome.fileId }
            : { key, name, mime, size, state: 'failed', message: outcome.message, retry: outcome.retryable ? file : null },
        ),
      )
    },
    [workspaceId, commit],
  )

  const add = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) return
      const accepted = files.slice(0, Math.max(0, MAX_COMMENT_FILES - held.current.length)).map((file) => ({
        key: crypto.randomUUID(),
        name: fileDisplayName(file.name),
        mime: file.type,
        size: file.size,
        state: 'uploading' as const,
        progress: 0,
        file,
      }))
      setDropped(files.length - accepted.length)
      commit([...held.current, ...accepted])
      for (const item of accepted) upload(item.key, item.file)
    },
    [commit, upload],
  )

  const remove = useCallback(
    (key: string) => {
      aborts.current.get(key)?.abort()
      setDropped(0)
      commit(held.current.filter((item) => item.key !== key))
    },
    [commit],
  )

  const retry = useCallback(
    (key: string) => {
      const item = held.current.find((i) => i.key === key)
      if (item?.state !== 'failed' || item.retry === null) return
      const { name, mime, size, retry: file } = item
      commit(held.current.map((i) => (i.key === key ? { key, name, mime, size, state: 'uploading', progress: 0, file } : i)))
      upload(key, file)
    },
    [commit, upload],
  )

  const reset = useCallback(
    (existing: readonly CommentFile[] = []) => {
      for (const abort of aborts.current.values()) abort.abort()
      aborts.current.clear()
      setDropped(0)
      commit(existing.map((f) => ({ key: f.id, name: f.name, mime: f.mime, size: f.size, state: 'ready', id: f.id })))
    },
    [commit],
  )

  useEffect(() => {
    const running = aborts.current
    return () => {
      for (const abort of running.values()) abort.abort()
    }
  }, [])

  return {
    items,
    dropped,
    ids: items.flatMap((item) => (item.state === 'ready' ? [item.id] : [])),
    pending: items.some((item) => item.state !== 'ready'),
    add,
    remove,
    retry,
    reset,
  }
}

const CHIP_BUTTON = 'rounded px-1.5 text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-700'

/** 입력칸 아래 — 붙인 조각들 · "파일 붙이기" 단추 · 셋이 찼다는 까닭. */
export function CommentFilePicker({ workspaceId, files }: { workspaceId: string; files: CommentFilesHandle }) {
  const input = useRef<HTMLInputElement>(null)
  const full = files.items.length >= MAX_COMMENT_FILES
  return (
    <div className="flex flex-col gap-1">
      {files.items.length > 0 && (
        <ul aria-label="붙일 파일" className="flex flex-wrap items-start gap-1">
          {files.items.map((item) => (
            <li
              key={item.key}
              data-testid="comment-file-draft"
              data-state={item.state}
              className={`flex max-w-full flex-wrap items-center gap-1 rounded border px-1.5 py-1 text-xs ${
                item.state === 'failed'
                  ? 'border-red-300 text-red-700 dark:border-red-800 dark:text-red-300'
                  : 'border-neutral-300 dark:border-neutral-700'
              }`}
            >
              {item.state === 'ready' && isAllowedMime(item.mime) ? (
                <Thumb src={fileContentHref(workspaceId, item.id)} name={item.name} />
              ) : (
                <>
                  <span className="min-w-0 max-w-[10rem] truncate" title={item.name}>
                    {item.name}
                  </span>
                  <span className="shrink-0 text-neutral-500">{formatFileSize(item.size)}</span>
                </>
              )}
              {item.state === 'uploading' && <span className="shrink-0 text-neutral-500">올리는 중 {Math.round(item.progress * 100)}%</span>}
              {item.state === 'failed' && item.retry !== null && (
                <button type="button" aria-label={`${item.name} 다시 올리기`} onClick={() => files.retry(item.key)} className={CHIP_BUTTON}>
                  다시
                </button>
              )}
              <button type="button" aria-label={`${item.name} 빼기`} onClick={() => files.remove(item.key)} className={CHIP_BUTTON}>
                ×
              </button>
              {item.state === 'failed' && (
                <span role="alert" className="w-full break-words">
                  {item.message}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          type="file"
          multiple
          tabIndex={-1}
          aria-label="붙일 파일 고르기"
          data-testid="comment-file-input"
          className="hidden"
          onChange={(e) => {
            const picked = [...(e.target.files ?? [])]
            e.target.value = ''
            files.add(picked)
          }}
        />
        <button
          type="button"
          data-testid="comment-file-add"
          disabled={full}
          onClick={() => input.current?.click()}
          className="flex items-center gap-1 rounded px-1 py-0.5 text-xs text-neutral-500 hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <path d="M12.5 7.5 8 12a3 3 0 0 1-4.2-4.2l5-5a2 2 0 0 1 2.8 2.8l-5 5a1 1 0 0 1-1.4-1.4L9.5 5" />
          </svg>
          파일 붙이기
        </button>
        <p role="status" data-testid="comment-file-limit" className="text-xs text-neutral-500">
          {files.dropped > 0 ? `세 개까지 붙일 수 있습니다. ${files.dropped}개는 붙이지 않았습니다.` : full ? '세 개까지 붙일 수 있습니다.' : ''}
        </p>
      </div>
    </div>
  )
}

/** 조각의 축소 그림 — 불러오지 못하면 이름으로. */
function Thumb({ src, name }: { src: string; name: string }) {
  const [broken, setBroken] = useState(false)
  if (broken) return <span className="min-w-0 max-w-[10rem] truncate">{name}</span>
  return (
    // eslint-disable-next-line @next/next/no-img-element -- 세션으로 인증되는 우리 파일 경로다
    <img src={src} alt={name} title={name} className="size-10 rounded object-cover" onError={() => setBroken(true)} />
  )
}

type Viewing = {
  readonly Viewer: ComponentType<{ images: readonly ViewerImage[]; start: number; onClose: () => void }>
  readonly images: readonly ViewerImage[]
  readonly start: number
  readonly opener: HTMLElement
}

/** 댓글 글 아래의 붙은 파일 — 그림은 축소 그림(누르면 크게 보기), 그 밖은 이름 · 크기 · 내려받기. */
export function CommentFileList({ workspaceId, files }: { workspaceId: string; files: readonly CommentFile[] }) {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set())
  const [viewing, setViewing] = useState<Viewing | null>(null)
  if (files.length === 0) return null
  const pictures = files.filter((f) => isAllowedMime(f.mime) && !broken.has(f.id))

  const view = (file: CommentFile, opener: HTMLElement): void => {
    const images = pictures.map((f) => {
      const src = fileContentHref(workspaceId, f.id)
      return { src, alt: f.name, caption: '', external: false, download: `${src}?download=1` }
    })
    import('@/app/image-viewer').then(
      (m) => setViewing({ Viewer: m.ImageViewer, images, start: pictures.indexOf(file), opener }),
      () => window.open(fileContentHref(workspaceId, file.id), '_blank', 'noopener,noreferrer'),
    )
  }

  return (
    <ul aria-label="붙은 파일" data-testid="comment-files" className="flex flex-wrap items-start gap-1">
      {files.map((file) => (
        <li key={file.id} data-testid="comment-file" data-file-id={file.id} className="max-w-full">
          {pictures.includes(file) ? (
            <button
              type="button"
              aria-label={`크게 보기: ${file.name}`}
              onClick={(e) => view(file, e.currentTarget)}
              className="block rounded border border-neutral-200 dark:border-neutral-700"
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- 세션으로 인증되는 우리 파일 경로다 */}
              <img
                src={fileContentHref(workspaceId, file.id)}
                alt={file.name}
                className="max-h-32 max-w-full rounded"
                onError={() => setBroken((prev) => new Set(prev).add(file.id))}
              />
            </button>
          ) : (
            <a
              href={`${fileContentHref(workspaceId, file.id)}?download=1`}
              download={file.name}
              aria-label={`내려받기: ${file.name}`}
              className="flex max-w-full items-center gap-1 rounded bg-neutral-100 px-1.5 py-1 text-xs hover:bg-neutral-200 dark:bg-neutral-800 dark:hover:bg-neutral-700"
            >
              <span className="min-w-0 truncate">{file.name}</span>
              <span className="shrink-0 text-neutral-500">{formatFileSize(file.size)}</span>
            </a>
          )}
        </li>
      ))}
      {viewing !== null && (
        <viewing.Viewer
          images={viewing.images}
          start={viewing.start}
          onClose={() => {
            setViewing(null)
            viewing.opener.focus({ preventScroll: true })
          }}
        />
      )}
    </ul>
  )
}
