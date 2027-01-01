/**
 * 내 AI 지시의 화면 쪽 — 설정 패널과 페이지 메뉴("···")가 함께 쓰는 부름 · 안내 글 (F-10-22 · 정본 [보강 AI-1] ⑪ · [보강 IN-1])
 */

import { CHAT_INSTRUCTIONS_MAX } from '@/lib/ai/chat-shared'
import type { AiInstructionsView } from '@/lib/ai/chat-store'

export type AiInstructionsReply = { readonly ok: true; readonly view: AiInstructionsView } | { readonly ok: false; readonly message: string }

/** `…/ai/instructions` 하나를 부른다 — 던지지 않는다. 실패면 화면에 보일 글. */
export async function callAiInstructions(workspaceId: string, init?: RequestInit): Promise<AiInstructionsReply> {
  try {
    const res = await fetch(`/api/workspaces/${workspaceId}/ai/instructions`, { cache: 'no-store', ...init, headers: { 'content-type': 'application/json' } })
    const body = (await res.json().catch(() => null)) as { instructions?: AiInstructionsView; error?: string } | null
    if (!res.ok || body?.instructions === undefined) {
      return { ok: false, message: body?.error === 'not_found' ? '그 페이지를 볼 수 없습니다.' : '바꾸지 못했습니다. 다시 시도하세요.' }
    }
    return { ok: true, view: body.instructions }
  } catch {
    return { ok: false, message: '연결에 실패했습니다.' }
  }
}

/** 정해진 지시 페이지에 붙는 안내 — 다른 사람이 고칠 수 있다 · 글이 길어 잘린다. 해당하지 않으면 null. */
export function aiInstructionsCautions(view: AiInstructionsView): { readonly shared: string | null; readonly long: string | null } {
  const ok = view.state === 'ok'
  return {
    shared:
      ok && view.otherEditors > 0
        ? `⚠ 다른 사람이 이 페이지를 고치면 내 AI 의 행동이 바뀝니다 — 이 페이지는 나 말고 ${view.otherEditors}명이 고칠 수 있습니다.`
        : null,
    long: ok && view.chars > CHAT_INSTRUCTIONS_MAX ? `글이 길어 앞 ${CHAT_INSTRUCTIONS_MAX.toLocaleString('ko-KR')}자만 씁니다.` : null,
  }
}
