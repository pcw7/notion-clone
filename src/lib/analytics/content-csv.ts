/**
 * 워크스페이스 분석 — 콘텐츠 탭의 CSV (61번 트랙 조회 분석 VA-4 · F-17-02 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] ⑬ [VA-4] · 노션 도움말 workspace-analytics *"Export to CSV"*
 *
 * 줄은 읽기가 준 차례 그대로(화면의 지금 정렬 · 필터와 같다 — 같은 함수 `readWorkspaceContent` 가 같은 조건으로 읽는다) · 수는 화면과 같은
 * 수. 모든 칸에 수식 막기(`textTableToCsv` — 멤버 탭 · 감사 로그 CSV 와 같은 함수 · 제목 · 이름은 남이 쓴 글자다). 시각은 ISO(UTC).
 */

import { textTableToCsv } from '../export/csv.ts'
import type { ContentPage } from './workspace-content.ts'

export const CONTENT_CSV_HEADER = ['페이지', '팀스페이스', '조회', '고유 조회자', '마지막 편집', '마지막 편집자', '만든 때', '만든 사람', '페이지 ID'] as const

export function contentCsv(pages: readonly ContentPage[]): string {
  return textTableToCsv(
    CONTENT_CSV_HEADER,
    pages.map((p) => [
      p.title,
      p.teamspace?.name ?? '',
      String(p.views),
      String(p.viewers),
      p.lastEdited.at,
      p.lastEdited.by?.name ?? '',
      p.created.at,
      p.created.by?.name ?? '',
      p.pageId,
    ]),
  )
}

/** 내려받는 파일 이름 — 기간을 붙인다(`content-analytics-90d.csv`). */
export function contentCsvFilename(days: number): string {
  return `content-analytics-${days}d.csv`
}
