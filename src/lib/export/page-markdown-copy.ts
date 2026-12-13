/**
 * 앱의 "Markdown 으로 복사" — 페이지 한 장의 글 (MD-5 · F-09-22)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강 MD-5] · 직렬화는 공개 API · MCP `fetch` 와 **같은 함수**(`readPageMarkdown`) — 두 벌 만들지 않는다.
 *
 * 공개 API 와 다른 것은 둘뿐이다: ① 첫 줄에 `# 제목` 을 단다(붙여 넣는 글이 한 문서로 선다) ② 앱 세션으로 묻는다.
 * 같은 것: 멘션 거르기(`(inaccessible page)`) · 자리 표시 주석 · 상한에서 잘림 · 링크 주소(`apiLinks`) · 내보내기 정책의 문.
 */

import type { ApiLinks } from '../api/rich-text.ts'
import type { SessionContext } from '../auth/session-context.ts'
import { exportPolicyAllows } from './download.ts'
import { readPageMarkdown } from './page-markdown.ts'

export type CopyMarkdownResult =
  | { readonly ok: true; readonly markdown: string; readonly truncated: boolean }
  /** `not_found` — 없음 · 볼 수 없음 · 휴지통(가르지 않는다) · `policy_disabled` — 내보내기 정책이 멤버의 반출을 막았다. */
  | { readonly ok: false; readonly reason: 'not_found' | 'policy_disabled' }

export async function copyPageMarkdown(
  ctx: SessionContext,
  pageId: string,
  links: ApiLinks,
  options: { readonly maxBlocks?: number } = {},
): Promise<CopyMarkdownResult> {
  if (!(await exportPolicyAllows(ctx))) return { ok: false, reason: 'policy_disabled' }
  const read = await readPageMarkdown(ctx, pageId, links, {
    ...(options.maxBlocks === undefined ? {} : { maxBlocks: options.maxBlocks }),
    heading: true,
    truncate: true,
    // 행이면 속성 줄이 제목 다음에(RX-1) — 내보내기와 같은 열 · 같은 글
    propertyLines: true,
  })
  // `truncate` 라 `too_large` 는 오지 않는다 — 그래도 읽지 못했으면 없는 것으로 답한다
  if (!read.ok) return { ok: false, reason: 'not_found' }
  return { ok: true, markdown: read.markdown, truncated: read.truncated }
}
