'use client'

/**
 * 사이드바의 구역 — 머리(접기 · `···`) · 몸 · 평평한 목록(즐겨찾기 · 최근) (HC-9 에서 `sidebar.tsx` 에서 나눴다)
 */

import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import Link from '@/app/link'
import dynamic from 'next/dynamic'
import { ChevronRight } from 'lucide-react'

import { SECTION_LABELS, type SectionKey } from '@/lib/nav/sidebar-sections'
import { TAB_DRAG_THRESHOLD, tabDropBefore, tabDropLineX, type TabBox } from '@/lib/database/tab-drag'
import { sectionCount, sectionCountLabel, visibleRowCount, type NavSectionKey, type SectionCounts } from '@/lib/nav/section-count'
import { SIDEBAR_ROW_CURRENT, SIDEBAR_SECTION_HEAD } from './sidebar-style'
import { PageIconView } from './page-icon-view'
import { containsAcrossLayers } from './anchored-layer'
import { ItemMenuContext, ItemMenuTrigger, UNTITLED, type ItemMenuItem } from './sidebar-tree'
import type { NavRow } from './sidebar'

// 구역 머리의 `···` 메뉴(SS-1) — 눌러서 연 뒤에야 선다
const SidebarSectionMenu = dynamic(() => import('./sidebar-section-menu').then((m) => m.SidebarSectionMenu))
export const warmSectionMenu = (): void => {
  void import('./sidebar-section-menu').catch(() => undefined)
}

export type SectionHeadState = {
  section: SectionKey
  collapsed: boolean
  /** 접힌 구역 안에 지금 연 페이지가 있는가 — 머리를 진하게. */
  currentInside: boolean
  /** 끌어 놓을 수 있는 구역 — 접힌 머리에 `data-section-spring` 을 단다. */
  springs: boolean
  canUp: boolean
  canDown: boolean
  /** 마지막 수정순으로 보는가(SS-2) — `recent` 는 늘 연 차례라 `undefined`(고를 수 없다). */
  edited: boolean | undefined
  onSort: (edited: boolean) => void
  onToggle: () => void
  onMove: (direction: -1 | 1) => void
  onHide: () => void
}

/**
 * 구역의 머리(SS-1) — 글자를 누르면 접고 편다 · `···` 는 (표시 개수) · 위로 · 아래로 · 숨기기. `children` 은 구역의 다른 머리 단추(`⌕` · `+` · `▦`) —
 * 접혀 있어도 그대로 선다. 삼각형은 머리의 왼쪽 여백에 놓아 글자 자리가 밀리지 않는다.
 */
