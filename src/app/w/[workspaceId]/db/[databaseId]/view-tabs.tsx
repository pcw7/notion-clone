'use client'

/**
 * 뷰 탭 — 고르기 · 만들기 · 종류 바꾸기 (F-04-01 뷰 컨테이너 · 보드 4b조각)
 *
 * W8 은 **고르기만** 했다(뷰 타입이 table 하나라 두 번째 뷰를 만들 이유가 약했다). 보드가 들어오며 만들 이유가 생겼다.
 *
 * 만들기 · 종류 바꾸기는 `edit_structure` 다 — F-04-01: *"`+` 버튼과 탭 컨텍스트 메뉴는 렌더하지 않는다(비활성 표시보다
 * 미노출이 안전)."* 보드를 만드는데 그룹으로 삼을 속성이 없으면 서버가 `group_required` 로 거부한다(HANDOFF §3.2-27) —
 * 여기서 select 속성을 대신 만들지 않고 그 이유를 보여준다.
 *
 * 만든 뷰로는 `?v=` 로 옮긴다(`router.push`). 종류를 바꾸면 같은 주소에서 서버 렌더를 다시 받는다(`router.refresh`) —
 * `page.tsx` 가 종류에 따라 표 · 보드를 고른다. 이름 바꾸기는 아직 없다.
 *
 * 뷰 지우기(8e-3b) — 뷰 메뉴에서 고르면 메뉴 안에서 한 번 더 묻는다. 데이터베이스에 뷰가 하나뿐이면 서지 않는다(그릴 것이 없어진다).
 * **그 소스를 보는 마지막 뷰**면 뷰만 지울 수 없다(소스마다 뷰가 적어도 하나 — `deleteView` 의 `last_view`). 노션처럼 *"Delete the view
 * and the data source"* 를 묻는다 — 소스를 휴지통으로 보내면(8e-3a) 그 뷰는 숨겨지고, 휴지통에서 되살리면 함께 돌아온다. 노션의 "뷰만
 * 지우기"(주인 없는 소스를 남기기)는 두지 않는다 — 뷰가 없는 소스는 어느 탭에서도 열 수 없다. 지우면 데이터베이스의 첫 뷰로 옮긴다.
 *
 * 탭 옮기기(10n-18 · F-04-01 *"탭 드래그 재정렬"*) — 뷰 메뉴의 "왼쪽으로 · 오른쪽으로". 끌기의 대안이 먼저다(키보드로 닿는다 · WCAG
 * 2.5.7). 옮기면 서버 렌더를 다시 부른다(탭 목록은 서버가 순서대로 읽는다).
 *
 * 탭 끌기(10n-19 · 정본 [보강] 뷰 탭 순서 바꾸기 ⑤) — 탭을 잡고 4px 넘게 움직이면 끌기다(그 전에 놓으면 탭을 여는 클릭 그대로). 놓을
 * 자리는 `tab-drag.ts` 가 정하고(가운데를 넘은 탭의 다음) 끄는 동안 그 자리에 세로 줄을 그린다. 끌기를 마친 놓기는 탭을 열지 않는다.
 *
 * 데이터베이스가 소스를 둘 이상 가지면(8e-2 · F-04-23 *"뷰 생성 시 어떤 data source 를 볼지 선택"*) "뷰 추가" 창이 볼 소스를 묻는다 —
 * 처음 값은 지금 뷰의 소스다. 소스가 하나면 묻지 않는다(서버가 그것을 고른다).
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import Link from '@/app/link'
import { useRouter } from 'next/navigation'

import type { MvpViewType, ViewSummary } from '@/lib/database/view'
import { TAB_DRAG_THRESHOLD, tabDropBefore, tabDropLineX, type TabBox } from '@/lib/database/tab-drag'
import { isExportableViewType } from '@/lib/export/view-export-types'
import * as api from './table-api'

/** 탭의 종류 아이콘. 장식이다 — 이름이 곧 종류를 말한다. */
export const VIEW_TYPE_ICON: Readonly<Record<string, string>> = { table: '▦', board: '▥', list: '≡', gallery: '⊞', calendar: '▤', chart: '◔', timeline: '☰', form: '✎', map: '⌖' }
const VIEW_TYPE_LABEL: Readonly<Record<MvpViewType, string>> = { table: '표', board: '보드', list: '목록', gallery: '갤러리', calendar: '캘린더', chart: '차트', timeline: '타임라인', map: '지도' }
/** 이 화면이 만들 수 있는 종류(차트는 CH-2, 타임라인은 TL-2 에서 더했다). */
const CREATABLE: readonly MvpViewType[] = ['table', 'board', 'list', 'gallery', 'calendar', 'chart', 'timeline', 'map']

