/**
 * 저장된 속성의 결과가 수인가 · 날짜인가 (DF-2 · 서버) — 화면과 같은 규칙(`derived-format.ts`)을 `property` 의 행에서 읽어 건다.
 * 롤업만 대상 속성의 타입을 한 번 더 읽는다.
 */

import type { Tx } from '../db/tx.ts'
import { gaugeChoice, resultKindOf, type GaugeChoice, type ResultKind } from './derived-format.ts'
import { isNumberFormat } from './number-format.ts'
import { effectiveRollupFunction, isRollupTargetType, readRollupConfig, rollupResultKind } from './rollup-functions.ts'

export async function storedResultKindIn(tx: Tx, type: string, config: unknown): Promise<ResultKind> {
  if (type === 'formula') {
    const resultType = (config as { result_type?: unknown } | null)?.result_type
    return resultKindOf({ type, formula: { resultType: String(resultType) } })
  }
  if (type !== 'rollup') return resultKindOf({ type })
  const rollup = readRollupConfig(config)
  if (rollup === null) return null
  const target = await tx.queryMaybe<{ type: string }>(`SELECT type FROM property WHERE id = $1 AND deleted_at IS NULL`, [
    rollup.target_property_id,
  ])
  if (target === null || !isRollupTargetType(target.type)) return null
  return rollupResultKind(effectiveRollupFunction(rollup.function, target.type), target.type)
}

/** 저장된 속성을 막대 · 고리로 보일 수 있는가(NG-1) — 화면과 같은 `gaugeChoice`. 형식은 대상 표를 누가 보는가와 무관하게 읽는다. */
export async function storedGaugeChoiceIn(tx: Tx, type: string, config: unknown): Promise<GaugeChoice | null> {
  const format = (config as { format?: unknown } | null)?.format
  const column = { type, ...(isNumberFormat(format) ? { numberFormat: format } : {}) }
  if (type === 'formula') {
    const resultType = (config as { result_type?: unknown } | null)?.result_type
    return gaugeChoice({ ...column, formula: { resultType: String(resultType) } })
  }
  if (type !== 'rollup') return gaugeChoice(column)
  const rollup = readRollupConfig(config)
  if (rollup === null) return null
  const target = await tx.queryMaybe<{ type: string; format: string | null }>(
    `SELECT type, config ->> 'format' AS format FROM property WHERE id = $1 AND deleted_at IS NULL`,
    [rollup.target_property_id],
  )
  if (target === null || !isRollupTargetType(target.type)) return null
  return gaugeChoice(column, {
    state: 'ok',
    function: effectiveRollupFunction(rollup.function, target.type),
    relationPropertyId: rollup.relation_property_id,
    targetPropertyId: rollup.target_property_id,
    targetType: target.type,
    targetOptions: [],
    ...(isNumberFormat(target.format) ? { targetFormat: target.format } : {}),
  })
}
