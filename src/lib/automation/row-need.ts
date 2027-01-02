/**
 * 액션이 "일하는 행"을 필요로 하는가 (AE-1 · F-08-09 · 순수 — 서버의 저장 검사와 편집기가 같이 쓴다)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 AE-1]
 *
 * 시각 트리거("정한 시각마다")의 실행에는 트리거된 행이 없다. 막는 것은 버튼 블록(일하는 행이 없다 — 빈 표로 검사한다 · 정본 ⑰)이 거절하는
 * 것과 같다: 값 바꾸기 · 행의 속성이나 수식을 읽는 값 슬롯 · 행의 속성을 보내는 웹훅 · 행의 사람 칸이나 속성 글자를 쓰는 알림.
 * 버튼 블록의 검사와 어긋나지 않는 것은 `schedule.db.test.ts` 가 같은 액션을 두 검사에 대어 지킨다.
 */

import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'

/** 메시지의 값 슬롯 — `{{row:속성id}}`. 실행할 때 그 행의 그 칸을 글자로 푼다. 화면 묶음에 드는 파일이라 여기 둔다(`actions.ts` 는 서버 것을 딸고 온다). */
export const NOTIFY_SLOT = /\{\{row:([^{}\s]{1,64})\}\}/g

/** 메시지가 쓰는 `{{row:속성id}}` 슬롯의 속성 id 들. */
export function notifySlotIds(message: readonly RichTextRun[]): string[] {
  return [...new Set([...toPlainText(message).matchAll(NOTIFY_SLOT)].map((m) => m[1]))]
}

type Cell = { readonly from?: { readonly kind?: string } }
type Config = {
  readonly cells?: readonly Cell[]
  readonly properties?: readonly unknown[]
  readonly to?: { readonly people_property_ids?: readonly unknown[] }
  readonly message?: unknown
  readonly filter?: unknown
}

/** 조건에 "이 페이지"(`{ "$context": "current_page" }`)가 어디든 있는가 — 중첩 묶음 안도(EP-1). */
function usesCurrentPage(node: unknown): boolean {
  if (typeof node !== 'object' || node === null) return false
  const { children, value } = node as { readonly children?: unknown; readonly value?: unknown }
  if (Array.isArray(children)) return children.some(usesCurrentPage)
  return typeof value === 'object' && value !== null && (value as { readonly $context?: unknown }).$context === 'current_page'
}

export function actionNeedsRow(action: { readonly type: string; readonly config: unknown }): boolean {
  const config = (action.config ?? {}) as Config
  switch (action.type) {
    case 'edit_property':
      return true
    case 'add_page_to':
      return (config.cells ?? []).some((c) => c.from?.kind === 'row_property' || c.from?.kind === 'formula')
    case 'edit_pages_in':
      // 고치는 행이 아니라 일하는 행을 읽는 값 슬롯 · "이 페이지" 조건(EP-1)
      return (config.cells ?? []).some((c) => c.from?.kind === 'row_property' || c.from?.kind === 'formula') || usesCurrentPage(config.filter)
    case 'send_webhook':
      return (config.properties ?? []).length > 0
    case 'send_notification':
      return (
        (config.to?.people_property_ids ?? []).length > 0 ||
        (Array.isArray(config.message) && notifySlotIds(config.message as readonly RichTextRun[]).length > 0)
      )
    default:
      return false
  }
}
