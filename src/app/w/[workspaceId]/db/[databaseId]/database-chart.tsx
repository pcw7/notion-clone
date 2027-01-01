'use client'

/**
 * 차트 — 38번 트랙 CH-2 (F-04-08 Chart view)
 *
 * 정본: 00-canonical-data-model.md §3.6 [보강 CH-1] · [보강 CH-2]
 *
 * 서버가 낸 그룹 요약(`queryGroupSummary` — X축 = `group_by` · Y값 = `group_by.calculation` 또는 개수)을 **SVG 를 손으로 그려** 옮긴다.
 * 차트 라이브러리는 들이지 않는다(번들 예산 · CH-2 ①). 좌표 · 눈금 · 호 · 색 · 글자는 `lib/database/chart-geometry.ts`(DOM 없이 검사)가 낸다.
 *
 * 이 화면은 상태가 없다 — 요약은 서버 렌더가 준다. 바뀌었다는 신호(`useLiveServerRefresh` — 보드 · 갤러리 · 캘린더와 같은 구독)가 오면
 * 서버 렌더를 다시 받고, 설정을 고치면 도구줄이 `router.refresh()` 로 같은 길을 탄다. 그려진 막대 · 점 · 조각은 `data-testid="chart-mark"`
 * (`data-key` = 그룹 키 · `data-value` = 그린 수)다.
 */

import { useMemo } from 'react'

import type { ChartKind, ChartLook } from '@/lib/database/chart'
import type { NumberFormat } from '@/lib/database/number-format'
import { CALCULATION_LABEL, formatCalculation } from '@/lib/database/calculations'
import {
  accumulate,
  arcPath,
  axisNameLayout,
  chartData,
  chartNumber,
  gutterFor,
  chartSummaryLabel,
  cumulativeAllowed,
  donutLabelVisible,
  donutSlices,
  donutUsesOptionColors,
  fillOf,
  niceScale,
  stackSpans,
  stackedData,
  type StackBar,
  type StackedData,
  scaleLinear,
  truncateLabel,
  type ChartDatum,
  type SummaryInput,
} from '@/lib/database/chart-geometry'
import { AxisNames, CHART_LABEL_FONT, CHART_WIDTH, HBars, markTitle, TickLine, VChart, type ChartSkin } from '@/lib/database/chart-svg'
import { useLiveServerRefresh } from './use-table-changes'

const W = CHART_WIDTH
const TEXT = 'text-neutral-500 dark:text-neutral-400'

export function DatabaseChart({
  workspaceId,
  dataSourceId,
  renderedAt,
  kind,
  dataLabels,
  cumulative,
  groupSort,
  look,
  summary,
}: {
  workspaceId: string
  dataSourceId: string
  /** 서버 화면이 읽기 전의 시각(ms) — 구독이 붙기 전의 변경을 메운다(#250 · `use-table-changes.ts`). */
  renderedAt: number
  kind: ChartKind
  /** 값 글자를 마크에 적는다(CH-3). */
  dataLabels: boolean
  /** 저장된 누적 — 그릴 수 있을 때만 그린다(`cumulativeAllowed`). */
  cumulative: boolean
  groupSort: string | null
  /** 꾸밈(CH-7) — 색 · 축 이름 · 범례 · 격자선. */
  look: ChartLook
  summary: SummaryInput
}) {
  useLiveServerRefresh(workspaceId, dataSourceId, false, renderedAt)
  const chart = useMemo(() => chartData(summary), [summary])
  // 쌓기(CH-5) — 세로 · 가로 막대만 읽는다(저장값은 두고 종류를 되돌리면 다시 쌓인다)
  const stack = useMemo(() => (kind === 'column' || kind === 'bar' ? stackedData(summary) : null), [kind, summary])
  const drawCumulative = cumulative && cumulativeAllowed(kind, summary.calculation?.function ?? null, groupSort, stack !== null)
  const format = summary.valueFormat
  const data = useMemo(() => (drawCumulative ? accumulate(chart.data, format) : chart.data), [chart.data, drawCumulative, format])

  return (
    <div data-testid="db-chart" data-kind={kind} className="flex flex-col gap-2">
      {chart.yNeedsReselect && (
        <p data-testid="db-chart-notice" className="text-sm text-amber-700 dark:text-amber-400">
          Y값을 다시 고르세요
        </p>
      )}
      {kind === 'number' ? (
        <NumberTile summary={summary} />
      ) : stack !== null && !chart.empty ? (
        <Stacked stack={stack} horizontal={kind === 'bar'} labels={dataLabels} look={look} format={format} />
      ) : chart.empty ? (
        <p data-testid="db-chart-empty" className="px-2 py-8 text-center text-sm text-neutral-500">
          데이터가 없습니다
        </p>
      ) : kind === 'donut' ? (
        <Donut data={data} labels={dataLabels} legend={look.legend} format={format} />
      ) : kind === 'bar' ? (
        <HBars skin={SKIN} data={data} integer={chart.integer} labels={dataLabels} look={look} format={format} />
      ) : (
        <VChart skin={SKIN} data={data} integer={chart.integer} line={kind === 'line'} labels={dataLabels} look={look} format={format} />
      )}
    </div>
  )
}

