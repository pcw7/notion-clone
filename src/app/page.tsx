import type { Metadata } from 'next'
import Link from '@/app/link'
import { redirect } from 'next/navigation'

import { getCurrentUser } from '@/lib/auth/current-user'
import { workspacesOfOtherAccounts } from '@/lib/auth/deeplink-accounts'
import { readAccountTokens, readSessionToken } from '@/lib/auth/session-cookie'
import { OtherAccountWorkspacesSection } from './other-account-workspaces'
import { collabServerUrl } from '@/lib/collab/collab-url'
import { LogoutButton } from './logout-guard'
import { roleLabel } from '@/lib/settings/registry'
import { listJoinableWorkspaces } from '@/lib/workspace/email-domains'
import { listWorkspacesForUser } from '@/lib/workspace/list'
import { JoinableWorkspaces } from './joinable-workspaces'
import { CreateWorkspaceForm } from './create-workspace-form'
import { WorkspaceIconView } from './workspace-icon'
import { SCREEN_TITLES, fullTitle } from '@/lib/nav/screen-title'

// 화면 제목(10d-7b) — 루트 레이아웃과 같은 구간이라 틀이 닿지 않는다(전체 제목을 그대로). 스위처의 "모든 워크스페이스" 가 클라이언트
// 이동으로 닿으므로 이름이 있어야 앞 화면의 탭 제목이 남지 않는다
export const metadata: Metadata = { title: { absolute: fullTitle(SCREEN_TITLES.workspaces) } }

export default async function Home() {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const [workspaces, joinable, accountTokens, activeToken] = await Promise.all([
    listWorkspacesForUser(user.userId),
    listJoinableWorkspaces(user.userId),
    readAccountTokens(),
    readSessionToken(),
  ])
  // 함께 로그인한 다른 계정의 워크스페이스(MA-2) — 지금 계정의 세션은 뺀다
  const otherAccounts = await workspacesOfOtherAccounts(
    accountTokens.filter((t) => t !== activeToken),
    user.userId,
  )

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 px-6 py-12">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{user.name} 님</h1>
        <p className="mt-1 text-sm text-neutral-500">{user.email}</p>
      </div>

      {/* 허용 이메일 도메인(DJ-1) — 워크스페이스가 하나도 없으면 "만드세요" 위에, 있으면 목록 아래에 선다 */}
      {workspaces.length === 0 && <JoinableWorkspaces workspaces={joinable} />}

      {workspaces.length === 0 ? (
        <section className="rounded-lg border border-neutral-200 p-5 dark:border-neutral-800">
          <h2 className="font-medium">첫 워크스페이스를 만드세요</h2>
          <p className="mt-1 text-sm text-neutral-500">
            모든 페이지는 워크스페이스 안에 있습니다. 워크스페이스끼리는 완전히 분리됩니다.
          </p>
          <CreateWorkspaceForm />
        </section>
      ) : (
        <section className="flex flex-col gap-3">
          <h2 className="text-sm font-medium text-neutral-500">워크스페이스</h2>
          <ul className="flex flex-col gap-2">
            {workspaces.map((w) => (
              <li key={w.workspaceId}>
                <Link
                  href={`/w/${w.workspaceId}`}
                  className="flex items-center justify-between rounded-lg border border-neutral-200 px-4 py-3 hover:border-neutral-400 dark:border-neutral-800 dark:hover:border-neutral-600"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <WorkspaceIconView workspaceId={w.workspaceId} icon={w.icon} name={w.name} className="text-lg" />
                    <span className="truncate font-medium">{w.name}</span>
                  </span>
                  <span className="text-xs text-neutral-500">{roleLabel(w.role)}</span>
                </Link>
              </li>
            ))}
          </ul>
          <details className="mt-2">
            <summary className="cursor-pointer text-sm text-neutral-500">
              워크스페이스 추가로 만들기
            </summary>
            <CreateWorkspaceForm />
          </details>
        </section>
      )}

      {workspaces.length > 0 && <JoinableWorkspaces workspaces={joinable} />}

      <OtherAccountWorkspacesSection accounts={otherAccounts} />

      {/* 로그아웃 전에 이 기기의 오프라인 사본 · 남은 편집을 지운다(OF-3 — 남은 편집은 먼저 보내 보고, 남으면 묻는다) */}
      <LogoutButton userId={user.userId} collabUrl={collabServerUrl()} />
    </main>
  )
}
