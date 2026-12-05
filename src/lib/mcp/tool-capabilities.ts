/**
 * MCP 도구마다의 능력 — 토큰의 능력은 사람의 권한과 곱이다 (MC-4 · F-09-19 "프롬프트 인젝션" · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 API-1] ⑮ · [보강 MCP-1]
 *
 * 페이지 글에 심은 지시가 에이전트를 조종하면 토큰을 만든 사람의 쓰기 권한이 그대로 열린다 — 그래서 **읽기만 되는 토큰**을 만든다. 두 겹이다:
 *   1. `tools/list` 는 토큰이 쓸 수 있는 도구만 보인다(모델이 못 쓰는 도구를 아예 모르게 — 인젝션 표면을 줄인다).
 *   2. 그래도 부르면 `isError` 로 답하고 호출 기록에는 `denied` 를 남긴다 — 고칠 수 있는 글(어느 능력을 켜야 하는지)을 준다.
 *
 * `fetch "self"` 는 어느 토큰이든 된다(자기 자신 — `read_users` 도 필요 없다).
 */

import { CAPABILITY_ENGLISH, capabilityAllows, type TokenCapability } from '../api/token-capabilities.ts'
import type { UpdateOp } from './write-tools.ts'

/**
 * 도구가 보이려면 — 이 중 **하나라도** 있으면 목록에 든다. `update-page` 는 둘(붙이기 `insert_content` · 고치기 `update_content`)이다.
 * 도구 목록(`MCP_TOOLS`)과 같은 열쇠여야 한다 — 시험이 빠짐없음을 본다.
 */
export const MCP_TOOL_VISIBLE_WITH: Readonly<Record<string, readonly TokenCapability[]>> = {
  search: ['read_content'],
  fetch: ['read_content'],
  'search-skills': ['read_content'],
  'query-data-source': ['read_content'],
  'create-pages': ['insert_content'],
  'update-page': ['update_content', 'insert_content'],
  'create-comment': ['insert_comments'],
}

/** 이 토큰의 목록에 이 도구가 보이는가 — 모르는 도구는 안 보인다. */
export function toolVisible(name: string, capabilities: readonly TokenCapability[]): boolean {
  const needed = MCP_TOOL_VISIBLE_WITH[name]
  return needed !== undefined && needed.some((c) => capabilityAllows(capabilities, c))
}

/** 거부 글의 "할 수 없는 일" — `This token can't <동작>.` */
const ACTION: Readonly<Record<string, string>> = {
  search: 'search',
  fetch: 'read pages',
  'search-skills': 'search skills',
  'query-data-source': 'query data sources',
  'create-pages': 'create pages',
  'update-page': 'update pages',
  'create-comment': 'add comments',
}

/**
 * `update-page` 한 호출이 필요로 하는 능력 — 연산별이다: `append` · `insert` 는 `insert_content` · 제목 · 속성 · `replace_text` · `update` 는 `update_content`.
 * 한 호출에 필요한 능력을 **모두** 갖춰야 한다(중복 없이 · 고정된 차례).
 */
export function updatePageCapabilities(input: {
  readonly title: string | undefined
  readonly properties: unknown
  readonly content: readonly UpdateOp[]
  /** 스킬 표시를 바꾸는가(SK-1) — 있으면 `update_content`(만들 때의 `create-pages` 는 `insert_content` 하나다). */
  readonly skill?: unknown
}): TokenCapability[] {
  const needed = new Set<TokenCapability>()
  if (input.title !== undefined || input.properties !== undefined || (input.skill !== undefined && input.skill !== null)) needed.add('update_content')
  for (const op of input.content) needed.add(op.op === 'append' || op.op === 'insert' ? 'insert_content' : 'update_content')
  return (['update_content', 'insert_content'] as const).filter((c) => needed.has(c))
}

/** 이 도구 호출이 필요로 하는 능력(고정 도구의 것 — `update-page` 는 `updatePageCapabilities` 가 인자에서 구한다 · `fetch "self"` 는 `self`). */
export function fixedToolCapability(name: string): TokenCapability | null {
  switch (name) {
    case 'search':
    case 'fetch':
    case 'search-skills':
    case 'query-data-source':
      return 'read_content'
    case 'create-pages':
      return 'insert_content'
    case 'create-comment':
      return 'insert_comments'
    default:
      return null
  }
}

/** 거부 글 — 모델이 읽고 사람에게 전할 수 있게(어느 능력을 어디서 켜는지). 모자란 능력이 여럿이면 모두 든다. */
export function deniedText(tool: string, missing: readonly TokenCapability[]): string {
  const names = missing.map((c) => `"${CAPABILITY_ENGLISH[c]}"`).join(' and ')
  return `This token can't ${ACTION[tool] ?? 'do this'}. Ask the token owner to enable ${names} in Settings → API tokens.`
}
