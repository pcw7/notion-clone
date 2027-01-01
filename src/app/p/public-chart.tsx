/**
 * 공개 차트 — 서버가 SVG 를 그린다 (공개 화면의 뷰 PV-3 · F-06-08)
 *
 * 정본: 00-canonical-data-model.md [보강 PV-1] ④ · [보강 CH-2] ~ [보강 CH-4]
 *
 * 앱의 차트(`database-chart.tsx`)와 같은 순수 기하(`chart-geometry.ts`) · 같은 막대 · 선 그리기(`chart-svg.tsx`)를 쓰되 서버 컴포넌트다 —
 * 스크립트 · 상호작용 없음. 막대 · 조각 위에 두면 `<title>`(이름 · 값)이 뜬다. 쌓기는 그리지 않는다(`public-chart.ts` — 그룹 합계 막대).
 */

import type { ReactNode } from 'react'

import { CALCULATION_LABEL, formatCalculation } from '@/lib/database/calculations'
import {
  accumulate,
  arcPath,
  chartNumber,
  chartValueFormat,
  chartSummaryLabel,
  cumulativeAllowed,
  donutLabelVisible,
  donutSlices,
  donutUsesOptionColors,
  fillOf,
  type ChartDatum,
} from '@/lib/database/chart-geometry'
import { CHART_LABEL_FONT, HBars, markTitle, VChart, type ChartSkin } from '@/lib/database/chart-svg'
import type { PublicChart } from '@/lib/publish/public-database'
import { chartSeriesOf } from '@/lib/publish/public-chart'
import type { NumberFormat } from '@/lib/database/number-format'

const SKIN: ChartSkin = {
  axisName: 'public-chart-axis-name',
  gridLine: 'public-chart-grid-line',
  label: 'public-chart-label',
  point: 'public-chart-point',
  bar: 'public-chart-bar',
  keyAttr: 'data-group',
  svgClass: 'pub-chart-svg',
  gap: 'white',
}

export function PublicChartView({ chart }: { chart: PublicChart }): ReactNode {
  // Y 값의 표시 형식(DF-2) — 앱의 차트와 같은 함수
  const format = chartValueFormat(chart.calculation?.function ?? null, chart.calculation?.numberFormat)
  const series = chartSeriesOf(chart.groups, chart.calculation?.function ?? null, format)
  const drawCumulative = chart.cumulative && cumulativeAllowed(chart.kind, chart.calculation?.function ?? null, chart.groupSort)
  const data = drawCumulative ? accumulate(series.data, format) : series.data
  return (
    <div className="pub-chart" data-testid="public-db-chart" data-kind={chart.kind}>
      {chart.kind === 'number' ? (
        <NumberTile chart={chart} />
      ) : series.empty ? (
        <p className="pub-note" data-testid="public-chart-empty">
          데이터가 없습니다
        </p>
      ) : chart.kind === 'donut' ? (
        <Donut data={data} labels={chart.dataLabels} legend={chart.look.legend} format={format} />
      ) : chart.kind === 'bar' ? (
        <HBars skin={SKIN} data={data} integer={series.integer} labels={chart.dataLabels} look={chart.look} format={format} />
      ) : (
        <VChart skin={SKIN} data={data} integer={series.integer} line={chart.kind === 'line'} labels={chart.dataLabels} look={chart.look} format={format} />
      )}
    </div>
  )
}

/** 값 하나(CH-4) — 범위 안의 모든 행의 계산. 큰 글자 + 작은 이름줄. */
function NumberTile({ chart }: { chart: PublicChart }): ReactNode {
  const total = chart.total
  const numeric = total !== null && total.kind !== 'date' && total.value !== null ? total.value : null
  const calc = chart.calculation
  const caption = calc === null || calc.propertyName === null ? '행 개수' : `${CALCULATION_LABEL[calc.function]} · ${calc.propertyName}`
  return (
    <div className="pub-chart-number-tile">
      <span className="pub-chart-number" data-testid="public-chart-number" data-value={numeric ?? undefined}>
        {total === null ? '—' : formatCalculation(total, chartValueFormat(calc?.function ?? null, calc?.numberFormat))}
      </span>
      <span className="pub-chart-caption">{caption}</span>
    </div>
  )
}

/** 도넛 — 양수인 값만 조각이 된다. 조각 이름 · 값은 옆의 범례에 모두 적는다. */
function Donut({ data, labels, legend, format }: { data: readonly ChartDatum[]; labels: boolean; legend: boolean; format?: NumberFormat }): ReactNode {
  const size = 240
  const c = size / 2
  const slices = donutSlices(data.map((d) => d.value))
  const total = slices.reduce((sum, s) => sum + data[s.index].value, 0)
  const optionColors = donutUsesOptionColors(data)
  return (
    <div className="pub-chart-donut">
      <svg role="img" aria-label={chartSummaryLabel('donut', data.length)} viewBox={`0 0 ${size} ${size}`} className="pub-chart-donut-svg">
        {slices.map((s) => {
          const d = data[s.index]
          return (
            <path
              key={d.key}
              data-testid="public-chart-slice"
              data-group={d.key}
              data-value={d.value}
              d={arcPath(c, c, 108, 64, s.start, s.end)}
              fill={fillOf(d, s.index, true, optionColors)}
              fillRule="evenodd"
              stroke="white"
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
                  data-testid="public-chart-label"
                  data-group={data[s.index].key}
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
        <text x={c} y={c} textAnchor="middle" dominantBaseline="middle" fontSize={18} fill="currentColor">
          {chartNumber(total, format)}
        </text>
      </svg>
      {legend && (
        <ul aria-label="범례" className="pub-chart-legend" data-testid="public-chart-legend">
          {data.map((d, i) => (
            <li key={d.key}>
              <span aria-hidden="true" className="pub-chart-swatch" style={{ background: fillOf(d, i, true, optionColors) }} />
              <span>{d.label}</span>
              <span className="pub-chart-legend-value">{d.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
