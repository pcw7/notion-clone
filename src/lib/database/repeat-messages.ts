/**
 * 반복 정하기 화면의 안내 · 거부 문구 (65번 트랙 RP-2 · F-08-04 · 순수)
 *
 * 정본: 00-canonical-data-model.md §3.5 [보강 RP-0] ① ⑨ ⑩
 *
 * 정하는 화면(지연 로드)만 쓴다 — 상한의 값을 `repeat-rule.ts` 에서 읽으므로 목록의 🔁 줄(`repeat-summary.ts` — 첫 JS 에 실린다)과 떼어
 * 둔다. 목록 쪽이 규칙 모듈(벽시계 · 시간대)까지 끌어오지 않게.
 */

import { REPEAT_INTERVAL_MAX, REPEAT_START_MAX, REPEAT_START_MIN, REPEAT_WORKSPACE_MAX, type RepeatFrequency } from './repeat-rule.ts'
import { REPEAT_INTERVAL_UNIT } from './repeat-summary.ts'

/** 간격 칸의 범위 안내 — "1 ~ 52주". */
export function intervalRangeText(frequency: RepeatFrequency): string {
  return `1 ~ ${REPEAT_INTERVAL_MAX[frequency]}${REPEAT_INTERVAL_UNIT[frequency]}`
}

/** 시작일의 범위 — "2000 ~ 2999년". */
export const START_RANGE_TEXT = `${REPEAT_START_MIN.slice(0, 4)} ~ ${REPEAT_START_MAX.slice(0, 4)}년`

/**
 * 반복 API 의 거부를 사람의 말로(정본 ⑨ — 틀린 규칙 400 · 못 보면 404 · 못 하면 403 · 잠김 · 상한 409). 표 화면의 공용 문구(`messageOf`)는
 * `too_many` 를 "템플릿을 더 만들 수 없습니다" 로 말한다 — 반복의 상한은 다른 말이라 따로 둔다.
 */
export function repeatErrorMessage(status: number, error: string | undefined): string {
  switch (error) {
    case 'invalid_value':
      return `반복 규칙을 확인하세요 — 간격은 ${REPEAT_INTERVAL_MAX.daily}일 · ${REPEAT_INTERVAL_MAX.weekly}주 · ${REPEAT_INTERVAL_MAX.monthly}개월 · ${REPEAT_INTERVAL_MAX.yearly}년까지, 시작일은 ${START_RANGE_TEXT}입니다.`
    case 'forbidden':
      return '반복을 정할 권한이 없습니다 — 이 표의 구조를 고치고 행을 만들 수 있어야 합니다.'
    case 'not_found':
      return '템플릿을 찾을 수 없습니다. 그사이 지워졌을 수 있습니다.'
    case 'locked':
      return '표가 잠겨 있어 반복을 바꿀 수 없습니다. 잠금을 풀어야 합니다.'
    case 'too_many':
      return `이 워크스페이스의 반복이 ${REPEAT_WORKSPACE_MAX}개로 가득 찼습니다. 다른 반복을 끈 뒤 다시 하세요.`
  }
  if (status === 401) return '로그인이 풀렸습니다. 다시 로그인하세요.'
  return status >= 500 ? '서버에서 처리하지 못했습니다. 반복이 저장되지 않았습니다.' : '반복을 저장하지 못했습니다.'
}
