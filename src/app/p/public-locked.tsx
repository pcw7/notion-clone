/**
 * 암호가 있는 공개 링크의 화면 (UL-1 · F-06-07) — 스크립트 없이 도는 폼 하나.
 *
 * **페이지의 것을 아무것도 받지 않는다** — 제목 · 아이콘 · 커버 · 워크스페이스 이름. 받는 것은 폼이 갈 토큰 · 돌아올 주소 · 지난 시도의 결과뿐이다.
 */

import { LINK_PASSWORD_MAX } from '@/lib/publish/link-password'

import { LOCKED_HINT, LOCKED_TITLE, unlockNoticeOf } from './locked-messages'

export function PublicLocked({ token, back, notice }: { token: string; back: string; notice?: string | string[] }) {
  const error = unlockNoticeOf(notice)
  return (
    <main className="pub-page" data-testid="public-locked">
      <h1 className="pub-title">{LOCKED_TITLE}</h1>
      <p className="pub-note">{LOCKED_HINT}</p>
      <form method="post" action={`/p/${token}/unlock`} className="pub-unlock-form" data-testid="public-unlock-form">
        <input type="hidden" name="back" value={back} />
        <label>
          <span>암호</span>
          <input type="password" name="password" required maxLength={LINK_PASSWORD_MAX} autoComplete="off" data-testid="public-unlock-password" />
        </label>
        {error !== null && (
          <p role="alert" className="pub-report-error" data-testid="public-unlock-error">
            {error}
          </p>
        )}
        <button type="submit" data-testid="public-unlock-submit">
          열기
        </button>
      </form>
    </main>
  )
}
