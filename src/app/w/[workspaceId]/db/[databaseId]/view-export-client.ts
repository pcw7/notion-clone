/**
 * 뷰 CSV 내려받기(클라이언트) — F-04-26 · VE-1
 *
 * `GET /views/{id}/export` 를 가져와 성공하면 파일로 내려받고, 실패하면 한글 사유를 돌려준다(원문 JSON 을 화면에 띄우지 않는다).
 * 메뉴를 누를 때에만 동적으로 불러온다 — 처음 받는 JS 에 싣지 않는다.
 */

export type ViewExportResult = { readonly ok: true; readonly fileName: string } | { readonly ok: false; readonly message: string }

type ErrorBody = { error?: unknown; hint?: unknown; limit?: unknown }

function messageOf(status: number, body: ErrorBody | null): string {
  switch (body?.error) {
    case 'export_disabled':
      return '워크스페이스 정책이 멤버의 내보내기를 막았습니다 — 소유자만 내보낼 수 있습니다.'
    case 'not_exportable':
      return '이 종류의 뷰는 내보낼 수 없습니다. 표 뷰에서 내보내 주세요.'
    case 'too_large': {
      const limit = typeof body.limit === 'number' ? `${body.limit.toLocaleString('ko-KR')}행` : '상한'
      const hint = typeof body.hint === 'string' ? body.hint : '필터로 행을 줄이거나 워크스페이스 내보내기를 쓰세요'
      return `행이 너무 많아 한 번에 내보낼 수 없습니다(${limit}까지). ${hint}.`
    }
    case 'forbidden':
      return '이 뷰를 볼 권한이 없습니다.'
    case 'not_found':
      return '뷰를 찾을 수 없습니다. 지워졌거나 볼 수 없는 뷰입니다.'
  }
  return status >= 500 ? '서버 오류로 내보내지 못했습니다.' : '내보내지 못했습니다.'
}

/** `Content-Disposition` 의 `filename*=UTF-8''…` (없으면 `filename="…"`). */
function fileNameOf(header: string | null): string {
  const ext = header?.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
  if (ext !== undefined) {
    try {
      return decodeURIComponent(ext)
    } catch {
      // 아래로
    }
  }
  return header?.match(/filename="([^"]*)"/i)?.[1] ?? 'export.csv'
}

export async function downloadViewCsv(workspaceId: string, viewId: string): Promise<ViewExportResult> {
  let res: Response
  try {
    res = await fetch(`/api/workspaces/${workspaceId}/views/${viewId}/export`)
  } catch {
    return { ok: false, message: '연결에 실패했습니다.' }
  }
  if (!res.ok) return { ok: false, message: messageOf(res.status, (await res.json().catch(() => null)) as ErrorBody | null) }

  const fileName = fileNameOf(res.headers.get('content-disposition'))
  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  // 내려받기가 시작된 뒤에 풀어도 된다 — 바로 풀면 일부 브라우저가 파일을 못 받는다
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return { ok: true, fileName }
}
