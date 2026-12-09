/**
 * 날짜 값 `{ start, end, time_zone }` 의 검증 — DB 날짜 속성(`database/property-types.ts`)과 본문의 날짜 멘션
 * (`rich-text.ts` · RM-1)이 **같은 함수**를 쓴다. 두 곳이 따로 날짜를 판정하면 한쪽에서 받은 값이 다른 쪽에서 거부된다.
 *
 * 이 파일은 의존이 없다(`rich-text.ts` 와 `property-types.ts` 가 둘 다 불러도 순환하지 않는다).
 */

export type DateIssue = { path: string; message: string }

export const ISO_DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/

/** IANA 타임존 이름의 느슨한 형태. 목록을 들고 있지 않다(플랫폼이 안다). */
export const TIME_ZONE = /^[A-Za-z]+(?:[/_+-][A-Za-z0-9_+-]+)*$/

/** 타임존 이름의 길이 상한 — 가장 긴 IANA 이름도 이보다 짧다. */
export const MAX_TIME_ZONE = 64

/**
 * 날짜를 해석한다. **달력 유효성을 직접 본다.**
 *
 * `new Date()` 에 맡기면 안 되는 이유를 실측했다:
 *
 *   new Date('2026-02-30')  →  2026-03-02T00:00:00.000Z   ← 조용히 굴러간다
 *   new Date('2026-13-01')  →  Invalid Date
 *   new Date('2026-01-32')  →  Invalid Date
 *
 * 월·일이 1~12 / 1~31 범위 **안**이면서 그 달에 없는 날(2월 30일, 4월 31일)은
 * 다음 달로 굴러간다. 즉 사용자가 입력한 날짜와 저장되는 날짜가 달라진다 —
 * 가장 알아채기 어려운 종류의 데이터 손상이다.
 *
 * 그래서 Y-M-D 를 문자열에서 직접 꺼내 그 달의 일수와 비교한다. 타임존 오프셋이
 * 붙은 문자열에서도 안전하다 — UTC 컴포넌트와 비교하는 방식은 오프셋 때문에
 * 어긋나지만, 이 방식은 적힌 날짜 그대로를 본다.
 */
export function parseDate(raw: string): Date | null {
  const ymd = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw)
  if (ymd === null) return null
  const year = Number(ymd[1])
  const month = Number(ymd[2])
  const day = Number(ymd[3])
  if (month < 1 || month > 12 || day < 1) return null
  // 0 일을 달라고 하면 전달의 마지막 날이 나온다 — 그것이 그 달의 일수다.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  if (day > daysInMonth) return null

  const d = new Date(raw)
  return Number.isNaN(d.getTime()) ? null : d
}

/** 날짜 멘션의 `plain_text` — `start`(범위면 `start → end`). 익스포트 · 검색 · AI 읽기가 그대로 글자를 얻는다(RM-1). */
export function datePlainText(start: string, end?: string | null): string {
  return end === undefined || end === null || end === '' ? start : `${start} → ${end}`
}

/**
 * `{ start, end?, time_zone? }` 객체가 계약을 지키는가. `path` 는 객체 자리의 경로(오류 경로의 머리).
 * 빈 배열이면 통과.
 */
export function validateDateObject(obj: Record<string, unknown>, path: string): DateIssue[] {
  const issues: DateIssue[] = []

  if (typeof obj.start !== 'string' || !ISO_DATE.test(obj.start)) {
    issues.push({ path: `${path}.start`, message: 'ISO 8601 날짜여야 합니다' })
  }
  if (obj.end !== undefined && obj.end !== null) {
    if (typeof obj.end !== 'string' || !ISO_DATE.test(obj.end)) {
      issues.push({ path: `${path}.end`, message: 'ISO 8601 날짜여야 합니다' })
    }
  }
  if (obj.time_zone !== undefined && obj.time_zone !== null) {
    if (typeof obj.time_zone !== 'string' || obj.time_zone.length > MAX_TIME_ZONE || !TIME_ZONE.test(obj.time_zone)) {
      issues.push({ path: `${path}.time_zone`, message: 'IANA 타임존 이름이어야 합니다' })
    }
  }
  if (issues.length > 0) return issues

  // 범위가 거꾸로면 `ck_ppv_date_range` 가 INSERT 를 거부한다. 여기서 먼저
  // 잡아 "왜 저장이 안 되는지 모르는" 500 대신 필드별 오류를 준다.
  const start = parseDate(obj.start as string)
  const end = typeof obj.end === 'string' ? parseDate(obj.end) : null
  if (start === null) {
    return [{ path: `${path}.start`, message: '해석할 수 없는 날짜입니다' }]
  }
  if (typeof obj.end === 'string' && end === null) {
    return [{ path: `${path}.end`, message: '해석할 수 없는 날짜입니다' }]
  }
  if (end !== null && end.getTime() < start.getTime()) {
    return [{ path, message: '끝이 시작보다 앞설 수 없습니다' }]
  }
  return []
}
