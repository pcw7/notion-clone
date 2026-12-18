/**
 * DB 자동화 API (자동화 5b-3a · F-08-09) — `table-api.ts` 에서 떼었다(BD-5).
 *
 * 자동화 패널 · 편집기(둘 다 지연 로드)만 쓴다. 표 · 템플릿 화면의 첫 JS 에는 싣지 않는다 — 표가 `import * as api from './table-api'` 로 이 여섯
 * 함수까지 끌고 왔다. 타입(`DbAutomationJson` …)은 `table-api.ts` 에 그대로 있다(타입은 번들에 들지 않는다).
 */

import {
  call,
  base,
  JSON_HEADERS,
  messageOf,
  type ApiResult,
  type DbAutomationBody,
  type DbAutomationJson,
  type DbAutomationRunsJson,
} from './table-api'

const automationsUrl = (workspaceId: string, dataSourceId: string) => `${base(workspaceId)}/data-sources/${dataSourceId}/automations`

export function listDbAutomations(workspaceId: string, dataSourceId: string): Promise<ApiResult<readonly DbAutomationJson[]>> {
  return call(automationsUrl(workspaceId, dataSourceId), { method: 'GET' }, (body) => (body.automations ?? []) as DbAutomationJson[])
}

/** 켜고 끈다 — 켜면 꺼진 까닭이 지워진다. */
export function setDbAutomationEnabled(
  workspaceId: string,
  dataSourceId: string,
  automationId: string,
  enabled: boolean,
): Promise<ApiResult<DbAutomationJson>> {
  return call(
    `${automationsUrl(workspaceId, dataSourceId)}/${automationId}`,
    { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ enabled }) },
    (body) => body.automation as DbAutomationJson,
  )
}

/**
 * 만든다(`automationId` 가 null) 또는 고친다. 틀리면 몇 번째 트리거 · 액션의 무엇인지 말한다 — 액션은 버튼과 같은 말이다(정본 화면 ② ⓔ).
 */
export async function saveDbAutomation(
  workspaceId: string,
  dataSourceId: string,
  automationId: string | null,
  body: DbAutomationBody,
): Promise<ApiResult<DbAutomationJson>> {
  try {
    const res = await fetch(automationId === null ? automationsUrl(workspaceId, dataSourceId) : `${automationsUrl(workspaceId, dataSourceId)}/${automationId}`, {
      method: automationId === null ? 'POST' : 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => null)) as
      | ({ error?: string; issues?: { message?: string }[]; formulaError?: { message?: string; start?: number } } & { automation?: DbAutomationJson; problem?: string; index?: number })
      | null
    if (res.ok && json?.automation !== undefined) return { ok: true, value: json.automation }
    if (json?.error === 'invalid_action') {
      const { buttonActionProblemMessage } = await import('./button-messages')
      return { ok: false, message: buttonActionProblemMessage(json.problem, json.index) }
    }
    // 자동화 문구는 실패했을 때만 받는다(BD-2) — 표 화면 · 템플릿의 첫 JS 에서 뺀다(자동화 패널은 이미 받아 두었다)
    const { automationProblemMessage } = await import('./automation-messages')
    return { ok: false, message: automationProblemMessage(json?.error, json?.problem, json?.index) ?? messageOf(res.status, json) }
  } catch {
    return { ok: false, message: '연결에 실패했습니다. 자동화가 저장되지 않았습니다.' }
  }
}

/** 웹훅 액션의 서명 키를 만든다(WH-1) — 있으면 다시 만든다. 키는 이 응답에서 한 번만 온다. */
export function createDbAutomationWebhookKey(
  workspaceId: string,
  dataSourceId: string,
  automationId: string,
  ref: string,
): Promise<ApiResult<{ readonly key: string; readonly signedAt: string }>> {
  return call(
    `${automationsUrl(workspaceId, dataSourceId)}/${automationId}/webhook-key`,
    { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ ref }) },
    (body) => ({ key: String(body.key ?? ''), signedAt: String(body.signedAt ?? '') }),
  )
}

export function deleteDbAutomation(workspaceId: string, dataSourceId: string, automationId: string): Promise<ApiResult<null>> {
  return call(`${automationsUrl(workspaceId, dataSourceId)}/${automationId}`, { method: 'DELETE' }, () => null)
}

export function listDbAutomationRuns(workspaceId: string, dataSourceId: string, automationId: string): Promise<ApiResult<DbAutomationRunsJson>> {
  return call(`${automationsUrl(workspaceId, dataSourceId)}/${automationId}/runs`, { method: 'GET' }, (body) => ({
    runs: (body.runs ?? []) as DbAutomationRunsJson['runs'],
    titles: (body.titles ?? {}) as DbAutomationRunsJson['titles'],
    deliveries: (body.deliveries ?? {}) as DbAutomationRunsJson['deliveries'],
  }))
}
