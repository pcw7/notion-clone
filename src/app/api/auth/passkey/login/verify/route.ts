/**
 * POST /api/auth/passkey/login/verify — 패스키로 세션 발급 (72번 트랙 PK-1 · F-14-04)
 *
 * 정본: 00-canonical-data-model.md [보강 PK-1] ③ ⑤ — 실패는 모두 같은 말 · 같은 시간 · 같은 IP 에서 15분에 10번 틀리면 막는다.
 *
 * body: 브라우저의 `navigator.credentials.get` 결과(JSON) — `{ response, addAccount? }`.
 * UV 를 요구한 패스키는 그 자체로 두 요소다 — 2단계 인증을 켠 사람도 TOTP 단계 없이 세션이 선다(`mfaRequired` 는 늘 false).
 *
 *   invalid_credentials  401  못 찾은 자격증명 · 서명 · 출처 · 도전값 없음 · 쿠키 없음 · 지운 계정 — 구분하지 않는다
 *   too_many_attempts    429  코드로는 들어올 수 있다
 */

import { finishLogin, readAccounts } from '@/lib/auth/accounts-cookie'
import { establishLogin } from '@/lib/auth/establish-login'
import { finishPasskeyLogin, relyingPartyFor } from '@/lib/auth/passkey'
import { clearPasskeyLoginCookie, readPasskeyLoginCookie } from '@/lib/auth/passkey-cookie'
import { requestMeta } from '@/lib/auth/request-meta'
import { deviceKeyForLogin, setDeviceCookie } from '@/lib/auth/session-cookie'
import { withMinimumDuration } from '@/lib/auth/timing'

export async function POST(request: Request): Promise<Response> {
  return withMinimumDuration(async () => {
    let body: unknown
    try {
      body = await request.json()
    } catch {
      body = null
    }
    const { response, addAccount } = (typeof body === 'object' && body !== null ? body : {}) as { response?: unknown; addAccount?: unknown }

    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? new URL(request.url).origin
    const meta = requestMeta(request)
    const challengeId = await readPasskeyLoginCookie()
    // 성패와 무관하게 쿠키를 지운다 — 도전값은 Valkey 에서 이미 일회용이다.
    await clearPasskeyLoginCookie()
    // 세션 쿠키를 쓰기 전에 읽어 둔다 — 더하기면 앞의 활성 세션이 목록으로 간다.
    const before = await readAccounts()

    let found
    try {
      found = await finishPasskeyLogin({ challengeId, response, ip: meta.ip, userAgent: meta.userAgent }, relyingPartyFor(appUrl))
    } catch {
      // 저장소 · DB 오류도 같은 모양의 실패다(닫힌 쪽).
      return Response.json({ error: 'invalid_credentials' }, { status: 401 })
    }
    if (!found.ok) {
      return Response.json({ error: found.reason }, { status: found.reason === 'too_many_attempts' ? 429 : 401 })
    }

    const deviceKey = await deviceKeyForLogin()
    const login = await establishLogin({
      email: found.value.email,
      existingUserId: found.value.userId,
      authMethod: 'passkey',
      ip: meta.ip,
      userAgent: meta.userAgent,
      deviceKey,
      appUrl,
      // UV 를 요구한 패스키는 그 자체로 두 요소 — TOTP 단계를 건너뛴다([보강 PK-1] ③).
      mfaSatisfied: true,
    })
    await finishLogin(before, login.session, login.userId, addAccount === true)
    await setDeviceCookie(deviceKey)
    return Response.json({ ok: true, mfaRequired: false })
  })
}
