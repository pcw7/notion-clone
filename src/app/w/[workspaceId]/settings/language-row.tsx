/**
 * 설정의 "언어" 한 줄 — 읽기 전용 "한국어" (언어와 지역 트랙 LR-2 · 정본 [보강 LR-1] ①)
 *
 * 화면 문자열이 한국어로 박혀 있어 다른 언어 · RTL 은 범위 밖이다 — 바꾸는 컨트롤을 만들지 않는다. 값도 저장하지 않는다(설정 키가 아니다).
 */

export const LANGUAGE_LABEL = '언어'
export const LANGUAGE_NAME = '한국어'
export const LANGUAGE_NOTE = '다른 언어는 아직 지원하지 않습니다. 페이지의 내용(사용자가 쓴 글)은 번역하지 않고 그대로 보여 줍니다.'

export function LanguageRow() {
  return (
    <div data-testid="language-row" className="flex flex-col gap-1.5 border-b border-neutral-100 py-4 dark:border-neutral-900">
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-sm font-medium">{LANGUAGE_LABEL}</span>
          <p className="text-xs text-neutral-500">{LANGUAGE_NOTE}</p>
        </div>
        <span data-testid="language-value" className="flex-none text-sm text-neutral-700 dark:text-neutral-300">
          {LANGUAGE_NAME}
        </span>
      </div>
    </div>
  )
}
