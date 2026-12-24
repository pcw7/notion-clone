/**
 * 여백을 끌어 블록 고르기 — 사각형과 블록 줄 (MQ-1 · F-01-09 · 정본 [보강 MQ-1])
 *
 * 고르는 단위는 **화면의 블록 줄**(그 블록의 내용 요소 — 자식은 뺀다)이다. 사각형이 조금이라도 닿은 줄의 처음과 끝을 `BlockSelection` 의 두 경계로
 * 넘긴다 — 최상위 정리(부모와 자식이 함께면 부모 하나)는 그쪽(`rootsBetween`)이 한다. 접힌 자식은 줄이 아니고, 동기화 블록은 안을 세지 않는 한 줄이다.
 *
 * `BlockSelection` 은 **문서 순서의 연속 범위**라 떨어진 블록을 따로 고르지 못한다. 그래서 한 컬럼 목록 안의 두 칸에 걸쳐, 닿지 않은 블록까지
 * 딸려 올 때는 **처음 닿은 칸**으로 좁힌다.
 *
 * DOM 을 모른다 — 좌표를 재는 것은 화면(`marquee-drag.ts`)이다.
 */

import type { Node as PmNode } from '@tiptap/pm/model'

import { blockIdOf } from './attr-read.ts'
import { visibleBlocks } from './pm-blocks.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'

export type MarqueeBox = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** 문서에서 읽은 줄 — 아직 좌표가 없다. */
export type MarqueeEntry = {
  /** `blockContainer` 앞 위치. */
  readonly pos: number
  /** 컨테이너가 끝나는 위치 — 자손인지 본다. */
  readonly end: number
  /** 이 줄이 든 컬럼 목록 · 컬럼의 블록 id(밖이면 null). 가장 안쪽 것. */
  readonly list: string | null
  readonly column: string | null
  /** 동기화 블록 — 컨테이너 전체가 한 줄이다. */
  readonly whole: boolean
}

export type MarqueeLine = MarqueeEntry & { readonly box: MarqueeBox }

export function marqueeEntries(doc: PmNode, isCollapsed: (blockId: string) => boolean): MarqueeEntry[] {
  const out: MarqueeEntry[] = []
  let skipUntil = 0
  for (const entry of visibleBlocks(doc, isCollapsed).order) {
    const pos = entry.node.pos
    if (pos < skipUntil) continue
    const container = doc.nodeAt(pos)
    if (!container) continue
    const whole = container.firstChild?.type.name === SYNCED_BLOCK_TYPE
    if (whole) skipUntil = pos + container.nodeSize
    const $pos = doc.resolve(pos)
    let list: string | null = null
    let column: string | null = null
    for (let depth = $pos.depth; depth > 0 && list === null; depth -= 1) {
      const node = $pos.node(depth)
      const kind = node.type.name === 'blockContainer' ? node.firstChild?.type.name : undefined
      if (kind === 'column' && column === null) column = blockIdOf(node)
      else if (kind === 'column_list') list = blockIdOf(node)
    }
    out.push({ pos, end: pos + container.nodeSize, list, column, whole })
  }
  return out
}

/** 두 점을 모서리로 하는 사각형. */
export function marqueeRect(x1: number, y1: number, x2: number, y2: number): MarqueeBox {
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) }
}

const touches = (a: MarqueeBox, b: MarqueeBox): boolean => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top

export type MarqueeHit = {
  /** 닿은 줄 중 처음 · 끝(문서 순서)의 컨테이너 위치. */
  readonly from: number
  readonly to: number
  /** 처음 닿은 칸 — 다음 움직임에 다시 넘긴다. */
  readonly column: string | null
}

/** `lines` 는 문서 순서다. 닿은 것이 없으면 null. */
export function marqueeHit(lines: readonly MarqueeLine[], rect: MarqueeBox, firstColumn: string | null): MarqueeHit | null {
  const hits: number[] = []
  for (let i = 0; i < lines.length; i += 1) if (touches(rect, lines[i].box)) hits.push(i)
  if (hits.length === 0) return null

  const first = lines[hits[0]]
  let column = firstColumn ?? hits.map((i) => lines[i].column).find((c) => c !== null) ?? null
  let chosen = hits
  const oneList = first.list !== null && hits.every((i) => lines[i].list === first.list)
  if (oneList && new Set(hits.map((i) => lines[i].column)).size > 1 && !exact(lines, hits)) {
    if (!hits.some((i) => lines[i].column === column)) column = first.column
    chosen = hits.filter((i) => lines[i].column === column)
  }
  return { from: lines[chosen[0]].pos, to: lines[chosen[chosen.length - 1]].pos, column }
}

/** 처음부터 끝까지 골라도 닿지 않은 블록이 딸려 오지 않는가 — 닿은 블록의 자손은 어차피 딸려 온다. */
function exact(lines: readonly MarqueeLine[], hits: readonly number[]): boolean {
  const hit = new Set(hits)
  let coveredUntil = 0
  for (let i = hits[0]; i <= hits[hits.length - 1]; i += 1) {
    if (hit.has(i)) coveredUntil = Math.max(coveredUntil, lines[i].end)
    else if (lines[i].pos >= coveredUntil) return false
  }
  return true
}
