'use client'

/**
 * 행 페이지의 관련 데이터베이스 탭 (LT-2 · F-16-08 · F-16-06)
 *
 * 정본: 00-canonical-data-model.md [보강 LT-1] · [보강 LT-2] · 16-item-layout.md F-16-08
 *
 * 몸(속성 묶음 · 백링크 · 본문 편집기 — 서버가 그려 `children` 으로 온다)을 감싼다. 탭 바는 **서버가 파생한 `structure === 'tabbed'`** 일 때만
 * 선다(보이는 탭이 없으면 지금 화면 그대로 · F-16-06). 첫 탭 "내용" 은 이 `children` 이다 — 다른 탭을 골라도 **지우지 않고 숨긴다**(본문 편집기의
 * 협업 연결 · 편집 중인 글이 그대로 남는다). 고른 탭은 주소에 남기지 않는다(새로 열면 "내용").
 *
 * 탭 안의 표는 **고른 탭만** 질의한다(비활성 탭은 마운트하지 않는다 — 요청이 없다). `currentPageId` 가 바뀌면(피크의 위 · 아래로 행을 빠르게 넘길 때)
 * 200ms 뒤에 묻고 이전 요청은 `AbortController` 로 끊는다. 결과는 서버가 캐시하지 않는다(행마다 다른 답).
 *
 * 편집(`canEdit` — 목록의 서버 판정): 바 끝의 `+`(양방향 relation 속성 고르기) · 고른 탭의 `•••`(이름 · 순서 · 지우기). 탭이 없을 때도 편집자에게는
 * 이 데이터베이스에 relation 속성이 있으면 작은 "+ 관련 데이터베이스 탭" 단추가 선다(탭 바는 아니다). 모든 쓰기는 목록의 `version` 을 보낸다 — 낡았으면
 * `layout_conflict`: 안내하고 새로 읽는다.
 *
 * 고른 탭의 `•••` 에서 필터 · 정렬 · 보이는 속성 패널도 연다(LT-5 · `tab-settings.tsx`) — 대상 표가 `ok` 인 탭만. 저장은 차례대로 보낸다.
 *
 * 탭 안의 표(LT-4 · `tab-table.tsx` — 고를 때 늦게 받는다)는 데이터베이스 화면의 표 그대로다 — 칸을 눌러 바로 고친다. 열은 탭 뷰에 보이는 것 전부.
 * `+ 새로 만들기` 는 만들 수 있는 사람에게만 서고 대상 표에 행을 만들며 현재 행과 잇는다. 이름의 "열기"는 전체 페이지로 간다.
 */

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { lazyPart } from '../lazy-part'
import type { LayoutTab, LayoutTabList } from '@/lib/database/layout-tab'
import {
  moveTab,
  ONE_WAY_REASON,
  relationTabOptions,
  showsTabBar,
  tabFailureMessage,
  tabStateNote,
  type RelationTabOption,
} from '@/lib/database/layout-tab-view'
import type { TabPanel, TabPatch, TabSettingsHost } from './tab-settings'

// `dynamic` 의 `loading` 은 기다림의 경계(Suspense)를 세운다 — 표 안의 편집기(`dynamic`)를 처음 받는 동안 표가 통째로 숨어 칸의 포커스 · 편집이 사라진다.
// `lazyPart` 는 경계가 없다(데이터베이스 화면의 표와 같다)
const TabTable = lazyPart(() => import('./tab-table').then((m) => m.TabTable))

const TAB_PANELS = [
  ['filter', '필터'],
  ['sort', '정렬'],
  ['columns', '보이는 속성'],
] as const

/** "내용" 탭의 자리 표시 — 탭 id 는 uuid 라 겹치지 않는다. */
const CONTENT = 'content'

const TAB_BASE = 'relative -mb-px min-w-0 truncate border-b-2 px-3 py-1.5 text-sm'
const TAB_ON = 'border-neutral-800 font-medium text-neutral-900 dark:border-neutral-200 dark:text-neutral-100'
const TAB_OFF = 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200'
const SMALL = 'rounded px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-neutral-800'
const POPOVER =
  'absolute left-0 top-full z-30 mt-1 flex min-w-44 flex-col gap-0.5 rounded-md border border-neutral-200 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900'
