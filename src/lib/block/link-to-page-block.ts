/**
 * 페이지 링크 블록 — F-02-13 (LB-1 · 정본 §3.4 [보강 LB-1])
 *
 * 글 · 자식이 없는 원자이고 가리키는 곳 하나(`properties.page_id` — 페이지 또는 데이터베이스의 id)만 든다. **하위 페이지가 아니다** — 소유 · 권한 ·
 * 휴지통 · 이동에 아무 영향이 없다(`isRefType` 에 들지 않는다). 제목 · 아이콘은 저장하지 않고 멘션의 이름 맵에서 그때 푼다.
 *
 * 읽기 · 내보내기 쪽의 규칙은 **페이지 멘션과 같다** — 그래서 내보내기는 이 블록을 멘션 하나짜리 문단으로 바꿔(`linkBlocksAsMentions`) 멘션의 길
 * (권한으로 거르기 · ZIP 의 상대 경로)을 그대로 지난다. 순수 모듈이다(DOM · DB 없음).
 */

import { pageMentionRun } from '../contracts/rich-text.ts'
import type { EditorBlock } from '../editor/document.ts'
import { isUuid } from '../ids.ts'

export const LINK_TO_PAGE_TYPE = 'link_to_page' as const

/** 가리키는 곳의 칸 — 다른 속성처럼 snake_case 다(`synced_from` · `is_toggleable`). */
export const LINK_PAGE_KEY = 'page_id'

/** 가리키는 페이지 · 데이터베이스의 id(소문자) — uuid 가 아니면 null. */
export function linkedPageIdOf(properties: unknown): string | null {
  const id = (properties as { page_id?: unknown } | null | undefined)?.page_id
  return typeof id === 'string' && isUuid(id) ? id.toLowerCase() : null
}

/** 블록이 페이지 링크면 가리키는 id. */
export const linkTargetOfBlock = (block: { readonly type?: string; readonly properties?: unknown }): string | null =>
  block.type === LINK_TO_PAGE_TYPE ? linkedPageIdOf(block.properties) : null

/** 바깥(평문 · HTML 클립보드)에 싣는 링크 주소 — 데이터베이스 id 도 이 길이 표 화면으로 넘겨준다. `origin` 이 비면 앱 안 경로다. */
export const linkPageUrl = (origin: string, workspaceId: string, pageId: string): string => `${origin}/w/${workspaceId}/${pageId}`

/** 저장 검증 — 있는데 uuid 가 아니면 거절한다(없는 것은 정화가 지운 모양이라 받는다). */
export function validateLinkToPageProperties(properties: unknown, path: string): { path: string; message: string }[] {
  const raw = (properties as { page_id?: unknown } | null | undefined)?.page_id
  return raw === undefined || linkedPageIdOf(properties) !== null ? [] : [{ path: `${path}.${LINK_PAGE_KEY}`, message: '페이지 링크의 대상은 uuid 여야 합니다' }]
}

/**
 * 페이지 링크를 **페이지 멘션 하나짜리 문단**으로 — 글로 옮기는 길(Markdown API · 복사 · ZIP · HTML · 인쇄)이 쓴다. 블록 id 는 그대로다(글 고치기의
 * 구간 맵이 id 로 원래 블록을 지킨다). 대상이 없으면 빈 문단이다. 링크가 없으면 받은 배열 그대로다.
 */
export function linkBlocksAsMentions<T extends readonly EditorBlock[]>(blocks: T): EditorBlock[] {
  return blocks.map((block) => {
    const children = block.children === undefined ? undefined : linkBlocksAsMentions(block.children)
    if (block.type !== LINK_TO_PAGE_TYPE) return children === undefined ? block : { ...block, children }
    const id = linkedPageIdOf(block.properties)
    return { ...block, type: 'paragraph', title: id === null ? [] : [pageMentionRun(id)], properties: {}, ...(children === undefined ? {} : { children }) }
  })
}
