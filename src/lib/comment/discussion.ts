/**
 * 코멘트 스레드 · 코멘트 · 반응 — 서버 명령 한 벌 (F-05-08 · F-05-07 · F-11-05)
 *
 * 정본: 00-canonical-data-model.md §3.9 `discussion` · `comment` · `reaction`(+ 마이그레이션 0018 의 보강)
 *       05-collaboration-sync.md F-05-07 · F-05-08 (엣지 케이스 표 · 권한 정책)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 코멘트의 자리는 Y.Doc 이 정한다 — 행이 아니다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 스레드는 블록 하나를 가리킨다(`parent_block_id`). 페이지 스레드면 페이지 블록, 인라인이면 본문 블록이다.
 * 본문 블록의 **행**은 Y.Doc 의 투영이므로(판결 X-1) 그 행에 물으면 두 번 틀린다.
 *
 *   ① 방금 친 문단에 코멘트를 달 수 없다 — 참여자 경로의 투영은 창(1s)만큼 늦다(CRDT 5d)
 *   ② 남이 그 문단을 지우면 스레드의 근거가 사라진다 — 프로젝터가 행을 hard delete 한다
 *
 * 그래서 **있는지도 · 사라졌는지도 Y.Doc 에 묻는다**(`readBodyState` → `readBodyYDoc`). 사라진 스레드는 지우지 않고
 * `orphaned` 로 표시해 페이지 스레드처럼 보여준다 — 05 F-05-07 의 엣지 케이스가 정한 동작이다.
 *
 * 코멘트는 본문을 **읽기만 한다.** 본문 쓰기 경로(`block/body-write.ts`)를 거치지 않고, Y.Doc 에 아무것도 쓰지 않는다.
 * 코멘트가 본문 안에 들어가는 순간 "해결됨으로 거르기"와 "페이지를 넘겨 읽기"가 전부 문서 전체 읽기가 된다
 * (정본 §3.9: *"코멘트는 CRDT 에 넣지 않는다(관계형)"*).
 *
 * 글자 범위에 단 스레드는 앵커를 하나 더 갖는다(`anchor.ts` — 2조각). **앵커는 보낸 쪽이 자기 Y.Doc 에서 만들고**,
 * 이곳은 모양만 보고 받아 둔다. 지금 풀리는지는 보지 않는다 — 방금 친 글자를 가리키면 그 update 가 도착하기 전까지
 * 풀리지 않고, 도착하면 스스로 풀린다. 풀리지 않는 동안은 고아로 보이고 원문 스냅샷(`quoted_text`)이 그 자리를 지킨다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 권한 — 쓰는 권한과 정리하는 권한을 나눈다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 05 F-05-08 의 자체 정책: *"resolve/reopen 은 `Can edit` 이상, 코멘트 작성은 `Can comment` 이상(작성 권한과 정리
 * 권한을 분리)"*. 우리 capability 로 옮기면 작성 · 답글 · 반응은 `comment`, 해결 · 재오픈은 `edit_content` 다.
 *
 * 읽기는 `view`. 볼 수 없는 페이지에는 **없는 것처럼** 답한다(HANDOFF §3.2-18) — "권한이 없다"고 답하면 그 페이지가
 * 있다는 것과 스레드가 달렸다는 것을 알려주게 된다. 볼 수는 있지만 쓸 수 없으면 `forbidden` 이다.
 *
 * 수정 · 삭제는 **작성자만** 한다. 05 F-05-08 이 인정하는 경로가 *"자기 코멘트 수정/삭제"* 하나뿐이라, 페이지 관리자가
 * 남의 코멘트를 고치는 길은 만들지 않았다(만들면 "고친 것인지 쓴 것인지"를 행이 구분하지 못한다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 원본과 다르게 정한 것 둘
 * ──────────────────────────────────────────────────────────────────────
 *
 *   · **답글은 해결된 스레드를 다시 연다.** 05 F-05-08 이 재확인한 대로 노션은 수동 재오픈뿐이고, 이 문서가 그것을
 *     "의도된 원본과의 차이"로 기록했다 — *"해결된 스레드에 달린 답글이 아무에게도 안 보이는 것이 더 나쁜 실패"*
 *   · **마지막 살아 있는 코멘트를 지우면 스레드도 지운다.** 05 F-05-08 이 정책 결정으로 남긴 자리다. 중간 코멘트를
 *     지우면 스레드는 남고 "삭제된 코멘트" 자리가 남지만(맥락), 아무 글도 남지 않은 스레드는 목록에 있을 이유가 없다
 *
 * 코멘트 안의 사람 멘션은 **멘션 알림**이다(API-5 · `mentionedUsers` → `notifyMentions` — 본문의 멘션과 같은 팬아웃 · 고칠 때는 새로 든
 * 사람만). 앱 화면과 공개 API(`api/comments.ts`)가 이 명령을 같이 지난다.
 *
 * 붙은 파일(CA-1 · `comment.file_ids`)은 **내가 올린 것**이거나 그 댓글에 이미 붙어 있던 것만이다. 참조 수는 DB 트리거(0224)가 센다.
 */

import { randomUUID } from 'node:crypto'

import type * as Y from 'yjs'

