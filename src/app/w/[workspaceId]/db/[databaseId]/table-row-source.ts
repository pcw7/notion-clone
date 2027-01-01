/**
 * 표가 행을 읽고 만드는 길을 바꿔 끼우는 자리 (LT-4 · F-16-08 · 정본 [보강 LT-4])
 *
 * `DatabaseTable` 은 뷰 id 로 `/views/{viewId}/…` 를 부른다. 관련 데이터베이스 탭의 뷰는 그 길로 읽히지 않으므로(VW2) 탭이 이것을 넣는다.
 * 없으면 표는 전과 같다.
 */

import type { ReactNode } from 'react'

import type { ApiResult, CreatedRow, RowPage } from './table-api'

export type TableRowSource = {
  /** 한 쪽의 행 — `cursor` 가 null 이면 첫 쪽. 첫 쪽에는 뷰의 컬럼 전부(`columns`)를 싣는다(남이 열을 바꿨는지 견준다). */
  readonly load: (cursor: string | null) => Promise<ApiResult<RowPage>>
  /** "+ 새로 만들기" — 만든 행. */
  readonly create: () => Promise<ApiResult<CreatedRow>>
  /** 행이 하나도 없을 때의 글. */
  readonly empty: ReactNode
}
