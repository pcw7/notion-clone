/**
 * 본문의 페이지 · 데이터베이스 멘션 런을 찾고 바꾸는 순수 함수 — Markdown API · MCP `fetch`(`page-markdown.ts`)와 ZIP 내보내기(`download.ts`)가 같이 쓴다 (MD-1 · MD-4)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-1] ⑤ · [보강 MD-4]
 *
 * 멘션 런의 `plain_text` 는 **만든 때의 제목**이라 그대로 쓰면 볼 수 없는 페이지의 제목이 샌다 — 직렬화 전에 이 함수로 바꾼다. DB 를 모른다.
 */

import { isUuid } from '../ids.ts'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 페이지 · 데이터베이스 멘션 런이 가리키는 id — 아니면 null. */
export function mentionTarget(value: Record<string, unknown>): string | null {
  if (value.type !== 'mention' || !isRecord(value.mention)) return null
  const kind = value.mention.type
  if (kind !== 'page' && kind !== 'database') return null
  const target = value.mention[kind]
  return isRecord(target) && typeof target.id === 'string' && isUuid(target.id) ? target.id.toLowerCase() : null
}

export function collectMentions(value: unknown, out: Set<string>): void {
  if (Array.isArray(value)) {
    for (const v of value) collectMentions(v, out)
  } else if (isRecord(value)) {
    const id = mentionTarget(value)
    if (id !== null) out.add(id)
    else for (const v of Object.values(value)) collectMentions(v, out)
  }
}

/**
 * ZIP 내보내기가 읽을 수 있는 페이지의 멘션을 글 런으로 바꿀 때 거는 **표지 링크** — `mention:<id>`. 계획(`plan.ts`)이 이 ZIP 안의 페이지면 상대 경로로, 아니면 링크를 떼고
 * 제목 글자만 남긴다(앱 주소는 ZIP 밖에서 열리지 않는다). 직렬화기 밖에서는 쓰지 않는다.
 */
export const MENTION_LINK_PREFIX = 'mention:'

export const mentionLinkTarget = (url: string): string | null => (url.startsWith(MENTION_LINK_PREFIX) && isUuid(url.slice(MENTION_LINK_PREFIX.length)) ? url.slice(MENTION_LINK_PREFIX.length).toLowerCase() : null)

export function rewriteMentions<T>(value: T, replace: (run: Record<string, unknown>, id: string) => unknown): T {
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk)
    if (!isRecord(v)) return v
    const id = mentionTarget(v)
    if (id !== null) return replace(v, id)
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
  }
  return walk(value) as T
}
