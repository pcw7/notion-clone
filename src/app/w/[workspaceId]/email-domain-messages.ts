/**
 * 허용 이메일 도메인 칸의 문구 — DJ-1 (F-14-10 ③ · DOM · DB 없음)
 */

export const EMAIL_DOMAIN_NOTICE = '이 도메인의 이메일을 확인한 사람은 초대 없이 멤버로 들어올 수 있습니다.'

export const EMAIL_DOMAIN_OFF = '꺼져 있습니다.'

const FAILURES: Readonly<Record<string, string>> = {
  forbidden: '허용 이메일 도메인은 소유자만 바꿀 수 있습니다.',
  invalid: '도메인만 적어 주세요. 예: example.com',
  public_domain: '누구나 만들 수 있는 메일 도메인은 넣을 수 없습니다. 회사나 학교의 도메인을 적어 주세요.',
  no_member: '이 도메인의 이메일을 확인한 멤버가 없습니다. 그 주소를 가진 사람을 먼저 초대하거나 내 계정에 그 주소를 더해 주세요.',
  too_many: '도메인은 열 개까지입니다. 쓰지 않는 것을 지우고 다시 넣어 주세요.',
}

export function emailDomainFailureMessage(error: unknown): string {
  return (typeof error === 'string' && Object.hasOwn(FAILURES, error) && FAILURES[error]) || '처리하지 못했습니다.'
}
