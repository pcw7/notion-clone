/**
 * 번호 목록의 모양 — LN-1 · F-01-02 · F-01-05 (순수 · DOM · DB 없음 · 정본 §3.4 [보강 LN-1])
 *
 * 편집기 · 공개 페이지 · HTML · 마크다운 내보내기 · 글자 복사 · 공개 API 가 모두 이 규칙을 부른다(두 벌로 쓰지 않는다).
 *
 *   · 목록(run) = 같은 부모 안에서 이어지는 `numbered_list_item`. 다른 타입이 끼면 끊기고 다시 1 부터.
 *   · 모양 = 목록 머리의 `list_format`. 없으면 자동: 부모가 번호 목록이면 부모가 보이는 모양의 다음(숫자 → 글자 → 로마), 아니면 숫자.
 *   · 시작 번호 = 머리의 `list_start_index`(정수 0~9999 · 1 은 저장하지 않는다). 머리가 아닌 항목의 두 키는 보이는 데 쓰지 않는다.
 */

export const LIST_FORMATS = ['numbers', 'letters', 'roman'] as const
export type ListFormat = (typeof LIST_FORMATS)[number]

export const NUMBERED_TYPE = 'numbered_list_item'
export const LIST_FORMAT_KEY = 'list_format'
export const LIST_START_KEY = 'list_start_index'
export const MAX_LIST_START = 9999

type Props = Readonly<Record<string, unknown>> | undefined

export const isListFormat = (value: unknown): value is ListFormat => (LIST_FORMATS as readonly unknown[]).includes(value)

export const listFormatOf = (props: Props): ListFormat | null => (isListFormat(props?.[LIST_FORMAT_KEY]) ? (props[LIST_FORMAT_KEY] as ListFormat) : null)

export function listStartOf(props: Props): number | null {
  const value = props?.[LIST_START_KEY]
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_LIST_START ? value : null
}

/** 저장할 두 키(없는 것 · 1 은 뺀다)를 `props` 에 다시 적은 새 객체. */
export function withListKeys(props: Props, format: ListFormat | null, start: number | null): Record<string, unknown> {
  const out: Record<string, unknown> = { ...props }
  delete out[LIST_FORMAT_KEY]
  delete out[LIST_START_KEY]
  if (format !== null) out[LIST_FORMAT_KEY] = format
  if (start !== null && start !== 1) out[LIST_START_KEY] = start
  return out
}

/** 부모가 보이는 모양(번호 목록이 아니면 null) 아래의 자동 모양. */
export function autoListFormat(parent: ListFormat | null): ListFormat {
  return parent === null ? 'numbers' : LIST_FORMATS[(LIST_FORMATS.indexOf(parent) + 1) % LIST_FORMATS.length]!
}

const ROMAN: readonly (readonly [number, string])[] = [
  [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
]

/** 번호의 글 — CSS `lower-alpha` · `lower-roman` 과 같다(범위 밖 — 글자는 0, 로마는 0 · 4000 이상 — 은 숫자로 물러난다). */
export function formatListNumber(n: number, format: ListFormat): string {
  if (format === 'letters' && n >= 1) {
    let out = ''
    for (let rest = n; rest > 0; rest = Math.floor((rest - 1) / 26)) out = String.fromCharCode(97 + ((rest - 1) % 26)) + out
    return out
  }
  if (format === 'roman' && n >= 1 && n <= 3999) {
    let out = ''
    let rest = n
    for (const [value, letters] of ROMAN) {
      for (; rest >= value; rest -= value) out += letters
    }
    return out
  }
  return String(n)
}

export type ListMarker = {
  readonly format: ListFormat
  readonly number: number
  /** 목록의 첫 항목인가. */
  readonly head: boolean
  /** 머리이고 사람이 고른 모양이 자동과 다르다 — 마크다운 내보내기가 잃는 것으로 센다. */
  readonly custom: boolean
}

/** 형제 한 줄의 표지 — 번호 목록이 아닌 자리는 null. `parent` 는 부모가 번호 목록일 때 부모가 보이는 모양. */
export function listMarkers<T>(
  siblings: readonly T[],
  typeOf: (item: T) => string,
  propsOf: (item: T) => Props,
  parent: ListFormat | null,
): (ListMarker | null)[] {
  let run: ListMarker | null = null
  return siblings.map((item) => {
    if (typeOf(item) !== NUMBERED_TYPE) return (run = null)
    if (run !== null) run = { format: run.format, number: run.number + 1, head: false, custom: false }
    else {
      const props = propsOf(item)
      const auto = autoListFormat(parent)
      const format = listFormatOf(props) ?? auto
      run = { format, number: listStartOf(props) ?? 1, head: true, custom: format !== auto }
    }
    return run
  })
}

type Block<T> = { readonly type: string; readonly properties?: Props; readonly children?: readonly T[] }

/** 내보내기용 — 이 형제 묶음에 아직 표지를 매기지 않은 번호 항목이 있으면(동기화 사본의 내용처럼 나중에 들어온 것) 매긴다. */
export function ensureListMarkers<T extends Block<T>>(blocks: readonly T[], into: Map<T, ListMarker>): void {
  if (blocks.some((b) => b.type === NUMBERED_TYPE && !into.has(b))) treeListMarkers(blocks, into)
}

/** 블록 트리의 번호 항목마다의 표지를 `into` 에 더한다. */
export function treeListMarkers<T extends Block<T>>(
  blocks: readonly T[],
  into: Map<T, ListMarker> = new Map(),
  parent: ListFormat | null = null,
): Map<T, ListMarker> {
  const markers = listMarkers(blocks, (b) => b.type, (b) => b.properties, parent)
  blocks.forEach((block, i) => {
    const marker = markers[i]
    if (marker) into.set(block, marker)
    if (block.children?.length) treeListMarkers(block.children, into, marker?.format ?? null)
  })
  return into
}
