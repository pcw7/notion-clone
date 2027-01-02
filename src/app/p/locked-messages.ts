/**
 * 암호 화면의 글(UL-1) — 페이지의 것을 담지 않는다. 화면의 `<title>` 도 같은 글이다.
 */

export const LOCKED_TITLE = '암호가 있는 페이지입니다'
export const LOCKED_HINT = '이 페이지를 보려면 공유한 사람에게 받은 암호를 입력하세요.'

const NOTICES: Readonly<Record<string, string>> = {
  wrong: '암호가 맞지 않습니다.',
  wait: '너무 여러 번 틀렸습니다. 잠시 뒤에 다시 시도하세요.',
}

/** 주소의 `?unlock=` 값 → 안내. 모르는 값 · 원형의 이름은 없다. */
export function unlockNoticeOf(value: unknown): string | null {
  return typeof value === 'string' && Object.hasOwn(NOTICES, value) ? NOTICES[value]! : null
}
