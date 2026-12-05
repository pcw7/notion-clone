/**
 * 브라우저 쪽 패스키 — `navigator.credentials` 를 부르는 얇은 층 (72번 트랙 PK-2 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-2] — `@simplewebauthn/browser`(MIT · 하위 의존성 없음)를 **버튼을 누를 때** `import()` 로 부른다
 *       (첫 JS 에 넣지 않는다 · `check:bundle`). 서버가 준 options 를 그대로 넘기고 결과(JSON)를 그대로 서버에 돌려준다 — 이 파일은 판정하지 않는다.
 *
 * 사용자가 창을 닫거나 거절하면(`NotAllowedError` · 중단) 오류가 아니라 **취소**다 — 화면은 조용한 안내만 보인다.
 */

export type PasskeyCeremony<T> =
  | { readonly kind: 'ok'; readonly response: T }
  /** 사용자가 취소했다(창 닫기 · 거절 · 시간 초과 · 사용자 확인 실패) — 오류처럼 보이지 않게. */
  | { readonly kind: 'cancelled' }
  /** 이 기기에서 할 수 없다(지원 없음 · 이미 등록됨 · 보안 컨텍스트 아님 …). */
  | { readonly kind: 'failed'; readonly reason: string }

/** 브라우저가 패스키를 지원하는가 — 없으면 단추를 그리지 않는다. */
export const passkeySupported = (): boolean => typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function'

/** 던져진 값이 사용자의 취소인가 — `NotAllowedError`(시간 초과 · 거절 · UV 실패 포함) · `AbortError`(simplewebauthn 의 중단). */
export function isPasskeyCancel(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const named = error as { name?: unknown; code?: unknown }
  if (named.name === 'NotAllowedError' || named.name === 'AbortError') return true
  return named.code === 'ERROR_CEREMONY_ABORTED'
}

const classify = (error: unknown): { readonly kind: 'cancelled' } | { readonly kind: 'failed'; readonly reason: string } => {
  if (isPasskeyCancel(error)) return { kind: 'cancelled' }
  const name = typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string' ? (error as { name: string }).name : 'error'
  return { kind: 'failed', reason: name }
}

/** 새 패스키를 만든다 — `options` 는 서버(`/register/options`)가 준 것. */
export async function createPasskey(options: unknown): Promise<PasskeyCeremony<unknown>> {
  try {
    const { startRegistration } = await import('@simplewebauthn/browser')
    const response = await startRegistration({ optionsJSON: options as Parameters<typeof startRegistration>[0]['optionsJSON'] })
    return { kind: 'ok', response }
  } catch (error) {
    return classify(error)
  }
}

/** 패스키로 증명한다 — `options` 는 서버(`/login/options`)가 준 것. 이메일 없이(discoverable) 쓴다. */
export async function getPasskey(options: unknown): Promise<PasskeyCeremony<unknown>> {
  try {
    const { startAuthentication } = await import('@simplewebauthn/browser')
    const response = await startAuthentication({ optionsJSON: options as Parameters<typeof startAuthentication>[0]['optionsJSON'] })
    return { kind: 'ok', response }
  } catch (error) {
    return classify(error)
  }
}
