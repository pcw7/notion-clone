'use client'

/**
 * AI 채팅의 답 한 개(HC-9 — `chat-view.tsx` 에서 나눴다) — 조사의 진행 · 인용 · 출처 · 복사 · 피드백.
 * 상태를 갖지 않는다 — 대화 화면이 들고 있다("페이지로 저장" 판은 `chat-view.tsx` 가 그려 `savePanel` 로 넣는다).
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AI-1] ⑪ · [보강 QA-0] · [QA-3] · [보강 FI-0]
 */
import type { KeyboardEvent, ReactNode } from 'react'

import Link from '@/app/link'
import { sourceChipText } from '@/lib/ai/chat-client'
import {
  CHAT_FILE_UNVIEWABLE,
  CHAT_IMAGE_EXPIRED,
  chatFilePageLabel,
  chatSourceHref,
  citationParts,
  isFileSource,
  isGrounded,
  type ChatFeedback,
  type ChatMessageView,
  type ResearchProgress,
} from '@/lib/ai/chat-shared'
import { researchQueryChips, researchSteps, researchSummary } from '@/lib/ai/research-messages'
import { FilePassage, type FilePassageView } from './file-chips'

// 채팅 화면의 조각들(`chat-view.tsx` · `chat-session-list.tsx`)이 함께 쓰는 모양 · 키 판정
export const BUTTON = 'rounded px-2 py-1 text-sm hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800'
export const NOTE = 'text-xs text-neutral-500'
export const SMALL = 'rounded px-1.5 py-0.5 text-xs text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-700'
export const CHIP = 'max-w-[16rem] truncate rounded border px-1.5 py-0.5 text-xs'
export const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229

const pending = (id: string) => id.startsWith('pending-')

/** 펼칠 파일 출처 — 구절의 자리(FI-1) · 그림(FI-3). */
export type PassageSource = { readonly n: number; readonly attachmentId: string; readonly title: string; readonly at: number; readonly page?: number; readonly image?: true }

/** 조사의 진행 줄들(RS-2) — 답 글이 오기 전. 질의는 작은 칩(원래 질문은 뺀다). */
function ResearchSteps({ progress }: { progress: ResearchProgress }) {
  const chips = researchQueryChips(progress)
  return (
    <ol data-testid="ai-research-steps" className="flex flex-col gap-1 text-neutral-500">
      {researchSteps(progress).map((s) => (
        <li key={s.key} data-testid="ai-research-step" data-stage={s.key} data-active={s.active ? 'true' : 'false'} className="flex flex-wrap items-center gap-1">
          <span>{s.text}</span>
          {s.key === 'search' &&
            chips.map((q) => (
              <span key={q} data-testid="ai-research-query" className="max-w-[12rem] truncate rounded bg-neutral-100 px-1.5 py-0.5 text-xs dark:bg-neutral-800">
                {q}
              </span>
            ))}
        </li>
      ))}
    </ol>
  )
}

