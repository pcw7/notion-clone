/**
 * DB automation 트리거의 판정 규칙 — 순수 함수 (DA-1 · F-08-09)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 DA-1]
 *
 *   - 트리거 모드 — `any`(하나라도 · 기본) · `all`(모두 — 같은 묶음(창) 안에서 모든 트리거가 맞아야 한다). 트리거가 하나면 둘은 같다.
 *   - 조건의 모양 — 잎 하나 또는 `{ or: [잎, …] }`(2~10개 · 모든 잎이 그 트리거의 속성). 판정은 잎들의 OR.
 *
 * 서버(저장 검사 · 워커)와 화면(편집기)이 같이 쓴다 — 그래서 DB · 서버 모듈을 부르지 않는다.
 */

import type { FilterLeaf } from '../database/filter.ts'

export type TriggerMode = 'any' | 'all'

export const TRIGGER_MODES: readonly TriggerMode[] = ['any', 'all']

export const isTriggerMode = (v: unknown): v is TriggerMode => v === 'any' || v === 'all'

/** "여러 옵션 중 하나" 의 잎 수 — 2 ~ 10. */
export const MIN_OR_LEAVES = 2
export const MAX_OR_LEAVES = 10

export type OrCondition = { readonly or: readonly FilterLeaf[] }
export type TriggerCondition = FilterLeaf | OrCondition

export function isOrCondition(condition: TriggerCondition): condition is OrCondition {
  return 'or' in condition
}

/** 조건의 잎들 — 잎 하나면 그 하나. */
export function conditionLeaves(condition: TriggerCondition): readonly FilterLeaf[] {
  return isOrCondition(condition) ? condition.or : [condition]
}

/**
 * 트리거마다의 맞음 여부 → 그 묶음을 실행하는가. `any` 는 하나라도 · `all` 은 모두(트리거가 없으면 아니다).
 */
export function judgeTriggers(mode: TriggerMode, hits: readonly boolean[]): boolean {
  if (hits.length === 0) return false
  return mode === 'all' ? hits.every(Boolean) : hits.some(Boolean)
}
