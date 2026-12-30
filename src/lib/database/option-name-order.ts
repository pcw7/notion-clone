/**
 * 옵션을 이름순으로 늘어놓는 차례(OP-2 · F-03-04 · 정본 §3.5 [보강 OP-2])
 *
 * 순수 함수만 둔다 — 서버(`sortSelectOptions`)와 화면(낙관적 차례 · 단추의 글)이 **같은 함수**로 견준다. 둘이 따로 견주면 화면이 먼저
 * 그린 차례와 서버가 저장한 차례가 어긋난다.
 *
 * DB 의 collation(`ko-KR` ICU)은 숫자를 글자로 견줘 `1 · 10 · 2` 가 되고, 숫자 정렬 collation 은 새로 만들어야 해서(마이그레이션)
 * `Intl.Collator` 를 쓴다.
 */

import type { SelectOption } from './property-types.ts'

export type NameDirection = 'asc' | 'desc'

const collator = new Intl.Collator('ko', { numeric: true })

/**
 * 이름순(`desc` 면 거꾸로)의 새 목록. status 는 **그룹 안에서만** — 입력이 그룹 순서로 오고, 그룹끼리의 차례는 그대로다. 이름이 같게
 * 견줘지면 지금 차례를 지킨다. 바뀌는 것이 없으면 **같은 배열**(`===`)을 돌려준다.
 */
export function sortOptionsByName<T extends Pick<SelectOption, 'name' | 'group'>>(
  options: readonly T[],
  direction: NameDirection,
): readonly T[] {
  const sign = direction === 'asc' ? 1 : -1
  const groups = [...new Set(options.map((o) => o.group))]
  const next = groups.flatMap((group) =>
    options.filter((o) => o.group === group).sort((a, b) => sign * collator.compare(a.name, b.name)),
  )
  return next.every((o, i) => o === options[i]) ? options : next
}

/**
 * 단추가 다음에 할 일 — 이미 이름순이면 `desc`, 아니면 `asc`. 늘어놓을 것이 없으면(어느 그룹에도 옵션이 둘 이상 없다) `null` —
 * 단추를 그리지 않는다.
 */
export function nextNameDirection(options: readonly Pick<SelectOption, 'name' | 'group'>[]): NameDirection | null {
  if (new Set(options.map((o) => o.group)).size === options.length) return null
  return sortOptionsByName(options, 'asc') === options ? 'desc' : 'asc'
}
