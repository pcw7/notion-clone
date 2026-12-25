'use client'

/**
 * 보드 열 머리의 메뉴 — "이 열의 카드 모두 고르기" (MR-2 · 정본 [보강 MR-2])
 *
 * 카드의 `···` 와 같은 층(`RowMenuButton`)을 쓴다 — 행 메뉴의 항목은 없고 이 한 줄만 선다. 고르는 것은 **불러온 카드**만이다.
 */

import { RowMenuButton } from './row-menu-button'

const noop = () => {}

export function ColumnSelectMenu({ label, onSelectAll }: { readonly label: string; readonly onSelectAll: () => void }) {
  return (
    <RowMenuButton
      testId="db-board-column-menu"
      label={`${label} 열 메뉴`}
      text="···"
      className="rounded px-1.5 text-neutral-500 hover:bg-neutral-200 aria-expanded:bg-neutral-200 dark:hover:bg-neutral-800 dark:aria-expanded:bg-neutral-800"
      items={[]}
      fullHref=""
      peekHref={null}
      onDuplicate={noop}
      onTrash={noop}
      onNotice={noop}
      onError={noop}
      extra={(close) => (
        <button
          type="button"
          role="menuitem"
          data-testid="db-board-select-all"
          className="flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800"
          onClick={() => {
            close()
            onSelectAll()
          }}
        >
          이 열의 카드 모두 고르기
        </button>
      )}
    />
  )
}
