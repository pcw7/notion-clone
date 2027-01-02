/**
 * 웹 게시 절의 문구 — 공유 패널 (게시 · 공유 6a-3 · F-06-08 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [정정] 웹 게시 · [보강] 공개 화면
 *
 * 서버의 실패 까닭(`PublishFailure`)을 사람의 말로. 모르는 까닭은 일반 문구다.
 */

/** 요금제가 만료를 허락하지 않을 때(10n-50 · 정본 [정정] 웹 게시 ⑬) — 지우기는 된다. */
export const EXPIRY_PLAN_NOTICE = '공개 링크의 만료는 Plus 이상의 요금제에서 정할 수 있습니다.'

const FAILURE: Readonly<Record<string, string>> = {
  not_found: '이 페이지를 찾을 수 없습니다.',
  forbidden: '전체 권한이 있어야 웹에 게시할 수 있습니다.',
  not_page: '페이지와 데이터베이스만 웹에 게시할 수 있습니다 — 템플릿은 게시하지 않습니다.',
  trashed: '휴지통의 페이지는 게시할 수 없습니다.',
  policy_disabled: '워크스페이스 정책이 웹 게시를 막았습니다.',
  publishing_blocked: '운영 정책에 따라 이 워크스페이스의 웹 게시가 막혔습니다.',
  not_published: '게시되어 있지 않습니다.',
  invalid_input: '바꾸지 못했습니다.',
  moderated: '운영 정책에 따라 공개가 내려진 페이지는 다시 게시할 수 없습니다.',
  invalid_slug: '슬러그는 영문 소문자 · 숫자 · 하이픈으로 60자까지입니다(예: about-us).',
  slug_taken: '이 워크스페이스의 다른 페이지가 쓰는 슬러그입니다.',
  plan_required: EXPIRY_PLAN_NOTICE,
}

const pad = (n: number) => String(n).padStart(2, '0')

/** 시각 → 그 시각의 이 브라우저 날짜(`YYYY-MM-DD`) — 날짜 칸의 값. */
export function localDayOf(iso: string): string {
  const at = new Date(iso)
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`
}

/** 날짜 칸의 값(`YYYY-MM-DD`) → 그날의 끝(이 브라우저의 23:59:59.999)의 ISO 시각 — "그날까지 열린다". 모양이 틀리면 null. */
export function endOfLocalDay(day: string): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (m === null) return null
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59, 999)
  return Number.isFinite(at.getTime()) ? at.toISOString() : null
}

/** 날짜 칸이 고를 수 있는 범위 — 오늘부터 365일 뒤까지(서버의 상한 1년 안 · 정본 ⑬). */
export function expiryDayRange(now: Date): { readonly min: string; readonly max: string } {
  const max = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 365)
  return { min: localDayOf(now.toISOString()), max: localDayOf(max.toISOString()) }
}

/** 만료 한 줄 — 없음 · 그날까지 · 지났다(게시되어 있어도 열리지 않는다 · 새로 정하거나 없애면 같은 주소로 다시 열린다). */
export function expiryLine(expiresAt: string | null, now: number): string {
  if (expiresAt === null) return '만료 없음 — 해제할 때까지 열립니다.'
  if (Date.parse(expiresAt) <= now) return '만료되었습니다 — 공개 주소가 열리지 않습니다. 새로 정하거나 없애면 같은 주소로 다시 열립니다.'
  return `${localDayOf(expiresAt)} 까지 열립니다.`
}

/** 운영자가 공개를 내렸을 때 — 소유자가 아는 길(정본 [보강] 모더레이션 조치 ⑤). 이의는 운영자에게(17 — 이의제기는 이메일). */
export const MODERATED_NOTICE =
  '운영 정책에 따라 이 페이지의 웹 공개가 내려졌습니다. 게시되어 있어도 열리지 않습니다. 이의가 있으면 운영자에게 문의하세요.'

/** 웹 게시를 막은 까닭의 한 줄(6b-3b) — 소유자 정책이면 설정에서 풀 수 있고, 운영자의 잠금이면 풀 수 없다. */
export function publishPolicyNotice(publishingBlocked: boolean): string {
  return publishingBlocked
    ? '운영 정책에 따라 이 워크스페이스의 웹 게시가 막혔습니다 — 게시한 페이지는 내려졌고, 설정으로 풀 수 없습니다. 이의가 있으면 운영자에게 문의하세요.'
    : '워크스페이스 정책이 웹 게시를 막았습니다. 게시된 주소도 지금은 열리지 않습니다.'
}

export function publishFailureMessage(reason: unknown): string {
  // 자기 칸만 — `FAILURE['constructor']` 는 객체 원형의 함수다(단위 검사가 잡았다)
  return typeof reason === 'string' && Object.hasOwn(FAILURE, reason) ? FAILURE[reason]! : '바꾸지 못했습니다.'
}

/** 게시하기 전에 무엇이 열리는지 — 하위 페이지가 함께 공개된다(06 *"all of its subpages will be published too"*). */
export const PUBLISH_HINT = '웹에 게시하면 주소를 아는 누구나 로그인 없이 이 페이지와 하위 페이지를 볼 수 있습니다.'

/**
 * 데이터베이스를 게시하기 전에(6a-2c-2 · 정본 [보강] 공개 화면 ⑩) — 첫 뷰의 표와 그 행이 열린다. 숨긴 열과 계산 열(관계형 · 롤업 · 수식)은
 * 보이지 않는다고 함께 말한다(게시한 사람이 무엇이 나가는지 안다).
 */
export const PUBLISH_DATABASE_HINT =
  '웹에 게시하면 주소를 아는 누구나 로그인 없이 첫 번째 뷰의 표와 그 행을 볼 수 있습니다. 숨긴 열과 관계형 · 롤업 · 수식 열은 보이지 않습니다.'

/** 복제 허용을 켰을 때의 안내(DU-2). */
export const DUPLICATE_HINT = '공개 화면에 보이는 내용만 복제됩니다. 이미 복제해 간 사본은 되돌릴 수 없습니다.'

/** 워크스페이스 정책이 복제를 막았을 때(DU-2) — 체크가 막힌 까닭. */
export const DUPLICATE_POLICY_NOTICE = '워크스페이스 설정에서 다른 워크스페이스로 복제하는 것을 막아 두었습니다.'

/** 암호 줄(UL-1). */
export const PASSWORD_PLACEHOLDER = '4~128자'
export const PASSWORD_HINT = '저장한 암호는 다시 보여 주지 않습니다.'
export const PASSWORD_SUBPAGE_HINT = '따로 게시한 하위 페이지의 주소는 그 게시의 암호만 묻습니다.'

/** 주소를 바꾸기 전에 — 옛 주소는 곧바로 닫힌다. */
export const ROTATE_WARNING = '주소를 바꾸면 지금 주소로는 더 이상 열리지 않습니다.'

/** 위 페이지의 게시로 공개된 페이지 — 볼 수 없는 위 페이지는 이름 없이. */
export function coveredMessage(title: string | null): string {
  if (title === null) return '위 페이지가 웹에 게시되어 이 페이지도 공개되어 있습니다.'
  const name = title.trim() === '' ? '제목 없음' : title.trim()
  return `위 페이지 "${name}" 이(가) 웹에 게시되어 이 페이지도 공개되어 있습니다.`
}

/** 공개 주소 — 이 앱의 주소 위에. */
export function publicUrlOf(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}/p/${token}`
}
