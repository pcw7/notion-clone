/**
 * 보드의 카드 한 장(HC-11 — `database-board.tsx` 에서 옮겼다) — 카드 · 카드 메뉴(RW-1 · 10m-2) · 놓을 자리의 선. 상태는 보드가 갖는다.
 */

import type { KeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode, RefObject } from 'react'

import Link from '@/app/link'
import type { DropTarget } from '@/lib/database/board-drag'
import type { CardCover } from '@/lib/database/gallery-covers'
import type { GalleryLayout } from '@/lib/database/gallery'
import type { RowJson } from '@/lib/database/http'
import type { DateReminderJson } from '@/lib/database/reminder'
import type { RollupPage } from '@/lib/database/rollup-functions'
import type { RowColor } from '@/lib/database/row-color-rules'
import type { RowMenuItem } from '@/lib/database/row-menu'
import type { ViewColumn } from '@/lib/database/view'
import type { FormulaValue } from '@/lib/formula/formula'
import { PageIconView } from '../../page-icon-view'
import { CardBadges } from './card-badges'
import { CardCoverBox } from './card-cover'
import { CARD_FLASH_LAYER } from './card-flash'
import type { PeopleNames, RelationIcons, RelationLabels } from './cell-view'
import { CARD_PICKED } from './row-check'
import { RowLockMark } from './row-lock-mark'
import { RowMenuButton } from './row-menu-button'
import { Highlighted } from './search-term'
import { CardEditButton } from './use-card-edit'

export const UNTITLED = '제목 없음'

export type Editing = { readonly rowId: string; readonly draft: string }

export function DropLine() {
  return <li aria-hidden data-testid="db-board-drop" className="h-0.5 rounded bg-blue-500" />
}

