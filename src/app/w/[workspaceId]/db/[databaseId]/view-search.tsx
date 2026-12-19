'use client'

/**
 * 뷰 검색 — 화면 (DB 심화 2e-2조각 · F-04-27)
 *
 * 04: *"DB 상단 🔍 클릭 → 입력창 등장 → 타이핑 → 입력하는 동안 실시간으로 행이 좁혀짐 → `Esc` 또는 X 로 해제하면 원래 결과로 복귀."*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 검색어는 주소의 `q` 다 — 뷰에 저장하지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 치는 동안 잠깐 쉬면(`SEARCH_DEBOUNCE_MS`) 주소의 `q` 를 바꾼다(`router.replace` — 뒤로 가기에 글자마다 쌓이지 않는다). 서버 렌더가 그
 * 검색어로 첫 페이지 · 열 집계 · 보드를 다시 읽고, 표 · 보드는 다시 마운트 기준(`contentKey`)에 든 검색어 때문에 새 결과로 선다. 검색 칸은
 * 도구줄에 있어 다시 서지 않는다 — 치던 글자와 커서가 남는다. 그 뒤의 읽기("더 보기" · 보드의 머리 값)도 같은 검색어를 싣는다.
 *
 * 검색어는 요청마다 서버가 다시 다듬는다(`normalizeSearch`) — 여기서 자르는 것은 화면 편의일 뿐이다.
 *
 * 본문 안의 표(IB-3)에서는 주소가 **페이지의** 것이라 건드리지 않는다 — 검색어는 그 자리의 상태이고, 바꾸면 그 표의 묶음만 다시 읽는다
 * (`ScreenRouterContext` 의 `setSearch`).
 */

import { useContext } from 'react'
import { usePathname, useRouter } from 'next/navigation'

import { ScreenRouterContext } from './screen-router'

/** 치다가 이만큼 쉬면 검색한다 — 04 *"디바운스(200~300ms)"*. */
export const SEARCH_DEBOUNCE_MS = 300

/** 주소의 `q` 를 바꾼다(빈 글이면 뺀다). 다른 파라미터(`v` — 지금 뷰)는 그대로 둔다. 본문 안의 표에서는 그 자리의 검색어다. */
export function useSetSearch(): (next: string | null) => void {
  const router = useRouter()
  const pathname = usePathname()
  const host = useContext(ScreenRouterContext)
  if (host !== null) return host.setSearch
  return (next) => {
    const query = new URLSearchParams(window.location.search)
    const term = next?.trim() ?? ''
    if (term === '') query.delete('q')
    else query.set('q', term)
    const qs = query.toString()
    router.replace(qs === '' ? pathname : `${pathname}?${qs}`, { scroll: false })
  }
}

// 도구줄의 검색 칸(`ViewSearch`)은 `view-search-box.tsx` 로 떼었다(BD-5) — 이 파일은 표 · 보드가 처음 화면에서 쓰는 것만 둔다.

/**
 * 검색에 맞는 행이 없을 때 — 04 *"매칭 0건 → '검색 결과 없음 + 검색어 지우기' 안내. 빈 테이블만 보이면 필터 버그로 오인된다."*
 */
export function SearchEmpty({ search }: { search: string }) {
  const setSearch = useSetSearch()
  return (
    <p className="flex flex-wrap items-center gap-2 px-2 text-sm text-neutral-500" data-testid="db-search-empty">
      <span>‘{search}’에 맞는 행이 없습니다.</span>
      <button
        type="button"
        data-testid="db-search-reset"
        onClick={() => setSearch(null)}
        className="rounded border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-900"
      >
        검색어 지우기
      </button>
    </p>
  )
}
