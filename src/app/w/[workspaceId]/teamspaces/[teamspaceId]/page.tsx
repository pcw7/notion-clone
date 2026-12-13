/**
 * teamspace 화면 — 최상위 페이지 · 멤버 · 역할 · 나가기 · 설정 (7c-2 · 7c-5조각 · F-06-04)
 *
 * 사이드바의 teamspace 이름이 여기로 온다. 노션의 teamspace 홈과 설정(`Settings → Teamspaces`)을 한 화면에 둔다 —
 * 설정 화면이 따로 없는 것은 그룹(7b — 워크스페이스 홈의 한 절)과 같다.
 *
 * **멤버만 연다.** 멤버가 아니면 없는 teamspace 와 같은 404 다(`getTeamspace` — 서버 명령과 같은 규칙). 멤버가 아닌 사람이
 * 이 teamspace 를 만나는 자리는 둘러보기(`/w/{ws}/teamspaces` · 7c-5)이고, 거기서는 이름과 공개 범위만 본다.
 *
 * 설정(이름 · 공개 범위 · 초대 규칙)은 **소유자에게만** 그린다(`teamspace-settings.tsx` · 7c-5). 서버가 다시 묻는다.
 * 그 안의 기본 teamspace 버튼은 워크스페이스 owner 이기도 해야 선다(7c-11).
 *
 * 멤버 목록 · 넣기 · 역할 · 빼기 · 나가기는 클라이언트 컴포넌트가 라우트로 한다(`teamspace-members.tsx`). 넣을 후보는 여기서
 * 싣는다 — 워크스페이스 멤버와 그룹.
 *
 * 최상위의 데이터베이스(7c-4)는 페이지 목록 아래 따로 선다 — 여는 길이 다르다(`/db/{id}`).
 */

import Link from '@/app/link'
import { notFound } from 'next/navigation'

import { readAiConfig } from '@/lib/ai/config'
import { aiEntryFor } from '@/lib/ai/usage'
import { requirePageSession } from '@/lib/auth/page-session'
import { entitlement } from '@/lib/billing/entitlement'
import { listTeamspacePages } from '@/lib/block/page'
import { DATABASE_GLYPH } from '@/lib/block/page-icon'
import { listTeamspaceDatabases } from '@/lib/database/database'
import { isUuid } from '@/lib/ids'
import { listGroups } from '@/lib/workspace/group'
import { listMembers } from '@/lib/workspace/list'
import { canAdministerTeamspaces, getTeamspace, listTeamspaceMembers } from '@/lib/workspace/teamspace'
import { AiBuildButton } from '../../ai-build-button'
import { NewDatabaseButton } from '../../new-database-button'
import { NewPageButton } from '../../new-page-button'
import { teamspaceIcon } from '../../teamspace-messages'
import { PageIconView } from '../../page-icon-view'
import { TeamspaceMembers } from './teamspace-members'
import { TeamspaceSettings } from './teamspace-settings'
import { contentTitle } from '@/lib/nav/screen-title'
import { DocumentIcon } from '../../document-icon'
import { DocumentTitle } from '../../document-title'

const UNTITLED = '제목 없음'