const MENU_ITEM =
  'block w-full rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800'

export function ViewTabs({
  workspaceId,
  databaseId,
  views,
  currentId,
  canEdit,
  canExport = false,
  sources,
}: {
  workspaceId: string
  databaseId: string
  views: readonly ViewSummary[]
  currentId: string
  canEdit: boolean
  /** 이 뷰를 CSV 로 내보낼 수 있는 사람인가(F-04-26 · VE-1) — 모든 행을 볼 수 있고 내보내기 정책이 막지 않았다. 판정은 라우트가 다시 한다. */
  canExport?: boolean
  /**
   * 이 데이터베이스의 소스들(부착 순서). 둘 이상이면 뷰를 만들 때 고른다. `owned` 가 거짓(붙인 소스)이면 폼을 만들 수 없다 — 응답은 소유한
   * 소스의 행이다(7a-3 · 정본 §3.6 끝 [보강] 폼 ⑧).
   */
  sources: readonly { readonly id: string; readonly name: string; readonly owned?: boolean }[]
}) {
  const router = useRouter()
  const [menu, setMenu] = useState<'add' | 'current' | null>(null)
  /** 뷰 메뉴에서 "뷰 지우기"를 고르고 한 번 더 묻는 중이다. */
  const [askingDelete, setAskingDelete] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const current = views.find((view) => view.id === currentId) ?? null
  const [addSource, setAddSource] = useState(current?.dataSourceId ?? sources[0]?.id ?? '')

  const toggle = (next: 'add' | 'current') => {
    setError(null)
    // 여는 순간 지금 뷰의 소스로 맞춘다 — 다른 탭에서 열었던 고르기가 남지 않게.
    if (next === 'add' && menu !== 'add') setAddSource(current?.dataSourceId ?? sources[0]?.id ?? '')
    setAskingDelete(false)
    setMenu((open) => (open === next ? null : next))
  }

  const create = async (type: MvpViewType) => {
    setBusy(true)
    setError(null)
    const result = await api.createView(workspaceId, databaseId, {
      type,
      name: VIEW_TYPE_LABEL[type],
      ...(sources.length > 1 && addSource !== '' ? { dataSourceId: addSource } : {}),
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setMenu(null)
    router.push(`/w/${workspaceId}/db/${databaseId}?v=${result.value.id}`)
  }

  /** 폼(7a-3) — 일반 뷰와 다른 명령이다(`POST /databases/{id}/forms` · 첫 질문은 제목). */
  const createForm = async () => {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}/forms`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '폼', ...(sources.length > 1 && addSource !== '' ? { dataSourceId: addSource } : {}) }),
      })
      const body = (await res.json().catch(() => null)) as { form?: { viewId: string }; error?: string } | null
      if (!res.ok || body?.form === undefined) {
        setError(body?.error === 'forbidden' ? '이 표를 고칠 권한이 없습니다.' : body?.error === 'locked' ? '잠겨 있어 고칠 수 없습니다.' : '폼을 만들지 못했습니다.')
        return
      }
      setMenu(null)
      router.push(`/w/${workspaceId}/db/${databaseId}?v=${body.form.viewId}`)
    } catch {
      setError('연결에 실패했습니다.')
    } finally {
      setBusy(false)
    }
  }
  // 붙인 소스에는 폼을 만들 수 없다 — 응답은 소유한 소스의 행이다
  const formSourceOwned = sources.length <= 1 || sources.find((source) => source.id === addSource)?.owned !== false

  const switchType = async (type: MvpViewType) => {
    setBusy(true)
    setError(null)
    const result = await api.updateView(workspaceId, currentId, { type })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setMenu(null)
    router.refresh()
  }

  /** 지금 보는 뷰를 CSV 로(F-04-26 · VE-1) — 내려받기 코드는 누를 때에만 불러온다. */
  const exportCsv = async () => {
    setBusy(true)
    setError(null)
    try {
      const { downloadViewCsv } = await import('./view-export-client')
      const result = await downloadViewCsv(workspaceId, currentId)
      if (!result.ok) {
        setError(result.message)
        return
      }
      setMenu(null)
    } finally {
      setBusy(false)
    }
  }

  // 탭 옮기기(10n-18) — 왼쪽은 바로 앞 탭의 앞으로, 오른쪽은 바로 뒤 탭의 뒤로(그 뒤의 탭 앞 · 없으면 맨 뒤)
  const at = views.findIndex((view) => view.id === currentId)
  const moveTab = async (direction: -1 | 1) => {
    if (at < 0) return
    const before = direction < 0 ? views[at - 1]?.id : (views[at + 2]?.id ?? null)
    if (before === undefined) return
    await moveTabTo(currentId, before)
  }
  const moveTabTo = async (viewId: string, before: string | null) => {
    setBusy(true)
    setError(null)
    const result = await api.moveViewTab(workspaceId, viewId, before)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setMenu(null)
    router.refresh()
  }

  // 이 뷰가 그 소스를 보는 마지막 뷰인가 — 그러면 지우기는 "뷰와 소스를 함께 휴지통으로"다(머리말).
  const lastOfSource = current !== null && views.filter((view) => view.dataSourceId === current.dataSourceId).length === 1
  const currentSourceName = sources.find((source) => source.id === current?.dataSourceId)?.name ?? ''

  const remove = async () => {
    if (current === null) return
    setBusy(true)
    setError(null)
    const result = lastOfSource
      ? await (await import('./table-api-admin')).trashDataSource(workspaceId, current.dataSourceId)
      : await api.deleteView(workspaceId, current.id)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    setAskingDelete(false)
    setMenu(null)
    // 지운 탭은 없다 — 데이터베이스의 첫 뷰로(`?v=` 없이).
    router.push(`/w/${workspaceId}/db/${databaseId}`)
  }

  // ── 탭 끌기(10n-19) ────────────────────────────────────────────────
  const rowRef = useRef<HTMLDivElement>(null)
  /** 잡은 탭 · 잡은 x · 끌기가 시작됐는가(4px 를 넘었다). */
  const grab = useRef<{ id: string; startX: number; active: boolean } | null>(null)
  /** 끌기를 마친 놓기 뒤의 클릭은 탭을 열지 않는다. */
  const swallowClick = useRef(false)
  const [dragging, setDragging] = useState<string | null>(null)
  /** 놓일 자리의 세로 줄 — 탭 줄의 왼쪽에서 잰 x. */
  const [lineX, setLineX] = useState<number | null>(null)
  const boxes = (): TabBox[] =>
    [...(rowRef.current?.querySelectorAll<HTMLElement>('[data-testid="db-view-tab"]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.viewId ?? '', left: r.left, width: r.width }
    })
  const onTabPointerDown = (event: ReactPointerEvent<HTMLAnchorElement>, viewId: string) => {
    if (!canEdit || event.button !== 0 || busy) return
    grab.current = { id: viewId, startX: event.clientX, active: false }
  }
  useEffect(() => {
    const onMove = (event: PointerEvent) => {
      const g = grab.current
      if (g === null) return
      if (!g.active && Math.abs(event.clientX - g.startX) <= TAB_DRAG_THRESHOLD) return
      if (!g.active) {
        g.active = true
        setDragging(g.id)
      }
      const x = tabDropLineX(boxes(), g.id, event.clientX)
      const left = rowRef.current?.getBoundingClientRect().left ?? 0
      setLineX(x === null ? null : x - left)
    }
    const onUp = (event: PointerEvent) => {
      const g = grab.current
      grab.current = null
      if (g === null || !g.active) return
      // 놓기 직후의 클릭만 막는다 — 클릭은 놓기 바로 뒤에 동기로 온다(타이머보다 먼저). 다른 탭 위에서 놓으면 클릭이 두 탭의 공통 조상에
      // 떨어져 탭의 onClick 이 불리지 않으므로, 표시를 남겨 두면 다음 진짜 클릭을 삼킨다(e2e 가 잡았다)
      swallowClick.current = true
      setTimeout(() => {
        swallowClick.current = false
      }, 0)
      setDragging(null)
      setLineX(null)
      const before = tabDropBefore(boxes(), g.id, event.clientX)
      if (before !== undefined) void moveTabTo(g.id, before)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
  })

  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault()
      setMenu(null)
    }
  }

  return (
    <nav aria-label="뷰" className="flex flex-col gap-1">
      <div ref={rowRef} className="relative flex items-center gap-1 border-b border-[rgba(42,28,0,0.07)] pb-1 dark:border-neutral-800">
        {lineX !== null && (
          <span aria-hidden data-testid="db-view-drop-line" style={{ left: lineX }} className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-blue-500" />
        )}
        {views.map((tab) => (
          <Link
            key={tab.id}
            href={`/w/${workspaceId}/db/${databaseId}?v=${tab.id}`}
            aria-current={tab.id === currentId ? 'page' : undefined}
            data-testid="db-view-tab"
            data-view-type={tab.type}
            data-view-id={tab.id}
            data-dragging={dragging === tab.id ? 'true' : undefined}
            // 링크의 브라우저 끌기(주소 끌어 놓기)는 끈다 — 탭 끌기와 겹친다
            draggable={false}
            onPointerDown={(event) => onTabPointerDown(event, tab.id)}
            onClick={(event) => {
              if (!swallowClick.current) return
              swallowClick.current = false
              event.preventDefault()
            }}
            // 보기 탭 — 디자인-6d(노션 실측: 높이 32px · 14px · 500 · 고른 탭은 따뜻한 회색 5% 바탕 · 둥글기 8px — 밑줄이 아니다)
            className={`flex h-8 items-center rounded-lg px-2 text-sm font-medium ${dragging === tab.id ? 'opacity-50 ' : ''}${
              tab.id === currentId
                ? 'bg-[rgba(33,27,23,0.05)] text-[rgb(44,44,43)] dark:bg-white/5 dark:text-neutral-100'
                : 'text-[rgb(125,122,117)] hover:bg-[rgba(33,27,23,0.05)] dark:text-neutral-400 dark:hover:bg-white/5 dark:hover:text-neutral-200'
            }`}
          >
            <span aria-hidden className="mr-1 text-neutral-400">
              {VIEW_TYPE_ICON[tab.type] ?? '▦'}
            </span>
            {tab.name}
          </Link>
        ))}

        {(canEdit || canExport) && current !== null && (
          <span className="relative">
            <button
              type="button"
              aria-label={`${current.name} 뷰 메뉴`}
              aria-expanded={menu === 'current'}
              data-testid="db-view-menu"
              onClick={() => toggle('current')}
              className="rounded px-1.5 py-1 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            >
              ⋯
            </button>
            {menu === 'current' && (
              <div
                role="menu"
                aria-label="뷰 메뉴"
                data-testid="db-view-menu-panel"
                onKeyDown={onMenuKeyDown}
                className="absolute left-0 top-full z-30 mt-1 w-64 popover-surface p-1"
              >
                {/* 폼(7a-1)은 다른 종류로 바꾸지 않는다 — 설정 · 공개 주소가 남은 채 행을 그리는 뷰가 되면 안 된다 */}
                {(!canEdit || current.type === 'form' ? [] : CREATABLE.filter((type) => type !== current.type)).map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="menuitem"
                    data-testid={`db-view-type-${type}`}
                    disabled={busy}
                    onClick={() => void switchType(type)}
                    className={MENU_ITEM}
                  >
                    <span aria-hidden className="mr-1.5 text-neutral-400">
                      {VIEW_TYPE_ICON[type]}
                    </span>
                    {VIEW_TYPE_LABEL[type]}(으)로 보기
                  </button>
                ))}
                {canExport && isExportableViewType(current.type) && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-export-csv"
                    disabled={busy}
                    onClick={() => void exportCsv()}
                    className={MENU_ITEM}
                  >
                    CSV 로 내보내기
                  </button>
                )}
                {canEdit && at > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-move-left"
                    disabled={busy}
                    onClick={() => void moveTab(-1)}
                    className={MENU_ITEM}
                  >
                    ← 왼쪽으로 옮기기
                  </button>
                )}
                {canEdit && at >= 0 && at < views.length - 1 && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-move-right"
                    disabled={busy}
                    onClick={() => void moveTab(1)}
                    className={MENU_ITEM}
                  >
                    오른쪽으로 옮기기 →
                  </button>
                )}
                {canEdit && views.length > 1 && !askingDelete && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-delete"
                    disabled={busy}
                    onClick={() => setAskingDelete(true)}
                    className={`${MENU_ITEM} text-red-600 dark:text-red-400`}
                  >
                    뷰 지우기
                  </button>
                )}
                {askingDelete && (
                  <div role="group" aria-label="뷰 지우기" data-testid="db-view-delete-ask" className="mt-1 flex flex-col gap-1.5 px-2 py-1 text-xs">
                    {lastOfSource ? (
                      <p data-testid="db-view-delete-with-source-note">
                        이 데이터 소스(<strong>{currentSourceName}</strong>)를 보는 마지막 뷰입니다. 뷰와 데이터 소스를 함께 휴지통으로
                        보냅니다 — 그 항목도 함께 가고, 휴지통에서 되살릴 수 있습니다.
                      </p>
                    ) : (
                      <p>
                        <strong>{current.name}</strong> 뷰를 지웁니다. 항목은 그대로입니다.
                      </p>
                    )}
                    <div className="flex gap-1">
                      <button
                        type="button"
                        data-testid="db-view-delete-confirm"
                        disabled={busy}
                        // 묻는 상자가 열리면 곧바로 Enter 로 확정할 수 있게.
                        autoFocus
                        onClick={() => void remove()}
                        className="rounded bg-red-600 px-2 py-1 text-white hover:bg-red-700 disabled:opacity-40"
                      >
                        {lastOfSource ? '뷰와 소스를 함께 휴지통으로' : '지우기'}
                      </button>
                      <button
                        type="button"
                        data-testid="db-view-delete-cancel"
                        onClick={() => setAskingDelete(false)}
                        className="rounded px-2 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        취소
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </span>
        )}

        {canEdit && (
          <span className="relative ml-1">
            <button
              type="button"
              aria-label="뷰 추가"
              aria-expanded={menu === 'add'}
              data-testid="db-view-add"
              onClick={() => toggle('add')}
              className="rounded px-1.5 py-1 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            >
              +
            </button>
            {menu === 'add' && (
              <div
                role="menu"
                aria-label="뷰 추가"
                data-testid="db-view-add-panel"
                onKeyDown={onMenuKeyDown}
                className="absolute left-0 top-full z-30 mt-1 w-56 popover-surface p-1"
              >
                {sources.length > 1 && (
                  <label className="flex flex-col gap-1 px-2 pb-1.5 pt-1 text-xs text-neutral-500">
                    볼 데이터 소스
                    <select
                      value={addSource}
                      onChange={(e) => setAddSource(e.target.value)}
                      aria-label="볼 데이터 소스"
                      data-testid="db-view-add-source"
                      className="rounded border border-neutral-200 bg-transparent px-1.5 py-1 text-sm text-neutral-800 dark:border-neutral-700 dark:text-neutral-100"
                    >
                      {sources.map((source) => (
                        <option key={source.id} value={source.id}>
                          {source.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {CREATABLE.map((type) => (
                  <button
                    key={type}
                    type="button"
                    role="menuitem"
                    data-testid={`db-view-add-${type}`}
                    disabled={busy}
                    onClick={() => void create(type)}
                    className={MENU_ITEM}
                  >
                    <span aria-hidden className="mr-1.5 text-neutral-400">
                      {VIEW_TYPE_ICON[type]}
                    </span>
                    {VIEW_TYPE_LABEL[type]} 만들기
                  </button>
                ))}
                <button
                  type="button"
                  role="menuitem"
                  data-testid="db-view-add-form"
                  disabled={busy || !formSourceOwned}
                  title={formSourceOwned ? undefined : '연결된 소스에는 폼을 만들 수 없습니다'}
                  onClick={() => void createForm()}
                  className={MENU_ITEM}
                >
                  <span aria-hidden className="mr-1.5 text-neutral-400">
                    {VIEW_TYPE_ICON.form}
                  </span>
                  폼 만들기
                </button>
              </div>
            )}
          </span>
        )}

        {busy && <span className="ml-2 text-xs text-neutral-400">저장하는 중…</span>}
      </div>

      {error && (
        <p role="alert" data-testid="db-view-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </nav>
  )
}
