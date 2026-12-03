'use client'

/**
 * AI 채팅에 붙인 파일의 화면 조각 — 입력창의 초안 칩 · 질문 밑의 파일 칩 · 파일 출처의 구절 (FI-1 · F-10-16 범위 A)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 FI-0] ⑥ ⑨ · [FI-1]
 *
 * 초안 칩은 올리는 중 · 붙음(이름 · 크기 · 잘렸으면 표지) · **읽지 못함(까닭을 글로 — 조용히 빼지 않는다)** 셋이고 × 로 뺀다. 구절 판은 파일 출처
 * 칩 · 답 글 안의 `[n]` 을 누르면 그 구절(주인만 읽는다 · 지운 파일이면 그 말)을 보인다 — 파일에는 페이지 링크가 없다. PDF 면 그 구절의 쪽
 * (`p. 3` — FI-2)을 머리에 단다.
 *
 * 그림(FI-3) — 붙은 칩 · 질문 밑의 칩은 📎 대신 썸네일(주인만 받는 주소 — `chatImageUrl` · 공개 주소가 아니다) · 그림 출처의 판은 구절 대신
 * 그 그림(받지 못하면 "지워졌습니다").
 *
 * 쓸 수 없는 파일(FI-4) — 페이지에서 붙였는데 그 페이지를 이제 볼 수 없으면 이름 · 크기 없이 "볼 수 없게 된 파일" · 보관 기간이 지나 바이트를
 * 비운 그림은 썸네일 없이 이름과 "보관 기간이 지난 그림"(`data-unavailable`).
 */

import { useState } from 'react'

import {
  CHAT_FILE_UNVIEWABLE,
  CHAT_IMAGE_EXPIRED,
  chatFilePageLabel,
  chatImageUrl,
  fileSizeText,
  isChatImageFormat,
  type ChatAttachmentView,
} from '@/lib/ai/chat-shared'

const CHIP = 'inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-xs'
const THUMB = 'h-8 w-8 shrink-0 rounded border border-neutral-200 bg-neutral-100 object-cover dark:border-neutral-700 dark:bg-neutral-800'

/** 칩의 머리 — 그림이면 썸네일(이름은 옆에 있다 — 꾸밈 그림), 아니면 📎 · 쓸 수 없는 그림은 🖼(FI-4 — 받을 바이트가 없다). */
function FileMark({ workspaceId, attachment, testId }: { workspaceId: string; attachment: ChatAttachmentView | null; testId: string }) {
  if (attachment !== null && isChatImageFormat(attachment.format) && attachment.unavailable === undefined) {
    // eslint-disable-next-line @next/next/no-img-element -- 주인만 받는 API 의 바이트다(이미지 최적화 경로를 거치지 않는다 · no-store)
    return <img data-testid={testId} src={chatImageUrl(workspaceId, attachment.id)} alt="" className={THUMB} />
  }
  return (
    <span aria-hidden className="shrink-0">
      {attachment?.unavailable === 'expired' ? '🖼' : '📎'}
    </span>
  )
}

/** 쓸 수 없는 파일의 이름 자리 — 볼 수 없게 됐으면 그 말만(이름이 오지 않는다) · 비운 그림은 이름 + 그 말(FI-4). */
function GoneText({ attachment }: { attachment: ChatAttachmentView }) {
  if (attachment.unavailable === 'unviewable') {
    return (
      <span data-testid="ai-chat-file-unavailable" className="min-w-0 truncate italic text-neutral-500 dark:text-neutral-400">
        {CHAT_FILE_UNVIEWABLE}
      </span>
    )
  }
  return (
    <>
      <span className="min-w-0 max-w-[10rem] truncate">{attachment.name}</span>
      <span data-testid="ai-chat-file-unavailable" className="shrink-0 italic text-neutral-500 dark:text-neutral-400">
        · {CHAT_IMAGE_EXPIRED}
      </span>
    </>
  )
}