export default async function TeamspacePage({ params }: PageProps<'/w/[workspaceId]/teamspaces/[teamspaceId]'>) {
  const { workspaceId, teamspaceId } = await params
  const ctx = await requirePageSession(workspaceId)
  if (!isUuid(teamspaceId)) notFound()

  const teamspace = await getTeamspace(ctx, teamspaceId)
  if (!teamspace.ok) notFound()

  const [members, pages, databases, people, groups, privateAllowed, aiEntry] = await Promise.all([
    listTeamspaceMembers(ctx, teamspaceId),
    listTeamspacePages(ctx, teamspaceId),
    listTeamspaceDatabases(ctx, teamspaceId),
    listMembers(ctx.workspaceId),
    listGroups(ctx),
    // 설정의 private 고르개(8k-3 · 표시 전용 — 서버가 다시 묻는다).
    entitlement(ctx.workspaceId, 'teamspace.private'),
    // AI 로 만들기(BA-2)의 진입점 — 켜져 있을 때만(표시 전용)
    aiEntryFor(ctx, readAiConfig()),
  ])
  // getTeamspace 가 통과했으므로 여기서 실패하면 그 사이에 빠졌거나 보관된 것이다.
  if (!members.ok) notFound()

  return (
    <main data-testid="teamspace-page" className="mx-auto flex min-h-screen max-w-3xl flex-col gap-8 px-6 py-12">
      {/* 탭 제목(10d-7b) — 그 teamspace 의 이름 */}
      <DocumentTitle title={contentTitle(teamspace.value.name)} />
      {/* 탭 아이콘(IC-1) — teamspace 의 아이콘(이모지 글자). 없으면 기본 아이콘(화면의 `▣` 는 앱 글자라 탭에 싣지 않는다) */}
      <DocumentIcon icon={teamspace.value.icon === null ? null : { type: 'emoji', emoji: teamspace.value.icon }} />
      <header>
        <p className="text-xs text-neutral-500">
          <Link href={`/w/${workspaceId}`} className="hover:underline underline-offset-4">
            워크스페이스
          </Link>{' '}
          / teamspace
        </p>
        <h1 className="mt-1 flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <span aria-hidden data-testid="teamspace-icon">
            {teamspaceIcon(teamspace.value.icon)}
          </span>
          <span data-testid="teamspace-name">{teamspace.value.name}</span>
        </h1>
      </header>

      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-medium text-neutral-500">페이지 {pages.length}개</h2>
        {pages.length > 0 ? (
          <ul
            data-testid="teamspace-pages"
            className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800"
          >
            {pages.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/w/${workspaceId}/${p.id}`}
                  className="flex items-center gap-2 px-4 py-3 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <PageIconView icon={p.icon} fallback />
                  {p.plainTitle || UNTITLED}
                </Link>
              </li>
            ))}
          </ul>
        ) : databases.length === 0 ? (
          <p className="text-sm text-neutral-400">아직 페이지가 없습니다. 여기에 만든 페이지는 이 teamspace 의 멤버가 봅니다.</p>
        ) : null}
        {databases.length > 0 && (
          <ul
            data-testid="teamspace-databases"
            aria-label="데이터베이스"
            className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800"
          >
            {databases.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/w/${workspaceId}/db/${d.id}`}
                  className="flex items-center gap-2 px-4 py-3 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-900"
                >
                  <PageIconView icon={d.icon} fallback glyph={DATABASE_GLYPH} />
                  {d.name || UNTITLED}
                </Link>
              </li>
            ))}
          </ul>
        )}
        {/* 최상위에 둘 수 없는 멤버(멤버 기본 권한이 댓글 · 읽기 — 7c-12)에게는 만들기를 세우지 않는다. 서버가 다시 묻는다. */}
        {teamspace.value.canCreatePages && (
          <div data-testid="teamspace-create" className="flex gap-2">
            <NewPageButton workspaceId={workspaceId} teamspaceId={teamspaceId} />
            <NewDatabaseButton workspaceId={workspaceId} teamspaceId={teamspaceId} />
            {aiEntry.state === 'ready' && <AiBuildButton workspaceId={workspaceId} teamspaceId={teamspaceId} />}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-sm font-medium text-neutral-500">멤버</h2>
        <p className="mt-1 text-xs text-neutral-500">
          멤버는 이 teamspace 의 페이지를 모두 봅니다. 소유자는 멤버와 역할을 고칩니다.
        </p>
        {/* 기본 teamspace 를 켜면 전원이 들어온다(7c-11) — 이 절은 받은 목록을 제 상태로 들고 있으므로 기본 여부로 새로 세운다. */}
        <TeamspaceMembers
          key={teamspace.value.isDefault ? 'default' : 'plain'}
          workspaceId={workspaceId}
          teamspaceId={teamspaceId}
          myUserId={ctx.userId}
          initialTeamspace={{ role: teamspace.value.role, whoCanInvite: teamspace.value.whoCanInvite }}
          initialMembers={members.value.map((m) => ({ principal: { ...m.principal }, role: m.role, name: m.name, email: m.email, avatarUrl: m.avatarUrl }))}
          people={people.map((m) => ({ userId: m.userId, name: m.name, email: m.email, role: m.role, status: m.status }))}
          groups={groups.ok ? groups.value.map((g) => ({ id: g.id, name: g.name, memberCount: g.memberCount })) : []}
        />
      </section>

      {teamspace.value.role === 'owner' && (
        <section>
          <h2 className="text-sm font-medium text-neutral-500">설정</h2>
          <p className="mt-1 text-xs text-neutral-500">소유자만 고칩니다.</p>
          <TeamspaceSettings
            workspaceId={workspaceId}
            teamspaceId={teamspaceId}
            initial={{
              name: teamspace.value.name,
              icon: teamspace.value.icon,
              visibility: teamspace.value.visibility,
              whoCanInvite: teamspace.value.whoCanInvite,
              isDefault: teamspace.value.isDefault,
              memberLevel: teamspace.value.memberLevel,
            }}
            canSetDefault={canAdministerTeamspaces(ctx.role)}
            privateAllowed={privateAllowed}
          />
        </section>
      )}
    </main>
  )
}
