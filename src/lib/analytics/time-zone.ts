/**
 * 보는 사람의 시간대 — 분석 화면이 서버에 보내는 날의 경계 (61번 트랙 조회 분석 VA-2 · VA-3)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑦ — 저장은 UTC, 읽을 때 보는 사람의 시간대(IANA · 기본 UTC).
 */

/** 브라우저의 IANA 시간대 — 모르면 UTC. 서버가 모르는 이름이면(드물다) 화면이 UTC 로 한 번 더 부른다. */
export function browserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
  } catch {
    return 'UTC'
  }
}
