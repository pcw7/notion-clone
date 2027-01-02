/**
 * 표를 데이터베이스로 바꾸기 — 브라우저에서 서버 명령을 부른다 (TD-1 · F-01-18)
 *
 * 라우트: `POST /api/workspaces/{ws}/pages/{page}/table-database` — 서버가 같은 본문 편집에서 표 자리에 데이터베이스를 세우고 표를
 * 뺀다. 편집기는 로컬에 아무것도 하지 않는다(바뀐 본문이 동기화로 온다). 부르는 쪽이 **표 편집이 서버에 쌓인 뒤**에 부른다 — 아니면 서버가
 * 읽는 표가 낡다. 동적으로 불러 처음 받는 JS 를 늘리지 않는다(`use-page-refs.ts`).
 */

export type TableToDatabaseOutcome = { readonly ok: true } | { readonly ok: false; readonly message: string }

const MESSAGES: Readonly<Record<string, string>> = {
  not_found: '표를 찾지 못했습니다. 페이지를 새로 고친 뒤 다시 시도해 주세요.',
  forbidden: '이 페이지를 고칠 권한이 없어 표를 바꾸지 못했습니다.',
  locked: '잠긴 페이지입니다 — 잠금을 풀어야 표를 바꿀 수 있습니다.',
  too_deep: '페이지가 너무 깊이 들어 있어 데이터베이스를 만들지 못했습니다.',
}

export async function requestTableToDatabase(workspaceId: string, pageId: string, tableBlockId: string): Promise<TableToDatabaseOutcome> {
  try {
    const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/table-database`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tableBlockId }),
    })
    if (res.ok) return { ok: true }
    const data = (await res.json().catch(() => ({}))) as { error?: unknown; message?: unknown }
    if (typeof data.message === 'string' && data.message !== '') return { ok: false, message: data.message }
    const known = typeof data.error === 'string' ? MESSAGES[data.error] : undefined
    return { ok: false, message: known ?? '표를 데이터베이스로 바꾸지 못했습니다.' }
  } catch {
    return { ok: false, message: '연결에 실패해 표를 바꾸지 못했습니다.' }
  }
}
