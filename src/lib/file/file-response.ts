/**
 * 앱의 파일 응답 — `GET /api/workspaces/{ws}/files/{id}/content` 의 몸 (F-12-09 · 정본 [보강 R2-2])
 *
 * 차례: 세션(부르는 라우트) → **이 워크스페이스의 파일인가**(`getFile` — 아니면 404 · 존재를 구분하지 않는다) → 드라이버에 서명 URL 이 있으면 302 ·
 * 없으면(로컬) 바이트. 302 는 권한 확인 **뒤에만** 만든다. 부분 요청(`Range` — AU-1)도 같은 차례다: 판정이 끝난 뒤에야 본다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { storedBytesResponse } from './bytes-response.ts'
import { getFile } from './file.ts'
import { storageRedirect } from './redirect.ts'
import { checkRegionBlob } from './region-blob.ts'
import { DOWNLOAD_PARAM, fileOverrides, fileResponseHeaders, wantsPdfView } from './serve.ts'
import { fileStorage } from './storage.ts'

/** `request` — `Range` · `If-Range` 머리와 `?download=1`(늘 내려받기 — AU-1)을 읽는다. 없으면 전체를 그대로 준다. */
export async function workspaceFileResponse(ctx: SessionContext, fileId: string, request?: Request): Promise<Response> {
  const file = await getFile(ctx, fileId)
  // 다른 워크스페이스의 파일과 "없는 파일"을 구분하지 않는다 — id 를 찍어보는 것으로 존재를 알아낼 수 없어야 한다.
  if (file === null) return new Response(null, { status: 404 })

  const download = request !== undefined && new URL(request.url).searchParams.get(DOWNLOAD_PARAM) === '1'
  // `?view=pdf`(PD-1) — 행이 PDF 일 때만 펼친다. 질의가 없으면 PDF 도 내려받기다
  const viewPdf = wantsPdfView(request)
  const redirect = storageRedirect(file.storageKey, fileOverrides(file, download, viewPdf))
  if (redirect !== null) {
    void checkRegionBlob(ctx.workspaceId, fileStorage().kind)
    return redirect
  }

  const response = await storedBytesResponse(
    file,
    {
      // 받는 이미지 · 비디오 · 오디오는 inline · 그 밖은 내려받기(`application/octet-stream` · attachment — 정본 §3.4 [보강 F-1] ③). nosniff 와 한 쌍이다.
      ...fileResponseHeaders(file, download, viewPdf),
      // 같은 id 의 내용은 바뀌지 않는다. `private` — 공용 캐시에는 두지 않는다. (302 에는 이 캐시를 붙이지 않는다 — `redirect.ts`)
      'cache-control': 'private, max-age=31536000, immutable',
    },
    request,
  )
  return response ?? new Response(null, { status: 404 })
}
