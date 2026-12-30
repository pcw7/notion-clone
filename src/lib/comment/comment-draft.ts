/**
 * 코멘트의 멘션 이름표 — CM-1 (순수 모듈)
 *
 * 입력칸은 CF-1 부터 ProseMirror 다(`comment-schema.ts`) — 글 ↔ 런의 짝짓기는 없어졌고, 멘션 노드와 패널의 칩이 보이는 `@이름` 만 여기서 만든다.
 */

import type { MentionTarget } from '../contracts/rich-text.ts'

const UNKNOWN_USER = '알 수 없는 사용자'
const UNKNOWN_PAGE = '접근할 수 없는 페이지'

/** 화면에 적을 이름표 — 줄바꿈은 공백으로(이름표가 줄을 가르지 않게). */
export function mentionLabel(name: string | null, kind: MentionTarget['kind']): string {
  const base = (name ?? '').replace(/\s+/g, ' ').trim()
  return `@${base === '' ? (kind === 'user' ? UNKNOWN_USER : kind === 'group' ? '알 수 없는 그룹' : UNKNOWN_PAGE) : base}`
}
