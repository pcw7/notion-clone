/**
 * 앱의 파일 응답 — `GET /api/workspaces/{ws}/files/{id}/content` 의 몸 (F-12-09 · 정본 [보강 R2-2])
 *
 * 차례: 세션(부르는 라우트) → **이 워크스페이스의 파일인가**(`getFile` — 아니면 404 · 존재를 구분하지 않는다) → 드라이버에 서명 URL 이 있으면 302 ·
 * 없으면(로컬) 바이트. 302 는 권한 확인 **뒤에만** 만든다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { getFile } from './file.ts'
import { storageRedirect } from './redirect.ts'
import { checkRegionBlob } from './region-blob.ts'
import { fileOverrides, fileResponseHeaders } from './serve.ts'
import { fileStorage } from './storage.ts'

export async function workspaceFileResponse(ctx: SessionContext, fileId: string): Promise<Response> {
  const file = await getFile(ctx, fileId)
  // 다른 워크스페이스의 파일과 "없는 파일"을 구분하지 않는다 — id 를 찍어보는 것으로 존재를 알아낼 수 없어야 한다.
  if (file === null) return new Response(null, { status: 404 })

  const redirect = storageRedirect(file.storageKey, fileOverrides(file))
  if (redirect !== null) {
    void checkRegionBlob(ctx.workspaceId, fileStorage().kind)
    return redirect
  }

  const bytes = await fileStorage().read(file.storageKey)
  if (bytes === null) return new Response(null, { status: 404 })
  return new Response(bytes as BodyInit, {
    headers: {
      // 받는 이미지 4종은 inline · 그 밖은 내려받기(`application/octet-stream` · attachment — 정본 §3.4 [보강 F-1] ③). nosniff 와 한 쌍이다.
      ...fileResponseHeaders(file),
      'content-length': String(file.sizeBytes),
      // 같은 id 의 내용은 바뀌지 않는다. `private` — 공용 캐시에는 두지 않는다. (302 에는 이 캐시를 붙이지 않는다 — `redirect.ts`)
      'cache-control': 'private, max-age=31536000, immutable',
    },
  })
}