import type { SessionContext } from '../auth/session-context.ts'
import { emitCommentEventIn } from '../api/webhook-emit.ts'
import { bodyStateOf, readBodyParts, readBodyState } from '../collab/doc-store.ts'
import { readBodyYDoc } from '../collab/ydoc.ts'
import {
  mentionTarget,
  normalizeRichText,
  textRun,
  toPlainText,
  validateRichText,
  type RichTextRun,
} from '../contracts/rich-text.ts'
import { withCommandTransaction, withTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { customEmojiIdOfReaction, customEmojiReactionKey } from '../emoji/custom-emoji-rules.ts'
import { isUuid } from '../ids.ts'
import { groupMemberIds, notifyComment, notifyMentions } from '../notification/fanout.ts'
import { autoSubscribe } from '../notification/subscription.ts'
import { effectiveCaps, effectiveCapsOf } from '../permissions/effective.ts'
import { can, type Capability } from '../permissions/levels.ts'
import { fileDisplayName } from '../database/file-chip.ts'
import { parseCommentFileIds, type CommentFile } from './comment-files.ts'
import {
  acceptAnchor,
  anchorFromStored,
  bodyView,
  resolveTextRangeAnchor,
  storedAnchor,
  type AnchorRange,
  type TextRangeAnchor,
} from './anchor.ts'

/**
 * 코멘트 한 개의 평문 상한.
 *
 * 정본에도 05 문서에도 값이 없다. 코멘트는 본문이 아니다 — 긴 글은 본문에 쓴다. `rich_text` 계약이 이미 런마다
 * 2000자 · 런 100개로 막지만(200,000자) 그것은 "계약 위반"의 경계이지 코멘트의 경계가 아니다.
 */
export const MAX_COMMENT_LENGTH = 2000

/** 반응 이모지의 바이트가 아니라 글자 수 상한. DB 의 CHECK 과 같은 값이다(0018 · 커스텀 이모지 키는 따로 — 0098). */
export const MAX_EMOJI_LENGTH = 16

export type CommentFailure =
  /** 페이지 · 스레드 · 코멘트가 없거나 볼 수 없다 — 둘을 구분하지 않는다(§3.2-18). */
  | 'not_found'
  /** 볼 수는 있지만 이 조작의 권한이 없다. */
  | 'forbidden'
  /** 이 페이지 본문에 그 블록이 없다(Y.Doc 에 물었다). */
  | 'block_not_found'
  /** 앵커를 받을 수 없다 — 모양이 아니거나, 블록 없이 왔거나, 페이지 스레드에 달렸다(D4). */
  | 'invalid_anchor'
  /** 공백뿐인 코멘트(파일도 없다). */
  | 'empty'
  /** 붙일 수 없는 파일 — 모양이 틀렸거나, 내가 올린 것도 이미 붙어 있던 것도 아니다(있는지 없는지 가르지 않는다). */
  | 'invalid_attachment'
  | 'too_long'
  | 'invalid_rich_text'
  | 'invalid_emoji'

export type CommentResult<T> =
  | ({ readonly ok: true } & T)
  | { readonly ok: false; readonly reason: CommentFailure; readonly message?: string; readonly fileId?: string }

/**
 * 붙이기 전에 부르는 쪽이 하는 검사(AP-1 — 공개 API 의 업로드 세션) — 댓글을 쓰는 **그 트랜잭션에서**, 권한을 본 뒤 · 파일을 잠그기 앞에 돈다.
 * 거부면 그 까닭을 돌려준다. 검사가 쓴 것은 뒤의 어떤 거부에도 함께 되돌아간다(명령 트랜잭션).
 */
export type AttachGate = (tx: Tx) => Promise<string | null>

const fail = (reason: CommentFailure, message?: string): CommentResult<never> =>
  ({ ok: false, reason, message }) as CommentResult<never>

// ── 입력 검증 ─────────────────────────────────────────────────────────

/**
 * 쓰기 경로의 코멘트 본문 검증 — 통과하면 정규화한 것을 준다. 빈 글(`blank`)은 여기서 거절하지 않는다 — 파일이 있으면 받으므로
 * 부르는 쪽이 파일 수와 함께 본다. 빈 글은 `[]` 로 담는다.
 */
function checkRichText(
  raw: unknown,
): { ok: true; value: RichTextRun[]; blank: boolean } | { ok: false; reason: CommentFailure; message: string } {
  const issues = validateRichText(raw, 'rich_text')
  if (issues.length > 0) {
    return { ok: false, reason: 'invalid_rich_text', message: issues.map((i) => `${i.path} ${i.message}`).join(', ') }
  }
  const normalized = normalizeRichText(raw as RichTextRun[])
  const text = toPlainText(normalized)
  // 멘션 런은 이름을 싣지 않아 평문이 비어 있다 — `@이름` 만 든 코멘트는 빈 것이 아니다(FX-26)
  if (text.length > MAX_COMMENT_LENGTH) {
    return { ok: false, reason: 'too_long', message: `코멘트가 ${MAX_COMMENT_LENGTH}자를 넘습니다.` }
  }
  const blank = text.trim() === '' && normalized.every((run) => run.type === 'text')
  return { ok: true, value: blank ? [] : normalized, blank }
}

const failEmpty = (): CommentResult<never> => fail('empty', '빈 코멘트는 저장하지 않습니다.')
/** `fileId` — 붙일 수 없던 첫 파일(API 가 어느 항목인지 말한다). */
const failAttachment = (fileId?: string): CommentResult<never> =>
  ({ ...fail('invalid_attachment', '붙일 수 없는 파일이 있습니다.'), ...(fileId === undefined ? {} : { fileId }) }) as CommentResult<never>

/**
 * 붙일 파일을 잠그고 본다 — 모두 이 워크스페이스의 파일이고 **내가 올렸거나** 이 댓글에 이미 붙어 있던 것(`already`)이어야 한다.
 * 잠금(`FOR NO KEY UPDATE`)은 파일 청소(`FOR UPDATE SKIP LOCKED`)를 비켜 세운다 — 청소가 먼저 잡아 지웠으면 줄이 없어 거절된다.
 * 트리거(0224)와 같은 id 순서로, 이미 붙은 것까지 한 번에 잠근다(교착하지 않게). 모두 되면 null, 아니면 붙일 수 없는 첫 id.
 */
async function claimFiles(tx: Tx, ctx: SessionContext, ids: readonly string[], already: readonly string[] = []): Promise<string | null> {
  if (ids.length === 0) return null
  const rows = await tx.query<{ id: string; uploaded_by: string | null }>(
    `SELECT id, uploaded_by FROM file WHERE id = ANY($1::uuid[]) AND workspace_id = $2 ORDER BY id FOR NO KEY UPDATE`,
    [[...new Set([...ids, ...already])], ctx.workspaceId],
  )
  const owner = new Map(rows.map((r) => [r.id, r.uploaded_by]))
  return ids.find((id) => !owner.has(id) || (!already.includes(id) && owner.get(id) !== ctx.userId)) ?? null
}

/**
 * 코멘트에 멘션된 사람들(API-5) — 나오는 차례 · 겹침 없이. 알림(`notifyMentions`)은 이 워크스페이스의 살아 있는 멤버만 받고 나는 빠진다 —
 * 그 거르기는 팬아웃이 한다(본문의 멘션과 같은 규칙).
 */
export function mentionedUsers(runs: readonly RichTextRun[]): string[] {
  const out: string[] = []
  for (const run of runs) {
    const target = mentionTarget(run)
    if (target?.kind === 'user' && !out.includes(target.id)) out.push(target.id)
  }
  return out
}

/** 코멘트에 멘션된 그룹들(GM-1) — 나오는 차례 · 겹침 없이. 그 그룹의 살아 있는 멤버가 멘션 알림을 받는다(`groupMemberIds`). */
export function mentionedGroups(runs: readonly RichTextRun[]): string[] {
  const out: string[] = []
  for (const run of runs) {
    const target = mentionTarget(run)
    if (target?.kind === 'group' && !out.includes(target.id)) out.push(target.id)
  }
  return out
}

/** 코멘트 알림에서 뺄 "멘션된 사람" — 직접 멘션 + 멘션된 그룹의 멤버(같은 코멘트로 알림 둘을 보내지 않는다). */
async function mentionedPeople(tx: Tx, ctx: SessionContext, runs: readonly RichTextRun[]): Promise<string[]> {
  const direct = mentionedUsers(runs)
  const groups = mentionedGroups(runs)
  if (groups.length === 0) return direct
  return [...new Set([...direct, ...(await groupMemberIds(tx, ctx, groups))])]
}

// ── 권한 ──────────────────────────────────────────────────────────────

type Access = 'ok' | 'not_found' | 'forbidden'

/**
 * 이 페이지에서 이 capability 를 갖는가 — 볼 수 없으면 `not_found`(HANDOFF §3.2-18).
 *
 * 휴지통에 있는 페이지는 없는 것으로 본다(`lifecycle='live'`). 본문을 읽는 곳(`doc-store.ts` `accessOf`)과 같은 조건이다 —
 * 버린 페이지의 코멘트만 쓸 수 있으면 "페이지는 안 보이는데 알림은 온다"가 된다.
 */
async function pageAccessFor(tx: Tx, ctx: SessionContext, pageId: string, required: Capability): Promise<Access> {
  if (!isUuid(pageId)) return 'not_found'
  const page = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
    [pageId, ctx.workspaceId],
  )
  if (page === null) return 'not_found'
  const caps = await effectiveCaps(tx, ctx, pageId)
  if (!can(caps, 'view')) return 'not_found'
  return can(caps, required) ? 'ok' : 'forbidden'
}

