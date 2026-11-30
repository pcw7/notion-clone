'use client'

/**
 * 날마다의 그래프 — 손으로 그린 SVG (61번 트랙 조회 분석 VA-2 · VA-3)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑪ ⑤ [VA-2] · [VA-3] ④
 *
 * 페이지 분석 탭(막대 = 총 조회 · 선 = 고유 조회)과 워크스페이스 분석의 멤버 탭(막대 = 활동한 멤버)이 함께 쓴다. 라이브러리 없음 · 축 하나 ·
 * 날을 가리키거나(마우스 · 탭 — 칸 어디든 그날) 그래프에 포커스하고 화살표(하루) · Page Up/Down(일주일) · Home/End(처음 · 오늘)로 고르면
 * 그날의 글이 위 줄에 선다 — 그래프는 `role="slider"` 이고 그 글이 `aria-valuetext` 다. 움직임(전환 · 애니메이션)이 없다.
 *
 * 색 둘(막대 파랑 · 선 주황)은 밝게 · 어둡게 각각 고른 단계(패널 바탕 #fff · #252525 에서 검증 — 색맹 ΔE 26 이상 · VA-2).
 * testid 는 부르는 쪽의 머리(`testId`)에 `-chart` · `-readout` · `-active` 를 붙인다.
 */

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react'

import { chartShape, dayIndexAt, formatDay, nextDayIndex, PANEL_CHART, type ChartFrame, type ChartPoint } from '@/lib/analytics/chart'

const BAR_FILL = 'fill-[#257de0] dark:fill-[#338ced]'
const LINE_STROKE = 'stroke-[#f47230] dark:stroke-[#e76624]'
const LINE_FILL = 'fill-[#f47230] dark:fill-[#e76624]'
const LINE_BG = 'bg-[#f47230] dark:bg-[#e76624]'
const BAR_BG = 'bg-[#257de0] dark:bg-[#338ced]'

export function DayChart({
  points,
  today,
  readout: readoutOf,
  label,
  legend,
  testId,
  frame = PANEL_CHART,
}: {
  points: readonly ChartPoint[]
  /** 서버가 준 기간의 끝(보는 사람의 오늘). */
  today: string
  /** 고른 날(번호)의 한 줄 — 위 줄 · `aria-valuetext` 가 같은 글을 받는다. */
  readout: (index: number) => string
  /** 그래프(슬라이더)의 이름. */
  label: string
  legend: { readonly bar: string; readonly line?: string }
  testId: string
  frame?: ChartFrame
}) {
  const shape = useMemo(() => chartShape(points, frame), [points, frame])
  const count = points.length
  // 마우스가 가리킨 날 · 키보드의 날(포커스가 있을 때만 보인다) — 마우스가 떠나도 키보드의 날은 남는다
  const [hover, setHover] = useState<number | null>(null)
  const [cursor, setCursor] = useState(count - 1)
  const [focused, setFocused] = useState(false)
  const shown = hover ?? (focused ? cursor : null)
  const readout = shown === null ? null : readoutOf(shown)

  const indexAt = (e: PointerEvent<HTMLDivElement>): number | null => {
    const r = e.currentTarget.getBoundingClientRect()
    return r.width > 0 ? dayIndexAt((e.clientX - r.left) / r.width, count) : null
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const next = nextDayIndex(e.key, shown ?? cursor, count)
    if (next === null) return
    e.preventDefault()
    setHover(null)
    setCursor(next)
  }

  const { width, height } = shape.frame
  const first = points[0]
  const last = points[count - 1]
  return (
    <div className="flex flex-col gap-1">
      <p data-testid={`${testId}-readout`} aria-hidden className="min-h-4 text-xs font-medium tabular-nums text-neutral-800 dark:text-neutral-200">
        {readout ?? <span className="font-normal text-neutral-500">막대를 가리키거나 화살표 키로 날을 고릅니다</span>}
      </p>
      <span className="text-[11px] tabular-nums text-neutral-500">{shape.max}</span>
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={count - 1}
        aria-valuenow={shown ?? cursor}
        aria-valuetext={readout ?? (count > 0 ? readoutOf(cursor) : undefined)}
        data-testid={`${testId}-chart`}
        data-days={count}
        onPointerMove={(e) => setHover(indexAt(e))}
        onPointerDown={(e) => {
          const i = indexAt(e)
          if (i !== null) setCursor(i)
        }}
        onPointerLeave={() => setHover(null)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onKeyDown={onKeyDown}
        className="cursor-crosshair rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#252525]"
      >
        <svg viewBox={`0 0 ${width} ${height}`} aria-hidden className="block h-auto w-full overflow-visible">
          {/* 축의 위 끝(위의 수) · 바닥 — 머리카락 선 */}
          <line x1={0} x2={width} y1={4} y2={4} strokeWidth={1} vectorEffect="non-scaling-stroke" className="stroke-[#e7e7e7] dark:stroke-[#3a3a3a]" />
          {shown !== null && (
            <rect data-testid={`${testId}-active`} x={shown * shape.slot} y={0} width={shape.slot} height={height} className="fill-neutral-900/[0.06] dark:fill-white/10" />
          )}
          {shape.bars.map((bar, i) =>
            bar.path === null ? null : (
              <path key={bar.day} d={bar.path} data-day={bar.day} data-active={i === shown ? 'true' : undefined} className={BAR_FILL} />
            ),
          )}
          {shape.line !== '' && (
            <polyline points={shape.line} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" className={LINE_STROKE} />
          )}
          {shown !== null && shape.bars[shown]?.lineY != null && (
            <circle
              cx={shape.bars[shown]?.cx}
              cy={shape.bars[shown]?.lineY ?? undefined}
              r={4}
              strokeWidth={2}
              vectorEffect="non-scaling-stroke"
              className={`${LINE_FILL} stroke-[var(--popover-bg)]`}
            />
          )}
          <line x1={0} x2={width} y1={height - 0.5} y2={height - 0.5} strokeWidth={1} vectorEffect="non-scaling-stroke" className="stroke-[#c2c2c2] dark:stroke-[#4a4a4a]" />
        </svg>
      </div>
      <div className="flex justify-between text-[11px] text-neutral-500">
        <span>{first === undefined ? '' : formatDay(first.day, today)}</span>
        <span>{last === undefined ? '' : formatDay(last.day, today)}</span>
      </div>
      <ul aria-label="범례" className="flex gap-3 text-[11px] text-neutral-600 dark:text-neutral-400">
        <li className="flex items-center gap-1">
          <span aria-hidden className={`inline-block h-2.5 w-2 rounded-[2px] ${BAR_BG}`} />
          {legend.bar}
        </li>
        {legend.line !== undefined && (
          <li className="flex items-center gap-1">
            <span aria-hidden className={`inline-block h-0.5 w-3 rounded-full ${LINE_BG}`} />
            {legend.line}
          </li>
        )}
      </ul>
    </div>
  )
}
