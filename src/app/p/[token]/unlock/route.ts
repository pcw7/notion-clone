/**
 * POST /p/[token]/unlock — 암호 화면의 폼이 보내는 곳 (UL-1 · F-06-07 · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 UL-1]
 *
 * 스크립트 없이 도는 HTML 폼(`password` · `back`)을 받아 `unlockPublicLink` 에 넘기고 **303 으로 `back` 에 돌려보낸다**. 맞으면 연 표시 쿠키를
 * 심는다. 틀리면 `?unlock=wrong`, 너무 자주면 `?unlock=wait`. 없는 토큰 · 암호가 없는 링크는 말없이 `back` 으로(있는지 알려 주지 않는다).
 * 세션을 읽지 않는다.
 *
 *   · **같은 출처만** — 신고 폼과 같은 판정(`isAllowedOrigin`)
 *   · `back` 은 허용 목록만(`unlockBack`) · `Location` 은 상대 주소다(프록시가 호스트를 바꿔도 같은 출처에 머문다)
 */

import { requestMeta } from '@/lib/auth/request-meta'
import { allowedOrigins, isAllowedOrigin } from '@/lib/platform/allowed-origins'
import { unlockPublicLink } from '@/lib/publish/public-unlock-attempt'
import { unlockSetCookie } from '@/lib/publish/public-unlock'
import { PUBLIC_TOKEN_PATTERN } from '@/lib/publish/public-token'
import { unlockBack } from '@/lib/publish/unlock-back'

const seeOther = (location: string, cookie?: string): Response =>
  new Response(null, {
    status: 303,
    headers: { location, 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', ...(cookie === undefined ? {} : { 'set-cookie': cookie }) },
  })

export async function POST(request: Request, ctx: RouteContext<'/p/[token]/unlock'>): Promise<Response> {
  const { token } = await ctx.params
  if (!PUBLIC_TOKEN_PATTERN.test(token)) return new Response(null, { status: 404, headers: { 'x-robots-tag': 'noindex, nofollow' } })
  const form = await request.formData().catch(() => null)
  const back = unlockBack(token, form?.get('back'))
  if (form === null || !isAllowedOrigin(request.headers.get('origin'), allowedOrigins(request.url))) return seeOther(back)

  const outcome = await unlockPublicLink(token, form.get('password'), requestMeta(request))
  if (outcome.result === 'wrong' || outcome.result === 'wait') return seeOther(`${back}?unlock=${outcome.result}`)
  if (outcome.result === 'pass') return seeOther(back)
  const secure = process.env.NODE_ENV === 'production' || request.url.startsWith('https:')
  return seeOther(back, unlockSetCookie(token, outcome.value, secure))
}
