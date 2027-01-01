/**
 * 워크스페이스 아이콘 — 값의 모양 (WI-1 · F-17-12 · 순수 · DOM · DB 없음)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 WI-1]
 *
 * 자리는 `workspace.icon jsonb`(0001)이고 모양은 페이지 아이콘의 것 중 **둘뿐**이다 — 이모지 한 글자 · 이 워크스페이스에 올린 그림.
 * 바깥 주소는 받지 않는다(들어올 때마다 모든 멤버의 IP 가 바깥으로 나간다) · 커스텀 이모지도 아직 없다.
 *
 * 설정 한 줄의 값은 글자 하나다 — 없음은 `''`, 이모지는 그 글자, 그림은 `file:{id}`(`pageIconKey` 와 같다). 감사 로그의 앞뒤 값도 이것이다.
 */

import { pageIconKey, parsePageIconInput, readPageIcon, type EmojiIcon, type FileIcon } from '../block/page-icon.ts'

export type WorkspaceIcon = EmojiIcon | FileIcon

/** 저장된 값을 읽는다 — 관대하게(모양이 아니면 없는 것 · 아이콘 하나가 망가졌다고 사이드바가 죽지 않게). */
export function readWorkspaceIcon(raw: unknown): WorkspaceIcon | null {
  const icon = readPageIcon(raw)
  return icon?.type === 'emoji' || icon?.type === 'file' ? icon : null
}

export const workspaceIconValue = (icon: WorkspaceIcon | null): string => (icon === null ? '' : pageIconKey(icon))

/** 받은 설정 값 — `''` 는 지우기(null). 받지 않는 것(바깥 주소 · 커스텀 이모지 · 이모지가 아닌 글자)은 `undefined`. */
export function parseWorkspaceIconValue(value: string): WorkspaceIcon | null | undefined {
  const text = value.trim()
  if (text === '') return null
  const icon = parsePageIconInput(text.startsWith('file:') ? { type: 'file', file_id: text.slice(5) } : { type: 'emoji', emoji: text })
  return icon?.type === 'emoji' || icon?.type === 'file' ? icon : undefined
}