/** `pageAccessFor(…, 'view')` 를 여러 페이지에 한 번에(EX-6) — 같은 두 조건: 이 워크스페이스의 살아 있는 페이지 · `view`. */
async function viewablePages(tx: Tx, ctx: SessionContext, pageIds: readonly string[]): Promise<ReadonlySet<string>> {
  const live = await tx.query<{ id: string }>(
    `SELECT id FROM block WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'`,
    [pageIds, ctx.workspaceId],
  )
  const caps = await effectiveCapsOf(tx, ctx, live.map((r) => r.id))
  return new Set(live.map((r) => r.id).filter((id) => can(caps.get(id)!, 'view')))
}

// ── 본문(Y.Doc)에 묻기 ────────────────────────────────────────────────

function collectIds(blocks: readonly EditorBlock[], out: Set<string>): void {
  for (const block of blocks) {
    out.add(block.id)
    if (block.children !== undefined) collectIds(block.children, out)
  }
}

export function bodyBlockIds(doc: EditorDoc): Set<string> {
  const ids = new Set<string>()
  collectIds(doc.blocks, ids)
  return ids
}

type BodyLook = {
  /** 본문에 있는 블록 id — 정규화해 읽은 것(`readBodyYDoc`), 투영이 보는 것과 같다. */
  readonly ids: ReadonlySet<string>
  /** 앵커를 풀 때 쓴다. */
  readonly ydoc: Y.Doc
}

/**
 * 이 페이지 본문 — 아직 Y.Doc 으로 옮기지 않은 페이지면 비어 있다.
 *
 * 빈 것은 "본문에 블록이 없다"와 같게 취급한다. 페이지를 열면 첫 읽기가 옮기므로(`loadDocState`), 코멘트를 달 수 있는
 * 화면에 닿은 페이지는 이미 옮겨져 있다.
 */
async function bodyOf(tx: Tx, pageId: string): Promise<BodyLook | null> {
  const state = await readBodyState(tx, pageId)
  return state === null ? null : bodyLookOf(state.ydoc, pageId)
}

function bodyLookOf(ydoc: Y.Doc, pageId: string): BodyLook {
  return { ids: bodyBlockIds(readBodyYDoc(ydoc, pageId).doc), ydoc }
}

// ── 스레드 만들기 ─────────────────────────────────────────────────────

export type CreateDiscussionInput = {
  readonly pageId: string
  /** 스레드를 달 본문 블록. 생략하거나 `pageId` 와 같으면 페이지 스레드다. */
  readonly blockId?: string | null
  /**
   * 글자 범위 앵커 — **보낸 쪽이 자기 Y.Doc 에서 만든다**(`anchor.ts` `textRangeAnchor`). 없으면 블록 하나를 가리키는
   * 스레드다. 페이지 스레드에는 둘 수 없다(불변식 D4).
   */
  readonly anchor?: unknown
  readonly richText: unknown
  /** 붙일 파일(`file.id`) — 셋까지. 없으면 안 붙인다. */
  readonly fileIds?: unknown
}

/**
 * 스레드를 열고 **첫 코멘트까지 한 트랜잭션에서** 쓴다.
 *
 * 둘로 나누면 "코멘트 없는 스레드"를 만들 수 있고, 그 상태는 화면에 빈 말풍선으로 남는다. 05 F-05-08 이 코멘트 0개인
 * 스레드를 정책 결정으로 남긴 것은 **지운 뒤**의 이야기지 만드는 순간의 이야기가 아니다.
 */
