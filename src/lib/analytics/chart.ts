/**
 * 날마다의 그래프 — 막대 하나 · 선 하나(있으면) · 날짜 글자 · 가리킨 날 · 키 (61번 트랙 조회 분석 VA-2 · VA-3 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑪ ⑤ [VA-2] · [VA-3] ④
 *
 * VA-2 의 페이지 분석 탭(막대 = 총 조회 · 선 = 고유 조회)과 VA-3 의 워크스페이스 분석(막대 = 활동한 멤버)이 함께 쓴다 — 수는 서버가 셌고
 * 날은 서버가 보는 사람의 시간대로 이미 정했다('YYYY-MM-DD' 그대로 읽는다). 여기는 그 수를 좌표로 옮길 뿐이다.
 */

/** 그래프의 좌표계(viewBox). 화면은 같은 비율로 폭을 채운다. */
export type ChartFrame = { readonly width: number; readonly height: number }
/** 페이지 분석 패널(320 - 여백 32)의 틀 — VA-2. */
export const PANEL_CHART: ChartFrame = { width: 288, height: 88 }
/** 위 끝의 여백(축의 위 끝 선). */
export const CHART_TOP = 4
/** 막대의 최대 굵기 · 막대 사이의 바탕 틈. */
const BAR_MAX = 24
const BAR_GAP = 2

/** 한 날 — 막대의 수 · 선의 수(선이 없는 그래프면 null). */
export type ChartPoint = { readonly day: string; readonly bar: number; readonly line: number | null }

// ── 날짜 글자 ─────────────────────────────────────────────────────────

/** 'YYYY-MM-DD' → "오늘" · "11월 30일" · 해가 다르면 "2025년 11월 30일". `today` 는 서버가 준 기간의 끝(보는 사람의 오늘). */
export function formatDay(day: string, today: string): string {
  if (day === today) return '오늘'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  if (m === null) return day
  const md = `${Number(m[2])}월 ${Number(m[3])}일`
  return m[1] === today.slice(0, 4) ? md : `${m[1]}년 ${md}`
}

// ── 모양 ──────────────────────────────────────────────────────────────

/** 축의 위 끝 — 1 · 2 · 5 × 10ⁿ 으로 올린다(가장 큰 날이 맨 위에 붙지 않게 · 0 이면 1). */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(max))
  for (const step of [1, 2, 5]) if (step * p >= max) return step * p
  return 10 * p
}

const fix = (v: number): string => String(Math.round(v * 100) / 100)

/** 위 끝만 둥근(4px) 막대 — 바닥은 각지다. 좁거나 낮으면 반지름을 줄인다. */
export function barPath(x: number, base: number, width: number, height: number): string {
  const r = Math.min(4, width / 2, height)
  const top = base - height
  return (
    `M${fix(x)} ${fix(base)}V${fix(top + r)}Q${fix(x)} ${fix(top)} ${fix(x + r)} ${fix(top)}` +
    `H${fix(x + width - r)}Q${fix(x + width)} ${fix(top)} ${fix(x + width)} ${fix(top + r)}V${fix(base)}Z`
  )
}

export type ChartBar = {
  readonly day: string
  /** 그날의 칸의 가운데(선의 점 · 가리킨 날의 띠). */
  readonly cx: number
  /** 막대 — 0 인 날은 null(그리지 않는다). */
  readonly path: string | null
  /** 선의 높이(점) — 선이 없으면 null. */
  readonly lineY: number | null
}
export type ChartShape = {
  readonly frame: ChartFrame
  /** 축의 위 끝(이 수가 맨 위다). */
  readonly max: number
  /** 한 날의 칸 폭. */
  readonly slot: number
  readonly bars: readonly ChartBar[]
  /** 선 — `points` 속성 그대로. 선이 없으면 빈 글. */
  readonly line: string
}

/**
 * 날마다의 막대와 선. 칸이 넉넉하면 막대는 칸 - 2px(최대 24px), 좁으면(90일 · 1년) 칸의 3/4. 수가 있는 날은 아무리 작아도 1.5px 는
 * 선다(0 과 1 이 같아 보이지 않게). 축은 막대와 선 중 큰 쪽에 맞춘다.
 */
export function chartShape(points: readonly ChartPoint[], frame: ChartFrame = PANEL_CHART): ChartShape {
  const n = Math.max(1, points.length)
  const slot = frame.width / n
  const width = slot >= 6 ? Math.min(BAR_MAX, slot - BAR_GAP) : Math.max(0.5, slot * 0.75)
  const max = niceMax(Math.max(0, ...points.map((p) => Math.max(p.bar, p.line ?? 0))))
  const plot = frame.height - CHART_TOP
  const yOf = (v: number) => frame.height - (v / max) * plot
  const bars = points.map((p, i): ChartBar => {
    const height = p.bar > 0 ? Math.max(1.5, (p.bar / max) * plot) : 0
    const x = i * slot + (slot - width) / 2
    return {
      day: p.day,
      cx: i * slot + slot / 2,
      path: height > 0 ? barPath(x, frame.height, width, height) : null,
      lineY: p.line === null ? null : yOf(p.line),
    }
  })
  const hasLine = points.some((p) => p.line !== null)
  return {
    frame,
    max,
    slot,
    bars,
    line: hasLine ? bars.map((b) => `${fix(b.cx)},${fix(b.lineY ?? frame.height)}`).join(' ') : '',
  }
}

/** 가리킨 자리(그래프 폭에 대한 0 ~ 1)의 날 — 칸 안 어디를 가리켜도 그날이다(과녁이 막대보다 크다). */
export function dayIndexAt(fraction: number, count: number): number {
  if (count <= 0) return 0
  return Math.min(count - 1, Math.max(0, Math.floor(fraction * count)))
}

/** 그래프에 포커스가 있을 때의 키 — 화살표는 하루 · Page Up/Down 은 일주일 · Home/End 는 처음 · 오늘. 그 밖의 키는 null. */
export function nextDayIndex(key: string, current: number, count: number): number | null {
  const last = Math.max(0, count - 1)
  const clamp = (i: number) => Math.min(last, Math.max(0, i))
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clamp(current - 1)
    case 'ArrowRight':
    case 'ArrowUp':
      return clamp(current + 1)
    case 'PageDown':
      return clamp(current - 7)
    case 'PageUp':
      return clamp(current + 7)
    case 'Home':
      return 0
    case 'End':
      return last
    default:
      return null
  }
}
