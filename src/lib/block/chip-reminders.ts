/**
 * 본문 날짜 칩의 리마인더 — `reminder` 행을 문서에 맞춘다 (RM-2 · F-11-10 · 정본 §3.8 [보강 RM-2])
 *
 * 칩의 리마인더는 노드의 별도 attr `reminder: { lead_minutes, time_zone }` 이다(`editor/date-mention.ts`). 이 모듈은 투영의 한 갈래다 —
 * `projectLinkEdges` 옆에서 **같은 트랜잭션 · 같은 까닭**(행은 Y.Doc 의 투영이고 편집기가 따로 쓰지 않는다 · 정본 L1)으로 돈다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 집합 비교 — id 가 문서에 없다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 노드에는 리마인더 id 가 없다(복사 · 붙여넣기가 id 를 겹치게 하고, 참여자가 남의 리마인더 id 를 적을 수 있다). 대신 한 리마인더의 정체는
 * **(블록 · 울릴 시각을 정하는 값들)** 이다: 블록 id · 날짜의 시작 · 날짜의 타임존 · 리드 · 리마인더의 타임존. 서버 함수 `reminder_target_at` 이 그
 * 값들에서 `target_at` 을 내므로, 비교는 행의 `(block_id, target_at, lead_minutes, timezone)` 과 문서에서 계산한 같은 네 값으로 한다.
 *
 *   · 같은 값의 행은 **그대로** 둔다(`id` · `fired_at` · `created_by` — 이미 울렸으면 다시 울리지 않고, 건 사람이 바뀌지 않는다)
 *   · 문서에 없는 행은 지운다(블록이 본문에서 빠지면 FK CASCADE 가 지우지만 이것도 지운다 — 칩만 지웠거나 날짜 · 리드를 바꿨을 때)
 *   · 새 값은 넣는다 — `id` 는 서버가 만들고, `created_by` = `recipient_ids` = [이 투영의 행위자]. 지난 시각이면 "지남"(`fired_at` = 지금 · 울리지 않는다)
 *   · 같은 블록에 같은 값이 둘이면 하나다
 *
 * 받는 사람이 **그 update 를 쓴 사람**이라는 것은 호출자가 지킨다: 리마인더 attr 을 넣거나 바꾸거나 지운 참여자 update 는 투영을 미루지 않는다
 * (`collab/doc-store.ts` `touchedMentions`). 미뤄진 투영의 `ctx` 는 창의 마지막 참여자라 다른 사람이 받는 사람이 되기 때문이다.
 *
 * 한 페이지에 `MAX_CHIP_REMINDERS` 개까지만 센다 — 참여자 한 명이 칩을 수만 개 적어 한 투영이 한없이 커지는 길을 막는다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { isPlainRecord } from '../contracts/json-safe.ts'
import type { Tx } from '../db/tx.ts'
import { readChipReminder, readDateMention } from '../editor/date-mention.ts'
import { readTitle } from './page.ts'
import { cellsOf } from './table.ts'

/** 한 페이지에서 세는 칩 리마인더의 수 — 넘는 것은 걸리지 않는다(문서 순서로 앞의 것부터). */
export const MAX_CHIP_REMINDERS = 100

/** 서버 함수가 읽을 수 있는 날짜의 모양 — 이 밖이면 건너뛴다(함수가 던지면 투영 트랜잭션 전체가 죽는다). */
const START_SHAPE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?(?:Z|[+-]\d{2}:\d{2})?)?$/

export type ChipReminderWant = {
  readonly blockId: string
  readonly start: string
  /** 날짜 값 자신의 타임존 — 대개 null. */
  readonly valueTimeZone: string | null
  readonly leadMinutes: number
  /** 건 사람의 타임존(IANA). */
  readonly timeZone: string
}

/**
 * 문서(투영된 블록들)가 말하는 칩 리마인더 — 문서 순서 · 같은 값은 하나 · `MAX_CHIP_REMINDERS` 까지. 제목 런과 표의 셀 런을 읽는다
 * (`mentionsOf` 가 보는 곳과 같다). 던지지 않는다.
 */