export async function createDiscussion(
  ctx: SessionContext,
  input: CreateDiscussionInput,
  gate?: AttachGate,
): Promise<CommentResult<{ readonly discussionId: string; readonly commentId: string }>> {
  const text = checkRichText(input.richText)
  if (!text.ok) return fail(text.reason, text.message)
  const files = parseCommentFileIds(input.fileIds)
  if (files === null) return failAttachment()
  const fileIds = files ?? []
  if (text.blank && fileIds.length === 0) return failEmpty()

  return withCommandTransaction(async (tx) => {
    const access = await pageAccessFor(tx, ctx, input.pageId, 'comment')
    if (access !== 'ok') return fail(access)

    const blockId = input.blockId ?? input.pageId
    if (blockId !== input.pageId) {
      // 본문에 있는가 — Y.Doc 에 묻는다(머리말). 행에 물으면 방금 친 블록에 코멘트를 달 수 없다.
      if (!isUuid(blockId) || !((await bodyOf(tx, input.pageId))?.ids.has(blockId) ?? false)) return fail('block_not_found')
    }

    // 앵커는 받아 두기만 한다 — **풀리는지는 보지 않는다.** 보낸 쪽이 방금 친 글자를 가리키면 그 update 가 도착하기
    // 전까지 풀리지 않는데(`anchor.ts` 머리말), 그때 거부하면 "방금 고른 글에 코멘트 달기"가 끊긴다.
    let anchor: TextRangeAnchor | null = null
    if (input.anchor !== undefined && input.anchor !== null) {
      if (blockId === input.pageId) return fail('invalid_anchor', '페이지 스레드에는 글자 범위를 둘 수 없습니다.')
      anchor = acceptAnchor(input.anchor)
      if (anchor === null) return fail('invalid_anchor')
    }
    // 쓰기 전에 — 거절하면 아무것도 남지 않는다
    const refused = (await gate?.(tx)) ?? null
    if (refused !== null) return fail('invalid_attachment', refused)
    const bad = await claimFiles(tx, ctx, fileIds)
    if (bad !== null) return failAttachment(bad)

    const discussionId = randomUUID()
    const commentId = randomUUID()
    await tx.query(
      `INSERT INTO discussion (id, workspace_id, page_id, parent_block_id, anchor, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, now())`,
      [
        discussionId,
        ctx.workspaceId,
        input.pageId,
        blockId,
        anchor === null ? null : JSON.stringify(storedAnchor(anchor)),
        ctx.userId,
      ],
    )
    await tx.query(
      `INSERT INTO comment (id, discussion_id, created_by, rich_text, file_ids, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::uuid[], now())`,
      [commentId, discussionId, ctx.userId, JSON.stringify(text.value), fileIds],
    )
    // 글을 쓴 사람은 그 스레드의 답글을 받는다(`auto_edited`). 알림은 같은 트랜잭션에서 — 코멘트만 남고 알림이
    // 없는 상태를 만들지 않는다(`notification/fanout.ts`).
    await autoSubscribe(tx, ctx.userId, input.pageId, 'auto_edited', 'replies_and_mentions')
    // 코멘트 안의 사람 멘션은 멘션 알림이다(API-5 — 본문의 멘션과 같은 팬아웃) · 멘션된 사람은 코멘트 알림을 따로 받지 않는다
    const mentioned = await mentionedPeople(tx, ctx, text.value)
    await notifyComment(tx, ctx, {
      pageId: input.pageId,
      discussionId,
      commentId,
      threadStarterId: ctx.userId,
      blockId,
      mentioned,
    })
    await notifyMentions(tx, ctx, {
      pageId: input.pageId,
      blockId,
      userIds: mentionedUsers(text.value),
      groupIds: mentionedGroups(text.value),
      comment: { discussionId, commentId },
    })
    // 웹훅 — 댓글이 달렸다(API-9 · 묶지 않는다)
    await emitCommentEventIn(tx, ctx, 'created', { id: commentId, pageId: input.pageId, blockId })
    return { ok: true, discussionId, commentId } as const
  })
}

// ── 답글 ──────────────────────────────────────────────────────────────

type DiscussionRow = {
  id: string
  page_id: string
  parent_block_id: string
  created_by: string
  resolved: boolean
}

async function lockDiscussion(tx: Tx, ctx: SessionContext, discussionId: string): Promise<DiscussionRow | null> {
  if (!isUuid(discussionId)) return null
  return tx.queryMaybe<DiscussionRow>(
    `SELECT id, page_id, parent_block_id, created_by, resolved
       FROM discussion WHERE id = $1 AND workspace_id = $2 FOR UPDATE`,
    [discussionId, ctx.workspaceId],
  )
}

/**
 * 답글. 해결된 스레드면 **다시 연다**(머리말 — 의도된 원본과의 차이).
 *
 * 스레드 행을 잠그고 시작한다. 잠그지 않으면 "해결"과 "답글"이 동시에 들어올 때 해결이 나중에 커밋되어 방금 단 답글이
 * 접힌 채로 남는다 — 아무도 보지 못하는 답글이 정확히 이 동작이 막으려던 것이다.
 */
export async function replyToDiscussion(
  ctx: SessionContext,
  discussionId: string,
  richText: unknown,
  rawFileIds?: unknown,
  gate?: AttachGate,
): Promise<CommentResult<{ readonly commentId: string; readonly reopened: boolean }>> {
  const text = checkRichText(richText)
  if (!text.ok) return fail(text.reason, text.message)
  const files = parseCommentFileIds(rawFileIds)
  if (files === null) return failAttachment()
  const fileIds = files ?? []
  if (text.blank && fileIds.length === 0) return failEmpty()

  return withCommandTransaction(async (tx) => {
    const row = await lockDiscussion(tx, ctx, discussionId)
    if (row === null) return fail('not_found')
    const access = await pageAccessFor(tx, ctx, row.page_id, 'comment')
    if (access !== 'ok') return fail(access)
    const refused = (await gate?.(tx)) ?? null
    if (refused !== null) return fail('invalid_attachment', refused)
    const bad = await claimFiles(tx, ctx, fileIds)
    if (bad !== null) return failAttachment(bad)

    const commentId = randomUUID()
    await tx.query(
      `INSERT INTO comment (id, discussion_id, created_by, rich_text, file_ids, created_at)
       VALUES ($1, $2, $3, $4::jsonb, $5::uuid[], now())`,
      [commentId, discussionId, ctx.userId, JSON.stringify(text.value), fileIds],
    )
    await autoSubscribe(tx, ctx.userId, row.page_id, 'auto_edited', 'replies_and_mentions')
    const mentioned = await mentionedPeople(tx, ctx, text.value)
    await notifyComment(tx, ctx, {
      pageId: row.page_id,
      discussionId,
      commentId,
      threadStarterId: row.created_by,
      blockId: row.parent_block_id,
      mentioned,
    })
    await notifyMentions(tx, ctx, {
      pageId: row.page_id,
      blockId: row.parent_block_id,
      userIds: mentionedUsers(text.value),
      groupIds: mentionedGroups(text.value),
      comment: { discussionId, commentId },
    })
    if (row.resolved) {
      await tx.query(
        `UPDATE discussion SET resolved = false, resolved_by = NULL, resolved_at = NULL WHERE id = $1`,
        [discussionId],
      )
    }
    await emitCommentEventIn(tx, ctx, 'created', { id: commentId, pageId: row.page_id, blockId: row.parent_block_id })
    return { ok: true, commentId, reopened: row.resolved } as const
  })
}

