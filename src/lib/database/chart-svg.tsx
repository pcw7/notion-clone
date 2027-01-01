/**
 * 차트의 SVG 그리기 — 앱의 차트(`database-chart.tsx` · 클라이언트)와 공개 화면(`public-chart.tsx` · 서버)이 같은 한 벌을 쓴다 (HC-13)
 *
 * 좌표 · 눈금 · 색 · 글자는 `chart-geometry.ts` 가 낸다. 두 화면이 다른 것은 `data-testid` · 그룹 키 속성 · `<svg>` 의 클래스 · 틈의 색뿐이라
 * 그것만 `ChartSkin` 으로 받는다. 상태 · 훅이 없다 — 서버 컴포넌트에서도 그대로 그려지고 공개 화면에 스크립트를 더하지 않는다.
 */

import type { ReactNode } from 'react'

import type { ChartLook } from './chart.ts'
import {
  axisNameLayout,
  chartNumber,
  chartSummaryLabel,
  fillOf,
  gutterFor,
  lineStroke,
  niceScale,
  scaleLinear,
  tickLineOpacity,
  truncateLabel,
  type AxisNameSpot,
  type ChartDatum,
} from './chart-geometry.ts'
import type { NumberFormat } from './number-format.ts'

export const CHART_WIDTH = 640
export const CHART_LABEL_FONT = 11
export const markTitle = (d: ChartDatum) => `${d.label} · ${d.text}`

export type ChartSkin = {
  readonly axisName: string
  readonly gridLine: string
  readonly label: string
  readonly point: string
  readonly bar: string
  /** 그려진 것의 그룹 키를 싣는 속성. */
  readonly keyAttr: 'data-key' | 'data-group'
  readonly svgClass: string
  /** 점 · 조각 둘레의 틈의 색. */
  readonly gap: string
}

const keyOf = (skin: ChartSkin, key: string) => ({ [skin.keyAttr]: key })

/** 축 이름(CH-7) — 왼쪽 것은 세워 쓴다. */
export function AxisNames({ spots, testId }: { spots: readonly AxisNameSpot[]; testId: string }): ReactNode {
  return (
    <>
      {spots.map((s) => (
        <text
          key={s.axis}
          data-testid={testId}
          data-axis={s.axis}
          x={s.x}
          y={s.y}
          textAnchor="middle"
          fontSize={11}
          fill="currentColor"
          transform={s.rotate ? `rotate(-90 ${s.x} ${s.y})` : undefined}
        >
          {s.text}
        </text>
      ))}
    </>
  )
}

/** 눈금선 하나 — 격자선을 끄면 0 의 기준선만 남는다(`tickLineOpacity`). */
export function TickLine({ testId, tick, gridLines, x1, x2, y1, y2 }: { testId: string; tick: number; gridLines: boolean; x1: number; x2: number; y1: number; y2: number }): ReactNode {
  const opacity = tickLineOpacity(tick, gridLines)
  if (opacity === null) return null
  return <line data-testid={testId} data-zero={tick === 0} x1={x1} x2={x2} y1={y1} y2={y2} stroke="currentColor" strokeOpacity={opacity} />
}

type PlotProps = { skin: ChartSkin; data: readonly ChartDatum[]; integer: boolean; labels: boolean; look: ChartLook; format?: NumberFormat }

