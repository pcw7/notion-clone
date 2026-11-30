/**
 * 워크스페이스 분석 — 멤버 탭의 CSV (61번 트랙 조회 분석 VA-3 · F-17-02 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강 VA-0] [VA-3] ⑤ · 노션 도움말 workspace-analytics *"Export to CSV"*
 *
 * 줄은 읽기가 준 차례 그대로(화면의 처음 정렬과 같다 — 페이지 조회가 많은 차례) · 수는 화면과 같은 수. 모든 칸에 수식 막기
 * (`textTableToCsv` — 이름 · 메일은 남이 쓴 글자다 · `=` `+` `-` `@` 로 시작하면 `'` 를 붙인다). 마지막 활동은 ISO 시각(UTC — 표 계산기가 읽는다).
 */

import { textTableToCsv } from '../export/csv.ts'
import { roleLabel } from '../settings/registry.ts'
import type { MemberActivity } from './workspace-analytics.ts'

export const MEMBERS_CSV_HEADER = ['이름', '이메일', '역할', '페이지 조회', '페이지 편집', '마지막 활동', '조회 기록'] as const

export function membersCsv(members: readonly MemberActivity[]): string {
  return textTableToCsv(
    MEMBERS_CSV_HEADER,
    members.map((m) => [
      m.name,
      m.email ?? '',
      roleLabel(m.role),
      String(m.views),
      String(m.edits),
      m.lastActiveAt ?? '',
      m.viewHistoryOff ? '끔' : '',
    ]),
  )
}

/** 내려받는 파일 이름 — 기간을 붙인다(`members-analytics-90d.csv`). */
export function membersCsvFilename(days: number): string {
  return `members-analytics-${days}d.csv`
}
