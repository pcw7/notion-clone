/**
 * 탭 아이콘의 모양 — 브라우저 탭의 `<link rel="icon">` 이 될 값 (플랫폼 잔여 IC-1 · F-02-05 · F-12-13 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 IC-1] 탭 아이콘
 *
 * 페이지 · 데이터베이스 · teamspace 의 아이콘이 그 화면의 탭 아이콘이다(`DocumentIcon` 이 쓴다). 이 파일은 "무엇을 쓰는가" 만 정한다.
 *   · 이모지 — SVG 한 장을 data URL 로(`<text>` 한 줄 · 글자는 브라우저의 이모지 글꼴이 그린다). 파일을 따로 두지 않는다
 *   · 올린 이미지 · 커스텀 이모지 — 사이드바의 아이콘과 같은 주소(`pageIconSrc` · 세션으로 인증되는 우리 경로)
 *   · 외부 이미지 — 그 주소. **보는 사람의 브라우저가 부른다** — 어느 페이지에서 불렀는지(우리 주소)를 남의 서버에 알리지 않는다
 *     (`referrerPolicy: 'no-referrer'` — 사이드바의 `PageIconImage` 와 같은 규칙 · §3.2-70)
 */

import { pageIconSrc, type PageIcon } from '../block/page-icon.ts'

export type TabIconLink = {
  readonly href: string
  /** 있으면 `type` 속성 — 이모지 SVG. 이미지 아이콘은 종류를 모른다(브라우저가 내용으로 안다). */
  readonly type?: string
  readonly sizes?: string
  readonly referrerPolicy?: string
}

/** XML 글자 데이터에서 뜻을 갖는 세 글자 — 이모지 한 글자에는 오지 않지만 값이 어디서 오든 SVG 가 깨지지 않게. */
function escapeXmlText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** 이모지 한 글자를 그린 SVG 의 data URL. 피부색 · ZWJ 가 이은 글자도 한 덩어리 그대로 싣는다. */
export function emojiTabIconHref(emoji: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><text y=".9em" font-size="90">${escapeXmlText(emoji)}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/**
 * 아이콘 → 탭 아이콘. 없으면(또는 주소를 만들 수 없으면) null — 앱의 기본 아이콘이 선다.
 * `workspaceId` 는 올린 이미지 · 커스텀 이모지의 주소에 필요하다(경로에서 읽은 값).
 */
export function tabIconLink(icon: PageIcon | null, workspaceId: string | null | undefined): TabIconLink | null {
  if (icon === null) return null
  if (icon.type === 'emoji') return { href: emojiTabIconHref(icon.emoji), type: 'image/svg+xml', sizes: 'any' }
  const src = pageIconSrc(icon, workspaceId)
  if (src === null) return null
  return icon.type === 'external' ? { href: src, referrerPolicy: 'no-referrer' } : { href: src }
}
