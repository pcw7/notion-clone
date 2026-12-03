/**
 * 내보낼 수 있는 뷰의 종류 — F-04-26 (VE-1 · 정본 §3.6 [보강 VE-0])
 *
 * 화면(뷰 탭 메뉴)과 서버가 같은 판정을 쓴다. **아무것도 import 하지 않는다** — 클라이언트 묶음에 들어가는 모듈이라,
 * `names.ts` → `zip.ts` → `node:zlib` 처럼 서버 쪽 코드를 끌고 들어가면 표 페이지에 zlib 폴리필(~55KB)이 실린다(실제로 그랬다).
 */

/** 이 종류의 뷰는 내보내지 않는다 — 폼은 노션도 못 내보내고(`Try exporting your questions and responses from Table view instead`), 차트 · 대시보드는 행을 그리지 않는다. */
export const NOT_EXPORTABLE_VIEW_TYPES: ReadonlySet<string> = new Set(['form', 'chart', 'dashboard'])

export function isExportableViewType(type: string): boolean {
  return !NOT_EXPORTABLE_VIEW_TYPES.has(type)
}
