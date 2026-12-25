/**
 * 저장된 속성의 결과가 수인가 · 날짜인가 (DF-2 · 서버) — 화면과 같은 규칙(`derived-format.ts`)을 `property` 의 행에서 읽어 건다.
 * 롤업만 대상 속성의 타입을 한 번 더 읽는다.
 */

import type { Tx } from '../db/tx.ts'
import { resultKindOf, type ResultKind } from './derived-format.ts'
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
