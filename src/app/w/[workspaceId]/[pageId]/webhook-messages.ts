/**
 * 페이지 웹훅 칸의 글자 — 거절 · 상태 · 마지막 배달 (히스토리 · 활동 4e-3 · F-11-19 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강] 페이지 웹훅 — 화면 ⓘ ⓙ
 */

import type { OutboundUrlProblem } from '@/lib/net/outbound'

/** 걸기 전에 알리는 한 줄(정본 ⓘ — 11 *"연결 시 경고 필수"*). */
export const WEBHOOK_NOTICE = '이 페이지와 아래 페이지(권한이 같은 곳)의 활동이 — 제목 · 사람 이름 · 무엇을 했는지 — 이 주소로 나갑니다.'

/** 소유자가 워크스페이스의 웹훅을 껐다(10n-70) — 칸 위의 안내 · 걸기 거절이 같은 말이다. */
export const WEBHOOKS_OFF_NOTICE = '이 워크스페이스는 웹훅을 껐습니다 — 걸린 웹훅도 보내지 않습니다. 소유자가 설정 → 보안에서 다시 켤 수 있습니다.'

const PROBLEMS: Record<OutboundUrlProblem, string> = {
  invalid: '올바른 주소가 아닙니다.',
  too_long: '주소가 너무 깁니다.',
  not_https: 'https 주소만 받습니다.',
  credentials: '주소에 사용자 이름 · 비밀번호를 넣을 수 없습니다.',
  port: '기본 포트(443)만 받습니다.',
  private_host: '내부 주소로는 보낼 수 없습니다.',
}

const ERRORS: Record<string, string> = {
  too_many: '이 페이지에는 웹훅을 5개까지 걸 수 있습니다.',
  forbidden: '이 페이지의 전체 권한이 있어야 웹훅을 다룰 수 있습니다.',
  not_found: '이 페이지를 찾을 수 없습니다.',
  row_page: '데이터베이스 행에는 웹훅을 걸 수 없습니다.',
  webhooks_disabled: WEBHOOKS_OFF_NOTICE,
  too_many_tests: '시험은 30초에 한 번만 보낼 수 있습니다.',
}

/** 거절의 까닭 — 주소 모양이면 그 까닭을, 아니면 오류를. */
export function webhookErrorMessage(error: string | undefined, problem: string | undefined): string {
  if (error === 'invalid_url') return PROBLEMS[problem as OutboundUrlProblem] ?? PROBLEMS.invalid
  return ERRORS[error ?? ''] ?? '웹훅을 바꾸지 못했습니다.'
}

/** 상태(정본 ⓙ) — 켜짐 · 멈춤(직접) · 멈춤(실패가 이어져). */
export function webhookStateLabel(paused: { readonly reason: string } | null): string {
  if (paused === null) return '켜짐'
  return paused.reason === 'failures' ? '멈춤 — 보내기가 계속 실패했습니다' : '멈춤'
}

/** 시험 보내기의 결과 한 줄(WH-2) — 연결 실패의 세부는 말하지 않는다(서버도 주지 않는다). */
export function testResultLabel(outcome: string | undefined, httpStatus: number | null | undefined): string {
  if (outcome === 'sent') return `보냈습니다(${httpStatus ?? '-'})`
  if (outcome === 'http_error') return httpStatus == null ? '상대가 오류를 돌려줬습니다' : `상대가 ${httpStatus} 을 돌려줬습니다`
  if (outcome === 'blocked') return '보낼 수 없는 주소입니다'
  return '연결하지 못했습니다'
}

/** 시험 보내기가 거절된 까닭(WH-2) — 속도 제한은 남은 초를 말한다. */
export function testErrorMessage(error: string | undefined, retryAfterSeconds: number | undefined): string {
  if (error === 'too_many_tests') {
    return retryAfterSeconds === undefined ? '시험은 30초에 한 번만 보낼 수 있습니다.' : `시험은 30초에 한 번만 보낼 수 있습니다. ${retryAfterSeconds}초 뒤에 다시 눌러 주세요.`
  }
  return webhookErrorMessage(error, undefined)
}

/** 배달 기록 한 줄(WH-2) — 상태 · 시도 수 · HTTP 코드 · 시각 · 이벤트 수. `time` 은 시각 글자를 만드는 함수다. */
export function deliveryRowLabel(
  d: {
    readonly status: string
    readonly attempts: number
    readonly httpStatus: number | null
    readonly finishedAt: string | null
    readonly nextAttemptAt: string | null
    readonly eventCount: number
  },
  time: (iso: string) => string,
): string {
  const code = d.httpStatus === null ? '' : ` · HTTP ${d.httpStatus}`
  const tries = d.attempts > 0 ? ` · ${d.attempts}번 시도` : ''
  const events = ` · 이벤트 ${d.eventCount}개`
  if (d.status === 'collecting') return `모으는 중${events}`
  if (d.status === 'pending') return `${d.nextAttemptAt === null ? '보낼 차례' : `다시 보낼 시각 ${time(d.nextAttemptAt)}`}${tries}${code}${events}`
  const when = d.finishedAt === null ? '' : ` · ${time(d.finishedAt)}`
  const head = d.status === 'sent' ? '보냄' : d.status === 'failed' ? '실패' : '보내지 않음'
  return `${head}${when}${tries}${code}${events}`
}

/** 마지막 배달(정본 ⓙ) — 보냄 · 실패(HTTP 코드) · 보내지 않음 + 시각. `time` 은 시각 글자를 만드는 함수다. */
export function lastDeliveryLabel(
  last: { readonly status: string; readonly at: string; readonly httpStatus: number | null } | null,
  time: (iso: string) => string,
): string {
  if (last === null) return '아직 보낸 적 없음'
  const when = time(last.at)
  if (last.status === 'sent') return `보냄 · ${when}`
  if (last.status === 'failed') return `실패${last.httpStatus === null ? '' : `(HTTP ${last.httpStatus})`} · ${when}`
  return `보내지 않음 · ${when}`
}
