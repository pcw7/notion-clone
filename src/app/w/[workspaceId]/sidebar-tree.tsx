'use client'

/**
 * 사이드바의 트리 한 줄과 그 줄이 읽는 맥락 — 끌기 · 항목 메뉴 (HC-9 에서 `sidebar.tsx` 에서 나눴다)
 *
 * 맥락을 내려주는 곳은 `Sidebar`(`sidebar.tsx`)다. 즐겨찾기 · 최근의 줄(`sidebar-section.tsx`)도 메뉴의 맥락과 `···` 를 같이 쓴다.
 */

import {
  createContext,
  useContext,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import Link from '@/app/link'
import { ChevronRight } from 'lucide-react'

import { DATABASE_GLYPH, type PageIcon } from '@/lib/block/page-icon'
import { SIDEBAR_ROW_CURRENT } from './sidebar-style'
import { PageIconView } from './page-icon-view'
import type { SidebarLink, SidebarNode } from './sidebar'
import type { TreeDragState } from './sidebar-tree-drag'
import type { MenuBox } from './sidebar-item-menu'

export const UNTITLED = '제목 없음'

export type TreeDragHandlers = {
  warm: () => void
  pointerDown: (event: ReactPointerEvent<HTMLElement>, id: string) => void
  keyDown: (event: ReactKeyboardEvent<HTMLElement>, id: string) => void
  click: (event: { preventDefault: () => void }) => void
}
/** null 이면 끌 수 없는 줄("공유됨") — 핸들러 · 표시가 없다. */
export const TreeDragContext = createContext<{ state: TreeDragState; handlers: TreeDragHandlers } | null>(null)

export type ItemMenuItem = { id: string; kind: 'page' | 'database'; title: string; icon: PageIcon | null }
export type ItemMenuApi = {
  /** 지금 메뉴가 열린 줄 — `···` 를 켜 둔다. */
  openId: string | null
  warm: () => void
  /** 단추 · 키보드는 `toggle`(같은 줄이면 닫는다) · 오른쪽 클릭은 그 자리에 다시 연다. */
  open: (item: ItemMenuItem, from: Element, at: MenuBox | null, toggle: boolean) => void
  contextMenu: (event: ReactMouseEvent<HTMLElement>, item: ItemMenuItem) => void
  /** 메뉴 키 · Shift+F10 이면 열고 참(부르는 쪽이 다른 키 처리를 건너뛴다). */
  keyDown: (event: ReactKeyboardEvent<HTMLElement>, item: ItemMenuItem) => boolean
}
export const ItemMenuContext = createContext<ItemMenuApi | null>(null)

/** 줄 끝의 `···` — 마우스를 올리거나 줄에 초점이 들면 선다(터치는 늘). */
export function ItemMenuTrigger({ item }: { item: ItemMenuItem }) {
  const menu = useContext(ItemMenuContext)
  if (menu === null) return null
  return (
    <button
      type="button"
      data-item-menu-trigger=""
      data-testid="sidebar-item-menu-open"
      aria-haspopup="menu"
      aria-expanded={menu.openId === item.id}
      aria-label={`${item.title || UNTITLED} 메뉴 열기`}
      title="메뉴 (오른쪽 클릭)"
      onPointerEnter={menu.warm}
      onFocus={menu.warm}
      onClick={(event) => {
        const b = event.currentTarget.getBoundingClientRect()
        menu.open(item, event.currentTarget, { x: b.left, y: b.top, width: b.width, height: b.height }, true)
      }}
      className="flex-none rounded px-1 text-sm leading-none text-neutral-400 opacity-0 hover:bg-[rgba(33,27,23,0.08)] group-focus-within:opacity-100 group-hover:opacity-100 focus:opacity-100 aria-expanded:opacity-100 touch:opacity-100 dark:hover:bg-white/10"
    >
      ···
    </button>
  )
}

/** 트리에서 대상까지의 조상 id 들. 현재 페이지가 보이도록 자동으로 펼친다. */
export function ancestorsOf(nodes: readonly SidebarNode[], targetId: string): string[] {
  const walk = (list: readonly SidebarNode[], path: string[]): string[] | null => {
    for (const node of list) {
      if (node.id === targetId) return path
      const found = walk(node.children, [...path, node.id])
      if (found) return found
    }
    return null
  }
  return walk(nodes, []) ?? []
}

/** 그 노드가 이 트리들 안에 있는가. */
export function holdsNode(nodes: readonly SidebarNode[], id: string): boolean {
  return nodes.some((node) => node.id === id || holdsNode(node.children, id))
}

/**
 * 본문의 페이지 링크 줄([보강 LB-2]) — 하위 페이지 줄과 같은 모양에 아이콘의 작은 `↗`. 잎이다: 펼치기 · 끌기 · 놓기(`data-tree-id` 없음) ·
 * `+` · `···` 가 없고, 지금 페이지 표시는 원래 자리의 줄이 한다.
 */
function TreeLinkItem({ link, depth, workspaceId }: { link: SidebarLink; depth: number; workspaceId: string }) {
  const title = link.title || UNTITLED
  return (
    <li>
      <div
        className="flex h-[30px] items-center gap-0.5 rounded-md px-1 text-[rgb(95,94,89)] hover:bg-[rgba(33,27,23,0.05)] dark:text-[rgb(188,186,182)] dark:hover:bg-white/5"
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
      >
        <span className="w-5 flex-none" aria-hidden />
        <Link
          href={link.kind === 'database' ? `/w/${workspaceId}/db/${link.pageId}` : `/w/${workspaceId}/${link.pageId}`}
          data-testid="tree-link"
          aria-label={`${title} — 링크`}
          draggable={false}
          className="min-w-0 flex-1 truncate py-1 text-sm"
        >
          <span className="relative mr-1 inline-block">
            <PageIconView icon={link.icon} fallback glyph={link.kind === 'database' ? DATABASE_GLYPH : undefined} className="align-[-0.125em]" />
            <span aria-hidden className="absolute -bottom-0.5 -right-1 text-[0.65em] font-bold leading-none">
              ↗
            </span>
          </span>
          {title}
        </Link>
      </div>
    </li>
  )
}

export function TreeItem({
  node,
  depth,
  workspaceId,
  currentPageId,
  expanded,
  busy,
  onToggle,
  onAddChild,
}: {
  node: SidebarNode
  depth: number
  workspaceId: string
  currentPageId: string | null
  expanded: ReadonlySet<string>
  busy: boolean
  onToggle: (id: string) => void
  onAddChild: (parentPageId: string) => void
}) {
  const isOpen = expanded.has(node.id)
  const isCurrent = node.id === currentPageId
  // 끌어 놓기(SD-2) — null 이면 끌 수 없는 줄(공유됨)
  const drag = useContext(TreeDragContext)
  const dropZone = drag?.state.drop?.id === node.id ? drag.state.drop.zone : null
  const dragged = drag?.state.dragging === node.id
  // 항목 메뉴(SM-1) — `···` · 오른쪽 클릭 · Shift+F10 / 메뉴 키. 사이드바에 하나뿐인 메뉴를 부른다(줄마다 상태를 달지 않는다)
  const itemMenu = useContext(ItemMenuContext)
  const menuItem: ItemMenuItem = { id: node.id, kind: node.kind, title: node.title, icon: node.icon }
  // 링크([보강 LB-2])는 `at` 번째 자식 앞에 끼운다 — 가지를 아직 못 받았으면 모두 맨 뒤(자식 0) 에 선다
  const linkRows = (from: number, to: number) =>
    node.links
      ?.filter((link) => link.at >= from && link.at < to)
      .map((link) => <TreeLinkItem key={link.blockId} link={link} depth={depth + 1} workspaceId={workspaceId} />)

  return (
    <li>
      <div
        data-menu-row={node.id}
        onContextMenu={(event) => itemMenu?.contextMenu(event, menuItem)}
        data-tree-id={drag === null ? undefined : node.id}
        data-tree-kind={drag === null ? undefined : node.kind}
        data-tree-has-children={drag === null ? undefined : node.hasChildren}
        data-tree-drop={dropZone ?? undefined}
        data-dragging={dragged ? 'true' : undefined}
        className={`group relative flex h-[30px] items-center gap-0.5 rounded-md px-1 text-[rgb(95,94,89)] dark:text-[rgb(188,186,182)] ${
          isCurrent ? SIDEBAR_ROW_CURRENT : 'hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5'
        }${dropZone === 'inside' ? ' ring-2 ring-inset ring-blue-500' : ''}${dragged ? ' opacity-50' : ''}`}
        style={{ paddingLeft: `${depth * 12 + 4}px` }}
      >
        {(dropZone === 'before' || dropZone === 'after') && (
          <span
            aria-hidden
            data-testid="tree-drop-line"
            data-zone={dropZone}
            style={{ left: `${depth * 12 + 4 + 22}px` }}
            className={`pointer-events-none absolute right-1 z-10 h-0.5 rounded bg-blue-500 ${dropZone === 'before' ? '-top-px' : '-bottom-px'}`}
          />
        )}
        {node.hasChildren || node.links ? (
          <button
            type="button"
            onClick={() => onToggle(node.id)}
            aria-label={isOpen ? '접기' : '펼치기'}
            aria-expanded={isOpen}
            className="flex size-5 flex-none items-center justify-center rounded text-[rgb(142,139,134)] hover:bg-[rgba(33,27,23,0.08)] dark:text-neutral-500 dark:hover:bg-white/10"
          >
            <ChevronRight aria-hidden className={`size-4 transition-transform ${isOpen ? 'rotate-90' : ''}`} strokeWidth={2} />
          </button>
        ) : (
          <span className="w-5 flex-none" aria-hidden />
        )}

        <Link
          href={node.kind === 'database' ? `/w/${workspaceId}/db/${node.id}` : `/w/${workspaceId}/${node.id}`}
          aria-current={isCurrent ? 'page' : undefined}
          aria-keyshortcuts={drag === null ? undefined : 'Alt+ArrowUp Alt+ArrowDown'}
          // 링크의 브라우저 끌기(주소 끌어 놓기)는 끈다 — 줄 끌기와 겹친다
          draggable={drag === null ? undefined : false}
          onPointerEnter={() => {
            drag?.handlers.warm()
            itemMenu?.warm()
          }}
          onPointerDown={drag === null ? undefined : (event) => drag.handlers.pointerDown(event, node.id)}
          onKeyDown={(event) => {
            if (itemMenu?.keyDown(event, menuItem)) return
            drag?.handlers.keyDown(event, node.id)
          }}
          onClick={drag?.handlers.click}
          className="min-w-0 flex-1 truncate py-1 text-sm"
        >
          <PageIconView
            icon={node.icon}
            fallback
            glyph={node.kind === 'database' ? DATABASE_GLYPH : undefined}
            className="mr-1 align-[-0.125em]"
          />
          {node.title || UNTITLED}
        </Link>

        <ItemMenuTrigger item={menuItem} />

        {/* 데이터베이스 아래에는 하위 페이지를 만들지 않는다 — 그 자리는 표의 행이다. */}
        {node.kind === 'page' && node.canAddChild && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAddChild(node.id)}
            aria-label={`${node.title || UNTITLED} 아래에 페이지 추가`}
            title="하위 페이지 추가"
            className="flex-none px-1 text-sm text-neutral-400 opacity-0 group-hover:opacity-100 touch:not-disabled:opacity-100 focus:opacity-100 disabled:opacity-30"
          >
            +
          </button>
        )}

      </div>

      {isOpen && (node.children.length > 0 || node.links) && (
        <ul>
          {node.children.flatMap((child, i) => [
            linkRows(i, i + 1),
            <TreeItem
              key={child.id}
              node={child}
              depth={depth + 1}
              workspaceId={workspaceId}
              currentPageId={currentPageId}
              expanded={expanded}
              busy={busy}
              onToggle={onToggle}
              onAddChild={onAddChild}
            />,
          ])}
          {linkRows(node.children.length, Infinity)}
        </ul>
      )}
      {/* 펼쳤는데 아직 받지 않은 가지(SL-3) — 자식 줄과 같은 들여쓰기 */}
      {isOpen && node.more && (
        <p role="status" data-testid="tree-branch-state" className="flex min-h-[30px] items-center gap-0.5 px-1 text-xs text-neutral-400" style={{ paddingLeft: `${(depth + 1) * 12 + 4}px` }}>
          <span className="w-5 flex-none" aria-hidden />
          {node.failed ? '불러오지 못했습니다 — 접었다 펴면 다시 시도합니다' : '불러오는 중…'}
        </p>
      )}
    </li>
  )
}
