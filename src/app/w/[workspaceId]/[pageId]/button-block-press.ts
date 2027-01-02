/**
 * 버튼 블록을 눌렀을 때(`body-editor-deps.ts`) — 누른 뒤에만 받는다(BD-4 — 결과 문구 · 여는 일 · 확인 창이 함께 온다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 자동화 엔진 · 버튼 속성 ⑰ · [보강 BO-1] · [보강 CQ-1]
 */

import type { ButtonPressHost, ButtonPressResult } from '@/lib/editor/button-view'
import { confirmAndSend, type ConfirmPrompt } from '../db/[databaseId]/button-confirm'
import { buttonRunMessage } from '../db/[databaseId]/button-messages'
import { OPEN_BLOCKED_TEXT, openRunTarget } from '../db/[databaseId]/button-open'
import type { ButtonRun } from '../db/[databaseId]/table-api'

/** 누른다. 물음에서 취소하면 null — 아무 일도 없었다. 연결이 끊기면 던진다(부르는 쪽이 말한다). */
export async function pressBlockButton(
  workspaceId: string,
  pageId: string,
  blockId: string,
  push: (href: string) => void,
  host: ButtonPressHost,
): Promise<ButtonPressResult | null> {
  const idempotencyKey = crypto.randomUUID()
  const pressed = await confirmAndSend(async (confirmed) => {
    const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/buttons/${blockId}/press`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ idempotencyKey, confirmed }),
    })
    const body = (await res.json().catch(() => null)) as { run?: ButtonRun; confirm?: ConfirmPrompt; error?: string } | null
    return { run: res.ok ? body?.run : undefined, confirm: res.ok ? body?.confirm : undefined, error: body?.error }
  }, host)
  if (pressed === null) return null
  const blockedUrl = pressed.run ? openRunTarget(workspaceId, pressed.run, push) : null
  if (blockedUrl !== null) return { text: OPEN_BLOCKED_TEXT, tone: 'warn', blockedUrl }
  return buttonRunMessage(pressed.run ?? null, pressed.error)
}
