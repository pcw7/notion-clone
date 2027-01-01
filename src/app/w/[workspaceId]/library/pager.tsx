/** 라이브러리의 쪽 넘기기(SL-2) — 목록 탭과 "검증됨" 탭(VP-1)이 함께 쓴다. */

import Link from '@/app/link'

import type { LibraryPage } from '@/lib/nav/library'

const PAGE_LINK = 'rounded-md border border-neutral-200 px-3 py-1.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900'

export function LibraryPager({ at, total, hrefOf }: { readonly at: LibraryPage; readonly total: number; readonly hrefOf: (page: number) => string }) {
  if (at.pages <= 1) return null
  return (
    <nav aria-label="쪽" data-testid="library-pages" className="flex items-center justify-between text-sm text-neutral-500">
      {at.page > 1 ? (
        <Link href={hrefOf(at.page - 1)} data-testid="library-prev" className={PAGE_LINK}>
          이전
        </Link>
      ) : (
        <span />
      )}
      <span data-testid="library-range" className="tabular-nums">
        {at.from + 1}–{at.to} / {total}
      </span>
      {at.page < at.pages ? (
        <Link href={hrefOf(at.page + 1)} data-testid="library-next" className={PAGE_LINK}>
          다음
        </Link>
      ) : (
        <span />
      )}
    </nav>
  )
}