export function AnswerMessage({
  workspaceId,
  message: m,
  failureNote,
  copied,
  streaming,
  passage,
  onOpenPassage,
  onClosePassage,
  onCopy,
  onOpenSave,
  onRate,
  savePanel,
}: {
  workspaceId: string
  message: ChatMessageView
  /** 도중에 실패한 답의 말. */
  failureNote: string | undefined
  /** 방금 이 답을 복사했다. */
  copied: boolean
  streaming: boolean
  /** 펼친 파일 구절 — 다른 답의 것이면 그리지 않는다. */
  passage: FilePassageView | null
  onOpenPassage: (messageId: string, source: PassageSource) => void
  onClosePassage: () => void
  onCopy: (message: ChatMessageView) => Promise<void>
  onOpenSave: (messageId: string) => void
  onRate: (message: ChatMessageView, value: ChatFeedback) => Promise<void>
  /** 펼친 "페이지로 저장" 판 — 접혀 있으면 null. */
  savePanel: ReactNode
}) {
  // 근거(QA-0 ④) — 다 받은 답(완료 · 멈춤 · 글이 있다)에 인용이 하나도 없으면 "근거 없음" · 칩은 "찾아본 페이지". 빈 결과(QA-2)는
  // 모델의 답이 아니다 — 알림으로만 보인다
  const empty = m.status === 'no_sources'
  const settledAnswer = m.status !== null && m.status !== 'failed' && !empty && m.content !== ''
  const grounded = isGrounded(m.sources)
  return (
    <li data-testid="ai-chat-message" data-role="assistant" data-message-id={m.id} data-status={m.status ?? 'streaming'} data-grounded={settledAnswer ? String(grounded) : undefined} className="flex flex-col gap-1.5">
      {m.research !== undefined && !(m.content === '' && m.status === null) && researchSummary(m.research) !== null && (
        // 조사가 지나간 길(RS-2) — 접힌 한 줄 · 이 턴이 화면에 있는 동안만(저장하지 않는다)
        <p data-testid="ai-research-summary" className={NOTE}>
          {researchSummary(m.research)}
        </p>
      )}
      <div
        data-testid="ai-chat-answer"
        aria-busy={m.status === null}
        role={empty ? 'status' : undefined}
        className={
          empty
            ? 'self-start rounded-md border border-dashed border-neutral-300 px-3 py-2 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-300'
            : 'whitespace-pre-wrap break-words text-sm leading-relaxed'
        }
      >
        {m.content === '' && m.status === null ? (
          m.research !== undefined ? (
            <ResearchSteps progress={m.research} />
          ) : (
            <span className="text-neutral-400">AI 가 쓰는 중…</span>
          )
        ) : m.status === null || m.sources.length === 0 ? (
          m.content
        ) : (
          // 글 안의 인용(QA-2) — 그 구절의 블록으로 · 지금 볼 수 없는 출처는 글로(링크 없이)
          citationParts(m.content, m.sources).map((p, i) =>
            p.kind === 'cite' && p.source.viewable && isFileSource(p.source) ? (
              // 파일의 인용(FI-1) — 페이지 링크가 없다 · 누르면 그 구절
              <button
                key={i}
                type="button"
                data-testid="ai-chat-cite"
                data-n={p.source.n}
                data-attachment-id={p.source.attachmentId}
                title={p.source.page === undefined ? p.source.title : `${p.source.title} · ${chatFilePageLabel(p.source.page)}`}
                className="rounded px-0.5 font-medium text-blue-700 hover:bg-blue-50 hover:underline dark:text-blue-300 dark:hover:bg-blue-950"
                onClick={() => onOpenPassage(m.id, p.source as PassageSource)}
              >
                {p.text}
              </button>
            ) : p.kind === 'cite' && p.source.viewable && !isFileSource(p.source) ? (
              <Link
                key={i}
                href={chatSourceHref(workspaceId, p.source)}
                data-testid="ai-chat-cite"
                data-n={p.source.n}
                data-source-preview={p.source.n}
                // `title` 이 아니다 — 브라우저의 말풍선이 구절 창(SC-1)을 덮는다
                aria-label={sourceChipText(p.source)}
                className="rounded px-0.5 font-medium text-blue-700 hover:bg-blue-50 hover:underline dark:text-blue-300 dark:hover:bg-blue-950"
              >
                {p.text}
              </Link>
            ) : (
              p.text
            ),
          )
        )}
      </div>
      {(m.sources.length > 0 || (settledAnswer && !grounded)) && (
        <div className="flex flex-wrap items-center gap-1">
          {settledAnswer && !grounded && (
            <span data-testid="ai-chat-ungrounded" title="이 답은 출처를 인용하지 않았습니다 — 페이지에서 직접 확인하세요" className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              근거 없음
            </span>
          )}
          {m.sources.length > 0 && <span className={NOTE}>{grounded || !settledAnswer ? '출처' : '찾아본 페이지'}</span>}
          {m.sources.map((s) =>
            isFileSource(s) ? (
              // 파일의 출처(FI-1) — 칩을 누르면 그 구절(지운 파일이면 링크 없이)
              s.viewable ? (
                <button
                  key={s.n}
                  type="button"
                  data-testid="ai-chat-file-source"
                  data-attachment-id={s.attachmentId}
                  data-cited={s.cited ? 'true' : 'false'}
                  aria-expanded={passage?.key === `${m.id}:${s.n}`}
                  data-page={s.page}
                  data-image={s.image === true ? 'true' : undefined}
                  title={s.page === undefined ? s.title : `${s.title} · ${chatFilePageLabel(s.page)}`}
                  className={`${CHIP} inline-flex min-w-0 max-w-full items-center gap-1 hover:bg-neutral-100 dark:hover:bg-neutral-800 ${s.cited ? 'border-blue-300 text-blue-700 dark:border-blue-700 dark:text-blue-300' : 'border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`}
                  onClick={() => onOpenPassage(m.id, s)}
                >
                  <span className="min-w-0 truncate">
                    [{s.n}] {s.image === true ? '🖼' : '📎'} {s.title}
                  </span>
                  {s.page !== undefined && (
                    // PDF 의 쪽(FI-2) — 구절이 시작하는 쪽 · 이름이 길어도 잘리지 않는다
                    <span data-testid="ai-chat-file-source-page" className="shrink-0 opacity-80">
                      · {chatFilePageLabel(s.page)}
                    </span>
                  )}
                </button>
              ) : (
                <span
                  key={s.n}
                  data-testid="ai-chat-source-gone"
                  data-gone={s.gone}
                  className="min-w-0 max-w-full truncate rounded border border-dashed border-neutral-300 px-1.5 py-0.5 text-xs text-neutral-400 dark:border-neutral-700"
                >
                  [{s.n}] {s.gone === 'unviewable' ? CHAT_FILE_UNVIEWABLE : s.gone === 'expired' ? `🖼 ${s.title} · ${CHAT_IMAGE_EXPIRED}` : '지운 파일'}
                </span>
              )
            ) : s.viewable ? (
              <Link
                key={s.n}
                href={chatSourceHref(workspaceId, s)}
                data-testid="ai-chat-source"
                data-source-preview={s.n}
                data-block-id={s.blockId}
                data-page-id={s.pageId}
                data-cited={s.cited ? 'true' : 'false'}
                className={`${CHIP} hover:bg-neutral-100 dark:hover:bg-neutral-800 ${s.cited ? 'border-blue-300 text-blue-700 dark:border-blue-700 dark:text-blue-300' : 'border-neutral-200 text-neutral-600 dark:border-neutral-700 dark:text-neutral-400'}`}
              >
                {sourceChipText(s)}
              </Link>
            ) : (
              <span key={s.n} data-testid="ai-chat-source-gone" className="rounded border border-dashed border-neutral-300 px-1.5 py-0.5 text-xs text-neutral-400 dark:border-neutral-700">
                [{s.n}] 볼 수 없는 페이지
              </span>
            ),
          )}
        </div>
      )}
      {passage !== null && passage.key.startsWith(`${m.id}:`) && <FilePassage view={passage} onClose={onClosePassage} />}
      {m.status !== null && (
        <div className="flex flex-wrap items-center gap-2">
          {typeof m.model === 'string' && !empty && (
            <span data-testid="ai-chat-model-used" className={`${NOTE} max-w-[14rem] truncate`} title="이 답을 쓴 모델">
              {m.model}
            </span>
          )}
          {m.status === 'stopped' && <span className={NOTE}>멈췄습니다</span>}
          {m.status === 'failed' && (
            <span data-testid="ai-chat-failed" role="alert" className="text-xs text-danger">
              {failureNote ?? 'AI 가 답하지 못했습니다.'}
            </span>
          )}
          {m.content !== '' && !empty && (
            <button type="button" data-testid="ai-chat-copy" className={SMALL} title="답의 글(마크다운)을 복사합니다" onClick={() => void onCopy(m)}>
              {copied ? '복사했습니다' : '복사'}
            </button>
          )}
          {/* 페이지로 저장(QA-3) — 저장된 답에만(흐르는 중 · 빈 결과의 알림은 아니다) */}
          {m.content !== '' && !empty && !pending(m.id) && (
            <button
              type="button"
              data-testid="ai-chat-save-page"
              aria-expanded={savePanel !== null}
              disabled={streaming}
              className={SMALL}
              onClick={() => onOpenSave(m.id)}
            >
              페이지로 저장
            </button>
          )}
          {/* 👍 · 👎(QA-0 ⑥) — 저장된 답에만 · 같은 것을 다시 누르면 지운다 */}
          {settledAnswer && !pending(m.id) && (
            <span role="group" aria-label="이 답의 피드백" className="flex items-center gap-0.5">
              {(['up', 'down'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  data-testid={`ai-chat-feedback-${value}`}
                  aria-pressed={m.feedback === value}
                  aria-label={value === 'up' ? '좋은 답' : '아쉬운 답'}
                  title={value === 'up' ? '좋은 답' : '아쉬운 답'}
                  className={`${SMALL} aria-pressed:bg-blue-100 aria-pressed:text-blue-700 dark:aria-pressed:bg-blue-950 dark:aria-pressed:text-blue-300`}
                  onClick={() => void onRate(m, value)}
                >
                  <span aria-hidden="true">{value === 'up' ? '👍' : '👎'}</span>
                </button>
              ))}
            </span>
          )}
        </div>
      )}
      {savePanel}
    </li>
  )
}
