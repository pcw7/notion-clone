'use client'

/**
 * 코멘트 본문 그리기 — CM-1 · CF-1 (서식 · 색 · 링크 · 멘션 · 수식 · 평문 주소)
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 CF-1]
 *
 * 링크는 `isSafeLinkUrl` 을 지난 것만 `<a>` 다. 링크가 없는 글의 `http(s)://` 주소는 **그릴 때** 링크로 보인다(저장은 그대로 — 코드 서식 안은
 * 빼고). 색 · 인라인 코드 · 링크의 모양은 본문과 같은 규칙이다(`editor.css` 의 `.comment-rich`).
 */

import type { ReactNode } from 'react'

import Link from '@/app/link'
import { splitLinks } from '@/lib/comment/comment-links'
import { mentionText, type MentionNames } from '@/lib/comment/comment-schema'
import { isSafeLinkUrl } from '@/lib/contracts/link-url'
import { mentionTarget, type RichTextRun } from '@/lib/contracts/rich-text'
import { DATABASE_GLYPH, customEmojiImagePath, type PageIcon } from '@/lib/block/page-icon'
import { customEmojiIdOf } from '@/lib/editor/mention-label'
import { PageIconView } from '../page-icon-view'

const CHIP = 'rounded bg-neutral-100 px-1 text-blue-700 dark:bg-neutral-800 dark:text-blue-300'

function anchor(href: string, children: ReactNode, key?: number): ReactNode {
  return (
    <a key={key} href={href} target="_blank" rel="noopener noreferrer nofollow">
      {children}
    </a>
  )
}

/** 런의 서식 — 안에서 밖으로 코드 · 취소선 · 밑줄 · 기울임 · 굵게 · 색. */
function formatted(run: RichTextRun, children: ReactNode): ReactNode {
  const a = run.annotations
  if (a === undefined) return children
  let out = children
  if (a.code) out = <code>{out}</code>
  if (a.strikethrough) out = <s>{out}</s>
  if (a.underline) out = <u>{out}</u>
  if (a.italic) out = <em>{out}</em>
  if (a.bold) out = <strong>{out}</strong>
  if (a.color !== 'default') {
    out = (
      <span className="blk-color" data-color={a.color}>
        {out}
      </span>
    )
  }
  return out
}

function textContent(run: RichTextRun): ReactNode {
  const text = run.plain_text ?? ''
  const link = run.text?.link?.url ?? null
  if (link !== null) return isSafeLinkUrl(link) ? anchor(link, text) : text
  if (run.type !== 'text' || run.annotations?.code === true) return text
  return splitLinks(text).map((piece, i) => (piece.href === null ? piece.text : anchor(piece.href, piece.text, i)))
}

export function CommentText({
  workspaceId,
  runs,
  names,
  databases,
}: {
  workspaceId: string
  runs: readonly RichTextRun[]
  names: MentionNames
  /** 데이터베이스인 페이지 멘션 — id → 아이콘(DM-2). */
  databases: Readonly<Record<string, PageIcon | null>>
}) {
  const chip = (run: RichTextRun): ReactNode => {
    const emojiId = customEmojiIdOf(run.mention)
    const label = mentionText(run, names)
    if (emojiId !== null) {
      const emoji = names.emojiOf?.(emojiId)
      return emoji === undefined || emoji === null || emoji.deleted ? (
        label
      ) : (
        // eslint-disable-next-line @next/next/no-img-element -- 세션으로 인증되는 작은 그림이다(본문의 이모지와 같다)
        <img src={customEmojiImagePath(workspaceId, emojiId)} alt={label} title={label} className="blk-emoji-image" />
      )
    }
    const t = mentionTarget(run)
    if (t === null) return label
    if (t.kind === 'group') {
      return (
        <span data-testid="comment-mention" data-mention-kind="group" data-group-id={t.id} className={`${CHIP} ring-1 ring-blue-200 dark:ring-blue-900`}>
          {label}
        </span>
      )
    }
    if (t.kind === 'user') {
      return (
        <span data-testid="comment-mention" data-user-id={t.id} className={CHIP}>
          {label}
        </span>
      )
    }
    return Object.hasOwn(databases, t.id) ? (
      <Link href={`/w/${workspaceId}/db/${t.id}`} data-testid="comment-mention" data-page-id={t.id} data-mention-database="true" className={`${CHIP} hover:underline`}>
        <PageIconView icon={databases[t.id]} fallback glyph={DATABASE_GLYPH} className="mr-0.5 align-[-0.125em]" />
        {label}
      </Link>
    ) : (
      <Link href={`/w/${workspaceId}/${t.id}`} data-testid="comment-mention" data-page-id={t.id} className={`${CHIP} hover:underline`}>
        {label}
      </Link>
    )
  }

  return (
    <p className="comment-rich whitespace-pre-wrap break-words text-sm" data-testid="comment-text">
      {runs.map((run, i) => (
        <span key={i}>{formatted(run, run.type === 'mention' ? chip(run) : textContent(run))}</span>
      ))}
    </p>
  )
}
