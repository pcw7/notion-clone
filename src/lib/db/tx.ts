/**
 * 트랜잭션 헬퍼.
 *
 * 계정 생성처럼 여러 테이블을 한 단위로 써야 하는 경로가 많다. 특히
 * `user` 와 `user_email` 은 순환 FK(DEFERRABLE INITIALLY DEFERRED)로 묶여 있어
 * **반드시 같은 트랜잭션 안에서** 삽입해야 한다.
 */

import type { PoolClient, QueryResultRow } from 'pg'
import { stampActor } from './actor.ts'
import { getPool, logSql, perfSqlEnabled } from './pool.ts'

/**
 * TX-1 — 시험(`node --test` 의 자식 프로세스 · `NODE_TEST_CONTEXT`)이거나 `TX_STRICT=1` 이면 한 트랜잭션에서 쿼리를 동시에 낼 때 던진다.
 * 앱 · 워커는 바꾸지 않는다(`TX_STRICT=0` 이면 시험에서도 끈다).
 */
const txStrict =
  process.env.TX_STRICT === '1' || (process.env.TX_STRICT !== '0' && process.env.NODE_TEST_CONTEXT !== undefined)

/** 트랜잭션 안에서만 쓰는 실행기. 풀이 아니라 고정된 커넥션을 쓴다. */
export type Tx = {
  /**
   * 읽기 전용 트랜잭션(`withReadTransaction`)이다. 요청 메모(`permissions/request-memo.ts` · 10l-1)는 이 표지가 있을 때만 쓴다 —
   * 쓰기 트랜잭션의 판정은 늘 자기 스냅샷에서 읽는다(HANDOFF §3.3-183).
   */
  readonly readOnly?: true
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T[]>
  queryOne<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T>
  queryMaybe<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<T | null>
  /** 부분 롤백이 필요할 때. 이름은 호출자가 관리한다. */
  savepoint<R>(name: string, fn: () => Promise<R>): Promise<R>
  /**
   * 커밋 직전에 할 쓰기를 미룬다(API-9 — 웹훅 아웃박스). 같은 `key` 의 것은 모아 `flush` 한 번으로 · 키는 처음 미룬 차례로 · 콜백이 정상
   * 반환한 뒤 COMMIT 바로 앞에서. `savepoint` 가 되돌려지면 그 안에서 미룬 것도 버린다 — 되돌린 일은 아무것도 남기지 않는다. 거부 · 롤백이면
   * 돌지 않는다. 읽기 전용 트랜잭션에는 없다.
   */
  readonly defer?: <T>(key: object, item: T, flush: (tx: Tx, items: readonly T[]) => Promise<void>) => void
}

/** 미룬 쓰기 — 한 판에 다 비운다. 비우는 일이 또 미루면 다음 판(다섯 판까지). */
type Deferred = { readonly key: object; readonly item: unknown }

function wrap(client: PoolClient, readOnly = false): { readonly tx: Tx; readonly flushDeferred: () => Promise<void> } {
  const deferred: Deferred[] = []
  const flushers = new Map<object, (tx: Tx, items: readonly unknown[]) => Promise<void>>()
  const tx = wrapClient(client, readOnly, deferred, flushers)
  const flushDeferred = async (): Promise<void> => {
    for (let round = 0; deferred.length > 0; round += 1) {
      if (round >= 5) throw new Error('미룬 쓰기가 끝나지 않는다')
      const batch = deferred.splice(0)
      const byKey = new Map<object, unknown[]>()
      for (const d of batch) {
        const list = byKey.get(d.key)
        if (list === undefined) byKey.set(d.key, [d.item])
        else list.push(d.item)
      }
      for (const [key, items] of byKey) await flushers.get(key)!(tx, items)
    }
  }
  return { tx, flushDeferred }
}

