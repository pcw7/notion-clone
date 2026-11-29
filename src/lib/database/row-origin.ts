/**
 * 행의 "API 로" 표지 — 만든 · 마지막 편집이 개인 토큰으로 왔는가 (60번 트랙 AC-4 · F-14-14 · 정본 §3.2 [보강 AC-0] ⑪ · 0159)
 *
 * 표지는 DB 가 채운다(`block.created_via_api` · `last_edited_via_api` — 기본값 · 트리거가 트랜잭션의 행위자를 읽는다). 행을 읽는 질의
 * (표 · 보드 · 달력 · 행 하나)가 같은 칸을 싣고, 같은 변환으로 행의 선택 칸이 된다 — "만든 사람" · "마지막 편집 사람" 칸이 이름 뒤에
 * "API 로" 를 붙인다.
 */

/** 행을 읽는 질의가 함께 싣는 표지 칸(`block b` 별칭). */
export const ROW_VIA_API_COLUMNS = 'b.created_via_api, b.last_edited_via_api'

export type RowViaApi = { readonly createdViaApi?: true; readonly lastEditedViaApi?: true }

/** 표지 칸 → 행의 선택 칸. 참인 것만 싣는다(행마다 거짓 둘을 보내지 않는다). */
export function viaApiFlagsOf(row: { readonly created_via_api?: boolean; readonly last_edited_via_api?: boolean }): RowViaApi {
  return { ...(row.created_via_api === true ? { createdViaApi: true } : {}), ...(row.last_edited_via_api === true ? { lastEditedViaApi: true } : {}) }
}