/** 값 하나(CH-4) — 뷰의 모든 행의 계산. 큰 글자 + 작은 이름줄. 날짜 계산은 값 고르개에서 빠지지만 저장돼 있으면 글자만 보인다. */
function NumberTile({ summary }: { summary: SummaryInput }) {
  const total = summary.total
  const fn = summary.calculation?.function ?? null
  const numeric = total !== undefined && total.kind !== 'date' && total.value !== null ? total.value : null
  const caption = fn === null || summary.calculationName === null || summary.calculationName === undefined ? '행 개수' : `${CALCULATION_LABEL[fn]} · ${summary.calculationName}`
  return (
    <div className="flex flex-col items-center gap-1 px-2 py-10">
      <span data-testid="chart-number" data-value={numeric ?? undefined} className="text-6xl font-semibold tabular-nums">
        {total === undefined ? '—' : formatCalculation(total, summary.valueFormat)}
      </span>
      <span data-testid="chart-number-caption" className={`text-sm ${TEXT}`}>
        {caption}
      </span>
    </div>
  )
}

const SKIN: ChartSkin = {
  axisName: 'chart-axis-name',
  gridLine: 'chart-grid-line',
  label: 'chart-label',
  point: 'chart-mark',
  bar: 'chart-mark',
  keyAttr: 'data-key',
  svgClass: `h-auto w-full max-w-3xl ${TEXT}`,
  gap: 'var(--background, white)',
}

