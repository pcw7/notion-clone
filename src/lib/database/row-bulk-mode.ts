/**
 * 다중 선택 · 사람의 바꾸기 · 더하기 · 빼기 (MR-2 · 순수 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 MR-2] ⑤
 *
 * `row-selection.ts` 와 따로 둔다 — 그것은 표의 처음 받는 JS 에 실리고, 여기는 막대(늦게 받는다)와 서버만 쓴다.
 */

export const BULK_SET_MODES = ['replace', 'add', 'remove'] as const

export type BulkSetMode = (typeof BULK_SET_MODES)[number]

export function isBulkSetMode(mode: unknown): mode is BulkSetMode {
  return (BULK_SET_MODES as readonly unknown[]).includes(mode)
}

/** 있던 목록에 고른 것을 더하거나 뺀다 — 더하기는 있던 것 뒤에 없는 것만. 바뀔 것이 없으면 null(그 행은 쓰지 않는다). */
export function mergeList(current: readonly string[], picked: readonly string[], mode: 'add' | 'remove'): string[] | null {
  const next =
    mode === 'add' ? [...current, ...[...new Set(picked)].filter((id) => !current.includes(id))] : current.filter((id) => !picked.includes(id))
  return next.length === current.length ? null : next
}

/** 속성 바꾸기 뒤의 한 줄 — `done` 은 다룬 행, `changed` 는 더하기 · 빼기에서 실제로 바뀐 행. */
export function bulkSetText(name: string, mode: BulkSetMode, done: number, changed: number): string {
  if (mode === 'replace') return `${done}개의 “${name}”을(를) 바꿨습니다.`
  const same = done - changed
  return `${changed}개의 “${name}”${mode === 'add' ? '에 더했습니다' : '에서 뺐습니다'}.${same > 0 ? ` ${same}개는 그대로입니다.` : ''}`
}
