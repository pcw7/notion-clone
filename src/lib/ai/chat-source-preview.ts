/**
 * AI 답의 출처에 올려놓으면 보이는 구절 — 지금의 글을 읽는다 (SC-1 · F-10-06 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SC-1]
 *
 * 저장된 답에는 출처의 페이지 · 블록만 있다(구절은 저장하지 않는다). 그 대화의 주인이 · 그 페이지를 **지금** 볼 수 있을 때만 `readAskPageIn`
 * (`view` · 제안 마크 밖 · 동기화 사본은 원본을 볼 수 있을 때만)으로 읽는다. 남의 대화 · 못 보는 페이지 · 없는 번호 · 파일의 출처는 모두 null.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { pageIconOfFormat, type PageIcon } from '../block/page-icon.ts'
import { withReadTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import { readAskPageIn } from './ask-context.ts'
import { sourceLines, type SourceLine } from './chat-prompt.ts'
import { isFileSource, readChatSources } from './chat-shared.ts'
import { canUseAi } from './usage.ts'

/** 창에 싣는 구절의 글자. */
export const CHAT_PREVIEW_MAX = 400
/** 앞 블록에 먼저 떼어 주는 글자 — 출처의 블록이 남긴 자리 안에서. */
const PREVIEW_BEFORE_MAX = 120

export type ChatSourcePreview = {
  readonly title: string
  readonly icon: PageIcon | null
  /** `null` 이면 가리키는 블록이 없는 출처(제목만 실었던 것 · 블록을 적기 전의 답). */
  readonly excerpt: string | null
  /** 가리키던 블록이 지워졌다(글이 비었다). */
  readonly gone: boolean
}

const headOf = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`)
const tailOf = (text: string, max: number) => (text.length <= max ? text : `…${text.slice(text.length - Math.max(0, max - 1))}`)

/**
 * 출처의 블록부터 앞뒤 한 블록까지 400자 안 — 출처의 블록이 늘 보인다(앞은 끝부분 · 뒤는 머리부터 · 남은 자리만). 블록이 없으면 null.
 * 동기화 사본은 여러 줄이 한 블록을 가리킨다 — 그 줄들이 통째로 "출처의 블록"이다.
 */
export function previewExcerpt(lines: readonly SourceLine[], blockId: string): string | null {
  const first = lines.findIndex((l) => l.blockId === blockId)
  if (first < 0) return null
  let last = first
  while (lines[last + 1]?.blockId === blockId) last += 1
  const own = headOf(
    lines
      .slice(first, last + 1)
      .map((l) => l.text)
      .join('\n'),
    CHAT_PREVIEW_MAX,
  )
  // 줄바꿈 둘의 몫을 뺀 남은 자리
  const room = CHAT_PREVIEW_MAX - own.length - 2
  const prev = lines[first - 1]
  const next = lines[last + 1]
  const before = prev === undefined || room < 2 ? '' : tailOf(prev.text, Math.min(room, next === undefined ? room : PREVIEW_BEFORE_MAX))
  const after = next === undefined || room - before.length < 2 ? '' : headOf(next.text, room - before.length)
  return [before, own, after].filter((s) => s !== '').join('\n')
}

export async function readChatSourcePreview(ctx: SessionContext, messageId: string, n: number): Promise<ChatSourcePreview | null> {
  if (!canUseAi(ctx) || !isUuid(messageId) || !Number.isInteger(n)) return null
  return withReadTransaction(async (tx) => {
    const message = await tx.queryMaybe<{ sources: unknown }>(
      `SELECT m.sources FROM ai_chat_message m JOIN ai_chat_session s ON s.id = m.session_id
        WHERE m.id = $1 AND m.role = 'assistant' AND s.workspace_id = $2 AND s.user_id = $3`,
      [messageId, ctx.workspaceId, ctx.userId],
    )
    if (message === null) return null
    const source = readChatSources(message.sources).find((s) => s.n === n)
    if (source === undefined || isFileSource(source)) return null
    const page = await readAskPageIn(tx, ctx, source.pageId)
    if (page === null) return null
    const row = await tx.queryMaybe<{ format: unknown }>(`SELECT format FROM block WHERE id = $1 AND workspace_id = $2`, [source.pageId, ctx.workspaceId])
    const excerpt = source.blockId === undefined ? null : previewExcerpt(sourceLines(page.doc), source.blockId)
    return { title: page.title, icon: pageIconOfFormat(row?.format), excerpt, gone: source.blockId !== undefined && excerpt === null }
  })
}
