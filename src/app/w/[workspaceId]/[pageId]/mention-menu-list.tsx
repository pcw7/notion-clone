/**
 * 멘션 목록(`@` · `[[` · `+`) — 보이는 것만. 줄을 만들고 키를 받는 것은 `use-mention-menus.ts` 다(F-07-08 · WL-1).
 */

import { useEffect, useRef } from 'react'

import { PersonAvatar } from '@/app/person-avatar'
import { DATABASE_GLYPH } from '@/lib/block/page-icon'
import { MENU_IDS } from '@/lib/editor/combobox-a11y'
import { groupMemberCountLabel } from '@/lib/editor/mention-label'
import type { MentionTrigger } from '@/lib/editor/mention-menu'
import { PageIconView } from '../page-icon-view'
import type { MentionRow } from './use-mention-menus'

const emptyText = (trigger: MentionTrigger, query: string): string => {
  if (trigger === '@') return query === '' ? '사람이나 페이지 이름을 입력하세요' : '일치하는 사람 · 그룹 · 페이지가 없습니다'
  return query === '' ? '페이지 이름을 입력하세요' : '일치하는 페이지가 없습니다'
}

export function MentionMenuList({
  ui,
  rows,
  busy,
  onPick,
  onHover,
}: {
  ui: { readonly trigger: MentionTrigger; readonly query: string; readonly index: number; readonly left: number; readonly top: number }
  rows: readonly MentionRow[]
  busy: boolean
  onPick: (row: MentionRow) => void
  onHover: (index: number) => void
}) {
  const listRef = useRef<HTMLUListElement>(null)
  // 줄이 많으면 맨 끝(새 페이지)으로 돌아간 선택이 상자 밖이다
  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [ui.index])

  const dates = rows.filter((row) => row.kind === 'date').length
  const found = rows.some((row) => row.kind !== 'date' && row.kind !== 'new')
  return (
    <ul
      ref={listRef}
      id={MENU_IDS.mention.listbox}
      role="listbox"
      aria-label={ui.trigger === '@' ? '멘션' : '페이지 링크'}
      aria-busy={busy}
      style={{ left: ui.left, top: ui.top }}
      className="absolute z-10 max-h-72 w-64 overflow-auto popover-surface py-1"
    >
      {rows.length === 0 && (
        // 07 F-07-08: 후보 0건이어도 팝업을 닫지 않는다 — 비어 있다고 말해 준다.
        <li className="px-3 py-1.5 text-sm text-neutral-500">{emptyText(ui.trigger, ui.query)}</li>
      )}
      {rows.map((row, i) => (
        <li key={`${row.kind}:${row.id}`} className={row.kind === 'new' && i > 0 ? 'mt-1 border-t border-neutral-200 pt-1 dark:border-neutral-700' : undefined}>
          {i === 0 && dates > 0 && (
            // 날짜 묶음 머리(RM-1) — 날짜 후보가 있을 때만, 사람 · 페이지 위에
            <div className="px-3 pt-1 text-xs text-neutral-400" aria-hidden="true">날짜</div>
          )}
          {i === dates && dates > 0 && found && (
            <div className="mt-1 border-t border-neutral-200 px-3 pt-1 text-xs text-neutral-400 dark:border-neutral-700" aria-hidden="true">사람 · 페이지</div>
          )}
          <button
            type="button"
            id={MENU_IDS.mention.option(i)}
            role="option"
            aria-selected={i === ui.index}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(row)}
            onMouseEnter={() => onHover(i)}
            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm ${i === ui.index ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
          >
            {row.kind === 'new' ? (
              <span className="min-w-0 truncate" data-testid="mention-new-page">새 페이지 「{row.label}」</span>
            ) : (
              <>
                {/* 꼬리표 · 아이콘은 줄어들지 않는다 — 긴 제목이 꼬리표를 "페이 / 지"로 꺾었다(8c-2 화면 확인). */}
                <span className="flex-none whitespace-nowrap text-xs text-neutral-400">{row.kind === 'date' ? (row.remind === true ? '리마인더' : '날짜') : row.kind === 'user' ? '사람' : row.kind === 'group' ? '그룹' : row.database === true ? '데이터베이스' : '페이지'}</span>
                {row.kind === 'page' && <PageIconView icon={row.icon} fallback glyph={row.database === true ? DATABASE_GLYPH : undefined} />}
                {row.kind === 'user' && <PersonAvatar userId={row.id} name={row.label} avatarUrl={row.avatarUrl} size={18} />}
                {row.kind === 'date' ? (
                  <span data-testid={row.remind === true ? 'mention-remind-option' : 'mention-date-option'} data-date={row.start}>
                    {row.label}
                    <span className="ml-2 text-xs text-neutral-400">{row.start}</span>
                  </span>
                ) : row.kind === 'group' ? (
                  <span data-testid="mention-group-option" data-group-id={row.id}>
                    @{row.label}
                    <span className="ml-2 text-xs text-neutral-400" data-testid="mention-group-count">{groupMemberCountLabel(row.memberCount)}</span>
                  </span>
                ) : (
                  <span>{row.kind === 'user' ? `@${row.label}` : row.label || '제목 없음'}</span>
                )}
              </>
            )}
          </button>
        </li>
      ))}
    </ul>
  )
}
