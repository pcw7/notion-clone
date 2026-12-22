'use client'

/**
 * 사이드바 항목 메뉴 — 줄의 `···` · 오른쪽 클릭 · Shift+F10 / 메뉴 키 (SM-1 · F-02-03 · F-07-16)
 *
 * 정본: [보강 SM-1]
 *
 * 이 파일은 **지연 로드**다(`sidebar.tsx` 의 `SidebarItemMenu`) — 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에 들어 있어 예산이 빠듯하다. 메뉴 ·
 * 이름 상자 · 옮기기 고르개는 줄에 처음 마우스가 오르거나 메뉴를 처음 열 때 받는다.
 *
 * 메뉴는 사이드바에 **하나**다 — 줄마다 상태 · 듣는 이를 달지 않는다(`sidebar.tsx` 가 열린 줄의 요청 하나를 쥔다). 무엇을 할 수 있는지는 **열 때 묻는다**
 * (`GET …/pages/{id}/menu` — 한 번에 · `lib/nav/sidebar-menu.ts`). 묻는 동안에도 링크 복사 · 새 탭에서 열기는 바로 서고, 나머지 자리는 비워 둬 답이 올 때
 * 줄이 튀지 않는다. 할 수 없는 항목은 서지 않는다(답이 없는 오프라인 · 실패 포함 — 그때는 두 항목뿐이다).
 *
 * 한 층에 한 모습만 선다 — 메뉴 → (이름 바꾸기 · 옮기기). 이름 상자는 줄 곁에 · 옮기기 고르개(`MovePicker`)는 메뉴 자리에 뜬다. 페이지 화면과 같은 명령 ·
 * 같은 확인을 거친다(휴지통의 하위 페이지 확인 · 옮기기의 미리보기 확인) — 건너뛰는 길이 없다.
 *
 * 키보드 — 연 직후 포커스는 메뉴 상자에 있다. ↑ ↓ Home End 로 항목 사이를 옮긴다. Esc 는 닫고 연 줄로 포커스를 돌려준다 · Tab 으로 빠져나가도 닫는다.
 * 안의 키는 여기서 멈춘다(사이드바의 단축키 · 서랍 닫기로 번지지 않게).
 */

import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'

import { DATABASE_GLYPH, type PageIcon } from '@/lib/block/page-icon'
import { copyText } from '@/lib/editor/copy-text'
import type { SidebarMenuView } from '@/lib/nav/sidebar-menu'
import { nextMenuIndex } from '@/lib/ui/menu-nav'
import { AnchoredLayer } from './anchored-layer'
import { renameDatabase } from './db/[databaseId]/table-api'
import { PageIconView } from './page-icon-view'

// 옮기기 고르개는 "옮기기" 를 누른 뒤에야 받는다 — 줄에 올리면 메뉴와 함께 미리 받는 길이 있다(`warmItemMenu`)
const MovePicker = dynamic(() => import('./[pageId]/move-picker').then((m) => m.MovePicker))

/** 화면 좌표의 사각형 — 점이면 너비 · 높이가 0 이다. */
export type MenuBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

export type ItemMenuRequest = {
  readonly id: string
  readonly kind: 'page' | 'database'
  /** 줄에 보이는 이름 · 아이콘 — 이름 상자의 처음 값 · 메뉴 이름표(답이 오기 전에도 서야 한다). */
  readonly title: string
  readonly icon: PageIcon | null
  /** 메뉴의 기준 — `···` 단추의 사각형 · 오른쪽 클릭의 점. */
  readonly at: MenuBox
  /** 줄의 사각형 — 이름 상자가 줄 곁에 선다. */
  readonly row: MenuBox
  /** 닫을 때 포커스를 돌려줄 곳(줄의 링크). */
  readonly returnFocus: HTMLElement | null
}