// ── 해결 · 재오픈 ─────────────────────────────────────────────────────

/**
 * 스레드를 접거나 다시 연다 — `edit_content` 가 필요하다(머리말: 작성 권한과 정리 권한을 나눈다).
 *
 * 멱등이다. 05 F-05-08 엣지: *"두 명이 동시에 resolve → 멱등 처리. resolved_by 는 먼저 커밋된 쪽"*. 행 잠금이 그것을
 * 그대로 만든다 — 뒤에 온 쪽은 이미 resolved 인 행을 보고 아무것도 쓰지 않는다.
 */
export async function setDiscussionResolved(
  ctx: SessionContext,
  discussionId: string,
  resolved: boolean,
): Promise<CommentResult<{ readonly changed: boolean }>> {
  return withTransaction(async (tx) => {
    const row = await lockDiscussion(tx, ctx, discussionId)
    if (row === null) return fail('not_found')
    const access = await pageAccessFor(tx, ctx, row.page_id, 'edit_content')
    if (access !== 'ok') return fail(access)
    if (row.resolved === resolved) return { ok: true, changed: false } as const

    await tx.query(
      resolved
        ? `UPDATE discussion SET resolved = true, resolved_by = $2, resolved_at = now() WHERE id = $1`
        : `UPDATE discussion SET resolved = false, resolved_by = NULL, resolved_at = NULL WHERE id = $1`,
      resolved ? [discussionId, ctx.userId] : [discussionId],
    )
    return { ok: true, changed: true } as const
  })
}

// ── 코멘트 수정 · 삭제 ────────────────────────────────────────────────

type CommentRow = {
  id: string
  discussion_id: string
  page_id: string
  parent_block_id: string
  created_by: string
  rich_text: unknown
  file_ids: string[]
  deleted_at: Date | null
}

async function lockComment(tx: Tx, ctx: SessionContext, commentId: string): Promise<CommentRow | null> {
  if (!isUuid(commentId)) return null
  return tx.queryMaybe<CommentRow>(
    `SELECT c.id, c.discussion_id, c.created_by, c.rich_text, c.file_ids::text[] AS file_ids, c.deleted_at, d.page_id, d.parent_block_id
       FROM comment c JOIN discussion d ON d.id = c.discussion_id
      WHERE c.id = $1 AND d.workspace_id = $2
      FOR UPDATE OF c`,
    [commentId, ctx.workspaceId],
  )
}

/** 내 코멘트 고치기. 남의 코멘트는 forbidden, 지워진 코멘트는 없는 것이다. `fileIds` 를 안 주면 붙은 파일은 그대로다. */
export async function editComment(
  ctx: SessionContext,
  commentId: string,
  richText: unknown,
  rawFileIds?: unknown,
): Promise<CommentResult<object>> {
  const text = checkRichText(richText)
  if (!text.ok) return fail(text.reason, text.message)
  const fileIds = parseCommentFileIds(rawFileIds)
  if (fileIds === null) return failAttachment()

  return withTransaction(async (tx) => {
    const row = await lockComment(tx, ctx, commentId)
    if (row === null || row.deleted_at !== null) return fail('not_found')
    const access = await pageAccessFor(tx, ctx, row.page_id, 'comment')
    if (access !== 'ok') return fail(access)
    if (row.created_by !== ctx.userId) return fail('forbidden', '자기 코멘트만 고칠 수 있습니다.')
    if (text.blank && (fileIds ?? row.file_ids).length === 0) return failEmpty()
    if (fileIds !== undefined && (await claimFiles(tx, ctx, fileIds, row.file_ids)) !== null) return failAttachment()

    await tx.query(
      `UPDATE comment SET rich_text = $2::jsonb, file_ids = COALESCE($3::uuid[], file_ids), last_edited_at = now() WHERE id = $1`,
      [commentId, JSON.stringify(text.value), fileIds ?? null],
    )
    // 고치며 **새로** 멘션한 사람만 알린다(API-5) — 이미 멘션돼 알림을 받은 사람에게 다시 보내지 않는다
    const beforeRuns = readCommentText(row.rich_text)
    const before = new Set(mentionedUsers(beforeRuns))
    const groupsBefore = new Set(mentionedGroups(beforeRuns))
    await notifyMentions(tx, ctx, {
      pageId: row.page_id,
      blockId: row.parent_block_id,
      userIds: mentionedUsers(text.value).filter((id) => !before.has(id)),
      groupIds: mentionedGroups(text.value).filter((id) => !groupsBefore.has(id)),
      comment: { discussionId: row.discussion_id, commentId },
    })
    await emitCommentEventIn(tx, ctx, 'updated', { id: commentId, pageId: row.page_id, blockId: row.parent_block_id })
    return { ok: true } as const
  })
}

/**
 * 내 코멘트 지우기 — **내용을 비우고** 행을 남긴다(불변식 D3).
 *
 * 남은 살아 있는 코멘트가 없으면 스레드까지 지운다(머리말). 반응은 다형 참조라 FK 가 없다 — 지우는 쪽이 함께 지운다.
 * 남겨 두면 아무도 가리키지 않는 행이 쌓이고, 같은 대상 id 로 다시 세면 유령 반응이 보인다.
 */
