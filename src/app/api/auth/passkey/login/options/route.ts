/**
 * POST /api/auth/passkey/login/options — 패스키 로그인 시작 (72번 트랙 PK-1 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] ② ⑤ — 사용자 이름 없이(discoverable) · 도전값은 Valkey 에 5분 · 임의 id 를 쿠키로.
 *
 *   200 { options }          브라우저의 `navigator.credentials.get` 에 그대로 준다
 *   503 passkey_unavailable  Valkey 를 못 쓴다(닫힌 쪽 — 코드 · 비밀번호 로그인은 그대로다)
 */

import { relyingPartyFor, beginPasskeyLogin } from '@/lib/auth/passkey'
import { setPasskeyLoginCookie } from '@/lib/auth/passkey-cookie'

export async function POST(request: Request): Promise<Response> {
  const rp = relyingPartyFor(process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin)
  let begun
  try {
    begun = await beginPasskeyLogin(rp)
  } catch {
    return Response.json({ error: 'passkey_unavailable' }, { status: 503 })
  }
  if (!begun.ok) return Response.json({ error: 'passkey_unavailable' }, { status: 503 })
  await setPasskeyLoginCookie(begun.value.challengeId)
  return Response.json({ options: begun.value.options })
}
