/**
 * 처음 화면의 "다른 계정" — 함께 로그인한 다른 계정이 들어갈 수 있는 워크스페이스 (MA-2 · F-14-07) — **서버 컴포넌트 · JS 없음**
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 MA-2]
 *
 * 줄마다 `account-chooser.tsx`(MA-1)와 같은 폼 POST — `userId` · `next`(그 워크스페이스 홈) · `workspaceId`. 라우트가 출처를 검사하고 계정을
 * 바꾼 뒤 303 으로 보낸다. GET 은 계정을 바꾸지 않는다. 목록은 권한의 근거가 아니다 — 들어갈 때 게이트를 다시 거친다.
 */

import { WorkspaceIconView } from '@/app/workspace-icon'
import type { OtherAccountWorkspaces } from '@/lib/auth/deeplink-accounts'
import { roleLabel } from '@/lib/settings/registry'

export function OtherAccountWorkspacesSection({ accounts }: { accounts: readonly OtherAccountWorkspaces[] }) {
  if (accounts.length === 0) return null
  return (
    <section data-testid="home-other-accounts" className="flex flex-col gap-3">
      <h2 className="text-sm font-medium text-neutral-500">다른 계정</h2>
      <ul className="flex flex-col gap-4">
        {accounts.map((account) => (
          <li key={account.userId} data-testid="home-other-account" data-user-id={account.userId} className="flex flex-col gap-2">
            <div className="min-w-0">
              <span className="block truncate text-sm font-medium">{account.name}</span>
              <span className="block truncate text-xs text-neutral-500">{account.email}</span>
            </div>
            <ul className="flex flex-col gap-2">
              {account.workspaces.map((w) => (
                <li
                  key={w.workspaceId}
                  data-testid="home-other-workspace"
                  data-workspace-id={w.workspaceId}
                  className="rounded-lg border border-neutral-200 px-4 py-3 dark:border-neutral-800"
                >
                  <form method="post" action="/api/auth/switch-account" className="flex items-center justify-between gap-3">
                    <input type="hidden" name="userId" value={account.userId} />
                    <input type="hidden" name="next" value={`/w/${w.workspaceId}`} />
                    <input type="hidden" name="workspaceId" value={w.workspaceId} />
                    <span className="flex min-w-0 items-center gap-2">
                      <WorkspaceIconView workspaceId={w.workspaceId} icon={w.icon} name={w.name} className="text-lg" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{w.name}</span>
                        <span className="block text-xs text-neutral-500">{roleLabel(w.role)}</span>
                      </span>
                    </span>
                    <button
                      type="submit"
                      data-testid="home-other-open"
                      className="shrink-0 rounded-md border border-neutral-300 px-3 py-1.5 text-sm hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
                    >
                      이 계정으로 열기
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </section>
  )
}
