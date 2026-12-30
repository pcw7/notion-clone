'use client'

/**
 * 코멘트를 쓰는 창(F-05-07) — 고른 글자와 블록 통째(KM-1)가 같은 창이다. `body-editor.tsx` 에서 떼어 첫 JS 에서 뺐다(편집기가 준비되면 미리 받는다).
 * 입력칸은 패널과 같은 것이다(CF-1 — 서식 · 링크 · `@` · CA-1 — 파일). 본문 편집기의 쪽에는 저장 모양(런)과 파일 id 만 오간다.
 */

import { isBlankRuns, trimRuns } from '@/lib/comment/comment-schema'
import type { RichTextRun } from '@/lib/contracts/rich-text'
import { useCommentFiles } from './comment-attachments'
import { CommentField } from './comment-field'

type Props = {
  workspaceId: string
  /** `anchor` 가 null 이면 블록 통째다 — 좌표는 `section` 기준이고 창은 `top + 24` 에 선다. */
  composing: { anchor: unknown; quoted: string; left: number; top: number }
  draft: readonly RichTextRun[]
  onDraft: (value: RichTextRun[]) => void
  onSubmit: (runs: RichTextRun[], fileIds: string[]) => void
  onCancel: () => void
}

/** 창을 연 채 다른 자리에 열면 새 창이다 — 앞 자리에 붙이던 파일이 따라가지 않게. */
export function CommentComposer(props: Props) {
  const { left, top, quoted } = props.composing
  return <ComposerForm key={`${left}:${top}:${quoted}`} {...props} />
}

function ComposerForm({ workspaceId, composing, draft, onDraft, onSubmit, onCancel }: Props) {
  const block = composing.anchor === null
  const files = useCommentFiles(workspaceId)
  return (
    <div
      role="dialog"
      aria-label={block ? '블록에 코멘트' : '고른 글자에 코멘트'}
      style={{ left: composing.left, top: composing.top + 24 }}
      className="absolute z-20 flex w-72 flex-col gap-2 popover-surface p-3"
    >
      {/* 무엇에 다는지 보여 준다 — 글자면 앵커가 나중에 풀리지 않아도 이 글이 패널에 남는다(quoted_text). */}
      <p className="truncate text-xs text-neutral-500">{composing.quoted}</p>
      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (files.pending) return // `Mod+Enter` 는 꺼진 단추를 지나친다
          if (!isBlankRuns(draft)) onSubmit(trimRuns(draft), files.ids)
          else if (files.ids.length > 0) onSubmit([], files.ids)
        }}
      >
        <CommentField
          workspaceId={workspaceId}
          ariaLabel={block ? '블록에 남길 코멘트' : '고른 글자에 남길 코멘트'}
          autoFocus
          value={draft}
          onChange={onDraft}
          files={files}
        />
        <div className="flex gap-1">
          <button type="submit" disabled={files.pending} className="rounded border border-neutral-300 px-2 py-0.5 text-xs disabled:opacity-50 dark:border-neutral-700">
            남기기
          </button>
          <button type="button" onClick={onCancel} className="rounded border border-neutral-300 px-2 py-0.5 text-xs dark:border-neutral-700">
            취소
          </button>
        </div>
      </form>
    </div>
  )
}
