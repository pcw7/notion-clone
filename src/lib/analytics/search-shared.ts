/**
 * 워크스페이스 분석 · 검색 · AI 탭의 순수 부분 — 검색어의 정규화 · 클릭률 · 1인당 AI 작업 (61번 트랙 조회 분석 VA-5 · F-17-02 · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-5] ① ③ ④
 *
 * 서버(기록 · 읽기 · CSV)와 화면(분석 패널)이 함께 쓴다 — 그래서 DB · node 모듈을 가져오지 않는다.
 */

/** 남기는 검색어의 길이 — 두 글자 미만은 남기지 않는다(한 글자는 치는 중이다) · 검색의 상한(`MAX_QUERY_LENGTH`)과 같은 200자까지. */
export const SEARCH_TERM_MIN = 2
export const SEARCH_TERM_MAX = 200

/**
 * 검색어의 정규화 — 같은 말을 같은 줄로 센다. 제어 문자는 공백으로 · 공백을 접고 · 양끝을 자르고 · NFC(풀어 쓴 한글 자모를 모아 쓴
 * 글자로) · 소문자(한국어 · 숫자는 그대로 · 소문자로 바꾸면 길이가 달라지는 글자가 있어 자르기 앞에 한다). 글자 수는 코드 포인트(DB 의
 * `char_length` 와 같다). 두 글자 미만이거나 글이 아니면 null — 남기지 않는다(0163 의 CHECK 가 같은 모양을 지킨다).
 */
export function normalizeSearchTerm(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const folded = raw.normalize('NFC').toLowerCase().normalize('NFC').replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim()
  const text = [...folded].slice(0, SEARCH_TERM_MAX).join('').trim()
  return [...text].length < SEARCH_TERM_MIN ? null : text
}

/** 클릭률(%) — 결과를 연 검색 / 검색 · 반올림한 정수. 검색이 없으면 0. */
export function clickRatePercent(opened: number, searches: number): number {
  return searches <= 0 ? 0 : Math.round((opened / searches) * 100)
}

/** 1인당 AI 작업 — 작업 / AI 를 쓴 멤버 · 소수 한 자리. 쓴 사람이 없으면 0. */
export function actionsPerMember(actions: number, members: number): number {
  return members <= 0 ? 0 : Math.round((actions / members) * 10) / 10
}
