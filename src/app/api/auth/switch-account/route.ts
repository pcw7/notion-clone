/**
 * POST /api/auth/switch-account — 함께 로그인한 다른 계정으로 바꾼다 (잔여 묶음 8j-2 · F-14-09 · 계정 고르기 MA-1 · F-14-07)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강] 다중 계정 ③ · [보강 MA-1]
 *
 * 길이 둘이고 바꾸는 함수(`switchAccount` → `planSwitch`)는 같다.
 *
 * **JSON 길**(스위처) — 몸은 `{ userId }`. 화면은 토큰을 모른다. 서버가 목록 쿠키에서 그 사람의 살아 있는 세션을 찾아 지금 세션과 맞바꾼다.
 * 그 세션이 둘째 단계 전이면 바꾸되 `mfaRequired` 로 알린다 — 게이트가 둘째 단계로 보낸다(바꾼다고 건너뛰지 않는다).
 *
 *   not_found   404  이 브라우저에 그 계정이 없다
 *   signed_out  409  그 계정의 세션이 끝났다(만료 · 폐기) — 다시 로그인
 *
 * **폼 길**(딥링크의 계정 고르기 — JS 없이 `<form method="post">`) — 몸은 폼 인코딩 `userId` · `next` · `workspaceId`. `Origin` 이 이 서버의
 * 것이 아니면(없어도) 403 이고 바꾸지 않는다(다른 사이트가 폼을 대신 보내 계정을 바꾸지 못하게). 끝나면 **303** 으로 원래 주소(`safeNextPath` ·
 * 아니면 그 워크스페이스 홈) — 둘째 단계가 남았으면 `/login?next=…&mfa=1`. 바꾸지 못해도 같은 원래 주소로 보낸다(지금 계정으로 다시 판정된다).
 */

import { switchAccount } from '@/lib/auth/accounts-cookie'
import { formSwitchLocation } from '@/lib/auth/next-path'
import { allowedOrigins } from '@/lib/platform/allowed-origins'

const STATUS = { not_found: 404, signed_out: 409 } as const

async function postForm(request: Request): Promise<Response> {
  const origin = request.headers.get('origin')
  if (origin === null || !allowedOrigins(request.url).includes(origin)) return Response.json({ error: 'bad_origin' }, { status: 403 })

  const form = await request.formData().catch(() => null)
  const userId = form?.get('userId')
  const next = form?.get('next')
  const workspaceId = form?.get('workspaceId')
  const result = typeof userId === 'string' && userId !== '' ? await switchAccount(userId) : null
  const mfaRequired = result?.ok === true && result.mfaRequired
  return new Response(null, { status: 303, headers: { location: formSwitchLocation({ next, workspaceId, mfaRequired }) } })
}

export async function POST(request: Request): Promise<Response> {
  const type = request.headers.get('content-type') ?? ''
  if (type.startsWith('application/x-www-form-urlencoded') || type.startsWith('multipart/form-data')) return postForm(request)

  let userId: unknown = null
  try {
    userId = ((await request.json()) as { userId?: unknown } | null)?.userId ?? null
  } catch {
    // 몸이 없다 — 아래에서 not_found
  }
  if (typeof userId !== 'string' || userId === '') return Response.json({ error: 'not_found' }, { status: 404 })

  const result = await switchAccount(userId)
  if (!result.ok) return Response.json({ error: result.reason }, { status: STATUS[result.reason] })
  return Response.json({ ok: true, mfaRequired: result.mfaRequired })
}
