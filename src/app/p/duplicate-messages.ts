/**
 * 공개 페이지 복제 화면의 문구 (DU-2 · F-06-08 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-1] · [보강 DU-2]
 *
 * 상한의 숫자는 서버의 상수와 같다 — 시험이 지킨다(이 모듈은 브라우저에 실리므로 서버 모듈을 부르지 않는다).
 */

/** 페이지 · 블록 · 데이터베이스 행 · 파일 합의 상한(`duplicate-public.ts`). */
export const DUPLICATE_LIMIT_TEXT = '페이지 50개 · 블록 2,000개 · 데이터베이스 행 300개 · 파일 100MB'

const FAILURE: Readonly<Record<string, string>> = {
  not_allowed: '이 페이지는 복제가 허용되어 있지 않습니다.',
  not_found: '이 페이지는 지금 공개되어 있지 않습니다.',
  expired: '만료된 링크입니다. 페이지를 공유한 사람에게 새 링크를 요청하세요.',
  too_large: `너무 커서 복제할 수 없습니다(상한: ${DUPLICATE_LIMIT_TEXT}).`,
  forbidden: '이 워크스페이스에는 페이지를 만들 권한이 없습니다.',
  sso_required: '이 워크스페이스는 SSO 로 로그인해야 합니다. 다른 워크스페이스를 고르세요.',
  unauthenticated: '로그인이 풀렸습니다. 새로고침해 다시 로그인하세요.',
  mfa_required: '로그인이 풀렸습니다. 새로고침해 다시 로그인하세요.',
}

export const DUPLICATE_UNKNOWN_FAILURE = '복제하지 못했습니다. 잠시 뒤에 다시 시도하세요.'

/** 실패 코드를 사람의 말로 — 자기 칸만 읽는다. 너무 잦음은 `Retry-After`(초)가 있으면 몇 분 뒤인지 말한다. */
export function duplicateFailureMessage(code: unknown, retryAfter?: string | null): string {
  if (code === 'rate_limited') {
    const seconds = Number(retryAfter ?? '')
    return Number.isFinite(seconds) && seconds > 0
      ? `복제 요청이 너무 잦습니다. ${Math.ceil(seconds / 60)}분 뒤에 다시 시도하세요.`
      : '복제 요청이 너무 잦습니다. 잠시 뒤에 다시 시도하세요.'
  }
  return typeof code === 'string' && Object.hasOwn(FAILURE, code) ? FAILURE[code]! : DUPLICATE_UNKNOWN_FAILURE
}

/** 서버의 201 몸. */
export type DuplicateOutcome = {
  readonly pageId: string
  /** 사본의 뿌리가 데이터베이스인가 — 여는 주소가 다르다. */
  readonly isDatabase: boolean
  readonly pages: number
  readonly truncatedDatabases: number
  readonly skippedDatabases: number
  readonly skippedFiles: number
}

/** 사본을 여는 주소. */
export const duplicateOpenPath = (workspaceId: string, outcome: Pick<DuplicateOutcome, 'pageId' | 'isDatabase'>): string =>
  `/w/${workspaceId}/${outcome.isDatabase ? 'db/' : ''}${outcome.pageId}`

/** 빠진 것이 있을 때의 결과 글 — 없으면 null(바로 사본으로 간다). 옮긴 행의 수는 말하지 않는다. */
export function duplicateResultMessage(outcome: Omit<DuplicateOutcome, 'pageId' | 'isDatabase'>): string | null {
  if (outcome.skippedDatabases === 0 && outcome.skippedFiles === 0 && outcome.truncatedDatabases === 0) return null
  return [
    outcome.pages === 0 ? '데이터베이스를 복제했습니다.' : `페이지 ${outcome.pages}개를 복제했습니다.`,
    ...(outcome.truncatedDatabases > 0 ? [`데이터베이스 ${outcome.truncatedDatabases}개는 처음 100줄만 복제했습니다.`] : []),
    ...(outcome.skippedDatabases > 0 ? [`데이터베이스 ${outcome.skippedDatabases}개는 복제하지 못해 빠졌습니다.`] : []),
    ...(outcome.skippedFiles > 0 ? [`파일 ${outcome.skippedFiles}개는 읽지 못해 빠졌습니다.`] : []),
  ].join(' ')
}

/** 복제를 받을 수 있는 워크스페이스 — 개인 최상위에 페이지를 만들 수 있는 역할(게스트가 아닌 사람). */
export function duplicateTargetsOf<T extends { readonly role: string }>(workspaces: readonly T[]): T[] {
  return workspaces.filter((workspace) => workspace.role !== 'guest')
}
