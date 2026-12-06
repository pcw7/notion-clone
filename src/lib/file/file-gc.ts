/**
 * 아무도 가리키지 않는 파일의 정리 작업 (GC-1 · F-09-08 · 불변식 FS1 · 공용 스케줄러 `file_gc`)
 *
 * 정본: 00-canonical-data-model.md §3.10 `file` · [보강 GC-1] · 마이그레이션 0189
 *
 * 세션 없이 도는 **시스템 주체**다(스케줄러 — 권한을 묻지 않는다). 지우는 것은 줄 **둘**이다 — `file` 의 행과 저장소의 바이트.
 *
 *   · **시계는 "참조가 0 이 된 때"**(`file.unreferenced_at` — 트리거가 쓴다)다. `created_at` 이 아니다 — 오래된 파일의 마지막 블록을 방금
 *     지웠으면(실행 취소) 바로 지우면 안 된다. 유예는 7일(`FILE_GC_GRACE_DAYS`).
 *   · **`ref_count` 밖의 참조를 빼고 지운다**(정본 [보강 GC-1] 의 표):
 *       - `custom_emoji.file_id` — 지운 이모지도 줄이 남고(`deleted_at`) 쓰인 곳은 id 로 가리킨다(FK 이기도 하다)
 *       - `ai_chat_attachment.source_file_id` — FK 가 **ON DELETE CASCADE** 라 지우면 대화의 첨부 줄까지 사라진다. 그 줄은 자기 정리 잡
 *         (`ai_chat_file_gc`)이 지운다 — 그 뒤 이 잡이 줍는다
 *     `api_file_upload.file_id` 는 FK 지만 **줄을 함께 지운다** — 만료된 올리기 · 붙었다가 떨어진 올리기 세션은 지우는 잡이 없어(0150 ③)
 *     두면 파일이 영영 남는다. 유예(7일)가 만료(1시간)보다 길어 살아 있는 세션은 이 길에 오지 않는다.
 *   · **줄 먼저 → 커밋 → 바이트**. 반대로 하면 줄이 없는 바이트를 가리킨다. 바이트 지우기가 실패하면 객체가 새는 것뿐이다(`leaked` 로
 *     세고 넘어간다 — 줄이 없어 다음 판이 다시 줍지도 않는다. 운영자가 로그로 본다).
 *   · 워크스페이스 저장 용량을 `file` 에서 세는 곳은 없다(`SUM(size_bytes)` 없음) — 따로 줄일 것이 없다.
 *
 * 한 판에 `FILE_GC_BATCH` 줄 — 남았으면 `more`(스케줄러가 1분 뒤 다시 · 다 했으면 한 시간 뒤). 시각은 실행기의 `now` 하나(SQL 의
 * `now()` 를 쓰지 않는다). **멱등 · 두 워커가 함께 돌아도 된다** — 고를 때 `FOR UPDATE SKIP LOCKED`, **잠근 뒤 조건 전체를 다시 건다**
 * (그사이 다시 참조됐으면 지우지 않는다) · 두 번 돌면 둘째 판은 할 것이 없다.
 *
 * 남는 위험: 줄을 지운 뒤에 같은 id 를 다시 참조하는 쓰기(7일 넘게 열어 둔 탭의 실행 취소)는 부서진 그림이 된다 — 유예가 줄인다.
 */

import { withTransaction, type Tx } from '../db/tx.ts'
import { fileStorage } from './storage.ts'

/** 참조가 0 이 된 뒤 지우기까지의 유예(일). */
export const FILE_GC_GRACE_DAYS = 7
/** 한 판에 지우는 줄. */
export const FILE_GC_BATCH = 200

const DAY_MS = 24 * 60 * 60_000

/** `blocked` — 목록에 없던 FK 참조가 있어 지우지 않고 건너뛴 파일(같은 판의 나머지는 진행한다). */
export type FileGcResult = { readonly deleted: number; readonly leaked: number; readonly blocked: number; readonly more: boolean }

/**
 * 지울 조건 — `f` 가 파일 줄이다. 고를 때와 지우기 직전에 **같은 것**을 쓴다(잠근 뒤 다시 보기).
 * `$1` = 이 시각 이전에 0 이 된 것(`now − 유예`).
 */
