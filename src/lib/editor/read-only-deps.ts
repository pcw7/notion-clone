/**
 * 읽기 전용 미리보기의 편집기 의존성 — 버전 기록 화면이 옛 본문을 그린다 (잔여 묶음 8d-2 · F-11-01 · 순수)
 *
 * 미리보기는 협업 없는 문서 상태(`createDocumentState`)를 `editable: false` 로 연 편집기다 — 본문과 같은 노드 뷰가 그리므로 코드 블록 ·
 * 목차 · 이미지 · 하위 페이지 · 멘션이 지금 본문과 같은 모습이다(따로 그리는 길을 두면 두 벌이 어긋난다). 그 노드 뷰들이 묻는 것을
 * 여기서 채운다:
 *
 *   · 이름 · 아이콘 — 미리보기 API 가 준 맵(**지금의 권한으로 거른 것** — `history/version.ts`). 맵에 없으면 모르는 것(`undefined`)
 *   · 바꾸는 일 · 옮겨 가는 일은 아무것도 하지 않는다 — 접기 · 하위 페이지 열기 · 목차로 가기 · 경로 · 코드 메뉴 · 올리기. 미리보기는
 *     그 시점의 본문을 보여 줄 뿐이다(눌러서 다른 화면으로 가면 기록 창이 남는다). 접힌 토글은 모두 펼쳐 보인다 — 접힘은 보는 사람의
 *     화면 상태라 버전에 없다
 *   · 경로 블록은 비운다 — 경로는 지금 페이지의 것이라 그 시점의 것이 아니다
 */

import type { PageIcon } from '../block/page-icon.ts'
import type { EditorDeps } from './create-editor.ts'
import type { EmojiLabel } from './mention-label.ts'

export type PreviewLabels = {
  readonly users: Readonly<Record<string, string | null>>
  /** 그룹 id → 이름(GM-1) — 없으면 비어 있는 것으로 읽는다. */
  readonly groups?: Readonly<Record<string, string | null>>
  readonly pages: Readonly<Record<string, string | null>>
  readonly pageIcons: Readonly<Record<string, PageIcon>>
  /** 페이지 멘션 중 데이터베이스인 것(DM-2) — 칩이 표 글리프를 단다. 없으면 모두 페이지. */
  readonly databases?: Readonly<Record<string, true>>
  /** 커스텀 이모지의 이름(7c-3a) — 본문의 이름 맵과 같은 모양. 없으면 모르는 것. */
  readonly emoji?: Readonly<Record<string, EmojiLabel | null>>
}

function lookup(map: Readonly<Record<string, string | null>>, id: string): string | null | undefined {
  return Object.hasOwn(map, id) ? map[id] : undefined
}

export function readOnlyEditorDeps(workspaceId: string, labels: PreviewLabels): EditorDeps {
  const nothing = (): void => undefined
  return {
    workspaceId,
    isCollapsed: () => false,
    toggleCollapsed: nothing,
    openPage: nothing,
    revealBlock: nothing,
    navigate: nothing,
    openCodeLanguageMenu: nothing,
    openCodeCaption: nothing,
    openEquation: nothing,
    openCalloutIcon: nothing,
    openInlineEquation: nothing,
    openButtonBlock: nothing,
    openImageAlt: nothing,
    openImageCaption: nothing,
    // 파일 블록(F-1b) — 캡션 입력칸도 없다
    openFileCaption: nothing,
    openVideoCaption: nothing,
    openAudioCaption: nothing,
    openPdfCaption: nothing,
    openBookmarkCaption: nothing,
    openEmbedCaption: nothing,
    pressButtonBlock: async () => ({ text: '미리보기에서는 누를 수 없습니다.', tone: 'warn' }),
    uploadImage: async () => ({ ok: false, message: '미리보기에서는 올릴 수 없습니다.' }),
    uploadFile: async () => ({ ok: false, message: '미리보기에서는 올릴 수 없습니다.' }),
    uploadVideo: async () => ({ ok: false, message: '미리보기에서는 올릴 수 없습니다.' }),
    uploadAudio: async () => ({ ok: false, message: '미리보기에서는 올릴 수 없습니다.' }),
    uploadPdf: async () => ({ ok: false, message: '미리보기에서는 올릴 수 없습니다.' }),
    breadcrumbTrail: () => null,
    pageRefTitle: (id) => lookup(labels.pages, id),
    mentionLabel: (kind, id) => lookup(kind === 'user' ? labels.users : kind === 'group' ? (labels.groups ?? {}) : labels.pages, id),
    mentionIsDatabase: (id) => labels.databases !== undefined && Object.hasOwn(labels.databases, id),
    // 날짜 칩의 고르개(RM-1)는 미리보기에서 열리지 않는다
    dateEditable: () => false,
    emojiLabel: (id) => (labels.emoji !== undefined && Object.hasOwn(labels.emoji, id) ? labels.emoji[id] : undefined),
    pageIcon: (id) => (Object.hasOwn(labels.pageIcons, id) ? labels.pageIcons[id] : null),
  }
}
