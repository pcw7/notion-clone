/**
 * 복제를 청하는 함수를 누를 때 받는다 (BD-8) — 요청 · 문구(`duplicate-page.ts`)는 "복제"를 누른 뒤에만 쓰이는데, 사이드바가 부르고 있어
 * 모든 화면의 첫 JS 에 실렸다. 원본처럼 던지지 않는다 — 조각을 받지 못하면(끊김) 요청이 실패했을 때와 같은 말로 답한다.
 */

import type { DuplicateOutcome } from './duplicate-page'

const load = () => import('./duplicate-page')
const unreachable = (): DuplicateOutcome => ({ ok: false, message: '연결에 실패했습니다.' })

export const requestDuplicate = (workspaceId: string, pageId: string): Promise<DuplicateOutcome> =>
  load().then((m) => m.requestDuplicate(workspaceId, pageId), unreachable)

export const requestRowDuplicate = (workspaceId: string, rowId: string): Promise<DuplicateOutcome> =>
  load().then((m) => m.requestRowDuplicate(workspaceId, rowId), unreachable)

export const requestDatabaseDuplicate = (workspaceId: string, databaseId: string, content: boolean): Promise<DuplicateOutcome> =>
  load().then((m) => m.requestDatabaseDuplicate(workspaceId, databaseId, content), unreachable)
