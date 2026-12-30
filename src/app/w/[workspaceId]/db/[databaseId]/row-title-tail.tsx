/**
 * 제목 칸의 손잡이 뒤(HC-11 — `database-table.tsx` 에서 옮겼다) — 하위 항목 토글 · "조건 밖" · 아이콘과 제목 · 맥락 행의 말 · 하위 항목 `+` · "열기".
 */

import type { ReactNode } from 'react'

import Link from '@/app/link'
import type { RowJson } from '@/lib/database/http'
import { rowOpenHref } from '@/lib/database/open-pages'
import { PageIconView } from '../../page-icon-view'
import { RowLockMark } from './row-lock-mark'

export function RowTitleTail({
  row,
  content,
  subItem,
  outside,
  context,
  add,
  openHref,
}: {
  row: RowJson
  content: ReactNode
  /** 하위 항목의 토글 — 트리가 아니면 null. `shown` 이 아니면 같은 폭을 비운다(제목이 줄을 맞춘다). */
  subItem: { readonly shown: boolean; readonly expanded: boolean; readonly disabled: boolean; readonly onToggle: () => void } | null
  /** 고친 뒤 이 뷰의 조건에 맞지 않는 행. */
  outside: boolean
  /** 맥락 행(H-1 · P-1) — 맞은 자손 때문에 선 조상. */
  context: boolean
  /** 하위 항목 `+` — 만들 수 없으면 null. */
  add: { readonly disabled: boolean; readonly onAdd: () => void } | null
  openHref: ReturnType<typeof rowOpenHref>
}) {
  return (
    <>
      {subItem !== null &&
        // 맞춤 표시가 있는 행(H-1 · P-1)은 아래에 맞은 행이 있을 때만 — 자식이 있어도 맞은 것이 없으면 펼 것이 없다
        (subItem.shown ? (
          <button
            type="button"
            data-testid="db-subitem-toggle"
            aria-label={`${row.title || '제목 없음'} 하위 항목 ${subItem.expanded ? '접기' : '펼치기'}`}
            aria-expanded={subItem.expanded}
            disabled={subItem.disabled}
            tabIndex={-1}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={subItem.onToggle}
            className="w-4 shrink-0 text-xs text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
          >
            {subItem.expanded ? '▾' : '▸'}
          </button>
        ) : (
          <span aria-hidden className="w-4 shrink-0" />
        ))}
      {outside && (
        <span
          data-testid="db-row-outside"
          title="고친 뒤 이 뷰의 조건에 맞지 않습니다 — 새로 열면 빠집니다"
          className="shrink-0 rounded bg-amber-50 px-1 text-[10px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
        >
          조건 밖
        </span>
      )}
      <span className="flex min-w-0 flex-1 items-center gap-1.5" data-testid="db-row-title">
        <PageIconView icon={row.icon} fallback />
        <span className="min-w-0 flex-1">{content}</span>
        {row.locked === true && <RowLockMark />}
      </span>
      {context && (
        // 맥락 행(H-1 · P-1) — 회색은 눈으로만 보인다. 읽는 사람에게는 말로(제목 칸의 글자에는 섞지 않는다)
        <span className="sr-only" data-testid="db-row-context">
          조건에 맞지 않는 상위 항목
        </span>
      )}
      {add !== null && (
        // 하위 항목 `+`(2b-2b) — 마우스를 올리면 "열기" 옆에 선다. 칸을 고르는 누르기로 번지지 않게 막는다.
        <button
          type="button"
          data-testid="db-subitem-add"
          aria-label={`${row.title || '제목 없음'} 밑에 하위 항목 추가`}
          tabIndex={-1}
          disabled={add.disabled}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={add.onAdd}
          className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 hover:bg-neutral-50 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
        >
          ＋
        </button>
      )}
      <Link
        href={openHref}
        scroll={false}
        data-testid="db-row-open"
        aria-label={`${row.title || '제목 없음'} 열기`}
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 after:content-['열기'] hover:bg-neutral-50 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
      />
    </>
  )
}