function wrapClient(
  client: PoolClient,
  readOnly: boolean,
  deferred: Deferred[],
  flushers: Map<object, (tx: Tx, items: readonly unknown[]) => Promise<void>>,
): Tx {
  // TX-1 — 이 클라이언트로 지금 도는 쿼리(SAVEPOINT 포함). 하나가 도는 중에 또 부르면 pg 8 은 줄을 세우며 경고하고 pg 9 는 오류다.
  let inFlight: string | null = null
  const guarded = async <R>(sql: string, go: () => Promise<R>): Promise<R> => {
    if (inFlight !== null) {
      if (txStrict) {
        throw new Error(
          `한 트랜잭션에서 쿼리를 동시에 냈다(Promise.all · map). 차례로 await 하라. 앞선 쿼리: "${inFlight.slice(0, 80)}" · 새 쿼리: "${sql.slice(0, 80)}"`,
        )
      }
      // 앱 · 워커는 지금처럼 pg 가 줄을 세운다(동작을 바꾸지 않는다)
    }
    if (inFlight !== null) return go()
    inFlight = sql
    try {
      return await go()
    } finally {
      inFlight = null
    }
  }
  // 계측(`PERF_SQL=1` · pool.ts) — 트랜잭션의 쿼리는 `tx:` 표지로
  const run = async <T extends QueryResultRow>(sql: string, params: readonly unknown[]): Promise<T[]> => {
    if (!perfSqlEnabled) return (await guarded(sql, () => client.query<T>(sql, params as unknown[]))).rows
    const startedAt = performance.now()
    const result = await guarded(sql, () => client.query<T>(sql, params as unknown[]))
    logSql(startedAt, result.rowCount, sql, 'tx:')
    return result.rows
  }
  return {
    ...(readOnly ? { readOnly: true as const } : {}),
    async query<T extends QueryResultRow = QueryResultRow>(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<T[]> {
      return run<T>(sql, params)
    },
    async queryOne<T extends QueryResultRow = QueryResultRow>(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<T> {
      const rows = await run<T>(sql, params)
      if (rows.length !== 1) throw new Error(`정확히 1행을 기대했지만 ${rows.length}행입니다.`)
      return rows[0]
    },
    async queryMaybe<T extends QueryResultRow = QueryResultRow>(
      sql: string,
      params: readonly unknown[] = [],
    ): Promise<T | null> {
      const rows = await run<T>(sql, params)
      if (rows.length > 1) throw new Error(`최대 1행을 기대했지만 ${rows.length}행입니다.`)
      return rows[0] ?? null
    },
    async savepoint(name, fn) {
      // 식별자는 파라미터화할 수 없으므로 형식을 강제한다
      if (!/^[a-z_][a-z0-9_]*$/.test(name)) {
        throw new Error(`savepoint 이름은 [a-z_][a-z0-9_]* 여야 합니다: ${name}`)
      }
      const mark = deferred.length
      await guarded(`SAVEPOINT ${name}`, () => client.query(`SAVEPOINT ${name}`))
      try {
        const r = await fn()
        await guarded(`RELEASE SAVEPOINT ${name}`, () => client.query(`RELEASE SAVEPOINT ${name}`))
        return r
      } catch (e) {
        await guarded(`ROLLBACK TO SAVEPOINT ${name}`, () => client.query(`ROLLBACK TO SAVEPOINT ${name}`))
        // 되돌린 일이 미룬 쓰기도 버린다
        deferred.length = mark
        throw e
      }
    },
    ...(readOnly
      ? {}
      : {
          defer<T>(key: object, item: T, flush: (tx: Tx, items: readonly T[]) => Promise<void>): void {
            if (!flushers.has(key)) flushers.set(key, flush as (tx: Tx, items: readonly unknown[]) => Promise<void>)
            deferred.push({ key, item })
          },
        }),
  }
}

/**
 * 콜백이 정상 반환하면 COMMIT, 던지면 ROLLBACK 한다.
 * 커넥션은 어떤 경우에도 풀에 반납된다.
 *
 * **행위자를 적는다**(AC-4 · `actor.ts` `stampActor`) — 공개 API 의 토큰 범위(`asActorOf`) 안이면 `BEGIN` 바로 뒤에 `notion.actor_kind` ·
 * `notion.actor_token` 을 트랜잭션 범위로 적는다. DB 가 사람 전용 표를 지키고 "API 로" 의 표지를 채운다(0159). 사람이면 적지 않는다.
 * 명령은 아무것도 하지 않는다 — 쓰기 트랜잭션은 모두 여기서 열린다(트랜잭션 밖의 한 문장 쓰기는 `pool.ts` 가 같은 함수로 감싼다).
 */
export async function withTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN')
    await stampActor(client)
    const { tx, flushDeferred } = wrap(client)
    const result = await fn(tx)
    await flushDeferred()
    await client.query('COMMIT')
    return result
  } catch (e) {
    // 롤백 실패가 원래 예외를 가리지 않게 한다
    await client.query('ROLLBACK').catch((rollbackErr) => {
      console.error('[db] ROLLBACK 실패:', rollbackErr.message)
    })
    throw e
  } finally {
    client.release()
  }
}

