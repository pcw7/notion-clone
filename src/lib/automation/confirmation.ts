/**
 * 누르기 전의 물음 — 서버가 문이다 (CQ-1 · F-08-07 · DB)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 CQ-1]
 *
 * 버튼 속성(`button-property.ts`)과 버튼 블록(`button-block.ts`)이 **이 함수 하나**로 묻는다. 맨 앞 액션이 `show_confirmation` 이면, 그 설정의
 * 해시(`token`)를 `confirmed` 로 실어 오기 전에는 실행하지 않는다(실행 기록도 남기지 않는다). 물음이 바뀌면 token 이 달라져 새 물음으로 다시
 * 답한다. 같은 멱등 키로 이미 실행했으면 묻지 않는다 — 처음 결과(`duplicate`)가 답이다.
 */

import { createHash } from 'node:crypto'

import type { Tx } from '../db/tx.ts'
import type { ConfirmConfig, StoredAction } from './actions.ts'

export type ConfirmPrompt = { readonly text: string; readonly confirmLabel: string; readonly cancelLabel: string; readonly token: string }

/** 설정의 해시 — 칸의 차례를 고정해 잰다(jsonb 는 키의 차례를 바꾼다). */
const tokenOf = (config: ConfirmConfig): string =>
  createHash('sha256').update(JSON.stringify([config.text, config.confirmLabel, config.cancelLabel])).digest('base64url')

/** 물어야 하면 그 물음, 실행해도 되면 null. */
export async function confirmationAsk(
  tx: Tx,
  input: {
    readonly workspaceId: string
    readonly idempotencyKey: string
    readonly actions: readonly StoredAction[]
    readonly confirmed: unknown
  },
): Promise<ConfirmPrompt | null> {
  const first = input.actions[0]
  if (first?.type !== 'show_confirmation') return null
  const { text, confirmLabel, cancelLabel } = first.config
  const token = tokenOf(first.config)
  if (input.confirmed === token) return null
  const ran = await tx.queryMaybe(`SELECT 1 AS one FROM automation_run WHERE workspace_id = $1 AND idempotency_key = $2`, [input.workspaceId, input.idempotencyKey])
  return ran === null ? { text, confirmLabel, cancelLabel, token } : null
}
