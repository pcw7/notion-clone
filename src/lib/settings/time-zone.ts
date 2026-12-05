/**
 * 보는 사람의 시간대 — 쿠키 하나 (그룹 버킷 트랙 B-3 · 정본 §3.6 [보강] `view.group_by` 의 [보강 B-3] ①)
 *
 * 상대 날짜 그룹(오늘 · 어제 · 지난 7일 …)의 "오늘"은 보는 사람의 것이다. 서버 렌더는 브라우저의 시간대를 모르므로 브라우저가 자기 IANA
 * 시간대를 쿠키로 알린다(`time-zone-cookie.tsx` — 워크스페이스 화면에 들어올 때마다). 접근성 설정(`device-preferences.ts`)처럼 기기의 것이다 —
 * 계정 설정이 아니다(출장지에서는 그곳의 오늘). 이 모듈은 브라우저 · 서버가 함께 읽는다(DOM · next/headers 없음).
 */

export const TIME_ZONE_COOKIE = 'nc_tz'
/** 쿠키의 수명 — 기기 설정과 같다(400일 · 브라우저의 상한). */
const MAX_AGE = 60 * 60 * 24 * 400
/** IANA 이름의 느슨한 모양(`Asia/Seoul` · `America/Argentina/Buenos_Aires` · `UTC`) — 진짜인지는 `Intl` 이 본다. */
const SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/

/** 쓸 수 있는 시간대면 그것, 아니면 UTC. */
export function normalizeTimeZone(raw: string | undefined | null): string {
  if (typeof raw !== 'string' || raw.length > 64 || !SHAPE.test(raw)) return 'UTC'
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw })
    return raw
  } catch {
    return 'UTC'
  }
}

/** 계정 설정 `account.time_zone` 의 "기기를 따른다" 값(기본 · 정본 [보강 LR-1]). */
export const TIME_ZONE_AUTO = 'auto'

/** 진짜 IANA 시간대 이름인가 — `normalizeTimeZone` 과 달리 틀리면 false(설정 쓰기가 거부하려고 묻는다). `auto` 는 이름이 아니다. */
export function isKnownTimeZone(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 64 || !SHAPE.test(raw)) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: raw })
    return true
  } catch {
    return false
  }
}

/** `account.time_zone` 에 쓸 수 있는 값인가 — `auto` 이거나 진짜 시간대 이름. */
export const isTimeZoneSetting = (raw: unknown): raw is string => raw === TIME_ZONE_AUTO || isKnownTimeZone(raw)

/**
 * 보는 사람의 시간대 — **계정 설정이 기기(쿠키)보다 이긴다**(정본 [보강 LR-1] ②). 설정이 이름이면 그것, `auto`(또는 모르는 값)면 쿠키,
 * 쿠키도 없거나 틀리면 UTC. 순수 함수 — 해석 순서의 진실은 여기 하나다.
 */
export function resolveTimeZone(setting: unknown, cookie: string | undefined | null): string {
  return isKnownTimeZone(setting) ? setting : normalizeTimeZone(cookie)
}

/**
 * 클라이언트가 푸는 "보는 사람의 시간대"(LR-2) — 서버의 `resolveTimeZone` 과 **같은 순서**다(설정의 이름 > 기기 > UTC). 서버가 쿠키(= 기기의
 * 시간대라는 사실)로 읽는 자리에 브라우저는 기기를 직접 넣는다. 두 쪽이 같은 순서라야 "오늘" 이 어긋나지 않는다.
 */
export function resolveClientTimeZone(setting: unknown, device: string | undefined | null): string {
  return resolveTimeZone(setting, device)
}

/** 브라우저가 쓰는 쿠키 한 줄. */
export function timeZoneCookie(timeZone: string): string {
  return `${TIME_ZONE_COOKIE}=${encodeURIComponent(normalizeTimeZone(timeZone))}; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax`
}

/** `document.cookie` 에서 지금 값 — 없으면 null. */
export function timeZoneFromCookieHeader(header: string): string | null {
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=')
    if (name === TIME_ZONE_COOKIE) {
      try {
        return decodeURIComponent(rest.join('='))
      } catch {
        return null
      }
    }
  }
  return null
}
