/**
 * 일괄 명령의 답을 카드 화면의 상태에 반영한다 — 갤러리(평평한 목록) · 보드(열) (MR-2 · 순수 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 MR-2]
 *
 * 뺀 행 · 고친 행(버전이 낮으면 버린다) · 원본 뒤의 사본 — 단건의 답과 같은 길이다. 값이 바뀌어 다른 열 · 자리로 가는 것은 여기서 옮기지
 * 않는다(서버 화면을 다시 읽는다 — `use-card-selection.ts` 를 부르는 쪽).
 */

import type { RowJson } from './http.ts'
import type { BulkChange, BulkPatch } from './row-selection.ts'

type RowChange = Exclude<BulkChange, { kind: 'reload' | 'moved' }>

export function bulkPatch(change: BulkChange): BulkPatch {
  // 다시 읽기 · 함께 끌기(MR-3 — 제 셈을 건넨다 · `multi-drag.ts`)는 여기서 바꾸는 것이 없다
  const none = change.kind === 'reload' || change.kind === 'moved'
  return {
    rows: (rows) => (none ? rows : applyBulkToRows(rows, change)),
    groups: (groups) => (none ? groups : applyBulkToGroups(groups, change)),
  }
}

/** 바뀐 것이 없으면 **같은 배열**을 돌려준다. */
export function applyBulkToRows(rows: readonly RowJson[], change: RowChange): readonly RowJson[] {
  if (change.kind === 'trashed') {
    const gone = new Set(change.ids)
    const kept = rows.filter((r) => !gone.has(r.id))
    return kept.length === rows.length ? rows : kept
  }
  if (change.kind === 'set') {
    const byId = new Map(change.rows.map((r) => [r.id, r]))
    let changed = false
    const next = rows.map((r) => {
      const fresh = byId.get(r.id)
      if (fresh === undefined || BigInt(fresh.version) < BigInt(r.version)) return r
      changed = true
      return fresh
    })
    return changed ? next : rows
  }
  let next = rows
  for (const { sourceId, row } of change.copies) {
    const at = next.findIndex((r) => r.id === sourceId)
    if (at < 0 || next.some((r) => r.id === row.id)) continue
    next = [...next.slice(0, at + 1), row, ...next.slice(at + 1)]
  }
  return next
}

/** 보드의 열들 — 카드 수는 그 열에서 빠지고 늘어난 만큼 따라간다. 여러 값 그룹은 같은 행이 선 열마다 반영된다. */
export function applyBulkToGroups<G extends { readonly rows: readonly RowJson[]; readonly count: number }>(groups: readonly G[], change: RowChange): readonly G[] {
  return groups.map((g) => {
    const rows = applyBulkToRows(g.rows, change)
    return rows === g.rows ? g : { ...g, rows: [...rows], count: Math.max(0, g.count + rows.length - g.rows.length) }
  })
}