export function BoardCard({
  row,
  openHref,
  groupKey,
  badgeColumns,
  button,
  relationLabels,
  peopleNames,
  relationIcons,
  rollups,
  formulaValues,
  formulaErrors,
  reminders,
  dragging,
  flashed,
  color,
  dropBefore,
  coverBox,
  editing,
  canDrag,
  check,
  inputRef,
  onDraft,
  onTitleKeyDown,
  onTitleBlur,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  onContextMenu,
  move,
  onMove,
  menu,
  onEdit,
}: {
  /** 카드에서 속성 고치기(EC-1) — 서지 않는 카드(권한 · 잠금 · 고칠 칸 없음)는 null. 단추도 메뉴 항목도 서지 않는다. */
  onEdit: ((anchor: HTMLElement | null) => void) | null
  row: RowJson
  /** 그 행 페이지(8f-1). */
  openHref: string
  groupKey: string
  badgeColumns: readonly ViewColumn[]
  /** 버튼 칸의 재료(5a-4) — 카드에도 단추가 선다. */
  button: { readonly workspaceId: string; readonly canPress: boolean }
  relationLabels: RelationLabels
  relationIcons: RelationIcons
  peopleNames: PeopleNames
  rollups: RollupPage
  formulaValues: Readonly<Record<string, FormulaValue>> | undefined
  formulaErrors: Readonly<Record<string, string | null>> | undefined
  reminders: Readonly<Record<string, DateReminderJson>> | undefined
  dragging: boolean
  /** 남이 바꾼 카드의 칠한 차례(RT-5 ㉖) — 없으면 칠하지 않았다. */
  flashed: number | undefined
  /** 조건부 색(RC-2) — 카드의 바탕(`globals.css`). */
  color: RowColor | undefined
  dropBefore: boolean
  /** 카드의 미리보기(BC-1) — 미리보기를 끈 보드는 null(자리도 없다). */
  coverBox: {
    readonly cover: CardCover | undefined
    readonly aspect: GalleryLayout['cover_aspect']
    readonly isBroken: (src: string) => boolean
    readonly onBroken: (src: string) => void
  } | null
  editing: Editing | null
  canDrag: boolean
  /** 고르기의 체크 상자(MR-2) — 왼쪽 위 모서리. 고를 수 없는 사람에게는 null. */
  check: ReactNode
  inputRef: RefObject<HTMLInputElement | null>
  onDraft: (draft: string) => void
  onTitleKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void
  onTitleBlur: () => void
  onPointerDown: (row: RowJson, key: string, event: ReactPointerEvent<HTMLLIElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLLIElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLLIElement>) => void
  onPointerCancel: () => void
  onContextMenu: (event: ReactMouseEvent<HTMLLIElement>) => void
  /** 끌지 않고 옮길 자리(10m-2) — 옮길 수 없으면 null(단추가 서지 않는다). */
  move: CardMove | null
  onMove: (target: DropTarget) => void
  /** 행 메뉴(RW-1) — 열기 · 복제 · 링크 복사 · 휴지통. "옮기기" 와 한 메뉴다. */
  menu: CardMenu
}) {
  return (
    <>
      {dropBefore && <DropLine />}
      <li
        data-row-id={row.id}
        data-testid="db-board-card"
        data-dragging={dragging || undefined}
        data-remote-changed={flashed}
        data-row-color={color}
        data-paint-edge={color === undefined ? undefined : true}
        tabIndex={0}
        onPointerDown={(e) => onPointerDown(row, groupKey, e)}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onContextMenu={onContextMenu}
        // 터치 — 길게 누르는 동안 글자를 고르거나 기기의 미리 보기를 띄우지 않는다(10m-1)
        className={`group/card relative flex flex-col gap-1 rounded-md border border-neutral-200 bg-white px-2.5 py-2 text-sm shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-blue-500 touch:select-none [-webkit-touch-callout:none] dark:border-neutral-700 dark:bg-neutral-950 ${CARD_PICKED} ${
          canDrag ? 'cursor-grab' : ''
        } ${dragging ? 'opacity-40' : ''}`}
      >
        {flashed !== undefined && <span aria-hidden data-card-flash={flashed} className={CARD_FLASH_LAYER} />}
        {check}
        {coverBox !== null && (
          // 카드 가장자리까지 — 카드의 안쪽 여백(px-2.5 py-2)만큼 당겨 붙인다
          <CardCoverBox
            {...coverBox}
            className="-mx-2.5 -mt-2 mb-1 h-24 !w-[calc(100%+1.25rem)] overflow-hidden rounded-t-md"
            testId="db-board-cover"
            imageTestId="db-board-cover-image"
          />
        )}
        {editing !== null ? (
          <input
            ref={inputRef}
            value={editing.draft}
            onChange={(e) => onDraft(e.target.value)}
            onKeyDown={onTitleKeyDown}
            onBlur={onTitleBlur}
            aria-label="카드 제목"
            data-testid="db-board-title-input"
            placeholder={UNTITLED}
            autoComplete="off"
            className="w-full bg-transparent outline-none"
          />
        ) : (
          // 카드 제목은 그 행 페이지의 아이콘을 앞에 단다(8c-3a — 없으면 기본 글리프).
          <div className="group/title flex items-start gap-1.5">
            <div
              data-testid="db-board-card-title"
              className={`flex min-w-0 flex-1 items-start gap-1.5 ${row.title ? 'break-words' : 'text-neutral-400'}`}
            >
              <PageIconView icon={row.icon} fallback className="mt-[0.2em]" />
              <span className="min-w-0">{row.title ? <Highlighted text={row.title} /> : UNTITLED}</span>
              {row.locked === true && <RowLockMark />}
            </div>
            {/* 그 행 페이지를 연다(8f-1) — 카드를 끄는 누르기로 번지지 않게 막는다. 제목 옆에 둔다(제목의 글자에 섞이지 않게). */}
            <Link
              href={openHref}
              scroll={false}
              data-testid="db-row-open"
              aria-label={`${row.title || UNTITLED} 열기`}
              tabIndex={-1}
              onPointerDown={(e) => e.stopPropagation()}
              className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 after:content-['열기'] hover:bg-neutral-50 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
            />
            {onEdit !== null && (
              <CardEditButton
                title={row.title || UNTITLED}
                onOpen={onEdit}
                className="shrink-0 rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 hover:bg-neutral-50 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
              />
            )}
            <CardMenuButton title={row.title || UNTITLED} move={move} onMove={onMove} menu={menu} onEdit={onEdit === null ? null : () => onEdit(null)} />
          </div>
        )}
        <CardBadges
          row={row}
          columns={badgeColumns}
          relationLabels={relationLabels}
          relationIcons={relationIcons}
          peopleNames={peopleNames}
          rollups={rollups}
          formulaValues={formulaValues}
          formulaErrors={formulaErrors}
          reminders={reminders}
          testId="db-board-badge"
          button={button}
        />
      </li>
    </>
  )
}

/** 카드의 "옮기기"가 고를 자리 — 열의 이름을 붙였다(`moveChoices` 의 것). */
export type CardMove = {
  readonly others: readonly { readonly key: string; readonly label: string; readonly target: DropTarget }[]
  /** 다른 가로줄로(B-4e) — 가로줄 모드에서만 있다 · 열 때 센다. */
  readonly lanes: () => readonly { readonly key: string; readonly label: string; readonly go: () => void }[]
  readonly up: DropTarget | null
  readonly down: DropTarget | null
}

/** 카드의 행 메뉴(RW-1)에 쓰는 것 — 서는 항목 · 주소 · 복제 · 휴지통 · 알림. 보드가 카드마다 만든다(`cardMenu`). */
export type CardMenu = {
  readonly items: readonly RowMenuItem[]
  readonly fullHref: string
  readonly peekHref: string | null
  readonly onDuplicate: () => void
  readonly onTrash: () => void
  readonly onNotice: (message: string) => void
  readonly onError: (message: string) => void
}