export type SidebarItemMenuProps = {
  readonly workspaceId: string
  readonly request: ItemMenuRequest
  /** `refocus` 면 연 줄로 포커스를 돌려준다(Esc · Tab · 항목을 골랐을 때). 바깥을 눌러 닫으면 거짓. */
  readonly onClose: (refocus: boolean) => void
  /** 지금 열려 있는 화면이 이 항목이거나 그 조상(이 항목의 밑)인가 — 지운 뒤 화면이 어디로 갈지 정한다. */
  /** 지금 열린 화면이 이 항목이거나 그 밑인가 — 지우기 **전에** 묻는다(지운 뒤에는 조상 줄이 사라진다) */
  readonly isCurrentOrAncestor: (id: string) => Promise<boolean>

  /** 복제 — 사이드바의 복제(원본 바로 뒤 · 빠진 것이 있으면 멈춰서 말한다)를 그대로 쓴다. */
  readonly onDuplicate: (id: string, kind: 'page' | 'database') => void
  /** 사이드바 아래 한 줄. */
  readonly onNote: (text: string, tone: 'status' | 'error') => void
}

type Load = { readonly status: 'loading' } | { readonly status: 'ready'; readonly view: SidebarMenuView } | { readonly status: 'error'; readonly message: string }

const UNTITLED = '제목 없음'
const JSON_HEADERS = { 'content-type': 'application/json' }

/** 메뉴 줄 — 페이지 메뉴(`page-menu.tsx`)와 같은 모양(28px · 둥글기 6px · 글자 14px). 포커스는 호버와 같은 바탕이다. */
const ITEM =
  'flex h-7 w-full items-center gap-2 whitespace-nowrap rounded-md px-2 text-left text-sm text-[rgb(44,44,43)] hover:bg-[rgba(33,27,23,0.05)] focus:bg-[rgba(33,27,23,0.05)] focus:outline-none disabled:opacity-40 dark:text-neutral-200 dark:hover:bg-white/5 dark:focus:bg-white/5'

