/**
 * 파일 칸의 "링크 넣기" 에 친 글 → 저장할 주소 (EF-1 · 정본 §3.5 [보강 PT-1] ⑨)
 *
 * `file-chip.ts` 와 갈라 둔 까닭: 본문 링크의 다듬기(`normalizeLinkInput`)는 에디터 모듈이라 칩을 그리는 표의 첫 묶음에 싣지 않는다 —
 * 여기는 늦게 받는 편집기만 부른다.
 */

import { normalizeLinkInput } from '../editor/format-toolbar.ts'
import { isFileLinkUrl } from './file-chip.ts'

/** 스킴이 없으면 `https://` 를 붙인다(버튼의 "주소 열기" 와 같다). 받을 수 없는 글이면 null. */
export function fileLinkFromInput(raw: string): string | null {
  const trimmed = raw.trim()
  // 상대 주소(`/w/…` · `#…` · `?…`)는 주소가 아니다 — 스킴을 붙이면 앞부분이 호스트가 된다
  if (trimmed === '' || /^[/\\#?]/.test(trimmed)) return null
  // 이미 http(s) 면 그대로 — 다듬기의 길이 상한(본문 링크 2,000자)이 칸의 상한(2,048자)보다 짧다
  if (/^https?:\/\//i.test(trimmed)) return isFileLinkUrl(trimmed) ? trimmed : null
  const link = normalizeLinkInput(trimmed)
  return link.ok && isFileLinkUrl(link.href) ? link.href : null
}
