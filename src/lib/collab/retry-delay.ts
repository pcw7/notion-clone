/**
 * 다시 붙기 간격의 흩뜨림 — RJ-1 (F-04-01 · HANDOFF §7 "다시 붙는 간격에 흩뜨림이 없다")
 *
 * 서버가 판정하지 못해(`unavailable`) 한 워크스페이스의 연결을 한꺼번에 닫으면, 모두 같은 간격(1s · 2s · 4s …)으로 다시 붙어
 * 같은 순간에 서버로 몰린다. 간격의 **절반 ~ 전부** 사이에서 고르게 고른다("equal jitter") — 절반은 지켜서 두 배씩 늘어나는
 * 물러남(backoff)은 그대로 두고, 나머지 절반으로 같은 때에 닫힌 연결들을 흩어 놓는다.
 *
 * 이 파일은 순수하다 — 난수를 주입받아 단위 시험이 정해진 값을 본다.
 */

/** `delayMs` 의 절반 ~ 전부 사이 정수(ms). `random` 은 [0, 1) — 기본 `Math.random`. 0 이하 · 유한하지 않은 값은 0. */
export function jitteredDelay(delayMs: number, random: () => number = Math.random): number {
  if (!Number.isFinite(delayMs) || delayMs <= 0) return 0
  const r = random()
  const unit = Number.isFinite(r) ? Math.min(Math.max(r, 0), 1) : 1
  const half = delayMs / 2
  return Math.round(half + half * unit)
}