export function SidebarItemMenu(props: SidebarItemMenuProps) {
  const { workspaceId, request, onClose } = props
  const router = useRouter()
  const [load, setLoad] = useState<Load>({ status: 'loading' })
  const [mode, setMode] = useState<'menu' | 'rename' | 'move'>('menu')
  const [filter, setFilter] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  /** 열려 있는 이름 상자의 저장 — 바깥 누르기가 부른다. */
  const renameCommit = useRef<((refocus: boolean) => Promise<void>) | null>(null)

  // 열 때 한 번 묻는다 — 닫히면(또는 다른 줄로 옮겨 가면) 늦게 온 답은 버린다
  useEffect(() => {
    const abort = new AbortController()
    void (async () => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/pages/${request.id}/menu`, { signal: abort.signal, cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as { menu?: SidebarMenuView }
        if (abort.signal.aborted) return
        if (!res.ok || data.menu === undefined) {
          setLoad({ status: 'error', message: res.status === 404 ? '이 항목을 볼 수 없습니다. 지워졌거나 권한이 바뀌었을 수 있습니다.' : '메뉴를 불러오지 못했습니다.' })
          return
        }
        setLoad({ status: 'ready', view: data.menu })
      } catch {
        if (abort.signal.aborted) return
        setLoad({ status: 'error', message: typeof navigator !== 'undefined' && navigator.onLine === false ? '오프라인입니다 — 링크 복사와 새 탭에서 열기만 됩니다.' : '메뉴를 불러오지 못했습니다. 연결을 확인하세요.' })
      }
    })()
    return () => abort.abort()
  }, [workspaceId, request.id])

  // 바깥을 누르면 닫는다 — 같은 줄의 `···` 는 그 단추의 클릭이 열고 닫는다(여기서 먼저 닫으면 같은 클릭이 다시 연다)
  useEffect(() => {
    const onDown = (event: MouseEvent) => {
      const target = event.target as Element
      if (rootRef.current?.contains(target) === true) return
      if (target.closest?.('[data-item-menu-trigger]') != null) return
      // 이름 상자가 열려 있으면 바깥 누르기는 **저장**이다(끝나면 상자가 스스로 닫는다 · 거절이면 열어 둔다)
      if (renameCommit.current !== null) {
        void renameCommit.current(false)
        return
      }
      onClose(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [onClose])

  const href = request.kind === 'database' ? `/w/${workspaceId}/db/${request.id}` : `/w/${workspaceId}/${request.id}`
  const view = load.status === 'ready' ? load.view : null
  const label = request.title || UNTITLED
  // 옮길 수 있는 사람에게는 고르개를 미리 받아 둔다 — "옮기기" 를 누르면 바로 선다
  const canMove = view?.canMove === true
  useEffect(() => {
    if (canMove) void import('./[pageId]/move-picker').catch(() => undefined)
  }, [canMove])

  const copyLink = async () => {
    onClose(true)
    const ok = await copyText(new URL(href, window.location.origin).toString())
    props.onNote(ok ? '링크를 복사했습니다.' : '링크를 복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았습니다.', ok ? 'status' : 'error')
  }

  const toggleFavorite = async () => {
    if (view === null || view.favorite === null) return
    onClose(true)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${request.id}/favorite`, { method: view.favorite ? 'DELETE' : 'POST' })
      if (!res.ok) {
        props.onNote('즐겨찾기를 바꾸지 못했습니다.', 'error')
        return
      }
      router.refresh()
    } catch {
      props.onNote('즐겨찾기를 바꾸지 못했습니다. 연결을 확인하세요.', 'error')
    }
  }

  /** 휴지통으로 — 페이지 화면의 삭제와 같은 확인(하위 페이지가 함께 간다) · 같은 명령. 열려 있는 화면이 지운 것이면 그 부모로 간다. */
  const trash = async () => {
    if (view === null || !view.canTrash) return
    if (view.childCount > 0 && !window.confirm(`하위 페이지 ${view.childCount}개도 함께 휴지통으로 이동합니다. 계속할까요?`)) return
    onClose(true)
    try {
      const inside = await props.isCurrentOrAncestor(request.id)
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${request.id}/trash`, { method: 'POST' })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: unknown }
        props.onNote(typeof data.message === 'string' ? data.message : '삭제하지 못했습니다.', 'error')
        return
      }
      if (inside) router.push(view.returnTo === null ? `/w/${workspaceId}` : `/w/${workspaceId}/${view.returnTo}`)
      router.refresh()
    } catch {
      props.onNote('삭제하지 못했습니다. 연결을 확인하세요.', 'error')
    }
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // 안의 키는 메뉴의 것이다 — 사이드바의 단축키 · 서랍 닫기로 번지지 않게
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      onClose(true)
      return
    }
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])]
    const next = nextMenuIndex(items.indexOf(document.activeElement as HTMLElement), items.length, event.key)
    if (next === null) return
    event.preventDefault()
    items[next]?.focus()
  }

  // 한 번에 한 모습 — 메뉴 · 이름 상자 · 옮기기 고르개 모두 같은 기준점(점 상자)에 붙는다. 이름 상자는 줄 곁, 나머지는 눌린 자리
  const anchor = mode === 'rename' ? request.row : request.at

  return (
    <span aria-hidden style={{ position: 'fixed', left: anchor.x, top: anchor.y, width: anchor.width, height: mode === 'rename' ? 0 : anchor.height }}>
      {/* 이름 상자는 줄 위에 겹쳐 선다(기준 상자의 높이 0 · 간격 0 → 줄의 윗선에서 시작) */}
      <AnchoredLayer align="start" gap={mode === 'rename' ? 0 : 4}>
        <div ref={rootRef} data-testid="sidebar-item-layer" data-item-id={request.id} data-mode={mode} onContextMenu={(event) => event.preventDefault()}>
          {mode === 'menu' && (
            <MenuBody
              label={label}
              load={load}
              view={view}
              href={href}
              onKeyDown={onKeyDown}
              onClose={onClose}
              onCopy={() => void copyLink()}
              onFavorite={() => void toggleFavorite()}
              onDuplicate={() => {
                onClose(true)
                props.onDuplicate(request.id, request.kind)
              }}
              onRename={() => setMode('rename')}
              onMove={() => setMode('move')}
              onTrash={() => void trash()}
            />
          )}
          {mode === 'rename' && (
            <RenameBox
              workspaceId={workspaceId}
              request={request}
              commitRef={renameCommit}
              onClose={onClose}
              onRenamed={() => {
                router.refresh()
              }}
            />
          )}
          {mode === 'move' && view !== null && view.move !== null && (
            <div
              data-testid="sidebar-move"
              onKeyDown={(event) => {
                event.stopPropagation()
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  onClose(true)
                }
              }}
              onBlur={(event) => {
                // 고르개 밖으로 포커스가 나가면(Tab) 닫는다 — 안에서 옮겨 다니는 것은 그대로
                const to = event.relatedTarget as Node | null
                if (to !== null && !event.currentTarget.contains(to)) onClose(false)
              }}
            >
              <MovePicker
                workspaceId={workspaceId}
                pageId={request.id}
                kind={request.kind}
                inMenu={false}
                bare
                currentParentId={view.move.currentParentId}
                currentTeamspaceId={view.move.currentTeamspaceId}
                currentPrivate={view.move.currentPrivate}
                teamspaces={view.move.teamspaces}
                filter={filter}
                onFilter={setFilter}
                onDone={() => onClose(true)}
              />
            </div>
          )}
        </div>
      </AnchoredLayer>
    </span>
  )
}

function Divider() {
  return <div role="separator" className="my-1 h-px bg-neutral-200 dark:bg-neutral-700" />
}

/** 답이 오기 전의 빈 자리 — 같은 높이라 답이 올 때 줄이 튀지 않는다. */
function Ghost() {
  return <div aria-hidden data-testid="sidebar-menu-ghost" className="h-7" />
}

function Item({ testId, onClick, children }: { readonly testId: string; readonly onClick: () => void; readonly children: ReactNode }) {
  return (
    <button type="button" role="menuitem" data-testid={testId} onClick={onClick} className={ITEM}>
      {children}
    </button>
  )
}

function MenuBody({
  label,
  load,
  view,
  href,
  onKeyDown,
  onClose,
  onCopy,
  onFavorite,
  onDuplicate,
  onRename,
  onMove,
  onTrash,
}: {
  readonly label: string
  readonly load: Load
  readonly view: SidebarMenuView | null
  readonly href: string
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  readonly onClose: (refocus: boolean) => void
  readonly onCopy: () => void
  readonly onFavorite: () => void
  readonly onDuplicate: () => void
  readonly onRename: () => void
  readonly onMove: () => void
  readonly onTrash: () => void
}) {
  const menuRef = useRef<HTMLDivElement>(null)
  // 연 직후 포커스는 메뉴 상자 — 키보드는 ↓ 로 첫 항목에 간다. 층이 놓인 뒤라 바로 받을 수 있다
  useEffect(() => {
    menuRef.current?.focus({ preventScroll: true })
  }, [])
  const loading = load.status === 'loading'
  return (
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      aria-label={`${label} 메뉴`}
      aria-busy={loading || undefined}
      data-testid="sidebar-item-menu"
      data-state={load.status}
      onKeyDown={onKeyDown}
      className="w-64 max-w-[calc(100vw-1rem)] popover-surface p-1 text-left text-sm font-normal outline-none dark:bg-neutral-950"
    >
      {loading && (
        <>
          <Ghost />
          <Divider />
        </>
      )}
      {view !== null && view.favorite !== null && (
        <>
          <Item testId="sidebar-menu-favorite" onClick={onFavorite}>
            {view.favorite ? '즐겨찾기에서 제거' : '즐겨찾기에 추가'}
          </Item>
          <Divider />
        </>
      )}
      <Item testId="sidebar-menu-copy-link" onClick={onCopy}>
        링크 복사
      </Item>
      {loading && (
        <>
          <Ghost />
          <Ghost />
          <Ghost />
          <Ghost />
        </>
      )}
      {view?.canDuplicate === true && (
        <Item testId="sidebar-menu-duplicate" onClick={onDuplicate}>
          복제
        </Item>
      )}
      {view?.canRename === true && (
        <Item testId="sidebar-menu-rename" onClick={onRename}>
          이름 바꾸기
        </Item>
      )}
      {view?.canMove === true && (
        <Item testId="sidebar-menu-move" onClick={onMove}>
          옮기기
        </Item>
      )}
      {view?.canTrash === true && (
        <Item testId="sidebar-menu-trash" onClick={onTrash}>
          휴지통으로 이동
        </Item>
      )}
      <Divider />
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        role="menuitem"
        data-testid="sidebar-menu-open-tab"
        onClick={() => onClose(false)}
        className={ITEM}
      >
        새 탭에서 열기
      </a>
      {load.status === 'error' && (
        <p role="alert" data-testid="sidebar-menu-error" className="px-2 py-1.5 text-xs text-red-600">
          {load.message}
        </p>
      )}
      {(loading || view !== null) && <Divider />}
      {loading && <div aria-hidden className="h-5" />}
      {view !== null && (
        <p data-testid="sidebar-menu-last-edit" title={view.lastEdit.title} className="px-2 py-1 text-xs text-neutral-400">
          {view.lastEdit.text}
        </p>
      )}
    </div>
  )
}

/**
 * 이름 바꾸기 상자 — 줄 곁에 · 아이콘(그림만) + 이름 칸. 열리면 모두 선택한다.
 * Enter · 바깥 누르기(포커스가 나감) = 저장 · Esc = 그만둠. **조합 중의 Enter 는 저장하지 않는다**(한글의 마지막 글자가 사라진다 — 제목 칸과 같다).
 * 거절되면(잠김 · 권한) 서버의 말을 그대로 보이고 상자를 연 채로 둔다.
 */
function RenameBox({
  workspaceId,
  request,
  commitRef,
  onClose,
  onRenamed,
}: {
  readonly workspaceId: string
  readonly request: ItemMenuRequest
  readonly commitRef: { current: ((refocus: boolean) => Promise<void>) | null }
  readonly onClose: (refocus: boolean) => void
  readonly onRenamed: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  /** 저장 중이거나 그만뒀다 — 이어서 오는 blur 가 다시 저장하지 않게. */
  const settled = useRef(false)

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  const commit = async (refocus: boolean): Promise<void> => {
    if (settled.current) return
    const input = inputRef.current
    if (input === null) return
    const next = input.value.replace(/\s+/g, ' ').trim()
    if (next === request.title.trim()) {
      settled.current = true
      onClose(refocus)
      return
    }
    settled.current = true
    const message = await save(workspaceId, request, next)
    if (message !== null) {
      // 거절 — 상자를 연 채로 말한다. 다시 고쳐 저장할 수 있다
      settled.current = false
      setError(message)
      inputRef.current?.focus()
      return
    }
    onRenamed()
    onClose(refocus)
  }
  // 바깥 누르기가 이 저장을 부른다 — 렌더마다 최신 것으로
  useEffect(() => {
    commitRef.current = commit
    return () => {
      commitRef.current = null
    }
  })

  return (
    <div data-testid="sidebar-rename" className="w-64 max-w-[calc(100vw-1rem)] popover-surface p-1.5 text-sm dark:bg-neutral-950">
      <div className="flex items-center gap-1.5">
        <span aria-hidden data-testid="sidebar-rename-icon" className="flex size-6 flex-none items-center justify-center rounded text-neutral-500">
          <PageIconView icon={request.icon} fallback glyph={request.kind === 'database' ? DATABASE_GLYPH : undefined} />
        </span>
        <input
          ref={inputRef}
          data-testid="sidebar-rename-input"
          defaultValue={request.title}
          aria-label={`${request.title || UNTITLED} 이름 바꾸기`}
          placeholder={UNTITLED}
          maxLength={200}
          onKeyDown={(event) => {
            event.stopPropagation()
            // 조합 중의 Enter 는 조합 확정이다 — 가로채면 마지막 글자가 사라진다
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              event.preventDefault()
              void commit(true)
            } else if (event.key === 'Escape') {
              event.preventDefault()
              settled.current = true
              onClose(true)
            }
          }}
          onBlur={() => void commit(false)}
          className="min-w-0 flex-1 rounded border border-neutral-300 bg-transparent px-2 py-1 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:focus:border-neutral-300"
        />
      </div>
      {error !== null && (
        <p role="alert" data-testid="sidebar-rename-error" className="px-1 pt-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}

/** 저장 — 페이지는 제목 라우트 · 데이터베이스는 이름 라우트(전부터 있는 길). 거절이면 서버의 말(없으면 한 줄), 되면 null. */
async function save(workspaceId: string, request: ItemMenuRequest, name: string): Promise<string | null> {
  try {
    if (request.kind === 'database') {
      const result = await renameDatabase(workspaceId, request.id, name)
      return result.ok ? null : result.message
    }
    const res = await fetch(`/api/workspaces/${workspaceId}/pages/${request.id}`, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify({ title: name }) })
    if (res.ok) return null
    const data = (await res.json().catch(() => ({}))) as { message?: unknown }
    return typeof data.message === 'string' ? data.message : '이름을 바꾸지 못했습니다.'
  } catch {
    return '연결에 실패했습니다.'
  }
}
