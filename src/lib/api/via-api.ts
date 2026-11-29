/**
 * "API 로" — 개인 토큰으로 한 일의 표지 (60번 트랙 AC-4 · F-14-14 · 정본 §3.2 [보강 AC-0] ⑪)
 *
 * 토큰의 행위는 그 사람의 것이라(봇 행이 없다) 이름은 그대로 두고 뒤에 길만 붙인다 — "박지민 (API 로)". 표지는 DB 가 채운다
 * (`db/actor.ts` · 0159). 화면 · CSV 가 모두 이 하나로 적는다(서버 · 브라우저 둘 다 부르는 순수 모듈).
 */

export const VIA_API_MARK = 'API 로'

/** 이름표 뒤에 "(API 로)" — `viaApi` 가 참일 때만. */
export function withViaApi(label: string, viaApi: boolean | undefined): string {
  return viaApi === true ? `${label} (${VIA_API_MARK})` : label
}
