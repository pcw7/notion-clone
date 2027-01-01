/**
 * 서버 컴포넌트용 진입 게이트.
 *
 * `route-session.ts` 와 결정은 같고 표현만 다르다 —
 * API 는 상태 코드를, 화면은 `redirect()` / `notFound()` 를 쓴다.
 *
 *   로그인 안 됨 / 만료 / 폐기  →  `/login` 으로 보낸다
 *   그 외 전부                  →  `notFound()`
 *   (지운 워크스페이스 · AD-1 — 멤버든 아니든 `notFound()` · 밖의 사람의 길로도 보내지 않는다)
 *
 * "멤버가 아님"을 404 로 만드는 이유는 API 와 같다(F-02-17). 화면에서
 * "권한이 없습니다"를 보여주면 그 워크스페이스가 존재한다는 사실이 유출된다.
 *
 * ⚠ `redirect()`·`notFound()` 는 예외를 던져 흐름을 끊는다. 그래서 이 함수는
 * 정상 반환하면 **반드시** `SessionContext` 를 준다 — 호출자가 null 검사를
 * 빼먹어도 안전하다.
 */

import { headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import { cache } from 'react'

import { asWorkspaceId } from '../ids.ts'
import { enableRequestMemo } from '../permissions/request-memo.ts'
import { resolveOutsiderContext, type OutsiderContext } from './outsider-context.ts'
import { accountsForWorkspace, type DeepLinkChoice } from './deeplink-accounts.ts'
import { deepLinkDestination, loginHref, ORIGINAL_PATH_HEADER } from './next-path.ts'
import { readAccountTokens, readSessionToken } from './session-cookie.ts'
import { resolveSessionContext, type SessionContext } from './session-context.ts'

/** proxy 가 싣는 원래 주소(`/w/…` 만) — 머리가 없으면 null(`loginHref` 가 next 를 뺀다). `loginHref` 가 다시 검사한다. */
async function originalPath(): Promise<string | null> {
  return (await headers()).get(ORIGINAL_PATH_HEADER)
}

/**
 * 이 워크스페이스의 사람만 — 밖의 사람 · 멈춘 사람 · SSO 가 막은 사람은 404, 로그인이 안 됐으면 `/login`.
 * `requirePageVisitor` 의 확인을 나눠 쓴다(한 요청에 한 번 — 아래).
 */
export const requirePageSession = cache(async (rawWorkspaceId: string): Promise<SessionContext> => {
  const visitor = await requirePageVisitor(rawWorkspaceId)
  if ('outsider' in visitor) notFound()
  return visitor.member
})

/** 페이지 화면에 온 사람 — 이 워크스페이스의 사람(`member`)이거나, 요청만 할 수 있는 밖의 사람(`outsider` · 7g-2). */
export type PageVisitor = { readonly member: SessionContext } | { readonly outsider: OutsiderContext }

/**
 * `requirePageSession` 과 같지만 **밖의 사람을 404 로 끝내지 않는다**(7g-2 · 정본 §3.3 [보강] 접근 요청 ⑩) — 로그인했지만 이
 * 워크스페이스의 사람이 아니면(멤버십이 없거나 떠났다) `outsider` 를 준다. 그 사람에게 무엇을 보여 줄지는 부르는 쪽이 정한다 —
 * 페이지 화면만 요청 화면을 그리고, 나머지(레이아웃)는 아무것도 싣지 않는다.
 *
 * 멈춘 사람 · SSO 가 막은 사람은 여전히 404 다. 로그인이 안 됐으면 `/login` 이다.
 *
 * **한 요청에 한 번**(React `cache` · 10d-7b) — 레이아웃 · 화면 · 제목(`generateMetadata`)이 같은 세션을 묻는다. 새 발급자가 아니다 — 같은
 * 요청의 `resolveSessionContext` 결과를 다시 줄 뿐이다(던진 것 — `redirect` · `notFound` — 도 같이 다시 던진다).
 */
export const requirePageVisitor = cache(async (rawWorkspaceId: string): Promise<PageVisitor> => {
  const visit = await visitPage(rawWorkspaceId)
  if ('member' in visit) return visit
  if ('outsider' in visit) return { outsider: visit.outsider }
  notFound()
})

/** 레이아웃이 보는 방문 — 멤버 · 밖의 사람 · 어느 쪽도 아님(`blocked` · 404 로 끝날 사람). 뒤의 둘은 다른 계정으로 열 길(`choice`)을 함께 든다. */
export type PageVisit =
  | { readonly member: SessionContext }
  | { readonly outsider: OutsiderContext; readonly choice: DeepLinkChoice | null }
  | { readonly blocked: true; readonly choice: DeepLinkChoice }

/**
 * 딥링크의 계정 고르기(MA-1 · 정본 §3.2 [보강 MA-1]) — 지금 계정이 이 워크스페이스의 멤버가 아니고(`not_a_member` · `member_inactive`) 이
 * 브라우저에 함께 로그인한 **다른 계정이 들어올 수 있으면** 그 계정들을 `choice` 로 든다. 레이아웃이 밖의 사람 요청 화면 · 404 **보다 먼저**
 * "다른 계정으로 열 수 있습니다"를 세운다. 어느 계정도 못 들어오면 `choice` 는 없고 지금까지와 같다(없는 워크스페이스와 구별되지 않는다).
 * 멤버십이 없는 사람이 아니면(로그인 안 됨 · 2단계 인증 · SSO · 지운 워크스페이스) 묻지 않는다. 새 발급자가 아니다 — 계정은 고르기만 하고
 * 바꾸기는 POST `switch-account` 가 한다.
 *
 * 한 요청에 한 번(React `cache`) — 레이아웃과 페이지가 같은 답을 본다.
 */
export const visitPage = cache(async (rawWorkspaceId: string): Promise<PageVisit> => {
  let workspaceId
  try {
    workspaceId = asWorkspaceId(rawWorkspaceId)
  } catch {
    notFound()
  }

  const token = await readSessionToken()
  const session = await resolveSessionContext(token, workspaceId)
  if (session.ok) {
    // 화면 요청 하나 안에서 권한의 읽기를 한 번만(10l-1 · `request-memo.ts`) — 이 ctx 는 React `cache` 로 요청마다 하나다(위).
    enableRequestMemo(session.context)
    return { member: session.context }
  }

  if (session.reason === 'mfa_required') redirect(loginHref(await originalPath(), { mfa: true }))
  if (session.reason === 'no_session' || session.reason === 'expired' || session.reason === 'revoked') {
    redirect(loginHref(await originalPath()))
  }
  if (session.reason === 'not_a_member' || session.reason === 'member_inactive') {
    const [outsider, others] = await Promise.all([resolveOutsiderContext(token, workspaceId), readAccountTokens()])
    const choice = await accountsForWorkspace(others.filter((t) => t !== token), workspaceId)
    if (outsider !== null) return { outsider, choice }
    if (choice !== null) return { blocked: true, choice }
  }
  notFound()
})

/** 계정 고르기 화면이 쓸 것 — 이름 · 이메일 · 워크스페이스 이름 · 원래 주소(`safeNextPath` · 아니면 그 워크스페이스의 홈). */
export async function accountChoiceProps(workspaceId: string, choice: DeepLinkChoice) {
  return { workspaceId, workspaceName: choice.workspaceName, workspaceIcon: choice.workspaceIcon, accounts: choice.accounts, destination: deepLinkDestination(await originalPath(), workspaceId) }
}
