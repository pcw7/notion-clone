/**
 * 파일 칸(PT-4)의 칩 — 순수 도우미
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 PT-1] ⑧ · ⑨
 *
 * 올린 파일의 칸 원소는 `{id, name}` 만 들고 있다(MIME 은 `file` 행의 것이다 · 바깥 링크 `{name, url}` 는 미리보기를 그리지 않는다). 작은 미리보기를 그릴지는 이름의 확장자로 정한다 — 받는 그림 4종과 같은 목록이고,
 * 확장자만 그림인 다른 파일은 칩의 `<img>` 가 불러오지 못해(서버는 그림이 아니면 내려받기로 준다) 글만 남는다.
 */

import { isBookmarkUrl } from '../block/bookmark-block.ts'

// 제어 글자(C0 · DEL · C1) — 주소에는 두지 않고, 주소에서 만든 이름에서는 지운다
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g

/** 미리보기를 시도할 확장자(받는 그림 4종 — `limits.ts` `ALLOWED_IMAGE_MIME`). */
const IMAGE_EXTENSION = /\.(?:png|jpe?g|gif|webp)$/i

export function isImageName(name: string): boolean {
  return IMAGE_EXTENSION.test(name)
}

/** 파일 내용의 주소 — 파일 블록과 같은 길(`/content` · 세션이 판정한다 · 서명 URL 을 저장하지 않는다). */
export function fileContentHref(workspaceId: string, fileId: string): string {
  return `/api/workspaces/${workspaceId}/files/${fileId}/content`
}

/**
 * 칸에 둘 수 있는 바깥 링크인가(EF-1 · 정본 [보강 PT-1] ⑨) — 북마크와 같은 판정(`isBookmarkUrl`)이다. `//` 와 제어 글자를 더 보는 것은 칸 가드
 * (0226 — `^https?://`)와 jsonb(NUL 을 받지 않는다)에 걸릴 것을 여기서 먼저 거절하려는 것이다.
 */
export function isFileLinkUrl(value: unknown): value is string {
  return isBookmarkUrl(value) && /^https?:\/\//i.test(value) && !CONTROL.test(value)
}

/** 주소에서 만드는 링크의 이름 — 경로의 마지막 조각(퍼센트를 풀 수 없으면 그대로), 없으면 호스트. 255자(글자를 반으로 자르지 않는다). */
export function linkFileName(url: string, max = 255): string {
  let name = url
  try {
    const parsed = new URL(url)
    const last = parsed.pathname.split('/').filter((part) => part !== '').at(-1) ?? ''
    let decoded = last
    try {
      decoded = decodeURIComponent(last)
    } catch {
      // 풀 수 없는 조각은 그대로 둔다
    }
    name = decoded.replace(CONTROLS, '').trim() || parsed.host
  } catch {
    // 주소가 아니면 글 그대로(부르는 쪽이 먼저 거른다)
  }
  let out = ''
  for (const ch of name) {
    if (out.length + ch.length > max) break
    out += ch
  }
  return out === '' ? '링크' : out
}

/** 올린 파일의 보일 이름 — 비었으면 "파일", 255자를 넘으면 자른다(칸 가드 0139 의 상한). */
export function fileDisplayName(originalName: string | null | undefined, max = 255): string {
  const name = (originalName ?? '').trim()
  return name === '' ? '파일' : name.slice(0, max)
}