const DOOMED = `f.ref_count = 0 AND f.unreferenced_at IS NOT NULL AND f.unreferenced_at < $1
  AND NOT EXISTS (SELECT 1 FROM custom_emoji e WHERE e.file_id = f.id)
  AND NOT EXISTS (SELECT 1 FROM ai_chat_attachment a WHERE a.source_file_id = f.id)`

export async function runFileGc(
  now: Date,
  options: {
    readonly batch?: number
    /** 시험용 — 고르고 잠근 뒤, 지우기 직전에 불린다(그 사이 일어난 일을 흉내 낸다). */
    readonly afterPick?: (tx: Tx, ids: readonly string[]) => Promise<void>
    /** 시험용 — 다시 확인한 뒤, 줄을 지우기 직전에 같은 트랜잭션에서 불린다(목록에 없던 FK 참조가 그 자리에 생긴 것을 흉내 낸다). */
    readonly beforeDelete?: (tx: Tx, ids: readonly string[]) => Promise<void>
  } = {},
): Promise<FileGcResult> {
  const batch = options.batch ?? FILE_GC_BATCH
  const before = new Date(now.getTime() - FILE_GC_GRACE_DAYS * DAY_MS)

  const keys = await withTransaction(async (tx) => {
    const picked = await tx.query<{ id: string }>(
      `SELECT f.id FROM file f
        WHERE ${DOOMED}
        ORDER BY f.unreferenced_at, f.id
        LIMIT $2
        FOR UPDATE OF f SKIP LOCKED`,
      [before, batch],
    )
    const ids = picked.map((r) => r.id)
    if (ids.length === 0) return { storageKeys: [] as string[], blocked: 0, picked: 0 }
    if (options.afterPick !== undefined) await options.afterPick(tx, ids)
    // 잠근 뒤 조건 전체를 다시 건다 — 새 문장이라 그사이 커밋된 참조가 보인다
    const doomed = await tx.query<{ id: string }>(`SELECT f.id FROM file f WHERE f.id = ANY($2::uuid[]) AND ${DOOMED}`, [before, ids])
    const doomedIds = doomed.map((r) => r.id)
    if (doomedIds.length === 0) return { storageKeys: [] as string[], blocked: 0, picked: ids.length }
    if (options.beforeDelete !== undefined) await options.beforeDelete(tx, doomedIds)
    // 줄마다 SAVEPOINT 안에서 — 목록에 없던 FK 참조(RESTRICT · NO ACTION)가 있는 파일은 그 줄만 건너뛴다(FK 가 "모르는 참조가 있으면
    // 지우지 않는다" 의 안전망이다). CASCADE FK 는 안전망이 아니다 — 위 DOOMED 에서 명시적으로 뺀다. 다른 오류는 던진다.
    const storageKeys: string[] = []
    let blocked = 0
    for (const id of doomedIds) {
      await tx.query(`SAVEPOINT file_gc_one`)
      try {
        // 공개 API 올리기 세션(FK) — 파일과 함께 간다
        await tx.query(`DELETE FROM api_file_upload WHERE file_id = $1`, [id])
        const removed = await tx.query<{ storage_key: string }>(`DELETE FROM file WHERE id = $1 RETURNING storage_key`, [id])
        await tx.query(`RELEASE SAVEPOINT file_gc_one`)
        for (const r of removed) storageKeys.push(r.storage_key)
      } catch (e) {
        if ((e as { code?: string }).code !== '23503') throw e
        await tx.query(`ROLLBACK TO SAVEPOINT file_gc_one`)
        blocked += 1
        console.warn(`[file-gc] 다른 표가 가리켜 지우지 않았다(FK): ${id} — ${String((e as { constraint?: string }).constraint ?? e)}`)
      }
    }
    return { storageKeys, blocked, picked: ids.length }
  })

  // 줄을 지운 트랜잭션이 커밋된 **뒤에** 바이트를 지운다
  let leaked = 0
  for (const key of keys.storageKeys) {
    try {
      await fileStorage().remove(key)
    } catch (e) {
      leaked += 1
      console.warn(`[file-gc] 바이트를 지우지 못했다(고아): ${key} — ${String(e)}`)
    }
  }
  return { deleted: keys.storageKeys.length, leaked, blocked: keys.blocked, more: keys.picked === batch && keys.storageKeys.length > 0 }
}