export async function deleteComment(
  ctx: SessionContext,
  commentId: string,
): Promise<CommentResult<{ readonly discussionDeleted: boolean }>> {
  return withTransaction(async (tx) => {
    const row = await lockComment(tx, ctx, commentId)
    if (row === null || row.deleted_at !== null) return fail('not_found')
    const access = await pageAccessFor(tx, ctx, row.page_id, 'comment')
    if (access !== 'ok') return fail(access)
    if (row.created_by !== ctx.userId) return fail('forbidden', '자기 코멘트만 지울 수 있습니다.')

    await tx.query(`UPDATE comment SET rich_text = '[]'::jsonb, file_ids = '{}', deleted_at = now() WHERE id = $1`, [commentId])
    await tx.query(`DELETE FROM reaction WHERE target_kind = 'comment' AND target_id = $1`, [commentId])
    // 웹훅 — 지웠다(API-9). 자리는 지금 준다 — 마지막 글이면 아래에서 스레드째 사라진다
    await emitCommentEventIn(tx, ctx, 'deleted', { id: commentId, pageId: row.page_id, blockId: row.parent_block_id })

    const remaining = await tx.queryOne<{ n: string }>(
      `SELECT count(*) AS n FROM comment WHERE discussion_id = $1 AND deleted_at IS NULL`,
      [row.discussion_id],
    )
    if (remaining.n !== '0') return { ok: true, discussionDeleted: false } as const

    await tx.query(
      `DELETE FROM reaction
        WHERE (target_kind = 'discussion' AND target_id = $1)
           OR (target_kind = 'comment' AND target_id IN (SELECT id FROM comment WHERE discussion_id = $1))`,
      [row.discussion_id],
    )
    // comment 는 ON DELETE CASCADE 로 함께 지워진다(0018).
    await tx.query(`DELETE FROM discussion WHERE id = $1`, [row.discussion_id])
    return { ok: true, discussionDeleted: true } as const
  })
}

// ── 반응 ──────────────────────────────────────────────────────────────

export const REACTION_TARGETS = ['comment', 'discussion'] as const
export type ReactionTarget = (typeof REACTION_TARGETS)[number]

export type ToggleReactionInput = {
  readonly targetKind: ReactionTarget
  readonly targetId: string
  readonly emoji: string
}

/**
 * 같은 이모지를 다시 누르면 없앤다 — PK `(target_kind, target_id, user_id, emoji)` 가 곧 2P-Set 이다(정본 §3.9).
 *
 * 지워진 코멘트에는 반응할 수 없다. 내용이 없는 글에 붙은 반응은 무엇에 대한 반응인지 알 수 없다(D3 의 뒷면).
 *
 * 커스텀 이모지(7c-3d-2 · 정본 §3.4 [보강] 커스텀 이모지 ⑩)는 키 `custom_emoji:{id}`(받을 때 소문자로)다. **더하기**는 이 워크스페이스의
 * 살아 있는 이모지만 — **빼기**는 지운 뒤에도 된다(먼저 지우고, 지운 것이 없을 때만 더하기를 판정한다).
 */
