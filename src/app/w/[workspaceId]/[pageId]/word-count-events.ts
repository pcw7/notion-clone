/**
 * 페이지 메뉴가 본문 편집기를 찾는 길 (CN-1) — 메뉴와 편집기는 서로 다른 섬이라 창 이벤트로 묻는다. 그 페이지의 편집기가 듣자마자
 * `detail.view` 를 채운다(동기). 첫 JS 에 드는 것은 이 이름뿐이다 — 셈은 지연 로드한 `word-count-watch.ts` 가 한다.
 */

import type { EditorView } from '@tiptap/pm/view'

export const BODY_VIEW_EVENT = 'notion:body-view'

export type BodyViewRequest = { readonly pageId: string; view?: EditorView }