const MENU_ROW = 'rounded px-2 py-1.5 text-left text-sm hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800'

/** 단추 곁에 연 창이 화면 오른쪽을 넘으면 그만큼 왼쪽으로 당긴다(좁은 화면). */
const keepOnScreen = (popover: HTMLElement | null) => {
  if (popover === null) return
  popover.style.marginLeft = ''
  const over = popover.getBoundingClientRect().right - (document.documentElement.clientWidth - 8)
  if (over > 0) popover.style.marginLeft = `${-over}px`
}

type Sent =
  | { readonly ok: true; readonly body: Record<string, unknown> }
  | { readonly ok: false; readonly reason: string | null; readonly body: Record<string, unknown> | null }

async function sendJson(url: string, init: RequestInit): Promise<Sent> {
  try {
    const res = await fetch(url, init)
    const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
    if (res.ok) return { ok: true, body: body ?? {} }
    return { ok: false, reason: typeof body?.error === 'string' ? body.error : null, body }
  } catch {
    return { ok: false, reason: 'network', body: null }
  }
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const listOf = (body: Record<string, unknown>): LayoutTabList => ({
  version: String(body.version ?? '0'),
  structure: body.structure === 'tabbed' ? 'tabbed' : 'simple',
  canEdit: body.canEdit === true,
  tabs: (Array.isArray(body.tabs) ? body.tabs : []) as LayoutTab[],
})

export function RowTabs({
  workspaceId,
  dataSourceId,
  pageId,
  initial,
  hasRelation,
  children,
}: {
  workspaceId: string
  /** 이 행이 든 데이터 소스(레이아웃의 주인). */
  dataSourceId: string
  /** 지금 연 행 — 탭의 행 질의가 "현재 행" 으로 보낸다. */
  pageId: string
  /** 서버가 이 사람 기준으로 읽은 목록. */
  initial: LayoutTabList
  /** 이 데이터 소스에 relation 속성이 있는가 — 없으면 편집자에게도 `+` 를 세우지 않는다. */
  hasRelation: boolean
  children: ReactNode
}) {
  const base = `/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/layout/tabs`
  const [list, setListState] = useState<LayoutTabList>(initial)
  /** 지금의 판 — 줄 선 저장이 앞 저장의 답의 판을 쓴다. */
  const versionRef = useRef(initial.version)
  const setList = useCallback((next: LayoutTabList) => {
    versionRef.current = next.version
    setListState(next)
  }, [])
  const [active, setActive] = useState<string>(CONTENT)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const runningRef = useRef(false)
  // 탭의 필터 · 정렬 · 보이는 속성 패널(LT-5). 저장은 차례대로 — 패널은 고칠 때마다 저장하므로 겹쳐 보내면 판이 어긋난다
  const [panel, setPanel] = useState<TabPanel | null>(null)
  const [panelRound, setPanelRound] = useState(0)
  const [saving, setSaving] = useState(0)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  /** 충돌이 나면 줄 선 저장을 버린다 — 낡은 초안으로 남의 것을 덮지 않게. */
  const conflicts = useRef(0)
  const barRef = useRef<HTMLDivElement>(null)
  const [picker, setPicker] = useState(false)
  const [menu, setMenu] = useState<null | 'menu' | 'rename'>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)

  const tabs = list.tabs
  const activeTab = tabs.find((t) => t.id === active) ?? null
  // 고른 탭이 없어졌으면(지웠다 · 다른 사람이 지웠다 · 볼 수 없게 됐다) "내용" 으로 — 몸은 늘 그대로 있다
  const onContent = activeTab === null || !showsTabBar(list.structure)

  const refresh = useCallback(async () => {
    const got = await sendJson(base, { method: 'GET', cache: 'no-store' })
    if (got.ok) setList(listOf(got.body))
  }, [base, setList])

  const saveSettings = (tabId: string, patch: TabPatch): Promise<boolean> => {
    const queuedAt = conflicts.current
    setSaving((n) => n + 1)
    setNotice(null)
    const next = chain.current.then(async () => {
      if (conflicts.current !== queuedAt) return false
      const result = await sendJson(`${base}/${tabId}`, json('PATCH', { version: versionRef.current, ...patch }))
      if (result.ok) {
        setList(listOf(result.body))
        return true
      }
      setNotice(tabFailureMessage(result.reason === 'network' ? null : result.reason))
      if (result.reason === 'layout_conflict') {
        conflicts.current += 1
        await refresh()
        setPanelRound((n) => n + 1)
      }
      return false
    })
    chain.current = next.catch(() => undefined)
    return next.finally(() => setSaving((n) => n - 1))
  }

  const openPanel = (next: TabPanel | null) => {
    setNotice(null)
    setPanel(next)
    if (next === null) barRef.current?.querySelector<HTMLButtonElement>('[data-testid="layout-tab-menu"]')?.focus()
  }

  const selectTab = (id: string) => {
    setPanel(null)
    setActive(id)
  }

  /** 쓰기 하나 — 성공이면 돌아온 목록을 쓰고, 거부면 까닭을 말한다(낡은 판이면 새로 읽는다). */
  async function run(request: () => Promise<Sent>, after?: (body: Record<string, unknown>) => void): Promise<boolean> {
    // 같은 틱의 두 번 누름은 `busy`(state)가 아직 못 막는다 — 낡은 version 으로 둘이 나가 첫 생성이 경쟁하지 않게 ref 가 첫 줄에서 막는다(LT-3)
    if (runningRef.current || saving > 0) return false
    runningRef.current = true
    setBusy(true)
    setNotice(null)
    let result: Sent
    try {
      result = await request()
    } finally {
      runningRef.current = false
    }
    setBusy(false)
    if (result.ok) {
      setList(listOf(result.body))
      after?.(result.body)
      return true
    }
    setNotice(tabFailureMessage(result.reason === 'network' ? null : result.reason))
    if (result.reason === 'layout_conflict') await refresh()
    return false
  }

  const addTab = (relationPropertyId: string) =>
    run(
      () => sendJson(base, json('POST', { version: list.version, relationPropertyId })),
      (body) => {
        setPicker(false)
        if (typeof body.tabId === 'string') setActive(body.tabId)
      },
    )
  const renameTab = (tab: LayoutTab, name: string) =>
    run(() => sendJson(`${base}/${tab.id}`, json('PATCH', { version: list.version, name })), () => setMenu(null))
  const moveOne = (tab: LayoutTab, dir: 'left' | 'right') => {
    const order = moveTab(
      tabs.map((t) => t.id),
      tab.id,
      dir,
    )
    if (order === null) return Promise.resolve(false)
    return run(() => sendJson(base, json('PUT', { version: list.version, order })))
  }
  const deleteTab = (tab: LayoutTab) =>
    run(
      () => sendJson(`${base}/${tab.id}?version=${list.version}`, { method: 'DELETE' }),
      () => {
        setConfirmDelete(null)
        setMenu(null)
        setActive((current) => (current === tab.id ? CONTENT : current))
      },
    )

  const bar = showsTabBar(list.structure)
  const canAdd = list.canEdit && (hasRelation || bar)

  return (
    <>
      {bar ? (
        <div ref={barRef} className="relative flex flex-col gap-1" data-testid="layout-tabs" data-structure={list.structure}>
          {/* 넘치면 줄을 바꾼다 — 옆으로 굴리는 틀(`overflow`)은 안의 메뉴 · 고르기 창을 잘라 안 보였다(LT-5) */}
          <div role="tablist" aria-label="관련 데이터베이스" className="flex flex-wrap items-center gap-x-0.5 border-b border-neutral-200 dark:border-neutral-800">
            <button
              type="button"
              role="tab"
              aria-selected={onContent}
              data-testid="layout-tab-content"
              className={`${TAB_BASE} ${onContent ? TAB_ON : TAB_OFF}`}
              onClick={() => selectTab(CONTENT)}
            >
              내용
            </button>
            {tabs.map((tab) => {
              const selected = !onContent && tab.id === activeTab?.id
              return (
                <span key={tab.id} className="relative flex min-w-0 max-w-full items-center">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-testid="layout-tab"
                    data-tab-id={tab.id}
                    data-state={tab.state}
                    className={`${TAB_BASE} ${selected ? TAB_ON : TAB_OFF} ${tab.state === 'ok' ? '' : 'italic'}`}
                    onClick={() => selectTab(tab.id)}
                  >
                    {tab.name}
                  </button>
                  {selected && list.canEdit && (
                    <TabMenu
                      tab={tab}
                      open={menu}
                      setOpen={setMenu}
                      busy={busy || saving > 0}
                      onPanel={openPanel}
                      first={tabs[0]?.id === tab.id}
                      last={tabs[tabs.length - 1]?.id === tab.id}
                      onRename={(name) => renameTab(tab, name)}
                      onMove={(dir) => moveOne(tab, dir)}
                      onDelete={() => {
                        setMenu(null)
                        setConfirmDelete(tab.id)
                      }}
                    />
                  )}
                </span>
              )
            })}
            {canAdd && (
              <AddTab
                workspaceId={workspaceId}
                dataSourceId={dataSourceId}
                open={picker}
                setOpen={setPicker}
                busy={busy}
                onPick={addTab}
                label="+"
                aria="관련 데이터베이스 탭 추가"
              />
            )}
          </div>
        </div>
      ) : (
        canAdd && (
          <div className="relative flex" data-testid="layout-tab-start">
            <AddTab
              workspaceId={workspaceId}
              dataSourceId={dataSourceId}
              open={picker}
              setOpen={setPicker}
              busy={busy}
              onPick={addTab}
              label="+ 관련 데이터베이스 탭"
              aria="관련 데이터베이스 탭 추가"
            />
          </div>
        )
      )}

      {confirmDelete !== null && (
        <div
          role="alertdialog"
          aria-label="탭 지우기"
          data-testid="layout-tab-delete-dialog"
          className="flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"
        >
          <span>
            “{tabs.find((t) => t.id === confirmDelete)?.name ?? ''}” 탭을 지울까요? 모든 행에서 이 탭이 사라집니다(대상 데이터베이스의 행은 그대로입니다).
          </span>
          <button
            type="button"
            data-testid="layout-tab-delete-confirm"
            disabled={busy}
            className="rounded bg-red-600 px-2 py-1 text-xs text-white hover:bg-red-700 disabled:opacity-50"
            onClick={() => {
              const target = tabs.find((t) => t.id === confirmDelete)
              if (target) void deleteTab(target)
            }}
          >
            지우기
          </button>
          <button type="button" data-testid="layout-tab-delete-cancel" className={SMALL} onClick={() => setConfirmDelete(null)}>
            취소
          </button>
        </div>
      )}

      {notice !== null && (
        <p role="status" data-testid="layout-tab-notice" className="text-sm text-warning">
          {notice}
        </p>
      )}

      {/* "내용" — 지우지 않고 숨긴다(편집기의 연결 · 편집 중인 글). `contents` 는 부모의 간격 · 줄 세우기를 그대로 둔다. */}
      <div className={onContent ? 'contents' : 'hidden'} data-testid="layout-tab-content-panel" data-active={onContent ? 'true' : 'false'}>
        {children}
      </div>

      {bar && !onContent && activeTab !== null && (
        <section aria-label={activeTab.name} data-testid="layout-tab-panel" data-tab-id={activeTab.id} className="flex flex-col gap-2">
          <TabBody
            workspaceId={workspaceId}
            dataSourceId={dataSourceId}
            tab={activeTab}
            pageId={pageId}
            canEdit={list.canEdit}
            onDelete={() => setConfirmDelete(activeTab.id)}
            version={list.version}
            settings={{
              canEdit: list.canEdit,
              panel,
              busy: saving > 0,
              round: panelRound,
              setPanel: openPanel,
              onSave: (patch) => saveSettings(activeTab.id, patch),
            }}
          />
        </section>
      )}
    </>
  )
}