/** 입력창의 파일 하나 — 올리는 중 · 붙음 · 읽지 못함(까닭). `key` 는 화면 안의 이름표. */
export type DraftFile =
  | { readonly key: string; readonly name: string; readonly bytes: number; readonly state: 'uploading' }
  | { readonly key: string; readonly name: string; readonly bytes: number; readonly state: 'ready'; readonly attachment: ChatAttachmentView }
  | { readonly key: string; readonly name: string; readonly bytes: number; readonly state: 'failed'; readonly message: string }

/** 입력창 위의 파일 칩들(FI-1) — 이름 · 크기 · 상태 · × · 붙은 그림은 썸네일(FI-3). */
export function DraftFileChips({
  workspaceId,
  drafts,
  disabled,
  onRemove,
}: {
  workspaceId: string
  drafts: readonly DraftFile[]
  disabled: boolean
  onRemove: (d: DraftFile) => void
}) {
  if (drafts.length === 0) return null
  return (
    <ul data-testid="ai-chat-files" aria-label="붙인 파일" className="flex flex-wrap items-start gap-1">
      {drafts.map((d) => (
        <li
          key={d.key}
          data-testid="ai-chat-file"
          data-state={d.state}
          data-attachment-id={d.state === 'ready' ? d.attachment.id : undefined}
          data-unavailable={d.state === 'ready' ? d.attachment.unavailable : undefined}
          className={`${CHIP} min-w-0 ${
            d.state === 'failed'
              ? 'flex-col items-start border-red-300 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950 dark:text-red-200'
              : 'border-neutral-300 bg-white text-neutral-700 dark:border-neutral-600 dark:bg-neutral-900 dark:text-neutral-300'
          }`}
        >
          <span className="flex min-w-0 max-w-full items-center gap-1">
            <FileMark workspaceId={workspaceId} attachment={d.state === 'ready' ? d.attachment : null} testId="ai-chat-file-thumb" />
            {d.state === 'ready' && d.attachment.unavailable !== undefined ? (
              <GoneText attachment={d.attachment} />
            ) : (
              <>
                <span data-testid="ai-chat-file-name" className="min-w-0 max-w-[12rem] truncate" title={d.name}>
                  {d.name}
                </span>
                <span className="shrink-0 text-neutral-400">{fileSizeText(d.bytes)}</span>
              </>
            )}
            {d.state === 'uploading' && <span className="shrink-0 text-neutral-500">올리는 중…</span>}
            {d.state === 'ready' && d.attachment.truncated && (
              <span data-testid="ai-chat-file-truncated" className="shrink-0 text-amber-700 dark:text-amber-400" title="파일이 길어 앞부분만 읽었습니다">
                앞부분만
              </span>
            )}
            <button
              type="button"
              data-testid="ai-chat-file-remove"
              aria-label={`${d.name || CHAT_FILE_UNVIEWABLE} 빼기`}
              disabled={disabled || d.state === 'uploading'}
              className="shrink-0 px-0.5 text-neutral-400 hover:text-neutral-700 disabled:opacity-40 dark:hover:text-neutral-200"
              onClick={() => onRemove(d)}
            >
              ×
            </button>
          </span>
          {d.state === 'failed' && (
            <span data-testid="ai-chat-file-error" role="alert" className="whitespace-normal break-words">
              {d.message}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}

/** 질문 밑의 파일 칩(FI-1) — 그 질문과 함께 붙인 것(이름 · 크기 · 그림은 썸네일 — FI-3). */
export function MessageFileChips({ workspaceId, files }: { workspaceId: string; files: readonly ChatAttachmentView[] }) {
  if (files.length === 0) return null
  return (
    <div className="flex max-w-full flex-wrap justify-end gap-1">
      {files.map((f) => (
        <span
          key={f.id}
          data-testid="ai-chat-message-file"
          data-attachment-id={f.id}
          data-format={f.format}
          data-unavailable={f.unavailable}
          title={f.unavailable === 'unviewable' ? CHAT_FILE_UNVIEWABLE : f.name}
          className={`${CHIP} border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400`}
        >
          <FileMark workspaceId={workspaceId} attachment={f} testId="ai-chat-message-file-thumb" />
          {f.unavailable !== undefined ? (
            <GoneText attachment={f} />
          ) : (
            <>
              <span className="min-w-0 max-w-[12rem] truncate">{f.name}</span>
              <span className="shrink-0 text-neutral-400">{fileSizeText(f.bytes)}</span>
            </>
          )}
        </span>
      ))}
    </div>
  )
}

/** 펼친 파일 구절 — 읽는 중 · 받음 · 지운 파일 · 실패. */
export type FilePassageView = {
  /** `메시지 id:번호`. */
  readonly key: string
  readonly n: number
  readonly title: string
  /** PDF 의 쪽(FI-2) — 그 구절이 시작하는 쪽 · 다른 형식은 없다. */
  readonly page?: number
  readonly state: 'loading' | 'ready' | 'gone' | 'failed'
  readonly excerpt?: string
  readonly more?: boolean
  /** 그림의 출처(FI-3) — 구절 대신 보일 그림의 주소(주인만 받는다). */
  readonly image?: string
}

/** 파일 출처의 구절 판(FI-1) — 출처 칩 · `[n]` 을 누르면 열린다. 그림의 출처(FI-3)면 그 그림. */
export function FilePassage({ view, onClose }: { view: FilePassageView; onClose: () => void }) {
  // 그림을 받지 못했다(그사이 지웠다 — 주소가 404)
  const [broken, setBroken] = useState<string | null>(null)
  const gone = view.state === 'gone' || (view.image !== undefined && broken === view.image)
  return (
    <div
      data-testid="ai-chat-file-passage"
      data-n={view.n}
      data-state={gone ? 'gone' : view.state}
      data-image={view.image === undefined ? undefined : 'true'}
      role="region"
      aria-label={`[${view.n}] ${view.title}${view.page === undefined ? '' : ` ${chatFilePageLabel(view.page)}`} 의 ${view.image === undefined ? '구절' : '그림'}`}
      className="flex max-w-full flex-col gap-1 self-start rounded-md border border-neutral-200 bg-neutral-50 p-2 text-xs text-neutral-700 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300"
    >
      <div className="flex min-w-0 items-center gap-1">
        <span className="min-w-0 flex-1 truncate font-medium">
          [{view.n}] {view.image === undefined ? '📎' : '🖼'} {view.title}
        </span>
        {view.page !== undefined && (
          <span data-testid="ai-chat-file-passage-page" className="shrink-0 text-neutral-500 dark:text-neutral-400">
            {chatFilePageLabel(view.page)}
          </span>
        )}
        <button type="button" data-testid="ai-chat-file-passage-close" aria-label="구절 닫기" className="shrink-0 px-1 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200" onClick={onClose}>
          ×
        </button>
      </div>
      {view.state === 'loading' && <span className="text-neutral-500">읽는 중…</span>}
      {gone && <span className="text-neutral-500">이 파일은 지워졌습니다.</span>}
      {view.state === 'failed' && <span className="text-red-600 dark:text-red-400">구절을 읽지 못했습니다.</span>}
      {view.state === 'ready' && view.image !== undefined && !gone && (
        // eslint-disable-next-line @next/next/no-img-element -- 주인만 받는 API 의 바이트다(이미지 최적화 경로를 거치지 않는다 · no-store)
        <img
          data-testid="ai-chat-file-passage-image"
          src={view.image}
          alt={view.title}
          className="max-h-60 max-w-full self-start rounded object-contain"
          onError={() => setBroken(view.image ?? null)}
        />
      )}
      {view.state === 'ready' && view.image === undefined && (
        <p data-testid="ai-chat-file-passage-text" className="max-h-60 overflow-y-auto whitespace-pre-wrap break-words">
          {view.excerpt}
          {view.more ? '\n…' : ''}
        </p>
      )}
    </div>
  )
}