/**
 * 카드 메뉴(RW-1 · 정본 [보강 RW-1] ④) — 카드의 `···` 단추가 연다. 앞에 **끌지 않고 옮기기**(10m-2 · WCAG 2.5.7 끌기 동작의 대안 · 2.1.1 키보드)가
 * 있다: 같은 열의 위 · 아래(수동 순서일 때) · 다른 열마다(그 열의 맨 뒤) · 다른 가로줄로(B-4e). 끌기와 같은 자리라 같은 요청으로 간다(`commitMove`).
 * 그 뒤에 행 메뉴(열기 · 복제 · 링크 복사 · 휴지통으로 — `row-menu-button.tsx`)가 선다. 옮길 수 없는 카드(정렬 · 권한)는 행 메뉴만이다.
 *
 * 목록은 몸으로 내보낸 층이다(`AnchoredLayer`) — 그래서 DOM 의 탭 순서가 단추 뒤로 이어지지 않는다. 열 때 첫 항목에 포커스를 두고,
 * Esc 는 단추로 돌려준다 · 포커스가 층과 단추 밖으로 나가면 닫는다 · 바깥을 누르면 닫는다(`RowMenuButton`).
 */
function CardMenuButton({
  title,
  move,
  onMove,
  menu,
  onEdit,
}: {
  title: string
  move: CardMove | null
  onMove: (target: DropTarget) => void
  menu: CardMenu
  /** "속성 고치기"(EC-1 · 키보드로 여는 길) — 없으면 그 항목이 서지 않는다. */
  onEdit: (() => void) | null
}) {
  const item = 'flex w-full items-center rounded px-2 py-1.5 text-left hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none dark:hover:bg-neutral-800 dark:focus:bg-neutral-800'
  return (
    <RowMenuButton
      testId="db-card-move"
      label={`${title} 메뉴`}
      text="···"
      className="rounded border border-neutral-200 bg-white px-1.5 text-xs text-neutral-500 opacity-0 hover:bg-neutral-50 focus:opacity-100 group-hover/title:opacity-100 touch:opacity-100 aria-expanded:opacity-100 dark:border-neutral-700 dark:bg-neutral-900"
      items={menu.items}
      fullHref={menu.fullHref}
      peekHref={menu.peekHref}
      onDuplicate={menu.onDuplicate}
      onTrash={menu.onTrash}
      onNotice={menu.onNotice}
      onError={menu.onError}
      extra={
        move === null && onEdit === null
          ? undefined
          : (close) => {
              // 속성 고치기(EC-1) — 카드의 연필과 같은 팝오버를 연다(키보드 · 연필이 안 보이는 화면의 길)
              const editItem =
                onEdit === null ? null : (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-card-edit-menu"
                    className={item}
                    onClick={() => {
                      close()
                      onEdit()
                    }}
                  >
                    ✎ 속성 고치기
                  </button>
                )
              if (move === null) return editItem
              // 다른 가로줄(B-4e) — 열 때 센다(이 함수는 층이 서 있는 동안에만 그린다)
              const lanes = move.lanes()
              const pick = (target: DropTarget) => {
                close()
                onMove(target)
              }
              return (
                <>
                {editItem}
                <div role="group" aria-label={`${title} 옮길 자리`} data-testid="db-card-move-menu">
                  {move.up !== null && (
                    <button type="button" role="menuitem" data-testid="db-card-move-up" className={item} onClick={() => pick(move.up!)}>
                      ↑ 위로
                    </button>
                  )}
                  {move.down !== null && (
                    <button type="button" role="menuitem" data-testid="db-card-move-down" className={item} onClick={() => pick(move.down!)}>
                      ↓ 아래로
                    </button>
                  )}
                  {move.others.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      role="menuitem"
                      data-testid="db-card-move-to"
                      data-group-key={o.key}
                      className={item}
                      onClick={() => pick(o.target)}
                    >
                      → {o.label}
                    </button>
                  ))}
                  {lanes.length > 0 && (
                    <p aria-hidden className="px-2 pb-0.5 pt-1.5 text-xs text-neutral-400">
                      다른 가로줄로
                    </p>
                  )}
                  {lanes.map((l) => (
                    <button
                      key={`lane:${l.key}`}
                      type="button"
                      role="menuitem"
                      data-testid="db-card-move-lane"
                      data-lane-key={l.key}
                      aria-label={`가로줄 ${l.label} — 같은 열의 맨 뒤로`}
                      className={item}
                      onClick={() => {
                        close()
                        l.go()
                      }}
                    >
                      ↳ {l.label}
                    </button>
                  ))}
                </div>
                </>
              )
            }
      }
    />
  )
}