/** 도넛 — 양수인 값만 조각이 된다(0 은 호가 없다). 조각 이름 · 값은 옆의 범례에도 모두 적는다. */
function Donut({ data, labels, legend, format }: { data: readonly ChartDatum[]; labels: boolean; legend: boolean; format?: NumberFormat }) {
  const size = 240
  const c = size / 2
  const slices = donutSlices(data.map((d) => d.value))
  const total = slices.reduce((sum, s) => sum + data[s.index].value, 0)
  const optionColors = donutUsesOptionColors(data)

  return (
    <div className="flex flex-wrap items-center gap-6">
      <svg role="img" aria-label={chartSummaryLabel('donut', data.length)} viewBox={`0 0 ${size} ${size}`} className="h-auto w-56 shrink-0">
        {slices.map((s) => {
          const d = data[s.index]
          return (
            <path
              key={d.key}
              data-testid="chart-mark"
              data-key={d.key}
              data-value={d.value}
              d={arcPath(c, c, 108, 64, s.start, s.end)}
              fill={fillOf(d, s.index, true, optionColors)}
              fillRule="evenodd"
              stroke="var(--background, white)"
              strokeWidth={1.5}
            >
              <title>{`${markTitle(d)} · ${(s.fraction * 100).toLocaleString('ko-KR', { maximumFractionDigits: 1 })}%`}</title>
            </path>
          )
        })}
        {labels &&
          slices
            .filter((s) => donutLabelVisible(s.fraction))
            .map((s) => {
              const mid = (s.start + s.end) / 2
              const r = (108 + 64) / 2
              return (
                <text
                  key={data[s.index].key}
                  data-testid="chart-label"
                  data-key={data[s.index].key}
                  x={c + r * Math.sin(mid)}
                  y={c - r * Math.cos(mid)}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontSize={CHART_LABEL_FONT}
                  fill="white"
                  stroke="rgba(0,0,0,0.45)"
                  strokeWidth={2.5}
                  paintOrder="stroke"
                >
                  {data[s.index].text}
                </text>
              )
            })}
        <text x={c} y={c} textAnchor="middle" dominantBaseline="middle" fontSize={18} fill="currentColor" className={TEXT}>
          {chartNumber(total, format)}
        </text>
      </svg>
      {legend && (
        <ul aria-label="범례" className="flex min-w-0 flex-col gap-1 text-sm" data-testid="chart-legend">
          {data.map((d, i) => (
            <li key={d.key} className="flex items-center gap-2">
              <span aria-hidden className="inline-block size-3 shrink-0 rounded-sm" style={{ background: fillOf(d, i, true, optionColors) }} />
              <span className="truncate">{d.label}</span>
              <span className="tabular-nums text-neutral-500">{d.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

const spanTitle = (bar: StackBar, label: string, text: string) => `${bar.label} · ${label} · ${text}`

/** 쌓은 막대(CH-5) — 세로 · 가로. 조각은 하위 그룹 차례로 · 막대 꼭대기의 라벨은 조각의 합(합할 수 있는 계산일 때만). */
function Stacked({ stack, horizontal, labels, look, format }: { stack: StackedData; horizontal: boolean; labels: boolean; look: ChartLook; format?: NumberFormat }) {
  const { bars } = stack
  const spans = bars.map((b) => stackSpans(b.segments))
  const extents = spans.flatMap((sp) => [Math.max(0, ...sp.map((x) => x.to)), Math.min(0, ...sp.map((x) => x.from))])
  const scale = niceScale(extents, stack.integer)
  const rotate = !horizontal && bars.length > 8
  const row = 30
  const {
    margins: m,
    height: H,
    spots,
  } = axisNameLayout(
    horizontal,
    look.x_axis_name,
    look.y_axis_name,
    horizontal
      ? { l: 128, r: gutterFor(bars.map((b) => b.totalText ?? ''), 40, format), t: 8, b: 28 }
      : { l: gutterFor(scale.ticks.map((t) => chartNumber(t, format)), 56, format), r: 16, t: 20, b: rotate ? 72 : 44 },
    W,
    (mm) => (horizontal ? mm.t + mm.b + bars.length * row : 320),
  )
  const v = horizontal ? scaleLinear(scale, m.l, W - m.r) : scaleLinear(scale, H - m.b, m.t)
  const band = (W - m.l - m.r) / bars.length
  const cx = (i: number) => m.l + band * (i + 0.5)
  const barW = Math.min(band * 0.6, 56)
  const maxChars = rotate ? 10 : Math.max(2, Math.floor(band / 9))

  return (
    <div className="flex flex-wrap items-start gap-4">
      <svg
        role="img"
        aria-label={chartSummaryLabel(horizontal ? 'bar' : 'column', bars.length)}
        viewBox={`0 0 ${W} ${H}`}
        className={`h-auto w-full max-w-3xl ${TEXT}`}
      >
        {scale.ticks.map((t) => (
          <g key={t}>
            {horizontal ? (
              <>
                <TickLine testId={SKIN.gridLine} tick={t} gridLines={look.grid_lines} x1={v(t)} x2={v(t)} y1={m.t} y2={H - m.b} />
                <text x={v(t)} y={H - m.b + 16} textAnchor="middle" fontSize={11} fill="currentColor">
                  {chartNumber(t, format)}
                </text>
              </>
            ) : (
              <>
                <TickLine testId={SKIN.gridLine} tick={t} gridLines={look.grid_lines} x1={m.l} x2={W - m.r} y1={v(t)} y2={v(t)} />
                <text x={m.l - 6} y={v(t)} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="currentColor">
                  {chartNumber(t, format)}
                </text>
              </>
            )}
          </g>
        ))}
        <AxisNames testId={SKIN.axisName} spots={spots} />
        {bars.map((b, i) => {
          const top = m.t + i * row
          const topEnd = Math.max(0, ...spans[i].map((x) => x.to))
          return (
            <g key={b.key}>
              {horizontal ? (
                <text x={m.l - 8} y={top + row / 2} textAnchor="end" dominantBaseline="middle" fontSize={11} fill="currentColor">
                  {truncateLabel(b.label, 14)}
                </text>
              ) : (
                <text
                  x={cx(i)}
                  y={H - m.b + 16}
                  textAnchor={rotate ? 'end' : 'middle'}
                  fontSize={11}
                  fill="currentColor"
                  transform={rotate ? `rotate(-35 ${cx(i)} ${H - m.b + 16})` : undefined}
                >
                  {truncateLabel(b.label, maxChars)}
                </text>
              )}
              {b.segments.map((seg, k) => {
                const { from, to } = spans[i][k]
                const [a, z] = [v(from), v(to)]
                return (
                  <rect
                    key={seg.sub}
                    data-testid="chart-segment"
                    data-key={b.key}
                    data-sub={seg.sub}
                    data-value={seg.value}
                    x={horizontal ? Math.min(a, z) : cx(i) - barW / 2}
                    y={horizontal ? top + 5 : Math.min(a, z)}
                    width={horizontal ? Math.abs(z - a) : barW}
                    height={horizontal ? row - 10 : Math.abs(z - a)}
                    fill={stack.legend[seg.index]?.fill}
                    stroke="var(--background, white)"
                    strokeWidth={0.75}
                  >
                    <title>{spanTitle(b, seg.label, seg.text)}</title>
                  </rect>
                )
              })}
              {labels && b.totalText !== null && b.segments.length > 0 && (
                <text
                  data-testid="chart-label"
                  data-key={b.key}
                  x={horizontal ? v(topEnd) + 4 : cx(i)}
                  y={horizontal ? top + row / 2 : v(topEnd) - 4}
                  textAnchor={horizontal ? 'start' : 'middle'}
                  dominantBaseline={horizontal ? 'middle' : undefined}
                  fontSize={CHART_LABEL_FONT}
                  fill="currentColor"
                >
                  {b.totalText}
                </text>
              )}
            </g>
          )
        })}
      </svg>
      {look.legend && (
        <ul aria-label="범례" className="flex min-w-0 flex-col gap-1 text-sm" data-testid="chart-legend">
          {stack.legend.map((l) => (
            <li key={l.key} className="flex items-center gap-2" data-sub={l.key}>
              <span aria-hidden className="inline-block size-3 shrink-0 rounded-sm" style={{ background: l.fill }} />
              <span className="truncate">{l.label}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
