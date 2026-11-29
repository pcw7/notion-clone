/**
 * 프로필 사진의 바이트 — GET `/api/avatars/[userId]/[file]` (AC-5 · F-14-15)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5]
 *
 * 주소가 **지금 그 사람의 사진**(`"user".avatar_url` 과 같다)일 때만 바이트 · 아니면 404(지운 사진 · 바꾼 뒤의 옛 주소 · 지운 계정 · 모양이
 * 틀린 주소 — 같은 답). 세션을 묻지 않는다 — 22자 토큰이 든 주소가 자격이고, 주소는 그 사람의 프로필을 볼 수 있는 사람에게만 간다.
 * 올릴 때마다 주소가 바뀌므로 오래 캐시한다(`immutable`). 받는 이미지 넷만 · `nosniff` · 이 출처에서 문서로 열리지 않게 CSP 를 닫는다.
 */

import { readAvatarBytes } from '@/lib/auth/profile'
import { avatarFileMime } from '@/lib/people/avatar'

type Ctx = RouteContext<'/api/avatars/[userId]/[file]'>

const NOT_FOUND = (): Response => new Response('Not Found', { status: 404, headers: { 'cache-control': 'no-store' } })

export async function GET(_request: Request, ctx: Ctx): Promise<Response> {
  const { userId, file } = await ctx.params
  const mime = avatarFileMime(file)
  if (mime === null) return NOT_FOUND()
  const bytes = await readAvatarBytes(userId, file)
  if (bytes === null) return NOT_FOUND()
  return new Response(new Uint8Array(bytes), {
    headers: {
      'content-type': mime,
      'content-length': String(bytes.byteLength),
      'content-disposition': 'inline',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'cache-control': 'private, max-age=31536000, immutable',
    },
  })
}
