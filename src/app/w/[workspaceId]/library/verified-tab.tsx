/**
 * 라이브러리의 "검증됨" 탭 (VP-1 · F-13-13 ⑥ · 정본 [보강 VF-1] ⑪)
 *
 * 거르기는 링크다(주소가 상태 — `?state=` · `?mine=1`). 다시 검증하는 단추는 두지 않는다 — 페이지를 보고 하는 확인이다(⑨).
 */

import Link from '@/app/link'

import type { SessionContext } from '@/lib/auth/session-context'
import { listVerifiedPages, VERIFIED_PAGES_LIMIT } from '@/lib/database/verified-pages'
import { libraryHref, libraryItemHref, libraryPage, VERIFIED_STATES, verifiedStateLabel, type VerifiedState } from '@/lib/nav/library'
import { PageIconView } from '../page-icon-view'
import { LibraryPager } from './pager'

const UNTITLED = '제목 없음'
const FILTER =
  'rounded-full border border-neutral-200 px-3 py-1 text-xs text-neutral-500 hover:bg-neutral-50 aria-[current=true]:border-neutral-900 aria-[current=true]:text-neutral-900 dark:border-neutral-700 dark:hover:bg-neutral-900 dark:aria-[current=true]:border-neutral-100 dark:aria-[current=true]:text-neutral-100'
/** 상태는 글이 말한다 — 색은 거들 뿐. */
const TONE: Readonly<Record<VerifiedState, string>> = {
  expired: 'text-red-600 dark:text-red-400',
  soon: 'text-amber-700 dark:text-amber-400',
  valid: 'text-neutral-500',
}

export async function VerifiedTab({
  ctx,
  workspaceId,
  state,
  mine,
  query,
  rawPage,
}: {
  readonly ctx: SessionContext
  readonly workspaceId: string
  readonly state: VerifiedState | null
  readonly mine: boolean
  readonly query: string
  readonly rawPage: string | undefined
}) {
  const { items, counts, total, truncated } = await listVerifiedPages(ctx, { state, mine, query, now: new Date() })
  const at = libraryPage(rawPage, items.length)
  const href = (next: { readonly state?: VerifiedState | null; readonly mine?: boolean; readonly page?: number }) =>
    libraryHref(workspaceId, { tab: 'verified', q: query, state, mine, ...next })
  const filtered = [mine ? '내가 맡은 것' : null, state === null ? null : verifiedStateLabel(state)].filter((v) => v !== null).join(' · ')
  const empty =
    !mine && query === '' && counts.all === 0
      ? '검증한 페이지가 없습니다. 데이터베이스에 "검증" 속성을 더하면 페이지가 지금도 맞는지 표시할 수 있습니다.'
      : query === ''
        ? `${filtered}에 페이지가 없습니다.`
        : `“${query}” 와 이름이 맞는 페이지가 없습니다.`

  return (
    <>
      <nav aria-label="검증 상태 거르기" className="flex flex-wrap items-center gap-1.5">
        {[null, ...VERIFIED_STATES].map((s) => (
          <Link
            key={s ?? 'all'}
            href={href({ state: s })}
            data-testid="library-state"
            data-state={s ?? 'all'}
            aria-current={s === state ? 'true' : undefined}
            className={FILTER}
          >
            {s === null ? '모두' : verifiedStateLabel(s)} <span className="tabular-nums">{counts[s ?? 'all']}</span>
          </Link>
        ))}
        <Link href={href({ mine: !mine })} data-testid="library-mine" aria-current={mine ? 'true' : undefined} className={`ml-2 ${FILTER}`}>
          내가 맡은 것
        </Link>
      </nav>

      <p className="text-xs text-neutral-400" data-testid="library-count">
        {query === '' ? `${items.length}개` : `${total}개 중 ${items.length}개`}
        {truncated && ` · ${VERIFIED_PAGES_LIMIT.toLocaleString('ko-KR')}개까지 보입니다`}
      </p>

      {items.length === 0 ? (
        <p data-testid="library-empty" className="text-sm text-neutral-500">
          {empty}
        </p>
      ) : (
        <ul className="divide-y divide-neutral-200 rounded-lg border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          {items.slice(at.from, at.to).map((item) => (
            <li key={item.id}>
              <Link
                href={libraryItemHref(workspaceId, { id: item.id, kind: 'page' })}
                data-testid="library-item"
                data-page-id={item.id}
                className="flex items-start gap-2 px-4 py-2.5 text-sm hover:bg-neutral-50 dark:hover:bg-neutral-900"
              >
                <PageIconView icon={item.icon} fallback />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span data-testid="library-title" className="min-w-0 flex-1 truncate">
                      {item.title || UNTITLED}
                    </span>
                    {item.database !== null && (
                      <span data-testid="library-where" className="max-w-[40%] shrink-0 truncate text-xs text-neutral-400">
                        {item.database || UNTITLED}
                      </span>
                    )}
                  </span>
                  <span className="flex flex-wrap gap-x-2 text-xs">
                    <span data-testid="library-status" className={TONE[item.state]}>
                      {item.label}
                    </span>
                    <span data-testid="library-owner" className="min-w-0 truncate text-neutral-500">
                      {item.owner}
                    </span>
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      <LibraryPager at={at} total={items.length} hrefOf={(page) => href({ page })} />
    </>
  )
}
