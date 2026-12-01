/**
 * 행의 출처 표지 — "API 로"(만든 · 마지막 편집이 개인 토큰으로 왔는가 · 60번 트랙 AC-4 · F-14-14 · 정본 §3.2 [보강 AC-0] ⑪ · 0159) ·
 * "AI 로 채움"(AI 자동 채우기가 쓴 칸 · 62번 트랙 AF-1 · F-10-05 · 정본 §3.10 [보강 AF-0] ⑤)
 *
 * 표지는 DB 가 갖고 있다 — `block.created_via_api` · `last_edited_via_api`(기본값 · 트리거가 트랜잭션의 행위자를 읽는다) · 칸의
 * `page_property_value.filled_by = 'ai'`(자동 채우기의 쓰기가 적고 사람이 그 칸을 다시 쓰면 `user` 로 돌아온다). 행을 읽는 질의(표 · 보드 ·
 * 달력 · 행 하나)가 같은 칸을 싣고, 같은 변환으로 행의 선택 칸이 된다 — "만든 사람" · "마지막 편집 사람" 칸이 이름 뒤에 "API 로" 를
 * 붙이고, 자동 채우기 칸이 "AI 로 채움" 표를 단다.
 */

/** 행을 읽는 질의가 함께 싣는 표지 칸(`block b` 별칭). AI 칸은 그 행의 칸을 본다(기본 키 `(page_id, property_id)` 의 앞쪽). */
export const ROW_ORIGIN_COLUMNS =
  "b.created_via_api, b.last_edited_via_api, ARRAY(SELECT v.property_id FROM page_property_value v WHERE v.page_id = b.id AND v.filled_by = 'ai' ORDER BY v.property_id) AS ai_filled"

export type RowOrigin = { readonly createdViaApi?: true; readonly lastEditedViaApi?: true; readonly aiFilled?: readonly string[] }

/** 표지 칸 → 행의 선택 칸. 참인 것 · 빈 목록이 아닌 것만 싣는다(행마다 거짓 둘 · 빈 배열을 보내지 않는다). */
export function rowOriginOf(row: {
  readonly created_via_api?: boolean
  readonly last_edited_via_api?: boolean
  readonly ai_filled?: readonly string[] | null
}): RowOrigin {
  return {
    ...(row.created_via_api === true ? { createdViaApi: true } : {}),
    ...(row.last_edited_via_api === true ? { lastEditedViaApi: true } : {}),
    ...(Array.isArray(row.ai_filled) && row.ai_filled.length > 0 ? { aiFilled: row.ai_filled } : {}),
  }
}
