/**
 * 숫자 게이지의 그림 — 막대 · 고리 (NG-1 · 정본 [보강 NG-1])
 *
 * 표 · 카드는 게이지가 있는 칸이 있을 때만 받는다(`editors-lazy.tsx`) · 공개 화면은 서버에서 그린다. 훅 · `Intl` · 화면 크기 · 시각에 기대지
 * 않는다(서버와 첫 화면이 같다). 움직임은 없다.
 */

import { gaugeOf, type ShowAs } from '@/lib/database/gauge'
import { OPTION_DOT_RGB } from '@/lib/database/option-dot'

/** 고리 — 16px · 반지름 6 · 굵기 3. */
const CIRCLE = 2 * Math.PI * 6

/**
 * `text` 는 칸의 글(숫자 형식을 건 것) — 숫자를 숨겨도 그림의 접근성 이름과 `title` 에 남는다. `badge` 는 카드의 배지(막대의 너비가 고정).
 * 그릴 수 없는 값(유한하지 않다)이면 글만.
 */
export function Gauge({ value, text, showAs, badge = false }: { value: number | null; text: string; showAs: ShowAs; badge?: boolean }) {
  const ratio = gaugeOf(value, showAs)
  if (ratio === null) return <span className="block min-w-0 truncate text-right tabular-nums">{text}</span>
  const color = OPTION_DOT_RGB[showAs.color]
  const named = showAs.show_number ? ({ 'aria-hidden': true } as const) : ({ role: 'img', 'aria-label': text } as const)
  return (
    <span
      data-testid="db-gauge"
      data-type={showAs.type}
      // `data-color` 로 쓰지 않는다 — 편집기 CSS 의 블록 글자색 팔레트가 잡아 옆의 숫자까지 물들인다
      data-gauge-color={showAs.color}
      title={text}
      className={`min-w-0 items-center justify-end gap-1.5 ${badge ? 'inline-flex max-w-full' : 'flex w-full flex-1'}`}
    >
      {showAs.type === 'bar' ? (
        <span
          {...named}
          data-testid="db-gauge-track"
          className={`block h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-700 ${badge ? 'w-12 flex-none' : 'min-w-10 flex-1'}`}
        >
          <span data-testid="db-gauge-fill" className="block h-full rounded-full" style={{ width: `${ratio * 100}%`, backgroundColor: color }} />
        </span>
      ) : (
        <svg {...named} data-testid="db-gauge-track" viewBox="0 0 16 16" className="size-4 flex-none -rotate-90" fill="none" strokeWidth={3}>
          <circle cx={8} cy={8} r={6} className="stroke-neutral-200 dark:stroke-neutral-700" />
          {ratio > 0 && <circle data-testid="db-gauge-fill" cx={8} cy={8} r={6} stroke={color} strokeDasharray={`${ratio * CIRCLE} ${CIRCLE}`} />}
        </svg>
      )}
      {showAs.show_number && <span className="flex-none tabular-nums">{text}</span>}
    </span>
  )
}
