/**
 * 날짜의 셈과 "오늘 · 내일 · 어제" — 날짜 멘션과 날짜 칸의 상대 표기(DF-1)가 같이 쓴다.
 *
 * 따로 둔 까닭(DF-2): 날짜 칸의 글(`date-format.ts`)이 데이터베이스 화면의 첫 JS 에 실린다 — 멘션 모듈 전체를 끌고 오지 않는다.
 */

const YMD = /^(\d{4})-(\d{2})-(\d{2})/
const pad = (n: number): string => String(n).padStart(2, '0')

/** `YYYY-MM-DD` 에 `days` 일을 더한다(음수 가능) — 달력으로 센다(UTC 로 굴려 서머타임에 흔들리지 않는다). */
export function addDays(ymd: string, days: number): string {
  const m = YMD.exec(ymd)
  if (m === null) return ymd
  const t = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + days))
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}

/** 오늘 · 내일 · 어제면 그 말, 아니면 null. */
export function nearDayWord(day: string, today: string): '오늘' | '내일' | '어제' | null {
  if (day === today) return '오늘'
  if (day === addDays(today, 1)) return '내일'
  if (day === addDays(today, -1)) return '어제'
  return null
}
