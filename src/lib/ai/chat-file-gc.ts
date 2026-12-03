/**
 * AI 채팅에 붙인 파일의 정리 작업 — 하루 지난 초안 · 30일 지난 보낸 그림의 바이트 (FI-4 · F-10-16 범위 A · 공용 스케줄러 `ai_chat_file_gc`)
 *
 * 정본: 00-canonical-data-model.md §3.10 [FI-4] ⑤ · [보강 FI-0] ⑧ · [FI-3] ③ · [보강] 공용 스케줄러 · 마이그레이션 0174
 *
 * 세션 없이 도는 **시스템 주체**다(스케줄러 — 권한을 묻지 않는다). 한 판에 두 일:
 *
 *   ① 초안 — 보내지 않은 채 **하루**(`CHAT_FILE_DRAFT_HOURS`)가 지난 줄을 **모두의 것** 지운다(FI-1 까지는 그 사람이 다음에 올릴 때만 지웠다 —
 *      다시 오지 않는 사람의 초안 · 그림 바이트가 남았다). 하루 안의 것 · 보낸 것은 건드리지 않는다.
 *   ② 보낸 그림의 바이트 — 올린 지 **30일**(`CHAT_IMAGE_KEEP_DAYS`)이 지난 보낸 질문의 그림은 바이트를 비우고 `image_purged_at` 을 적는다(줄 ·
 *      이름 · 인용은 남는다 — 대화를 다시 열면 "보관 기간이 지난 그림" · 썸네일 410). 그림의 바이트는 그 턴에만 모델에 가고(앞 턴의 그림은 다시
 *      보내지 않는다 — [FI-3] ⑤) 뒤로는 썸네일만 쓴다. 글 파일은 대화와 함께 남는다(그대로).
 *
 * 한 판에 일마다 `CHAT_FILE_GC_BATCH` 줄 — 남았으면 `more`(스케줄러가 1분 뒤 다시 · 다 했으면 한 시간 뒤). 시각은 실행기의 `now` 하나(SQL 의
 * `now()` 를 쓰지 않는다 — 시험이 시각을 정한다). **멱등 · 두 워커가 함께 돌아도 된다** — 고를 때 `FOR UPDATE SKIP LOCKED`(남이 잡은 줄은
 * 건너뛴다) · 고른 줄에 다시 조건을 건다(그사이 보낸 초안은 지우지 않는다) · 두 번 돌면 둘째 판은 할 것이 없다.
 */

import { withTransaction } from '../db/tx.ts'
import { CHAT_FILE_DRAFT_HOURS } from './chat-shared.ts'

/** 한 판에 일마다 다루는 줄. */
export const CHAT_FILE_GC_BATCH = 500
/**
 * 보낸 그림의 바이트를 두는 날(FI-4 ⑤) — 30일. 바이트는 보낸 뒤 썸네일 말고 쓸 곳이 없고(모델에는 그 턴에만 간다) 대화를 다시 열어 그림을
 * 확인하는 일은 대개 며칠 안이다. 사람 하나가 한 달에 둘 수 있는 그림 바이트가 시간으로 묶인다(대화마다 스물 × 2.5 MiB 가 대화 수만큼 쌓이지
 * 않는다). 글은 작아(≤ 204,800자) 대화와 함께 둔다.
 */
export const CHAT_IMAGE_KEEP_DAYS = 30

const HOUR_MS = 60 * 60_000
const DAY_MS = 24 * HOUR_MS

export type ChatFileGcResult = { readonly drafts: number; readonly images: number; readonly more: boolean }

/** 한 판 — 하루 지난 초안을 지우고 30일 지난 보낸 그림의 바이트를 비운다. */
export async function runChatFileGc(now: Date, options: { readonly batch?: number } = {}): Promise<ChatFileGcResult> {
  const batch = options.batch ?? CHAT_FILE_GC_BATCH
  const draftsBefore = new Date(now.getTime() - CHAT_FILE_DRAFT_HOURS * HOUR_MS)
  const imagesBefore = new Date(now.getTime() - CHAT_IMAGE_KEEP_DAYS * DAY_MS)
  return withTransaction(async (tx) => {
    const drafts = await tx.query<{ id: string }>(
      `WITH doomed AS (
         SELECT id FROM ai_chat_attachment
          WHERE session_id IS NULL AND created_at < $1
          ORDER BY created_at, id
          LIMIT $2
          FOR UPDATE SKIP LOCKED
       )
       DELETE FROM ai_chat_attachment a USING doomed d
        WHERE a.id = d.id AND a.session_id IS NULL
       RETURNING a.id`,
      [draftsBefore, batch],
    )
    const images = await tx.query<{ id: string }>(
      `WITH due AS (
         SELECT id FROM ai_chat_attachment
          WHERE image IS NOT NULL AND session_id IS NOT NULL AND created_at < $1
          ORDER BY created_at, id
          LIMIT $2
          FOR UPDATE SKIP LOCKED
       )
       UPDATE ai_chat_attachment a SET image = NULL, image_purged_at = $3
         FROM due
        WHERE a.id = due.id AND a.image IS NOT NULL AND a.session_id IS NOT NULL
       RETURNING a.id`,
      [imagesBefore, batch, now],
    )
    return { drafts: drafts.length, images: images.length, more: drafts.length === batch || images.length === batch }
  })
}
