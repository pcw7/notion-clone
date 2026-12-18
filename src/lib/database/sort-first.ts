/**
 * 머리 메뉴의 "오름차순/내림차순" — 그 속성을 **첫 번째** 정렬 키로 둔다.
 *
 * 누른 사람이 기대하는 것은 "이 열 기준으로 정렬된 표"다. 뒤에 붙이면 앞 키가 이미
 * 순서를 정해 버려 눌러도 아무 변화가 없어 보인다. 나머지 키는 뒤로 밀리고, 상한을
 * 넘는 것은 떨어진다.
 *
 * BD-5: `filter-draft.ts`(필터 패널의 초안 · 서식 · 연산자 — 패널이 열릴 때만 쓴다)에서 떼었다 — 표가 이 함수 하나 때문에 그 모듈 전체를
 * 처음 화면에 끌고 왔다. `filter-draft.ts` 가 다시 내보내므로 기존 import · 시험은 그대로다.
 */

import { MAX_SORT_KEYS, type SortKey } from './filter.ts'

export function sortFirst(
  sorts: readonly SortKey[],
  propertyId: string,
  direction: SortKey['direction'],
): SortKey[] {
  const rest = sorts.filter((s) => s.property_id !== propertyId)
  return [{ property_id: propertyId, direction }, ...rest].slice(0, MAX_SORT_KEYS)
}
