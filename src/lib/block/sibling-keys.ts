/**
 * 본문 형제의 순서 키를 다시 매긴다 — FX-23 (순수)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 FX-23] · 판결 X-1(본문 순서의 정본은 Y.Doc) · B2(버린 것의 키는 그대로) · B7(32자를 넘으면 재균형)
 *
 * 투영은 문서의 순서를 행의 `order_key` 로 옮긴다. 전에는 자리 번호(`a0, a1, …`)로 처음부터 매겨서, 맨 위에 한 줄을 넣으면 그 밑의 형제가 전부
 * 새 키를 받았다 — 1,000줄짜리 글이면 Enter 한 번에 1,000행이다. fractional index 를 고른 까닭(판결 C-10 — 옮긴 한 행만 쓴다)대로,
 * **서로의 순서가 그대로인 형제는 키를 지키고** 끼어든 것 · 자리를 옮긴 것에만 사이 키를 준다.
 */

import { needsRebalance, orderKeyBetween, orderKeysBetween } from './order-key.ts'

/** 옮기는 동안의 임시 키(`'~' || id` — `move-blocks.ts` · 투영의 ②)는 자리가 아니다. */
const TEMPORARY = '~'

/** 지킬 키의 자리 — 가장 긴 오름차순 부분열. 지키는 것이 많을수록 쓰는 행이 적다. */
function longestIncreasing(keys: readonly (string | null)[]): Set<number> {
  const tails: number[] = []
  const previous = new Array<number>(keys.length).fill(-1)
  keys.forEach((key, i) => {
    if (key === null) return
    let low = 0
    let high = tails.length
    while (low < high) {
      const mid = (low + high) >> 1
      if (keys[tails[mid]]! < key) low = mid + 1
      else high = mid
    }
    previous[i] = low === 0 ? -1 : tails[low - 1]
    tails[low] = i
  })
  const kept = new Set<number>()
  for (let i = tails.length === 0 ? -1 : tails[tails.length - 1]; i !== -1; i = previous[i]) kept.add(i)
  return kept
}

/** 두 키 사이의 새 키 `count` 개 — 문서 밖 형제(휴지통의 하위 페이지 · B2)가 쥔 키는 비켜 간다. */
function keysInGap(before: string | null, after: string | null, count: number, occupied: ReadonlySet<string>): string[] {
  const even = orderKeysBetween(before, after, count)
  if (!even.some((key) => occupied.has(key))) return even
  const out: string[] = []
  let prev = before
  for (let i = 0; i < count; i += 1) {
    let key = orderKeyBetween(prev, after)
    while (occupied.has(key)) key = orderKeyBetween(key, after)
    out.push(key)
    prev = key
  }
  return out
}

/**
 * @param current  문서 순서의 형제마다 지금 이 부모 밑에서 쥔 키 — 새 블록 · 다른 부모에서 온 것은 null
 * @param occupied 문서 밖 형제가 쥔 키
 * @returns 문서 순서의 새 키(오름차순). 바뀐 것이 없으면 그대로라 저장은 쓰기 0건이다
 */
export function siblingKeys(current: readonly (string | null)[], occupied: ReadonlySet<string>): string[] {
  const usable = current.map((key) => (key === null || key.startsWith(TEMPORARY) || occupied.has(key) ? null : key))
  const kept = longestIncreasing(usable)
  const keys: string[] = []
  let before: string | null = null
  for (let i = 0; i < usable.length; ) {
    if (kept.has(i)) {
      before = usable[i]!
      keys.push(before)
      i += 1
      continue
    }
    let end = i
    while (end < usable.length && !kept.has(end)) end += 1
    const gap = keysInGap(before, end < usable.length ? usable[end]! : null, end - i, occupied)
    keys.push(...gap)
    before = gap[gap.length - 1]
    i = end
  }
  // 같은 자리에 거듭 끼워 넣으면 키가 길어진다 — 상한을 넘으면 형제 전체를 짧은 키로(B7)
  return keys.some(needsRebalance) ? keysInGap(null, null, keys.length, occupied) : keys
}