export async function toggleReaction(
  ctx: SessionContext,
  input: ToggleReactionInput,
): Promise<CommentResult<{ readonly added: boolean }>> {
  const raw = typeof input.emoji === 'string' ? input.emoji.trim() : ''
  const customId = customEmojiIdOfReaction(raw)
  const emoji = customId === null ? raw : customEmojiReactionKey(customId)
  if (customId === null && (emoji === '' || emoji.length > MAX_EMOJI_LENGTH || /\s/.test(emoji))) return fail('invalid_emoji')
  if (!REACTION_TARGETS.includes(input.targetKind)) return fail('invalid_emoji', '대상 종류가 올바르지 않습니다.')
  if (!isUuid(input.targetId)) return fail('not_found')

  return withTransaction(async (tx) => {
    const target = await tx.queryMaybe<{ page_id: string }>(
      input.targetKind === 'discussion'
        ? `SELECT page_id FROM discussion WHERE id = $1 AND workspace_id = $2`
        : `SELECT d.page_id FROM comment c JOIN discussion d ON d.id = c.discussion_id
            WHERE c.id = $1 AND d.workspace_id = $2 AND c.deleted_at IS NULL`,
      [input.targetId, ctx.workspaceId],
    )
    if (target === null) return fail('not_found')
    const access = await pageAccessFor(tx, ctx, target.page_id, 'comment')
    if (access !== 'ok') return fail(access)

    const removed = await tx.query<{ emoji: string }>(
      `DELETE FROM reaction
        WHERE target_kind = $1 AND target_id = $2 AND user_id = $3 AND emoji = $4
        RETURNING emoji`,
      [input.targetKind, input.targetId, ctx.userId, emoji],
    )
    if (removed.length > 0) return { ok: true, added: false } as const

    if (customId !== null) {
      const live = await tx.queryMaybe<{ id: string }>(
        `SELECT id FROM custom_emoji WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
        [customId, ctx.workspaceId],
      )
      if (live === null) return fail('invalid_emoji', '이 워크스페이스의 커스텀 이모지가 아니거나 지운 이모지입니다.')
    }
    await tx.query(
      `INSERT INTO reaction (target_kind, target_id, user_id, emoji, created_at) VALUES ($1, $2, $3, $4, now())`,
      [input.targetKind, input.targetId, ctx.userId, emoji],
    )
    return { ok: true, added: true } as const
  })
}

// ── 읽기 ──────────────────────────────────────────────────────────────

export type ReactionView = {
  readonly emoji: string
  /** 누른 사람들, 누른 순서대로. */
  readonly userIds: readonly string[]
}

export type CommentView = {
  readonly id: string
  readonly authorId: string
  /** 공개 API 의 개인 토큰으로 단 코멘트인가(AC-4 · `comment.via_api` — DB 가 채운다). 작성자는 그 사람 그대로다. */
  readonly viaApi: boolean
  /** 지운 코멘트는 빈 배열이다 — 행에도 없다(불변식 D3). */
  readonly richText: readonly RichTextRun[]
  /** 붙은 파일(CA-1) — 보이는 차례대로. 지운 코멘트는 비고, 파일 줄이 사라진 것은 빠진다. */
  readonly files: readonly CommentFile[]
  readonly deleted: boolean
  readonly createdAt: Date
  readonly editedAt: Date | null
  readonly reactions: readonly ReactionView[]
}

export type DiscussionAnchorView = {
  /** 만들 때의 원문 스냅샷. 앵커를 풀지 못하면 이것을 보여준다(05 F-05-07 "반드시 저장한다"). */
  readonly quotedText: string
  /**
   * 상대 위치 그대로(base64). **편집기가 자기 Y.Doc 에서 다시 푼다**(§3.3-139) — 아래 `range` 는 서버가 읽은
   * 순간의 것이라, 그 뒤에 친 글자만큼 어긋난다. 문서를 볼 수 있는 사람에게만 나가므로 감출 것이 아니다.
   */
  readonly start: string
  readonly end: string
  /** 서버가 읽은 순간의 범위(블록 안 오프셋). 못 풀면 null, 길이 0 이면 범위가 다 지워진 것이다. */
  readonly range: AnchorRange | null
}

export type DiscussionView = {
  readonly id: string
  readonly pageId: string
  readonly blockId: string
  /** 페이지 스레드인가 — 본문의 한 블록이 아니라 페이지 전체에 달렸다. */
  readonly onPage: boolean
  /** 글자 범위에 달린 스레드면 그 앵커. 블록 하나를 가리키는 스레드면 null. */
  readonly anchor: DiscussionAnchorView | null
  /**
   * 가리키던 자리가 본문에서 사라졌는가 — 블록이 없거나, 앵커가 풀리지 않거나, 범위가 다 지워졌다.
   * 05 F-05-07: *"스레드는 생존. '원본 없음(orphaned)' 표시 후 페이지 코멘트로 강등"*.
   * 판정은 Y.Doc 이 한다(머리말) — 행은 늦거나 이미 지워져 있다.
   */
  readonly orphaned: boolean
  readonly resolved: boolean
  readonly resolvedBy: string | null
  readonly createdBy: string
  readonly createdAt: Date
  readonly comments: readonly CommentView[]
  readonly reactions: readonly ReactionView[]
}

/**
 * 이 스레드들에 나오는 사람 — 연 사람 · 해결한 사람 · 코멘트를 쓴 사람 · 반응한 사람(7d-2). 멤버 목록을 받을 수 없는 게스트에게
 * 이름을 줄 때 이만큼으로 좁힌다(`workspace/list.ts` `onlyPeople`) — 그 페이지를 볼 수 있는 사람은 이미 이들을 본다.
 */
export function peopleIn(discussions: readonly DiscussionView[]): Set<string> {
  const people = new Set<string>()
  for (const d of discussions) {
    people.add(d.createdBy)
    if (d.resolvedBy !== null) people.add(d.resolvedBy)
    for (const r of d.reactions) for (const u of r.userIds) people.add(u)
    for (const c of d.comments) {
      people.add(c.authorId)
      for (const r of c.reactions) for (const u of r.userIds) people.add(u)
    }
  }
  return people
}

export type ListDiscussionsOptions = {
  /** 생략하면 열린 것과 해결된 것을 모두 준다. 05 F-05-08 의 'Open'/'Resolved' 필터가 이 축이다. */
  readonly resolved?: boolean
}

/**
 * 손상된 코멘트 본문도 읽기는 던지지 않는다 — `block/page.ts` `readTitle` 과 같은 규칙이다.
 *
 * 코멘트 하나가 계약을 어겼다고 페이지의 스레드 전체가 500 이 되면 지울 수도 없다. 쓰기는 엄격하게(`checkRichText`),
 * 읽기는 관대하게.
 */
function readCommentText(raw: unknown): RichTextRun[] {
  if (!Array.isArray(raw)) return []
  if (validateRichText(raw).length === 0) return normalizeRichText(raw as RichTextRun[])
  const salvaged = raw
    .map((r) => (typeof r === 'object' && r !== null ? String((r as { plain_text?: unknown }).plain_text ?? '') : ''))
    .join('')
  return salvaged === '' ? [] : [textRun(salvaged)]
}

type ReactionRow = { target_kind: string; target_id: string; emoji: string; user_id: string }

/** (대상 종류, 대상 id) → 이모지별 사용자 목록. 순서는 누른 순서다(쿼리가 created_at 으로 정렬해 준다). */
function groupReactions(rows: readonly ReactionRow[]): Map<string, ReactionView[]> {
  const byTarget = new Map<string, Map<string, string[]>>()
  for (const row of rows) {
    const key = `${row.target_kind}:${row.target_id}`
    const emojis = byTarget.get(key) ?? new Map<string, string[]>()
    byTarget.set(key, emojis)
    const users = emojis.get(row.emoji) ?? []
    emojis.set(row.emoji, users)
    users.push(row.user_id)
  }
  const out = new Map<string, ReactionView[]>()
  for (const [key, emojis] of byTarget) {
    out.set(key, [...emojis].map(([emoji, userIds]) => ({ emoji, userIds })))
  }
  return out
}

/** 붙은 파일의 이름 · 종류 · 크기 — id 로 찾는 표. */
async function readCommentFiles(tx: Tx, ctx: SessionContext, ids: readonly string[]): Promise<Map<string, CommentFile>> {
  if (ids.length === 0) return new Map()
  const rows = await tx.query<{ id: string; original_name: string | null; mime: string; size_bytes: string }>(
    `SELECT id, original_name, mime, size_bytes FROM file WHERE id = ANY($1::uuid[]) AND workspace_id = $2`,
    [[...new Set(ids)], ctx.workspaceId],
  )
  return new Map(
    rows.map((r) => [r.id, { id: r.id, name: fileDisplayName(r.original_name), mime: r.mime, size: Number(r.size_bytes) }]),
  )
}

type ThreadRow = {
  id: string
  page_id: string
  parent_block_id: string
  anchor: unknown
  resolved: boolean
  resolved_by: string | null
  created_by: string
  created_at: Date
}

const THREAD_COLUMNS = 'id, page_id, parent_block_id, anchor, resolved, resolved_by, created_by, created_at'

/**
 * 스레드 행들에 코멘트 · 파일 · 반응 · 본문의 자리를 붙인다 — 페이지 하나(`listDiscussions`)와 여럿(`listDiscussionsByPage`)이 같이 쓴다.
 * **권한을 보지 않는다**(부르는 쪽이 본 페이지의 행만 넘긴다). 돌려주는 순서는 받은 행의 순서다.
 */
async function viewsOf(tx: Tx, ctx: SessionContext, rows: readonly ThreadRow[]): Promise<readonly DiscussionView[]> {
  if (rows.length === 0) return []

  const discussionIds = rows.map((r) => r.id)
  const comments = await tx.query<{
    id: string
    discussion_id: string
    created_by: string
    rich_text: unknown
    file_ids: string[]
    created_at: Date
    last_edited_at: Date | null
    deleted_at: Date | null
    via_api: boolean
  }>(
    `SELECT id, discussion_id, created_by, rich_text, file_ids::text[] AS file_ids, created_at, last_edited_at, deleted_at, via_api
       FROM comment WHERE discussion_id = ANY($1::uuid[]) ORDER BY created_at, id`,
    [discussionIds],
  )
  const files = await readCommentFiles(tx, ctx, comments.flatMap((c) => c.file_ids))

  const commentIds = comments.map((c) => c.id)
  const reactions = groupReactions(
    await tx.query<ReactionRow>(
      `SELECT target_kind, target_id, emoji, user_id FROM reaction
        WHERE (target_kind = 'discussion' AND target_id = ANY($1::uuid[]))
           OR (target_kind = 'comment' AND target_id = ANY($2::uuid[]))
        ORDER BY created_at, user_id`,
      [discussionIds, commentIds],
    ),
  )

  const byDiscussion = new Map<string, CommentView[]>()
  for (const c of comments) {
    const list = byDiscussion.get(c.discussion_id) ?? []
    byDiscussion.set(c.discussion_id, list)
    list.push({
      id: c.id,
      authorId: c.created_by,
      viaApi: c.via_api === true,
      richText: c.deleted_at === null ? readCommentText(c.rich_text) : [],
      files: c.file_ids.flatMap((id) => files.get(id) ?? []),
      deleted: c.deleted_at !== null,
      createdAt: c.created_at,
      editedAt: c.last_edited_at,
      reactions: reactions.get(`comment:${c.id}`) ?? [],
    })
  }

  // 본문은 스레드가 본문 블록을 가리킬 때만 읽는다 — 페이지 스레드뿐이면 Y.Doc 을 펼칠 이유가 없다.
  const onBlock = [...new Set(rows.filter((r) => r.parent_block_id !== r.page_id).map((r) => r.page_id))]
  const parts = onBlock.length === 0 ? null : await readBodyParts(tx, onBlock)
  const anchors = rows.map((r) => anchorFromStored(r.anchor))
  const located = new Map<string, Pick<DiscussionView, 'anchor' | 'orphaned'>>()
  // 페이지마다 한 번만 펼친다 — 스레드마다 펼치면 본문을 스레드 수만큼 펼친다. 한 페이지를 보고 버린다.
  const byPage = new Map<string, number[]>()
  rows.forEach((r, i) => byPage.set(r.page_id, [...(byPage.get(r.page_id) ?? []), i]))
  for (const [pageId, indexes] of byPage) {
    const own = parts?.get(pageId)
    const body = own === undefined ? null : bodyLookOf(bodyStateOf(own), pageId)
    const view = body !== null && indexes.some((i) => anchors[i] !== null) ? bodyView(body.ydoc) : null
    for (const i of indexes) {
      const r = rows[i]!
      const anchor = anchors[i]!
      const range = anchor === null || body === null || view === null ? null : resolveTextRangeAnchor(body.ydoc, r.parent_block_id, anchor, view)
      const lost = anchor !== null && (range === null || range.start === range.end)
      located.set(r.id, {
        anchor: anchor === null ? null : { quotedText: anchor.quotedText, start: anchor.start, end: anchor.end, range },
        orphaned: r.parent_block_id !== pageId && (!(body?.ids.has(r.parent_block_id) ?? false) || lost),
      })
    }
  }

  return rows.map((r): DiscussionView => ({
    id: r.id,
    pageId: r.page_id,
    blockId: r.parent_block_id,
    onPage: r.parent_block_id === r.page_id,
    ...located.get(r.id)!,
    resolved: r.resolved,
    resolvedBy: r.resolved_by,
    createdBy: r.created_by,
    createdAt: r.created_at,
    comments: byDiscussion.get(r.id) ?? [],
    reactions: reactions.get(`discussion:${r.id}`) ?? [],
  }))
}

/**
 * 한 페이지의 스레드 전부 — 코멘트와 반응까지 한 번에.
 *
 * 볼 수 없는 페이지는 없는 것이다(`not_found`). 스레드마다 권한을 다시 묻지 않는다 — 코멘트의 권한 경계는 페이지 하나이고
 * (정본 §3.9 에는 코멘트 단위 ACL 이 없다), 05 F-05-08 의 엣지도 *"페이지 권한 없는 사용자: 코멘트 자체가 보이지 않음
 * (페이지 권한이 상위)"* 이라고 적었다.
 */
export async function listDiscussions(
  ctx: SessionContext,
  pageId: string,
  options: ListDiscussionsOptions = {},
): Promise<CommentResult<{ readonly discussions: readonly DiscussionView[] }>> {
  return withReadTransaction(async (tx) => {
    const access = await pageAccessFor(tx, ctx, pageId, 'view')
    if (access !== 'ok') return fail(access)

    const rows = await tx.query<ThreadRow>(
      `SELECT ${THREAD_COLUMNS}
         FROM discussion
        WHERE page_id = $1 AND workspace_id = $2 AND ($3::boolean IS NULL OR resolved = $3)
        ORDER BY created_at, id`,
      [pageId, ctx.workspaceId, options.resolved ?? null],
    )
    return { ok: true, discussions: await viewsOf(tx, ctx, rows) } as const
  })
}

/**
 * 여러 페이지의 스레드를 한 번에(EX-6 — HTML 내보내기) — 페이지 수만큼 질의하지 않는다. 문은 `listDiscussions` 와 같은 둘이다(이 워크스페이스의
 * 살아 있는 페이지 · `view` — `pageAccessFor`). 못 보는 페이지는 지도에 없다(거절하지 않는다). **제안의 스레드는 코멘트가 아니라 뺀다**
 * (`suggestion.thread_id` — 공개 API 와 같다). 스레드가 없는 페이지도 지도에 없다.
 */
export async function listDiscussionsByPage(
  ctx: SessionContext,
  pageIds: readonly string[],
): Promise<ReadonlyMap<string, readonly DiscussionView[]>> {
  if (pageIds.length === 0) return new Map()
  return withReadTransaction(async (tx) => {
    const rows = await tx.query<ThreadRow>(
      `SELECT ${THREAD_COLUMNS}
         FROM discussion d
        WHERE d.page_id = ANY($1::uuid[]) AND d.workspace_id = $2
          AND NOT EXISTS (SELECT 1 FROM suggestion s WHERE s.thread_id = d.id)
        ORDER BY d.created_at, d.id`,
      [pageIds, ctx.workspaceId],
    )
    if (rows.length === 0) return new Map()
    const viewable = await viewablePages(tx, ctx, [...new Set(rows.map((r) => r.page_id))])
    const out = new Map<string, DiscussionView[]>()
    for (const view of await viewsOf(tx, ctx, rows.filter((r) => viewable.has(r.page_id)))) {
      out.set(view.pageId, [...(out.get(view.pageId) ?? []), view])
    }
    return out
  })
}