export function chipRemindersOf(
  blocks: readonly { readonly id: string; readonly properties: Record<string, unknown> | null }[],
): ChipReminderWant[] {
  const out: ChipReminderWant[] = []
  const seen = new Set<string>()
  for (const block of blocks) {
    const cellRuns = cellsOf(block.properties ?? undefined).flat().filter((run) => typeof run === 'object' && run !== null)
    for (const run of [...readTitle(block.properties as { title?: unknown } | null), ...cellRuns]) {
      if (run.type !== 'mention' || !isPlainRecord(run.mention)) continue
      const date = readDateMention(run.mention)
      if (date === null || !START_SHAPE.test(date.start)) continue
      const reminder = readChipReminder(run.mention.reminder, date.start)
      if (reminder === null) continue
      const key = `${block.id}|${date.start}|${date.timeZone ?? ''}|${reminder.lead_minutes}|${reminder.time_zone}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ blockId: block.id, start: date.start, valueTimeZone: date.timeZone, leadMinutes: reminder.lead_minutes, timeZone: reminder.time_zone })
      if (out.length >= MAX_CHIP_REMINDERS) return out
    }
  }
  return out
}

export type ChipReminderDelta = { readonly inserted: number; readonly deleted: number; readonly kept: number }

type Existing = { id: string; block_id: string; target_at: string; timezone: string; lead_minutes: number }

/**
 * 이 페이지의 칩 리마인더 행(`property_id IS NULL`)을 문서에 맞춘다. 호출자의 트랜잭션 안에서 — 행 투영과 함께 커밋된다.
 *
 * @param ctx 받는 사람 = `ctx.userId`(미루지 않는 update 의 행위자) — 이미 있는 행의 받는 사람은 바꾸지 않는다
 * @param blocks 방금 투영한 블록들(`projection.blocks`) — DB 를 다시 읽지 않는다
 * @param first 이 페이지의 첫 투영 — 지금 행이 없는 것을 안다(`save-page-body.ts` `ProjectOptions.first`)
 */
export async function projectChipReminders(
  tx: Tx,
  ctx: SessionContext,
  pageId: string,
  blocks: readonly { readonly id: string; readonly properties: Record<string, unknown> | null }[],
  first = false,
): Promise<ChipReminderDelta> {
  let wanted = chipRemindersOf(blocks)

  // 아는 타임존만 — 모르는 이름은 서버 함수가 던진다(그 칩의 리마인더는 걸리지 않는다)
  if (wanted.length > 0) {
    const zones = await tx.query<{ name: string }>(`SELECT name FROM pg_timezone_names WHERE name = ANY($1::text[])`, [
      [...new Set(wanted.map((w) => w.timeZone))],
    ])
    const known = new Set(zones.map((z) => z.name))
    wanted = wanted.filter((w) => known.has(w.timeZone))
  }

  // 울릴 시각 — 투영의 SQL 함수 하나(셀의 리마인더와 같은 셈 · 0072)
  const targets =
    wanted.length === 0
      ? []
      : await tx.query<{ i: number; target: string }>(
          `SELECT u.i::int AS i, reminder_target_at(u.s, u.vz, u.rz)::text AS target
             FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY AS u(s, vz, rz, i)`,
          [wanted.map((w) => w.start), wanted.map((w) => w.valueTimeZone), wanted.map((w) => w.timeZone)],
        )
  const targetOf = new Map(targets.map((t) => [t.i - 1, t.target]))

  const keyOf = (blockId: string, target: string, lead: number, zone: string): string => `${blockId}|${target}|${lead}|${zone}`
  const want = new Map<string, { w: ChipReminderWant; target: string }>()
  wanted.forEach((w, i) => {
    const target = targetOf.get(i)
    if (target === undefined) return
    want.set(keyOf(w.blockId, target, w.leadMinutes, w.timeZone), { w, target })
  })

  const current = first
    ? []
    : await tx.query<Existing>(
        `SELECT id, block_id, target_at::text AS target_at, timezone, lead_minutes
           FROM reminder WHERE page_id = $1 AND property_id IS NULL ORDER BY created_at, id`,
        [pageId],
      )
  const have = new Set<string>()
  const toDelete: string[] = []
  for (const row of current) {
    const key = keyOf(row.block_id, row.target_at, row.lead_minutes, row.timezone)
    // 문서에 없는 행 · 같은 값의 겹친 행(둘째부터)은 지운다
    if (!want.has(key) || have.has(key)) toDelete.push(row.id)
    else have.add(key)
  }
  if (toDelete.length > 0) await tx.query(`DELETE FROM reminder WHERE id = ANY($1::uuid[])`, [toDelete])

  let inserted = 0
  for (const [key, { w, target }] of want) {
    if (have.has(key)) continue
    await tx.query(
      `INSERT INTO reminder (id, workspace_id, block_id, page_id, property_id, target_at, timezone, lead_minutes, fire_at,
                             recipient_ids, fired_at, created_by)
       SELECT $1, $2, $3, $4, NULL, t.target, $6, $7, t.target - make_interval(mins => $7), ARRAY[$8::uuid],
              CASE WHEN t.target - make_interval(mins => $7) > now() THEN NULL ELSE now() END, $8
         FROM (SELECT $5::timestamptz AS target) t`,
      [randomUUID(), ctx.workspaceId, w.blockId, pageId, target, w.timeZone, w.leadMinutes, ctx.userId],
    )
    inserted += 1
  }
  return { inserted, deleted: toDelete.length, kept: have.size }
}
