/**
 * 편집 시각의 글 — 순수 함수(ED-1 · ED-3 · 정본 §3.4 [보강 ED-3] ①). `edit-info.ts`(서버)에서 떼어 냈다 — 휴지통 창(브라우저 · TF-1)도 같은
 * 함수를 쓴다. 서버 모듈을 끌고 오지 않는다.
 */

/** 시각 — 열람자의 시간대로 · 날짜와 시각(한국어 · 분까지 — 11 *"타임스탬프는 분 단위로 내림"*). */
export function formatEditStamp(at: Date, timeZone: string): string {
  return editStampFormatter(timeZone).format(at)
}

/** `formatEditStamp` 의 서식기 — 시각을 많이 쓰는 곳(내보내기의 댓글 수천 개 · EX-6)은 한 번 만들어 돌려 쓴다(만드는 값이 쓰는 값의 수십 배다). */
export function editStampFormatter(timeZone: string): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat('ko-KR', { dateStyle: 'medium', timeStyle: 'short', timeZone })
}

/** 해당 시간대의 달력 날짜(Y-M-D)를 하루 단위 정수로 — 하루 차이를 구할 때 쓴다. */
function zonedDayNumber(d: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d)
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value)
  return Math.floor(Date.UTC(get('year'), get('month') - 1, get('day')) / 86_400_000)
}

/**
 * 가까운 편집은 상대로(37번 트랙 ED-3 · 정본 §3.4 [보강 ED-3] ①) — 1분 안 "방금"(앞날도) · 1시간 안 "N분 전" ·
 * 열람자의 오늘 "오늘 오후 3:21" · 어제 "어제 오후 3:21" · 그보다 오래면 절대 시각. 오늘 · 어제는 **열람자 시간대의 날짜**로 가른다.
 */
export function formatEditStampRelative(at: Date, now: Date, timeZone: string): string {
  const diff = now.getTime() - at.getTime()
  if (diff < 60_000) return '방금'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}분 전`
  const days = zonedDayNumber(now, timeZone) - zonedDayNumber(at, timeZone)
  if (days === 0 || days === 1) {
    const time = new Intl.DateTimeFormat('ko-KR', { timeStyle: 'short', timeZone }).format(at)
    return `${days === 0 ? '오늘' : '어제'} ${time}`
  }
  return formatEditStamp(at, timeZone)
}
