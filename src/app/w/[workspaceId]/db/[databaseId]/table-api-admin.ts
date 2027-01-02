/**
 * 구조를 고치는 API — 데이터 소스(8e-2 · F-04-23) · 템플릿 만들기 · 지우기(6c-3) · 버튼 액션(5a-3 · F-03-15). `table-api.ts` 에서 떼었다(BD-5).
 *
 * 이 함수들은 지연 로드하는 패널 · 편집기(데이터 소스 패널 · 템플릿 패널 · 버튼 편집기 · 대시보드 편집기)와 뷰 탭의 "소스 지우기"만 부른다.
 * 표 · 템플릿 화면의 첫 JS 에는 싣지 않는다 — 표가 `import * as api from './table-api'` 로 이 함수들까지 끌고 왔다. 타입(`TemplateJson` ·
 * `ButtonState` · `ButtonActionJson`)은 `table-api.ts` 에 그대로 있다(타입은 번들에 들지 않는다).
 */

import {
  call,
  base,
  JSON_HEADERS,
  messageOf,
  type ApiResult,
  type ButtonActionJson,
  type ButtonState,
  type TemplateJson,
} from './table-api'

/** 지금 되돌릴 수 있는 타입 바꾸기(UC-1) — 타입 고르기를 열 때 · 되돌리기를 누를 때 묻는다. 못 읽었거나 없으면 null. */
export async function conversionUndo(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
): Promise<{ readonly from_type: string; readonly lost: number; readonly expires_at: string } | null> {
  const result = await call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/convert`,
    { method: 'GET' },
    (body) => body.undo as { from_type: string; lost: number; expires_at: string } | null,
  )
  return result.ok ? result.value : null
}

// ── 데이터 소스 (8e-2 · F-04-23) ──────────────────────────────────────

/** 데이터 소스를 더한다 — 함께 태어난 뷰의 id 를 준다(화면이 그 탭으로 옮긴다). 이름은 서버의 기본값이다. */
export function addDataSource(workspaceId: string, databaseId: string): Promise<ApiResult<{ dataSourceId: string; viewId: string }>> {
  return call(
    `${base(workspaceId)}/databases/${databaseId}/data-sources`,
    { method: 'POST', headers: JSON_HEADERS, body: '{}' },
    (body) => ({ dataSourceId: (body.dataSource as { id: string }).id, viewId: body.viewId as string }),
  )
}

/** 데이터 소스를 휴지통으로 — 그 소스의 항목이 함께 간다(8e-3a). 마지막 소스면 `last_source` 다. */
export function trashDataSource(workspaceId: string, dataSourceId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/trash`, { method: 'POST' }, () => null)
}

/** 다른 데이터베이스의 소스를 붙인다(2l-3 · F-04-13) — 함께 태어난 뷰의 id 를 준다(화면이 그 탭으로 옮긴다). */
export function attachLinkedSource(
  workspaceId: string,
  databaseId: string,
  dataSourceId: string,
): Promise<ApiResult<{ viewId: string }>> {
  return call(
    `${base(workspaceId)}/databases/${databaseId}/linked-sources`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ dataSourceId }) },
    (body) => ({ viewId: body.viewId as string }),
  )
}

/** 붙인 소스를 뗀다 — 그 소스를 보는 뷰가 함께 사라진다(원본은 그대로). 이 데이터베이스의 소스면 `owned_source` 다. */
export function detachLinkedSource(workspaceId: string, databaseId: string, dataSourceId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/databases/${databaseId}/linked-sources/${dataSourceId}`, { method: 'DELETE' }, () => null)
}

export function renameDataSource(workspaceId: string, dataSourceId: string, name: string): Promise<ApiResult<null>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ name }) },
    () => null,
  )
}

/** 속성을 값까지 복제한다(HM-1 · F-03-02) — 새 속성의 id · 이름. */
export function duplicateColumn(workspaceId: string, dataSourceId: string, propertyId: string): Promise<ApiResult<{ readonly id: string; readonly name: string }>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/duplicate`, { method: 'POST' }, (body) => ({
    id: (body.property as { id: string }).id,
    name: String(body.name),
  }))
}

// ── 버튼 속성 (자동화 5a-3 · F-03-15) ──

export function readButtonActions(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
): Promise<ApiResult<ButtonState>> {
  return call(`${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/actions`, { method: 'GET' }, buttonStateOf)
}

const buttonStateOf = (body: Record<string, unknown>): ButtonState => ({
  actions: (body.actions ?? []) as ButtonActionJson[],
  enabled: body.enabled !== false,
  disabledReason: typeof body.disabledReason === 'string' ? body.disabledReason : null,
})

/** 버튼을 켜거나 끈다 — 켜면 꺼진 까닭이 지워진다(5c-3b). */
export function setButtonEnabled(workspaceId: string, dataSourceId: string, propertyId: string, enabled: boolean): Promise<ApiResult<ButtonState>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/actions`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ enabled }) },
    buttonStateOf,
  )
}

/** 액션을 통째로 바꾼다. 틀린 액션은 몇 번째 · 무엇이 틀렸는지 말한다. */
export async function saveButtonActions(
  workspaceId: string,
  dataSourceId: string,
  propertyId: string,
  actions: readonly ButtonActionJson[],
): Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }> {
  try {
    const res = await fetch(`${base(workspaceId)}/data-sources/${dataSourceId}/properties/${propertyId}/actions`, {
      method: 'PUT',
      headers: JSON_HEADERS,
      body: JSON.stringify({ actions }),
    })
    if (res.ok) return { ok: true }
    const body = (await res.json().catch(() => null)) as
      | ({ error?: string; issues?: { message?: string }[]; formulaError?: { message?: string; start?: number } } & { problem?: string; index?: number })
      | null
    if (body?.error === 'invalid_action') {
      // 단추 문구는 실패했을 때만 받는다(BD-4)
      const { buttonActionProblemMessage } = await import('./button-messages')
      return { ok: false, message: buttonActionProblemMessage(body.problem, body.index) }
    }
    return { ok: false, message: messageOf(res.status, body) }
  } catch {
    return { ok: false, message: '연결에 실패했습니다. 버튼 설정이 저장되지 않았습니다.' }
  }
}

// ── 템플릿 (6c-3 · F-08-02) ───────────────────────────────────────────

/** 빈 템플릿을 만든다. 채우는 것은 템플릿 편집 화면이다. */
export function createTemplate(
  workspaceId: string,
  dataSourceId: string,
  title: string,
): Promise<ApiResult<TemplateJson>> {
  return call(
    `${base(workspaceId)}/data-sources/${dataSourceId}/templates`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ title }) },
    (body) => body.template as TemplateJson,
  )
}

/** 템플릿을 휴지통으로. 행 라우트로는 버릴 수 없다 — 템플릿의 길은 하나다. */
export function deleteTemplate(workspaceId: string, templateId: string): Promise<ApiResult<null>> {
  return call(`${base(workspaceId)}/templates/${templateId}`, { method: 'DELETE' }, () => null)
}