/** `withCommandTransaction` 이 롤백을 일으키려고 안에서 던지는 표식. 밖으로 나가지 않는다. */
class CommandRejected<T> extends Error {
  readonly result: T
  constructor(result: T) {
    super('command rejected')
    this.result = result
  }
}

/**
 * **명령**을 위한 트랜잭션 — 콜백이 `{ ok: false }` 를 돌려주면 **ROLLBACK** 하고 그 값을 그대로 돌려준다.
 *
 * 이 저장소의 명령은 거부를 던지지 않고 값으로 돌려준다(`{ ok: false, reason }`). `withTransaction` 은 "정상 반환 =
 * COMMIT" 이라 **쓴 뒤에 거부를 돌려주면 그 쓰기가 커밋된다.** 실제로 둘이 그랬다:
 *
 *   · `group.ts` `moveRow` — 셀을 쓰고 옛 자리를 지운 **뒤에** `beforeRowId` 를 검사했다. 화면이 낡아서 거부된 이동이
 *     셀 값은 바꿔 놓은 채 `not_found` 를 돌려줬고, 화면은 낙관적 이동을 되돌려 서버와 어긋났다(#103 이 재현 · 수정)
 *   · `relation.ts` `addRelationProperty` — 첫 프로퍼티를 넣은 뒤 역방향의 이름이 겹치면 반쪽짜리 relation 이 남았다
 *
 * 검사를 쓰기 앞에 두는 것이 먼저다(헛된 쓰기도 없다). 이것은 그 규율이 깨졌을 때의 **안전망**이다 — 거부된 명령은 어떤
 * 경우에도 아무것도 바꾸지 않는다.
 *
 * ⚠ 거부하면서도 **남겨야 하는 것**이 있는 명령에는 쓰지 않는다(로그인 코드의 실패 횟수처럼). 그건 `withTransaction` 이다.
 */
export async function withCommandTransaction<T extends { readonly ok: boolean }>(
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  try {
    return await withTransaction(async (tx) => {
      const result = await fn(tx)
      if (!result.ok) throw new CommandRejected(result)
      return result
    })
  } catch (e) {
    if (e instanceof CommandRejected) return e.result as T
    throw e
  }
}

/** `withRolledBackTransaction` 이 롤백을 일으키려고 안에서 던지는 표식. 밖으로 나가지 않는다. */
class RolledBack<T> extends Error {
  readonly value: T
  constructor(value: T) {
    super('rolled back')
    this.value = value
  }
}

/**
 * **해 보고 되돌리는** 트랜잭션 — 콜백의 쓰기를 늘 ROLLBACK 하고 콜백이 돌려준 값만 돌려준다.
 *
 * 미리보기(이동 · 7c-13)가 쓴다: 실제 명령을 트랜잭션 안에서 돌린 뒤 그 결과를 읽고 버린다. 같은 코드로 미리 보므로
 * 미리보기와 명령이 어긋날 수 없다. 커밋하지 않으므로 트리거의 `pg_notify` 도 나가지 않는다. 쓰기 잠금은 잡는다 —
 * 같은 행을 건드리는 명령은 그동안 기다린다.
 */
export async function withRolledBackTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    await withTransaction(async (tx) => {
      throw new RolledBack(await fn(tx))
    })
  } catch (e) {
    if (e instanceof RolledBack) return e.value as T
    throw e
  }
  throw new Error('withRolledBackTransaction: 콜백이 돌아오지 않았다')
}

/**
 * 읽기 전용 트랜잭션. 스냅샷 일관성이 필요한 조회에 쓴다
 * (예: 권한 판정과 그 결과로 읽는 데이터가 같은 시점이어야 할 때).
 *
 * ★ **REPEATABLE READ** 다. PostgreSQL 의 기본(READ COMMITTED)은 **문장마다** 새 스냅샷을
 *   찍어서, `readableScopes` 를 읽은 뒤 행을 읽는 사이에 커밋된 권한 변경이 섞였다 — 이 머리말의
 *   약속이 지켜지지 않고 있었다. `tx.db.test.ts` 가 먼저 재현했다(두 문장 사이에 커밋한 행이 보였다).
 *   REPEATABLE READ 는 첫 문장의 스냅샷을 끝까지 쓴다. 읽기 전용 트랜잭션은 직렬화 실패가 나지
 *   않으므로 재시도 루프가 필요 없다.
 */
export async function withReadTransaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  const client = await getPool().connect()
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const result = await fn(wrap(client, true).tx)
    await client.query('COMMIT')
    return result
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {})
    throw e
  } finally {
    client.release()
  }
}
