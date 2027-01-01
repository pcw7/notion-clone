/**
 * "지금 들어올 수 있는 멤버십" 의 SQL 조각 (TM-1 · F-06-02 · 정본 §3.3 [보강 TM-1])
 *
 * 임시 멤버는 기한이 지나면 워커가 내보내기 전에도 활성이 아니다. `status = 'active'` 만 보는 곳은 그 사이(마지막 teamspace owner 라
 * 내보내지 못하면 계속) 새므로, 들여보내거나 내용을 내보내는 질의는 이 조각을 쓴다. 기한은 임시 멤버에게만 있다
 * (`ck_workspace_member_temporary_expires` · 0231) — `expires_at` 하나로 갈린다. 시각은 DB 가 견준다.
 */

const column = (alias: string, name: string): string => (alias === '' ? name : `${alias}.${name}`)

/** 기한이 지났다 — `alias` 는 `workspace_member` 의 별칭(없으면 빈 글). 임시가 아니면(`expires_at` NULL) 거짓. */
export function memberExpiredSql(alias: string): string {
  return `COALESCE(${column(alias, 'expires_at')} <= now(), false)`
}

/** 활성이고 기한이 지나지 않았다. */
export function liveMemberSql(alias: string): string {
  return `(${column(alias, 'status')} = 'active' AND NOT ${memberExpiredSql(alias)})`
}
