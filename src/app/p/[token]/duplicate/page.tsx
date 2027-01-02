/**
 * /p/[token]/duplicate — 공개 페이지를 내 워크스페이스로 복제 (DU-2 · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-1] · [보강 DU-2]
 *
 *   ?page=<id>   하위 페이지를 뿌리로(없으면 게시 루트)
 *
 * 판정은 공개 화면과 같은 `readPublicPage` 다 — 열 수 없거나 복제를 허용하지 않으면 404(까닭을 말하지 않는다), 만료면 안내.
 * 색인하지 않고 referrer 를 보내지 않는다 · 익명 조회를 남기지 않는다. 틀(iframe) 안에서 열리지 않는 머리는 `proxy.ts` 가 붙인다.
 * 로그인하지 않았으면 로그인으로 보내고 마치면 여기로 돌아온다(`next`). 원본의 워크스페이스 · 게시한 사람은 말하지 않는다.
 */

import type { Metadata } from 'next'
import Link from '@/app/link'
import { notFound, redirect } from 'next/navigation'

import { getCurrentUser } from '@/lib/auth/current-user'
import { loginHref } from '@/lib/auth/next-path'
import { toPlainText } from '@/lib/contracts/rich-text'
import { isUuid } from '@/lib/ids'
import { publicTitle } from '@/lib/nav/screen-title'
import { duplicateScreenPath } from '@/lib/publish/duplicate-path'
import { readPublicPage } from '@/lib/publish/public-read'
import { requestUnlocks } from '@/lib/publish/request-unlocks'
import { listWorkspacesForUser } from '@/lib/workspace/list'
import { duplicateTargetsOf } from '../../duplicate-messages'
import { PublicExpired } from '../../public-expired'
import { DuplicateForm } from './duplicate-form'

export const metadata: Metadata = { title: publicTitle('페이지 복제'), robots: 'noindex, nofollow', referrer: 'no-referrer' }

export default async function DuplicatePage({ params, searchParams }: PageProps<'/p/[token]/duplicate'>) {
  const { token } = await params
  const query = await searchParams
  const raw = typeof query.page === 'string' ? query.page : undefined
  const pageId = raw !== undefined && isUuid(raw) ? raw : undefined
  if (raw !== undefined && pageId === undefined) notFound()

  // 잠긴 링크(UL-1)는 없는 페이지와 같다 — 열고 온 사람만 복제 화면을 본다
  const read = await readPublicPage(token, await requestUnlocks(), pageId)
  if (!read.ok) {
    if (read.reason === 'expired') return <PublicExpired />
    notFound()
  }
  const view = read.value
  if (!view.allowDuplicate) notFound()

  const user = await getCurrentUser()
  if (!user) redirect(loginHref(duplicateScreenPath(token, pageId)))
  const workspaces = duplicateTargetsOf(await listWorkspacesForUser(user.userId))

  return (
    <main className="pub-page" data-testid="public-duplicate">
      <p className="pub-note">
        <a href={pageId === undefined ? `/p/${token}` : `/p/${token}/${pageId}`}>← 돌아가기</a>
      </p>
      <h1 className="pub-title" data-testid="public-duplicate-title">
        {toPlainText(view.title).trim() || '제목 없음'}
      </h1>
      {user.email !== null && (
        <p className="pub-note" data-testid="public-duplicate-account">
          {user.email} 계정으로 복제합니다.
        </p>
      )}
      {workspaces.length === 0 ? (
        <div data-testid="public-duplicate-empty">
          <p>복제할 워크스페이스가 없습니다.</p>
          <p>
            <Link className="pub-duplicate-open" href="/">
              워크스페이스 만들기
            </Link>
          </p>
        </div>
      ) : (
        <DuplicateForm token={token} pageId={pageId} workspaces={workspaces.map(({ workspaceId, name }) => ({ workspaceId, name }))} />
      )}
    </main>
  )
}
