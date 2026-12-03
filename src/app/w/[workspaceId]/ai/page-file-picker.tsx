'use client'

/**
 * "페이지의 파일" 고르개 — 페이지를 제목으로 찾아 그 페이지에 있는 파일 하나를 고른다 (FI-4 · F-10-16 범위 A)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-4] ①
 *
 * 첫 단계는 QA-4 의 페이지 고르개 그대로(`PagePicker` — `@` 자동완성과 같은 끝점 · 권한으로 거른 페이지) · 둘째 단계는 그 페이지의 파일(본문의
 * 파일 · 그림 · PDF 블록과 파일 속성 칸 — `GET …/ai/chat/page-files`). 고르면 부르는 쪽이 붙인다(서버가 그때 다시 본다 — 볼 수 있는가 · 그
 * 페이지에 있는가).
 */

import { useEffect, useState } from 'react'

import { fetchPageFiles } from '@/lib/ai/chat-client'
import { fileSizeText, type ChatPageFileView } from '@/lib/ai/chat-shared'

import { PagePicker, type PickedPage } from './page-picker'

export type PickedPageFile = { readonly pageId: string; readonly file: ChatPageFileView }

const NOTE = 'px-2 py-1 text-xs text-neutral-400'

export function PageFilePicker({ workspaceId, onPick, onCancel }: { workspaceId: string; onPick: (picked: PickedPageFile) => void; onCancel: () => void }) {
  const [page, setPage] = useState<PickedPage | null>(null)
  /** 그 페이지의 파일 — 읽는 중(null) · 받음 · 볼 수 없다 · 실패. */
  const [files, setFiles] = useState<readonly ChatPageFileView[] | 'not_found' | 'failed' | null>(null)

  useEffect(() => {
    if (page === null) return
    const stop = new AbortController()
    void fetchPageFiles(workspaceId, page.id, stop.signal).then((got) => {
      if (!stop.signal.aborted) setFiles(got === null ? 'failed' : got === 'not_found' ? 'not_found' : got.files)
    })
    return () => stop.abort()
  }, [workspaceId, page])

  if (page === null) {
    return (
      <PagePicker
        workspaceId={workspaceId}
        testId="ai-chat-page-file-pages"
        onPick={(p) => {
          setFiles(null)
          setPage(p)
        }}
        onCancel={onCancel}
      />
    )
  }
  return (
    <div data-testid="ai-chat-page-file-picker" data-page-id={page.id} className="popover-surface flex w-full max-w-sm flex-col gap-1 p-2">
      <div className="flex min-w-0 items-center gap-1 text-xs">
        <button
          type="button"
          data-testid="ai-chat-page-file-back"
          aria-label="다른 페이지 고르기"
          className="shrink-0 rounded px-1.5 py-0.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
          onClick={() => setPage(null)}
        >
          ←
        </button>
        <span className="min-w-0 truncate font-medium text-neutral-700 dark:text-neutral-300">{page.title.trim() || '제목 없음'}</span>
      </div>
      <ul role="listbox" aria-label="페이지의 파일" className="max-h-56 overflow-auto">
        {files === null && <li className={NOTE}>찾는 중…</li>}
        {files === 'not_found' && <li className={NOTE}>이 페이지를 볼 수 없습니다</li>}
        {files === 'failed' && <li className={NOTE}>파일을 불러오지 못했습니다</li>}
        {Array.isArray(files) && files.length === 0 && <li className={NOTE}>이 페이지에는 파일이 없습니다</li>}
        {Array.isArray(files) &&
          files.map((f) => (
            <li key={f.fileId} role="option" aria-selected={false}>
              <button
                type="button"
                data-testid="ai-chat-page-file-option"
                data-file-id={f.fileId}
                title={f.name}
                className="flex w-full min-w-0 items-center gap-1.5 rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
                onClick={() => onPick({ pageId: page.id, file: f })}
              >
                <span aria-hidden className="shrink-0">
                  {f.image ? '🖼' : '📎'}
                </span>
                <span className="min-w-0 flex-1 truncate">{f.name}</span>
                <span className="shrink-0 text-xs text-neutral-400">
                  {f.where === 'property' ? '속성 · ' : ''}
                  {fileSizeText(f.bytes)}
                </span>
              </button>
            </li>
          ))}
      </ul>
      <button
        type="button"
        data-testid="ai-chat-page-file-cancel"
        className="self-end rounded px-2 py-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        onClick={onCancel}
      >
        취소
      </button>
    </div>
  )
}
