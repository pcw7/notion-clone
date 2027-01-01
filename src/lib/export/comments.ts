/**
 * HTML 내보내기에 넣는 댓글 읽기 — F-09-14 (EX-6)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 EX-6]
 *
 * **무엇이 보이는가는 댓글 패널과 같다** — 스레드는 `listDiscussionsByPage`(패널의 `listDiscussions` 와 같은 문)로 읽고, 사람 이름은 패널처럼
 * 이 워크스페이스에 남아 있는 멤버의 것(나간 사람은 "알 수 없는 사용자"). 메일 주소는 담지 않는다. 그리기는 `html.ts` 가 한다.
 *
 * 글의 멘션은 여기서 글자로 푼다 — 사람 · 그룹 · 커스텀 이모지. **페이지 · 데이터베이스 멘션은 두고 간다**: 본문과 같은 문
 * (`resolveExportMentions` — 내보내는 사람의 권한 · ZIP 안이면 상대 경로)이 푼다.
 */

import { withViaApi } from '../api/via-api.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { loadMentionLabels, MENTION_LABEL_LIMIT } from '../block/mention-candidates.ts'
import { editStampFormatter } from '../block/edit-stamp.ts'
import { listDiscussionsByPage, type DiscussionView } from '../comment/discussion.ts'
import { mentionText, type MentionNames } from '../comment/comment-schema.ts'
import { mentionTarget, textRun, type RichTextRun } from '../contracts/rich-text.ts'
import { customEmojiIdOf } from '../editor/mention-label.ts'
import { readEmojiLabels } from '../emoji/custom-emoji.ts'
import { customEmojiIdOfReaction } from '../emoji/custom-emoji-rules.ts'
import { listMembers } from '../workspace/list.ts'
import type { HtmlThread } from './html.ts'

const UNKNOWN_USER = '알 수 없는 사용자'

export async function readExportComments(
  ctx: SessionContext,
  pageIds: readonly string[],
  options: { readonly timeZone: string },
): Promise<ReadonlyMap<string, readonly HtmlThread[]>> {
  const byPage = await listDiscussionsByPage(ctx, pageIds)
  if (byPage.size === 0) return new Map()
  const threads = [...byPage.values()].flat()
  const comments = threads.flatMap((t) => t.comments)

  const groupIds = new Set<string>()
  const emojiIds = new Set<string>()
  for (const comment of comments) {
    for (const run of comment.richText) {
      const target = mentionTarget(run)
      if (target?.kind === 'group') groupIds.add(target.id)
      const emoji = customEmojiIdOf(run.mention)
      if (emoji !== null) emojiIds.add(emoji)
    }
    for (const reaction of comment.reactions) {
      const emoji = customEmojiIdOfReaction(reaction.emoji)
      if (emoji !== null) emojiIds.add(emoji)
    }
  }

  const users = new Map((await listMembers(ctx.workspaceId)).map((m) => [m.userId, m.name]))
  const groups = await groupNames(ctx, [...groupIds])
  const emoji = emojiIds.size === 0 ? {} : await readEmojiLabels(ctx, [...emojiIds])
  const names: MentionNames = {
    nameOf: (target) => (target.kind === 'user' ? (users.get(target.id) ?? null) : (groups.get(target.id) ?? null)),
    emojiOf: (id) => emoji[id],
  }

  const plain = (run: RichTextRun): RichTextRun => {
    const kind = mentionTarget(run)?.kind
    if (kind !== 'user' && kind !== 'group' && customEmojiIdOf(run.mention) === null) return run
    return textRun(mentionText(run, names), run.annotations)
  }
  /** 반응의 열쇠 → 보이는 글. 커스텀 이모지는 `:이름:`. */
  const reactionLabel = (key: string): string => {
    const id = customEmojiIdOfReaction(key)
    if (id === null) return key
    return `:${emoji[id]?.name ?? '이모지'}:`
  }

  const stamp = editStampFormatter(options.timeZone)
  const toHtml = (thread: DiscussionView): HtmlThread => ({
    blockId: thread.onPage ? null : thread.blockId,
    quote: thread.anchor === null ? null : thread.anchor.range?.text || thread.anchor.quotedText,
    orphaned: thread.orphaned,
    resolved: thread.resolved,
    comments: thread.comments.map((comment) => ({
      author: withViaApi(users.get(comment.authorId) ?? UNKNOWN_USER, comment.viaApi),
      at: comment.createdAt,
      atText: stamp.format(comment.createdAt),
      edited: comment.editedAt !== null,
      deleted: comment.deleted,
      richText: comment.richText.map(plain),
      files: comment.files.map((file) => file.name),
      reactions: comment.reactions.map((r) => ({ label: reactionLabel(r.emoji), count: r.userIds.length })),
    })),
  })

  return new Map([...byPage].map(([pageId, own]) => [pageId, own.map(toHtml)]))
}

/** 그룹 id → 이름 — 편집기 · 패널이 묻는 같은 읽기(`loadMentionLabels`)를 한 번의 상한씩. */
async function groupNames(ctx: SessionContext, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  const out = new Map<string, string>()
  for (let i = 0; i < ids.length; i += MENTION_LABEL_LIMIT) {
    const labels = await loadMentionLabels(ctx, { userIds: [], pageIds: [], groupIds: ids.slice(i, i + MENTION_LABEL_LIMIT) })
    for (const [id, name] of Object.entries(labels.groups)) if (name !== null) out.set(id, name)
  }
  return out
}