/** 세로 막대 · 선 — 같은 축을 쓴다. */
export function VChart({ skin, data, integer, line, labels, look, format }: PlotProps & { line: boolean }): ReactNode {
  const W = CHART_WIDTH
  const rotate = data.length > 8
  const scale = niceScale(
    data.map((d) => d.value),
    integer,
  )
  const left = gutterFor(scale.ticks.map((t) => chartNumber(t, format)), 56, format)
  const { margins: m, height: H, spots } = axisNameLayout(false, look.x_axis_name, look.y_axis_name, { l: left, r: 16, t: 16, b: rotate ? 72 : 44 }, W, () => 320)
  const y = scaleLinear(scale, H - m.b, m.t)
  const band = (W - m.l - m.r) / data.length
  const cx = (i: number) => m.l + band * (i + 0.5)
  const zero = y(0)
  const barW = Math.min(band * 0.6, 56)
  const maxChars = rotate ? 10 : Math.max(2, Math.floor(band / 9))

  return (
    <svg role="img" aria-label={chartSummaryLabel(line ? 'line' : 'column', data.length)} viewBox={`0 0 ${W} ${H}`} className={skin.svgClass}>
      {scale.ticks.map((t) => (
        <g key={t}>
          <TickLine testId={skin.gridLine} tick={t} gridLines={look.grid_lines} x1={m.l} x2={W - m.r} y1={y(t)} y2={y(t)} />
          <text x={m.l - 6} y={y(t)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="currentColor">
            {chartNumber(t, format)}
          </text>
        </g>
      ))}
      <AxisNames testId={skin.axisName} spots={spots} />
      {data.map((d, i) => (
        <text
          key={d.key}
          x={cx(i)}
          y={H - m.b + 16}
          textAnchor={rotate ? 'end' : 'middle'}
          fontSize={11}
          fill="currentColor"
          transform={rotate ? `rotate(-35 ${cx(i)} ${H - m.b + 16})` : undefined}
        >
          {truncateLabel(d.label, maxChars)}
        </text>
      ))}
      {line ? (
        <>
          <polyline
            fill="none"
            stroke={lineStroke(look.color)}
            strokeWidth={2}
            strokeLinejoin="round"
            points={data.map((d, i) => `${cx(i)},${y(d.value)}`).join(' ')}
          />
          {data.map((d, i) => (
            <circle
              key={d.key}
              data-testid={skin.point}
              {...keyOf(skin, d.key)}
              data-value={d.value}
              cx={cx(i)}
              cy={y(d.value)}
              r={5}
              fill={fillOf(d, i, false, true, look.color)}
              stroke={skin.gap}
              strokeWidth={1.5}
            >
              <title>{markTitle(d)}</title>
            </circle>
          ))}
        </>
      ) : (
        data.map((d, i) => (
          <rect
            key={d.key}
            data-testid={skin.bar}
            {...keyOf(skin, d.key)}
            data-value={d.value}
            x={cx(i) - barW / 2}
            y={Math.min(y(d.value), zero)}
            width={barW}
            height={Math.abs(zero - y(d.value))}
            rx={2}
            fill={fillOf(d, i, false, true, look.color)}
          >
            <title>{markTitle(d)}</title>
          </rect>
        ))
      )}
      {labels &&
        data.map((d, i) => (
          <text
            key={d.key}
            data-testid={skin.label}
            {...keyOf(skin, d.key)}
            x={cx(i)}
            y={d.value < 0 ? Math.max(y(d.value), zero) + CHART_LABEL_FONT + 3 : Math.min(y(d.value), zero) - (line ? 9 : 4)}
            textAnchor="middle"
            fontSize={CHART_LABEL_FONT}
            fill="currentColor"
          >
            {d.text}
          </text>
        ))}
    </svg>
  )
}

/** 가로 막대. */
export function HBars({ skin, data, integer, labels, look, format }: PlotProps): ReactNode {
  const W = CHART_WIDTH
  const row = 30
  const right = labels ? gutterFor(data.map((d) => d.text), 24, format) : format === undefined ? 24 : 40
  const { margins: m, height: H, spots } = axisNameLayout(true, look.x_axis_name, look.y_axis_name, { l: 128, r: right, t: 8, b: 28 }, W, (mm) => mm.t + mm.b + data.length * row)
  const scale = niceScale(
    data.map((d) => d.value),
    integer,
  )
  const x = scaleLinear(scale, m.l, W - m.r)
  const zero = x(0)

  return (
    <svg role="img" aria-label={chartSummaryLabel('bar', data.length)} viewBox={`0 0 ${W} ${H}`} className={skin.svgClass}>
      {scale.ticks.map((t) => (
        <g key={t}>
          <TickLine testId={skin.gridLine} tick={t} gridLines={look.grid_lines} x1={x(t)} x2={x(t)} y1={m.t} y2={H - m.b} />
          <text x={x(t)} y={H - m.b + 16} textAnchor="middle" fontSize={11} fill="currentColor">
            {chartNumber(t, format)}
          </text>
        </g>
      ))}
      <AxisNames testId={skin.axisName} spots={spots} />
      {data.map((d, i) => {
        const top = m.t + i * row
        return (
          <g key={d.key}>
            <text x={m.l - 8} y={top + row / 2} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="currentColor">
              {truncateLabel(d.label, 14)}
            </text>
            <rect
              data-testid={skin.bar}
              {...keyOf(skin, d.key)}
              data-value={d.value}
              x={Math.min(x(d.value), zero)}
              y={top + 5}
              width={Math.abs(x(d.value) - zero)}
              height={row - 10}
              rx={2}
              fill={fillOf(d, i, false, true, look.color)}
            >
              <title>{markTitle(d)}</title>
            </rect>
            {labels && (
              <text
                data-testid={skin.label}
                {...keyOf(skin, d.key)}
                x={d.value < 0 ? Math.min(x(d.value), zero) - 4 : Math.max(x(d.value), zero) + 4}
                y={top + row / 2}
                textAnchor={d.value < 0 ? 'end' : 'start'}
                dominantBaseline="middle"
                fontSize={CHART_LABEL_FONT}
                fill="currentColor"
              >
                {d.text}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
