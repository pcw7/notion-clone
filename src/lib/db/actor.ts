/**
 * 트랜잭션의 행위자 — DB 가 "누가 · 어느 길로" 를 알게 한다 (60번 트랙 AC-4 · F-14-14)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑪ ⑫ [AC-4] · 마이그레이션 0159
 *
 * 개인 토큰의 행위는 **그 사람**의 것이다(⑪ — 봇 행이 없다 · 같은 `user_id`). 다른 것은 길뿐이라, 그 길을 DB 가 트랜잭션마다 안다:
 *
 *   · 공개 API 의 문(`v1Route`)이 토큰 컨텍스트로 핸들러를 부를 때 `asActorOf(ctx, …)` 로 묶는다 — 토큰 컨텍스트가 명령에 닿는 길은
 *     그 하나다(웹훅 워커는 읽기만 한다).
 *   · 그 안에서 여는 쓰기 트랜잭션마다 `withTransaction`(`tx.ts` — 쓰기 `BEGIN` 을 여는 유일한 자리)이 `notion.actor_kind = 'api_token'` 과
 *     `notion.actor_token`(토큰 행 id)을 **트랜잭션 범위로** 적는다(`stampActor`). 트랜잭션 밖의 한 문장 쓰기(`pool.ts` `query`)는 같은
 *     함수로 짧은 트랜잭션에 감싼다. 명령은 아무것도 하지 않는다 — 잊을 수 없다.
 *   · DB 는 그것으로 둘을 한다: 사람 전용 표(계정 · 세션 · 토큰 · 멤버 · 요금제)의 쓰기를 거부하고(`tg_human_only_actor`), "API 로" 의
 *     표지 칸(`block.last_edited_via_api` · `comment.via_api` · `doc_update.via_api` · `activity_event.via_api` · 감사의 토큰 id)을
 *     기본값 · 트리거로 채운다.
 *
 * 비어 있으면 사람이다(로그인 세션 · 가입 · 운영자 스크립트 · 워커). 읽기 전용 트랜잭션에는 적지 않는다(쓰지 않는다).
 */

import { AsyncLocalStorage } from 'node:async_hooks'

import type { SessionContext } from '../auth/session-context.ts'

/** 사람이 아닌 행위자 — 지금은 공개 API 의 개인 토큰 하나. */
export type DbActor = { readonly kind: 'api_token'; readonly tokenId: string }

const scope = new AsyncLocalStorage<DbActor>()

/** 이 컨텍스트의 행위자 — 개인 토큰이면 그 토큰, 아니면 null(사람 — 아무것도 적지 않는다). */
export function dbActorOf(ctx: Pick<SessionContext, 'apiToken'>): DbActor | null {
  return ctx.apiToken === undefined ? null : { kind: 'api_token', tokenId: ctx.apiToken.tokenId }
}

/** `fn` 안에서 여는 쓰기 트랜잭션이 이 컨텍스트의 행위자를 적는다. 토큰이 아니면 그대로 부른다. */
export function asActorOf<T>(ctx: SessionContext, fn: () => Promise<T>): Promise<T> {
  const actor = dbActorOf(ctx)
  return actor === null ? fn() : scope.run(actor, fn)
}

/** 지금 범위의 행위자 — 없으면 null(사람). */
export function currentDbActor(): DbActor | null {
  return scope.getStore() ?? null
}

/** 트랜잭션 범위로 적는 문장 — `$1` 종류 · `$2` 토큰 id. 트랜잭션이 끝나면 사라진다(연결을 돌려받는 다음 사람에게 새지 않는다). */
const SET_ACTOR_SQL = `SELECT set_config('notion.actor_kind', $1, true), set_config('notion.actor_token', $2, true)`

/**
 * **행위자를 적는 유일한 함수** — `BEGIN` 바로 뒤에 부른다. 범위가 없으면(사람) 아무것도 하지 않는다. 부르는 자리는 둘뿐이다:
 * `withTransaction`(`tx.ts` — 쓰기 트랜잭션) · 범위 안의 한 문장 쓰기(`pool.ts` `query` — 트랜잭션 밖의 쓰기도 잊지 않게 짧은
 * 트랜잭션으로 감싼다).
 */
export async function stampActor(client: { query(sql: string, params?: unknown[]): Promise<unknown> }): Promise<void> {
  const actor = currentDbActor()
  if (actor !== null) await client.query(SET_ACTOR_SQL, [actor.kind, actor.tokenId])
}
