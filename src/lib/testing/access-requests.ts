// 종류를 박은 접근 요청 — 검사가 부른다(HC-12). 라우트는 `requestAccess` 를 바로 부른다.
import { requestAccess, type AccessRequestResult } from '../permissions/access-request.ts'
import type { SessionContext } from '../auth/session-context.ts'

/** 이 페이지의 접근을 요청한다(`page_access` · 요청 화면). */
export async function requestPageAccess(ctx: SessionContext, pageId: string, message?: unknown): Promise<AccessRequestResult> {
  return requestAccess(ctx, pageId, 'page_access', message)
}

/** 이 페이지의 편집 권한을 요청한다(`edit_access` · 공유 패널 · 7e-2). */
export async function requestEditAccess(ctx: SessionContext, pageId: string, message?: unknown): Promise<AccessRequestResult> {
  return requestAccess(ctx, pageId, 'edit_access', message)
}
