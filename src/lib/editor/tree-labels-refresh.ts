/**
 * 트리가 바뀌었을 때 열린 편집기가 자기 이름 맵만 새로 받는다 (ST-4 · F-07-16 · ST-2 의 수단을 바꾼 것)
 *
 * ST-2 는 `router.refresh()` 가 주는 새 props 로 맵을 합쳤다. 그 다시 읽기가 화면 전체를 흔들어(표 편집의 포커스가 날아간다) 트리 신호는 더는
 * `router.refresh()` 를 부르지 않는다 — 연결 모듈이 `nc:tree-changed` 를 알리면 편집기가 **이미 있는 이름 맵 API** 둘로 자기 열쇠만 묻는다:
 *
 *   · 하위 페이지 참조의 제목 · 아이콘 — GET `pages/[pageId]/page-ref-titles`
 *   · 페이지 멘션의 이름 · 아이콘 · 검증 · 데이터베이스인가 — GET `mention-labels?pages=…`
 *
 * 합치는 규칙은 `mergeRefLabels` 그대로다 — **서버가 말한 id 만** 건드린다(편집 중 새로 단 참조는 이 읽기 뒤에 생겼을 수 있다). 사람 · 그룹 ·
 * 이모지 이름은 트리가 바꾸지 않으므로 묻지 않는다. 문서를 바꾸지 않는다 — 부른 쪽이 `true` 일 때만 노드 뷰를 다시 그린다.
 */

import type { PageIcon } from '../block/page-icon.ts'
import { mergeRefLabels, type RefLabelMaps } from './ref-labels.ts'

/** 한 번에 묻는 멘션 페이지 수 — 서버의 `MENTION_LABEL_LIMIT`(200)과 같다. */
export const TREE_LABEL_ASK_LIMIT = 200

type TitlesBody = {
  readonly pageRefTitles?: Readonly<Record<string, string | null>>
  readonly pageIcons?: Readonly<Record<string, PageIcon>>
  /** 본문 안의 데이터베이스 참조의 모양(TI-1) — true 펼친 표 · false 링크 한 줄 · 열쇠가 없으면 모른다. */
  readonly databaseInline?: Readonly<Record<string, boolean>>
}
type MentionBody = {
  readonly pages?: Readonly<Record<string, string | null>>
  readonly pageIcons?: Readonly<Record<string, PageIcon>>
  readonly pageVerified?: Readonly<Record<string, true>>
  readonly databases?: Readonly<Record<string, true>>
}

async function json<T>(fetchImpl: typeof fetch, url: string): Promise<T | null> {
  try {
    const res = await fetchImpl(url, { cache: 'no-store' })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

/** 이 편집기가 아는 참조의 이름 맵을 서버에서 다시 받아 합친다. 바뀐 것이 있으면 `true`. */
export async function refreshTreeLabels(
  input: { readonly workspaceId: string; readonly pageId: string; readonly maps: RefLabelMaps },
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const { workspaceId, pageId, maps } = input
  const api = `/api/workspaces/${workspaceId}`
  const mentionIds = [...maps.pages.keys()].slice(0, TREE_LABEL_ASK_LIMIT)
  const [titles, mentions] = await Promise.all([
    maps.titles.size > 0 ? json<TitlesBody>(fetchImpl, `${api}/pages/${pageId}/page-ref-titles`) : null,
    mentionIds.length > 0 ? json<MentionBody>(fetchImpl, `${api}/mention-labels?pages=${mentionIds.join(',')}`) : null,
  ])
  let changed = false
  if (titles?.pageRefTitles) {
    // 모양(TI-1)이 바뀌면 — 남이 펼친 표 ↔ 링크 한 줄로 바꿨다 — 같은 신호 · 같은 읽기로 이 화면도 바뀐다
    const incoming = { titles: titles.pageRefTitles, pages: {}, icons: titles.pageIcons ?? {}, ...(titles.databaseInline === undefined ? {} : { inline: titles.databaseInline }) }
    if (mergeRefLabels(maps, incoming)) changed = true
  }
  if (mentions?.pages) {
    const incoming = { titles: {}, pages: mentions.pages, icons: mentions.pageIcons ?? {}, verified: mentions.pageVerified, databases: mentions.databases }
    if (mergeRefLabels(maps, incoming)) changed = true
  }
  return changed
}