export function SectionHead({
  section,
  collapsed,
  currentInside,
  springs,
  canUp,
  canDown,
  edited,
  onSort,
  onToggle,
  onMove,
  onHide,
  count,
  onCount,
  children,
}: SectionHeadState & { count?: number | null; onCount?: (count: number | null) => void; children?: ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const name = SECTION_LABELS[section].name
  const counted = onCount !== undefined
  useEffect(() => {
    if (!menuOpen) return
    // 바깥을 누르면 닫는다 — 메뉴는 몸으로 나간 층이라 층 안의 누르기도 이 자리의 것으로 본다
    const onDown = (event: MouseEvent) => {
      if (menuRef.current !== null && !containsAcrossLayers(menuRef.current, event.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menuOpen])
  const close = (refocus: boolean) => {
    setMenuOpen(false)
    if (refocus) triggerRef.current?.focus()
  }
  return (
    <div className="group/section flex items-center justify-between px-2" data-section-spring={collapsed && springs ? section : undefined}>
      <h2 className={SIDEBAR_SECTION_HEAD}>
        <button
          type="button"
          data-section-toggle={section}
          aria-expanded={!collapsed}
          aria-controls={`nav-section-${section}`}
          // 마지막 수정순임을 머리에서 알린다(SS-2) — `title` 이 접근성 설명도 된다(이름은 글자)
          title={edited ? '마지막 수정순' : undefined}
          data-current-inside={collapsed && currentInside ? '' : undefined}
          onClick={onToggle}
          className={`relative rounded${collapsed && currentInside ? ' font-semibold text-[rgb(44,44,43)] dark:text-[#f0efed]' : ''}`}
        >
          <ChevronRight
            aria-hidden
            data-testid="section-chevron"
            className={`absolute right-full top-1/2 size-2.5 -translate-y-1/2 ${collapsed ? '' : 'rotate-90 opacity-0 group-focus-within/section:opacity-100 group-hover/section:opacity-100'}`}
            strokeWidth={3}
          />
          <span>{name}</span>
        </button>
      </h2>
      <span className="flex items-center">
        {children}
        <span ref={menuRef} className="relative">
          <button
            ref={triggerRef}
            type="button"
            data-section-menu={section}
            data-testid={`${counted ? 'nav-count' : 'section-menu'}-${section}`}
            aria-label={`${name} 구역 메뉴${counted ? ` — 표시 개수 ${sectionCountLabel(count ?? null)}` : ''}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onPointerEnter={warmSectionMenu}
            onFocus={warmSectionMenu}
            onClick={() => setMenuOpen((open) => !open)}
            className={`rounded px-1 text-xs text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 focus:opacity-100 group-hover/section:opacity-100 touch:opacity-100 dark:hover:bg-neutral-800 ${menuOpen ? 'opacity-100' : 'opacity-0'}`}
          >
            ···
          </button>
          {menuOpen && (
            <SidebarSectionMenu
              label={name}
              testId={counted ? `nav-count-menu-${section}` : `section-menu-layer-${section}`}
              count={count}
              onCount={onCount}
              edited={edited}
              onSort={(next) => {
                close(true)
                onSort(next)
              }}
              canUp={canUp}
              canDown={canDown}
              onMove={(direction) => {
                setMenuOpen(false)
                onMove(direction)
              }}
              onHide={() => {
                setMenuOpen(false)
                onHide()
              }}
              onClose={close}
            />
          )}
        </span>
      </span>
    </div>
  )
}

/** 구역의 몸 — 접혀 있으면 줄을 그리지 않는다(머리의 `aria-controls` 가 가리키는 칸은 남는다). */
export function SectionBody({ section, collapsed, children }: { section: SectionKey; collapsed: boolean; children: ReactNode }) {
  return (
    <div id={`nav-section-${section}`} hidden={collapsed} className={collapsed ? undefined : 'flex flex-col gap-0.5'}>
      {collapsed ? null : children}
    </div>
  )
}

/**
 * 사이드바의 한 섹션(즐겨찾기 · 최근).
 *
 * 트리가 아니라 **평평한 목록**이다 — 정본 F-07-16 이 상단 진입점과 트리 섹션을
 * 성격이 다른 두 층으로 나눈 그대로다. 여기에 펼침/접힘을 넣으면 트리와 같은
 * 상태를 두 벌 관리하게 된다.
 *
 * `onMove` 가 있으면(즐겨찾기 · 10n-57) 줄을 끌어 순서를 바꾼다 — 뷰 탭 끌기(10n-19)와 같은 규칙을 세로로(`tabDropBefore` 에 위 · 높이를
 * 넘긴다). 끌 수 없는 손을 위해 Alt+↑ · Alt+↓ 도. 놓으면 서버가 새 목록을 줄 때까지 그 차례로 먼저 그린다. 마지막 수정순(SS-2)이면 옮기지 못하고
 * Alt+↑ · ↓ 는 까닭을 말한다(`onRefused`).
 */
export function NavSection({
  head,
  label,
  rows,
  workspaceId,
  currentPageId,
  onMove,
  onRefused,
  countKey,
  counts,
  onCount,
}: {
  head: SectionHeadState
  label: string
  rows: NavRow[]
  workspaceId: string
  currentPageId: string | null
  onMove?: (id: string, before: string | null) => Promise<boolean>
  onRefused?: () => void
  /** 표시 개수를 고를 수 있는 섹션(10n-68 · HANDOFF §3.2-301) — 머리의 "···" 고르개 · 고른 수까지만 그린다. */
  countKey?: NavSectionKey
  counts?: SectionCounts
  onCount?: (section: NavSectionKey, count: number | null) => void
}) {
  const itemMenu = useContext(ItemMenuContext)
  const listRef = useRef<HTMLUListElement>(null)
  /** 잡은 줄 · 잡은 y · 끌기가 시작됐는가(4px 를 넘었다). */
  const grab = useRef<{ id: string; startY: number; active: boolean } | null>(null)
  /** 끌기를 마친 놓기 뒤의 클릭은 페이지를 열지 않는다. */
  const swallowClick = useRef(false)
  const [dragging, setDragging] = useState<string | null>(null)
  /** 놓일 자리의 가로 줄 — 목록의 위에서 잰 y. */
  const [lineY, setLineY] = useState<number | null>(null)
  /** 옮긴 뒤 서버의 새 목록이 올 때까지의 차례 — 그때의 `rows` 에 매인다(새 `rows` 가 오면 저절로 버려진다 · 효과가 필요 없다). */
  const [pending, setPending] = useState<{ base: NavRow[]; order: readonly string[] } | null>(null)
  /** 서버에 보내는 중 — 그동안은 다음 옮기기를 받지 않는다(차례가 엇갈리지 않게). 목록의 `aria-busy` 로도 알린다. */
  const busy = useRef(false)
  const [moving, setMoving] = useState(false)

  const shown = useMemo(() => {
    if (pending === null || pending.base !== rows) return rows
    const byId = new Map(rows.map((row) => [row.id, row]))
    return pending.order.map((id) => byId.get(id)).filter((row): row is NavRow => row !== undefined)
  }, [pending, rows])

  // 표시 개수(10n-68) — 고른 수까지만 그린다(보이는 줄은 늘 앞쪽이라 키 · 끌기의 차례가 그대로다)
  const count = countKey === undefined ? null : sectionCount(counts ?? {}, countKey)
  const visible = shown.slice(0, visibleRowCount(shown.length, count))
  /** 지금 줄을 옮길 수 있는가 — 마지막 수정순이면 없다(SS-2). */
  const movable = head.edited === true ? undefined : onMove

  const move = async (id: string, before: string | null) => {
    if (movable === undefined || busy.current) return
    const order = shown.map((row) => row.id).filter((other) => other !== id)
    order.splice(before === null ? order.length : order.indexOf(before), 0, id)
    busy.current = true
    setMoving(true)
    setPending({ base: rows, order })
    const ok = await movable(id, before)
    busy.current = false
    setMoving(false)
    if (!ok) setPending(null)
  }

  const boxes = (): TabBox[] =>
    [...(listRef.current?.querySelectorAll<HTMLElement>('[data-nav-id]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.navId ?? '', left: r.top, width: r.height }
    })
  const onRowPointerDown = (event: ReactPointerEvent<HTMLAnchorElement>, id: string) => {
    if (movable === undefined || event.button !== 0 || busy.current) return
    grab.current = { id, startY: event.clientY, active: false }
  }
  useEffect(() => {
    if (movable === undefined) return
    const onPointerMove = (event: PointerEvent) => {
      const g = grab.current
      if (g === null) return
      if (!g.active && Math.abs(event.clientY - g.startY) <= TAB_DRAG_THRESHOLD) return
      if (!g.active) {
        g.active = true
        setDragging(g.id)
      }
      const y = tabDropLineX(boxes(), g.id, event.clientY)
      const top = listRef.current?.getBoundingClientRect().top ?? 0
      setLineY(y === null ? null : y - top)
    }
    const onPointerUp = (event: PointerEvent) => {
      const g = grab.current
      grab.current = null
      if (g === null || !g.active) return
      // 놓기 직후의 클릭만 막는다 — 뷰 탭과 같은 까닭(다른 줄 위에서 놓으면 클릭이 공통 조상에 떨어진다)
      swallowClick.current = true
      setTimeout(() => {
        swallowClick.current = false
      }, 0)
      setDragging(null)
      setLineY(null)
      let before = tabDropBefore(boxes(), g.id, event.clientY)
      // 숨은 줄이 있으면(표시 개수 · 10n-68) 보이는 끝은 첫 숨은 줄의 앞이다 — 맨 뒤로 보내면 숨은 줄들 뒤로 사라진다
      if (before === null && shown.length > visible.length) before = shown[visible.length]!.id
      if (before !== undefined) void move(g.id, before)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  })

  const onRowKeyDown = (event: ReactKeyboardEvent<HTMLAnchorElement>, index: number) => {
    if (onMove === undefined || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    event.preventDefault()
    if (movable === undefined) return onRefused?.()
    const id = shown[index]!.id
    // ↑ 는 바로 위 줄의 앞 · ↓ 는 바로 아래 줄의 다음 줄 앞(없으면 맨 뒤). 끝에서는 그대로다.
    if (event.key === 'ArrowUp' ? index === 0 : index === shown.length - 1) return
    const before = event.key === 'ArrowUp' ? shown[index - 1]!.id : (shown[index + 2]?.id ?? null)
    // 초점은 따로 돌려주지 않는다 — 줄이 DOM 에서 옮겨지며 잠깐 빠져도 React 가 커밋 뒤에 원래 초점으로 돌려준다(e2e 가 본다)
    void move(id, before)
  }

  if (rows.length === 0) return null

  return (
    <section aria-label={label} data-section-key={head.section} className="flex flex-col gap-0.5">
      <SectionHead
        {...head}
        count={countKey === undefined ? undefined : count}
        onCount={countKey === undefined || onCount === undefined ? undefined : (next) => onCount(countKey, next)}
      />
      <SectionBody section={head.section} collapsed={head.collapsed}>
      <ul ref={listRef} aria-busy={moving || undefined} className="relative">
        {lineY !== null && (
          <li aria-hidden data-testid="nav-drop-line" style={{ top: lineY - 1 }} className="pointer-events-none absolute left-0 right-0 h-0.5 bg-blue-500" />
        )}
        {visible.map((row, index) => {
          // 즐겨찾기 · 최근은 페이지만 싣는다(`listFavorites` · `listRecent` — `type = 'page'`)
          const menuItem: ItemMenuItem = { id: row.id, kind: 'page', title: row.title, icon: row.icon }
          return (
            <li
              key={row.id}
              data-menu-row={row.id}
              onContextMenu={(event) => itemMenu?.contextMenu(event, menuItem)}
              className={`group flex h-[30px] items-center rounded-md pr-1 ${
                row.id === currentPageId ? SIDEBAR_ROW_CURRENT : 'text-[rgb(95,94,89)] hover:bg-[rgba(33,27,23,0.05)] dark:text-[rgb(188,186,182)] dark:hover:bg-white/5'
              }${dragging === row.id ? ' opacity-50' : ''}`}
            >
              <Link
                href={`/w/${workspaceId}/${row.id}`}
                aria-current={row.id === currentPageId ? 'page' : undefined}
                data-nav-id={movable === undefined ? undefined : row.id}
                data-dragging={dragging === row.id ? 'true' : undefined}
                aria-keyshortcuts={onMove === undefined ? undefined : 'Alt+ArrowUp Alt+ArrowDown'}
                // 링크의 브라우저 끌기(주소 끌어 놓기)는 끈다 — 줄 끌기와 겹친다
                draggable={onMove === undefined ? undefined : false}
                onPointerEnter={itemMenu?.warm}
                onPointerDown={(event) => onRowPointerDown(event, row.id)}
                onKeyDown={(event) => {
                  if (itemMenu?.keyDown(event, menuItem)) return
                  onRowKeyDown(event, index)
                }}
                onClick={(event) => {
                  if (!swallowClick.current) return
                  swallowClick.current = false
                  event.preventDefault()
                }}
                className="block h-[30px] min-w-0 flex-1 truncate px-2 text-sm leading-[30px]"
              >
                <PageIconView icon={row.icon} fallback className="mr-1 align-[-0.125em]" />
                {row.title || UNTITLED}
              </Link>
              <ItemMenuTrigger item={menuItem} />
            </li>
          )
        })}
      </ul>
      </SectionBody>
    </section>
  )
}