/** 바 끝의 `+` — 피커를 열 때 이 데이터 소스의 속성을 읽어 relation 만 보여 준다. */
function AddTab({
  workspaceId,
  dataSourceId,
  open,
  setOpen,
  busy,
  onPick,
  label,
  aria,
}: {
  workspaceId: string
  dataSourceId: string
  open: boolean
  setOpen: (open: boolean) => void
  busy: boolean
  onPick: (relationPropertyId: string) => Promise<boolean>
  label: string
  aria: string
}) {
  const [options, setOptions] = useState<readonly RelationTabOption[] | null>(null)
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void (async () => {
      try {
        const res = await fetch(`/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/properties`, { signal: controller.signal, cache: 'no-store' })
        const body = (await res.json().catch(() => null)) as { schema?: { properties?: unknown } } | null
        if (!res.ok || !Array.isArray(body?.schema?.properties)) {
          setFailed(true)
          return
        }
        setFailed(false)
        setOptions(relationTabOptions(body.schema.properties as Parameters<typeof relationTabOptions>[0]))
      } catch {
        if (!controller.signal.aborted) setFailed(true)
      }
    })()
    return () => controller.abort()
  }, [open, workspaceId, dataSourceId])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (ref.current !== null && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, setOpen])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        data-testid="layout-tab-add"
        aria-label={aria}
        aria-haspopup="menu"
        aria-expanded={open}
        className={SMALL}
        onClick={() => setOpen(!open)}
      >
        {label}
      </button>
      {open && (
        <div ref={keepOnScreen} role="menu" aria-label="관계 속성 고르기" data-testid="layout-tab-picker" className={POPOVER}>
          {failed ? (
            <p className="px-2 py-1.5 text-sm text-neutral-500">속성을 읽지 못했습니다</p>
          ) : options === null ? (
            <p className="px-2 py-1.5 text-sm text-neutral-500">불러오는 중…</p>
          ) : options.length === 0 ? (
            <p className="px-2 py-1.5 text-sm text-neutral-500" data-testid="layout-tab-picker-empty">
              관계 속성이 없습니다
            </p>
          ) : (
            options.map((option) => (
              <button
                key={option.id}
                type="button"
                role="menuitem"
                data-testid="layout-tab-option"
                data-property-id={option.id}
                data-two-way={option.twoWay ? 'true' : 'false'}
                aria-disabled={!option.twoWay}
                disabled={busy}
                title={option.twoWay ? undefined : ONE_WAY_REASON}
                className={`${MENU_ROW} flex flex-col items-start ${option.twoWay ? '' : 'cursor-not-allowed text-neutral-400 hover:bg-transparent dark:text-neutral-500 dark:hover:bg-transparent'}`}
                onClick={() => {
                  if (option.twoWay) void onPick(option.id)
                }}
              >
                <span>{option.name}</span>
                {!option.twoWay && <span className="text-xs">{ONE_WAY_REASON}</span>}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )
}

/** 고른 탭의 `•••` — 이름 바꾸기 · 왼쪽으로 · 오른쪽으로 · 지우기(확인은 바깥의 알림 창). */
function TabMenu({
  tab,
  open,
  setOpen,
  busy,
  first,
  last,
  onRename,
  onMove,
  onDelete,
  onPanel,
}: {
  tab: LayoutTab
  open: null | 'menu' | 'rename'
  setOpen: (open: null | 'menu' | 'rename') => void
  busy: boolean
  /** 필터 · 정렬 · 보이는 속성 패널 열기(LT-5) — 대상 표를 볼 수 있는 탭에만 선다. */
  onPanel: (panel: TabPanel) => void
  first: boolean
  last: boolean
  onRename: (name: string) => Promise<boolean>
  onMove: (dir: 'left' | 'right') => Promise<boolean>
  onDelete: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [draft, setDraft] = useState(tab.name)

  useEffect(() => {
    if (open === null) return
    const onDown = (e: MouseEvent) => {
      if (ref.current !== null && !ref.current.contains(e.target as Node)) setOpen(null)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(null)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open, setOpen])

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        data-testid="layout-tab-menu"
        aria-label={`${tab.name} 탭 메뉴`}
        aria-haspopup="menu"
        aria-expanded={open !== null}
        className={SMALL}
        onClick={() => {
          setDraft(tab.name)
          setOpen(open === null ? 'menu' : null)
        }}
      >
        •••
      </button>
      {open === 'menu' && (
        <div ref={keepOnScreen} role="menu" data-testid="layout-tab-menu-panel" className={POPOVER}>
          {tab.state === 'ok' &&
            TAB_PANELS.map(([panel, label]) => (
              <button
                key={panel}
                type="button"
                role="menuitem"
                data-testid={`layout-tab-open-${panel}`}
                className={MENU_ROW}
                onClick={() => {
                  setOpen(null)
                  onPanel(panel)
                }}
              >
                {label}
              </button>
            ))}
          {tab.state === 'ok' && <hr className="my-0.5 border-neutral-200 dark:border-neutral-700" />}
          <button type="button" role="menuitem" data-testid="layout-tab-rename" className={MENU_ROW} onClick={() => setOpen('rename')}>
            이름 바꾸기
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="layout-tab-left"
            disabled={busy || first}
            className={MENU_ROW}
            onClick={() => void onMove('left').then(() => setOpen(null))}
          >
            왼쪽으로
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="layout-tab-right"
            disabled={busy || last}
            className={MENU_ROW}
            onClick={() => void onMove('right').then(() => setOpen(null))}
          >
            오른쪽으로
          </button>
          <button type="button" role="menuitem" data-testid="layout-tab-delete" className={`${MENU_ROW} text-danger`} onClick={onDelete}>
            지우기
          </button>
        </div>
      )}
      {open === 'rename' && (
        <form
          ref={keepOnScreen}
          data-testid="layout-tab-rename-form"
          className={`${POPOVER} gap-1.5 p-2`}
          onSubmit={(e) => {
            e.preventDefault()
            const name = draft.trim()
            if (name !== '' && name !== tab.name) void onRename(name)
            else setOpen(null)
          }}
        >
          <input
            autoFocus
            data-testid="layout-tab-rename-input"
            aria-label="탭 이름"
            value={draft}
            maxLength={200}
            onChange={(e) => setDraft(e.target.value)}
            className="rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-600"
          />
          <button type="submit" data-testid="layout-tab-rename-save" disabled={busy} className={SMALL}>
            저장
          </button>
        </form>
      )}
    </div>
  )
}

/** 고른 탭의 안 — 상태가 `ok` 면 표, 아니면 까닭(구성 오류는 편집자에게 지우기 단추까지). */
function TabBody({
  workspaceId,
  dataSourceId,
  tab,
  pageId,
  canEdit,
  onDelete,
  version,
  settings,
}: {
  workspaceId: string
  dataSourceId: string
  tab: LayoutTab
  pageId: string
  canEdit: boolean
  onDelete: () => void
  version: string
  settings: TabSettingsHost
}) {
  const note = tabStateNote(tab.state)
  if (note !== null) {
    return (
      <div role="note" data-testid="layout-tab-state" data-state={tab.state} className="flex items-center gap-3 rounded-md border border-dashed border-neutral-300 px-4 py-6 text-sm text-neutral-500 dark:border-neutral-700">
        <span>{note}</span>
        {tab.state === 'config_error' && canEdit && (
          <button type="button" data-testid="layout-tab-broken-delete" className={SMALL} onClick={onDelete}>
            이 탭 지우기
          </button>
        )}
      </div>
    )
  }
  return (
    <TabTable
      key={`${tab.id}:${pageId}`}
      workspaceId={workspaceId}
      dataSourceId={dataSourceId}
      tab={tab}
      pageId={pageId}
      version={version}
      settings={settings}
    />
  )
}
