/**
 * 페이지를 브라우저 인쇄로 PDF 에 — 인쇄 문서 준비 · 응답 머리 (EX-3 · PP-1 · F-09-14)
 *
 * 정본: 00-canonical-data-model.md [보강 EX-3] · [보강 PP-1]
 *
 * 서버는 PDF 를 만들지 않는다. EX-2 의 HTML 렌더러로 **문서 하나**(기본은 한 장 · 고르면 하위 페이지까지)를 주고, 화면이 그것을 숨은 iframe 에 실어 부모가 `print()` 를 부른다 —
 * 사용자의 글꼴과 인쇄 대화상자의 "PDF로 저장"이 PDF 를 만든다. 내려받기와 **같은 문**(`exportMayPrepare` → 속도 제한 → `prepareExport`)을 지난다.
 *
 * 문서 안에는 스크립트가 없다. 응답의 CSP 가 `default-src 'none'` 이라 렌더러에 이스케이프 실수가 있어도 스크립트가 돌지 않는다(이중 방어).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { prepareExport, type ExportRejection } from './download.ts'

/** 문서가 부를 수 있는 것 — 같은 출처 · https 이미지 · data 이미지 · 인라인 스타일뿐. 스크립트 · 글꼴 · 연결 · 폼 · 개체 없음. 우리 화면만 감쌀 수 있다. */
export const PRINT_CSP = "default-src 'none'; img-src 'self' https: data:; style-src 'unsafe-inline'; frame-ancestors 'self'"

export function printResponseHeaders(): Record<string, string> {
  return {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': PRINT_CSP,
    'x-content-type-options': 'nosniff',
    // 요청한 사람의 권한으로 지금 읽어 만든 문서다 — 캐시하지 않는다.
    'cache-control': 'no-store',
    'content-disposition': 'inline',
  }
}

export type PrintResult =
  | { readonly ok: true; readonly html: string }
  /** `not_printable` — 페이지가 아니다(데이터베이스 · 행이 아닌 것) → 400. 나머지는 내려받기와 같은 거부. */
  | { readonly ok: false; readonly reason: ExportRejection | 'not_printable' }

/**
 * 페이지의 인쇄 문서. 기본은 그 페이지 한 장(하위 페이지 자리는 제목 글만 · EX-2 의 `subpages=0`) · `subpages` 면 하위 페이지까지(PP-1). 링크는 앱 주소.
 * 루트가 데이터베이스면 `not_printable`.
 */
export async function preparePrint(ctx: SessionContext, rootId: string, subpages = false): Promise<PrintResult> {
  const prepared = await prepareExport(ctx, { kind: 'page', rootId }, { format: 'html', subpages, print: true })
  if (!prepared.ok) return { ok: false, reason: prepared.reason }
  const counts = prepared.value.plan.report.counts
  // 페이지만 담긴다(하위 페이지 없이는 1장). 데이터베이스 루트는 표 · 행이 나온다
  if (counts.databases !== 0 || counts.rows !== 0 || (!subpages && counts.pages !== 1)) return { ok: false, reason: 'not_printable' }
  const entry = prepared.value.plan.entries[0]
  if (entry === undefined || entry.kind !== 'text') return { ok: false, reason: 'not_printable' }
  return { ok: true, html: entry.text }
}
