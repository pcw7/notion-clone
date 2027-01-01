/**
 * 딥링크의 계정 고르기 — "이 페이지는 다른 계정으로 열 수 있습니다" (MA-1 · F-14-07) — **서버 컴포넌트 · JS 없음**
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 MA-1]
 *
 * 지금 계정은 이 워크스페이스의 멤버가 아니지만 이 브라우저에 함께 로그인한 다른 계정이 멤버일 때 레이아웃이 **밖의 사람 요청 화면 ·
 * 404 보다 먼저** 이 화면을 세운다. 계정마다 `<form method="post" action="/api/auth/switch-account">` — 사람의 id · 원래 주소(`next`) ·
 * 워크스페이스 id 를 숨은 칸으로 싣는다(토큰은 모른다). 라우트가 출처를 검사하고 계정을 바꾼 뒤 303 으로 원래 주소로 보낸다. GET 은 계정을
 * 바꾸지 않고 자동 전환도 없다 — 하나뿐이어도 단추를 누르게 한다.
 *
 * "지금 계정으로 계속"은 `<details>` — 펼치면 원래 갈 곳(`children` — 밖의 사람 요청 화면 또는 404)이 보인다. 주소는 그대로라 새로 고치면
 * 다시 접힌 화면이다. 클라이언트 조각이 없어 모든 `/w/…` 화면의 첫 JS 가 늘지 않는다.
 */

import type { ReactNode } from 'react'

import { WorkspaceIconView } from '@/app/workspace-icon'
import type { WorkspaceIcon } from '@/lib/workspace/icon'

export type ChooserAccount = { readonly userId: string; readonly name: string; readonly email: string }

export function AccountChooser({
  workspaceId,
  workspaceName,
  workspaceIcon,
  accounts,
  destination,
  children,
}: {
  workspaceId: string
  workspaceName: string
  /** 올린 그림은 지금 계정이 못 받는다(멤버가 아니다) — 그때는 아무것도 서지 않는다(WI-1). */
  workspaceIcon: WorkspaceIcon | null
  accounts: readonly ChooserAccount[]
  /** 원래 주소 — 서버가 `safeNextPath` 로 거른 것(아니면 그 워크스페이스의 홈). 라우트가 다시 검사한다. */
  destination: string
  /** "지금 계정으로 계속" 뒤에 보일 것 — 밖의 사람 요청 화면 또는 404. */
  children: ReactNode
}) {
  return (
    <>
      <main
        data-testid="account-chooser"
        className="mx-auto flex max-w-md flex-col items-center justify-center gap-4 px-6 pt-12 text-center"
      >
        <h1 className="text-lg font-semibold">이 페이지는 다른 계정으로 열 수 있습니다</h1>
        <p className="text-sm text-neutral-500">
          지금 계정은 <WorkspaceIconView workspaceId={workspaceId} icon={workspaceIcon} name={workspaceName} />{' '}
          <strong data-testid="account-chooser-workspace">{workspaceName}</strong> 워크스페이스의 멤버가 아닙니다. 함께 로그인한 아래 계정으로 열 수 있습니다.
        </p>
        <ul className="flex w-full flex-col gap-2">
          {accounts.map((account) => (
            <li
              key={account.userId}
              data-testid="account-chooser-account"
              data-user-id={account.userId}
              className="rounded-md border border-neutral-300 px-3 py-2 text-left dark:border-neutral-700"
            >
              <form method="post" action="/api/auth/switch-account" className="flex items-center justify-between gap-3">
                <input type="hidden" name="userId" value={account.userId} />
                <input type="hidden" name="next" value={destination} />
                <input type="hidden" name="workspaceId" value={workspaceId} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{account.name}</span>
                  <span className="block truncate text-xs text-neutral-500">{account.email}</span>
                </span>
                <button
                  type="submit"
                  data-testid="account-chooser-open"
                  className="shrink-0 rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
                >
                  이 계정으로 열기
                </button>
              </form>
            </li>
          ))}
        </ul>
      </main>
      <details data-testid="account-chooser-more" className="text-center">
        <summary
          data-testid="account-chooser-continue"
          className="cursor-pointer py-2 text-sm text-neutral-500 underline hover:text-neutral-700 dark:hover:text-neutral-300"
        >
          지금 계정으로 계속
        </summary>
        {children}
      </details>
    </>
  )
}
