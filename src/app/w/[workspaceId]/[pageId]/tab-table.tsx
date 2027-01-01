'use client'

/**
 * 관련 데이터베이스 탭의 표 (LT-4 · F-16-08 · 정본 [보강 LT-4])
 *
 * 데이터베이스 화면의 표(`DatabaseTable`)를 그대로 세운다 — 칸 편집 · 고르개 · 키보드 · 붙여넣기 · 여러 행 · 행 메뉴가 같다. 다른 것은 셋:
 *   · 행을 읽고 만드는 길 — 탭 뷰는 뷰 주소로 읽히지 않아 탭 라우트를 끼운다(`rowSource`)
 *   · 뷰 안의 일(열 폭 · 순서 · 고정 · 집계 · 손 순서)과 표의 구조(속성 · 옵션)는 닫는다
 *   · 표가 청하는 "화면 다시 읽기"(`router.refresh`)는 이 탭의 행만 다시 읽는다 — 열이 달라졌을 때만 표를 새로 세운다
 *
 * 탭의 필터 · 정렬 · 보이는 속성(LT-5)은 표 위의 `tab-settings.tsx` 다.
 *
 * `row-tabs.tsx` 가 탭을 고를 때 늦게 받는다(행 페이지의 처음 받는 JS 밖). 비활성 탭은 마운트하지 않으므로 요청도 구독도 없다.
 */

import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { useRouter } from 'next/navigation'

import { TabSettings, type TabSettingsHost } from './tab-settings'
import type { DatabaseAccess } from '@/lib/database/database'
import type { LayoutTab } from '@/lib/database/layout-tab'
import type { FormulaPlan } from '@/lib/database/formula-plan'
import type { RowJson } from '@/lib/database/http'
import { TAB_ROWS_DEBOUNCE_MS } from '@/lib/database/layout-tab-view'
import type { ViewAccess } from '@/lib/database/linked-access'
import type { RollupPage } from '@/lib/database/rollup-functions'
import { EMPTY_ROLLUP_PAGE } from '@/lib/database/rollup-functions'
import type { SortKey } from '@/lib/database/filter'
import type { ViewColumn } from '@/lib/database/view-columns'
import type { PeopleNames, RelationIcons, RelationLabels } from '../db/[databaseId]/cell-view'
import { DatabaseTable, type TableChrome } from '../db/[databaseId]/database-table'
import { CHROME } from '../db/[databaseId]/database-table-full'
import type { NewRowMenu } from '../db/[databaseId]/new-row-menu'
import { ScreenRouterContext, type ScreenHost } from '../db/[databaseId]/screen-router'
import type { TableRowSource } from '../db/[databaseId]/table-row-source'

/** 탭 라우트의 첫 쪽 — 표를 세우는 데 드는 것. */
type FirstPage = {
  readonly columns: ViewColumn[]
  readonly sorts: readonly SortKey[]
  readonly rows: RowJson[]
  readonly hasMore: boolean
  readonly nextCursor: string | null
  readonly canCreate: boolean
  readonly access: DatabaseAccess
  readonly formulaPlan: FormulaPlan | null
  readonly relationLabels: RelationLabels
  readonly relationIcons: RelationIcons
  readonly peopleNames: PeopleNames
  readonly rollups: RollupPage
  /** 이 쪽을 청한 때 — 구독이 붙기 전의 변경을 메운다. */
  readonly askedAt: number
}

type State = { readonly kind: 'loading' } | { readonly kind: 'error' } | { readonly kind: 'ready'; readonly page: FirstPage; readonly key: string }

/** 뷰 안의 일은 모두 닫는다 — 탭 뷰는 뷰 주소로 고쳐지지 않는다. */
const CLOSED_VIEW: ViewAccess = { canEditContent: false, canEditStructure: false, canEditLayout: false, canSetDefault: false }

/** 꼬리줄의 "+ 새로 만들기" — 템플릿 고르기는 뷰의 것이라 없다. 같은 틱의 두 번 누름은 ref 가 막는다. */
function TabNewRow({ busy, onCreate }: ComponentProps<typeof NewRowMenu>) {
  const pressed = useRef(false)
  useEffect(() => {
    if (!busy) pressed.current = false
  }, [busy])
  return (
    <button
      type="button"
      data-testid="layout-tab-new-row"
      disabled={busy}
      className="rounded px-2 py-1 text-sm text-neutral-600 hover:bg-neutral-100 disabled:opacity-40 dark:text-neutral-300 dark:hover:bg-neutral-800"
      onClick={() => {
        if (pressed.current) return
        pressed.current = true
        onCreate(null)
      }}
    >
      {busy ? '만드는 중…' : '+ 새로 만들기'}
    </button>
  )
}

const TAB_CHROME: TableChrome = { ...CHROME, NewRowMenu: TabNewRow }

/** 열 · 권한이 이만큼 달라지면 표를 새로 세운다 — 나머지는 표가 제자리에서 맞춘다. */
const keyOf = (page: FirstPage) =>
  JSON.stringify([
    page.access,
    page.canCreate,
    page.columns.map((c) => [
      c.propertyId,
      c.name,
      c.visible,
      c.type,
      c.type === 'unique_id' ? c.uniqueId.prefix : null,
      c.type === 'formula' ? c.formula.source : null,
      c.autofill ?? null,
      c.numberFormat ?? null,
    ]),
  ])

async function fetchRows(url: string, signal?: AbortSignal): Promise<Record<string, unknown> | null> {
  const res = await fetch(url, { cache: 'no-store', ...(signal === undefined ? {} : { signal }) })
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null
  return res.ok ? body : null
}

const cursorOf = (body: Record<string, unknown>) => (typeof body.nextCursor === 'string' ? body.nextCursor : null)

function firstPageOf(body: Record<string, unknown>, askedAt: number): FirstPage {
  const view = body.view as { readonly sorts?: readonly SortKey[] } | undefined
  return {
    columns: (body.columns ?? []) as ViewColumn[],
    sorts: view?.sorts ?? [],
    rows: (body.rows ?? []) as RowJson[],
    hasMore: body.hasMore === true,
    nextCursor: cursorOf(body),
    canCreate: body.canCreate === true,
    access: body.access as DatabaseAccess,
    formulaPlan: (body.formulaPlan ?? null) as FormulaPlan | null,
    relationLabels: (body.relationLabels ?? {}) as RelationLabels,
    relationIcons: (body.relationIcons ?? {}) as RelationIcons,
    peopleNames: (body.peopleNames ?? {}) as PeopleNames,
    rollups: (body.rollups ?? EMPTY_ROLLUP_PAGE) as RollupPage,
    askedAt,
  }
}

export function TabTable({
  workspaceId,
  dataSourceId,
  tab,
  pageId,
  version,
  settings,
}: {
  workspaceId: string
  /** 레이아웃의 소스(지금 연 행의 표). */
  dataSourceId: string
  tab: Pick<LayoutTab, 'id' | 'name' | 'viewId' | 'targetDataSourceId' | 'filter' | 'sorts'>
  /** 지금 연 행 — 바뀌면 부르는 쪽이 `key` 로 새로 세운다. */
  pageId: string
  /** 레이아웃의 판 — 바뀌면(저장 · 새로 읽기) 첫 쪽부터 다시 읽는다. */
  version: string
  settings: TabSettingsHost
}) {
  const router = useRouter()
  const [state, setState] = useState<State>({ kind: 'loading' })
  const url = `/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/layout/tabs/${tab.id}/rows`
  const firstUrl = `${url}?currentPageId=${encodeURIComponent(pageId)}`
  /** 늦게 온 다시 읽기를 버리는 차례 번호. */
  const round = useRef(0)
  /** 걸린 조건 · 정렬 — 달라지면 표의 행을 첫 쪽부터 새로 세운다(데이터베이스 화면의 `contentKey` 처럼). */
  const shape = JSON.stringify([tab.filter, tab.sorts])

  useEffect(() => {
    // 행을 빠르게 넘기는 동안(피크의 위 · 아래)은 묻지 않고, 이전 요청은 끊는다
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const askedAt = Date.now()
      const mine = (round.current += 1)
      const stale = () => controller.signal.aborted || round.current !== mine
      fetchRows(firstUrl, controller.signal).then(
        (body) => {
          if (stale()) return
          if (body === null) setState({ kind: 'error' })
          else {
            const page = firstPageOf(body, askedAt)
            const key = keyOf(page) + shape
            setState((prev) => (prev.kind === 'ready' && prev.key === key ? prev : { kind: 'ready', page, key }))
          }
        },
        () => {
          if (!stale()) setState({ kind: 'error' })
        },
      )
    }, TAB_ROWS_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [firstUrl, version, shape])

  /** 표가 청한 "다시 읽기" — 열 · 권한이 달라졌을 때만 새로 세운다. 더 볼 수 없으면 그렇게 말한다. */
  const refresh = () => {
    const mine = (round.current += 1)
    const askedAt = Date.now()
    fetchRows(firstUrl).then(
      (body) => {
        if (round.current !== mine) return
        if (body === null) {
          setState({ kind: 'error' })
          return
        }
        const page = firstPageOf(body, askedAt)
        const key = keyOf(page) + shape
        setState((prev) => (prev.kind === 'ready' && prev.key === key ? prev : { kind: 'ready', page, key }))
      },
      // 끊김 — 선 표를 그대로 둔다
      () => {},
    )
  }

  if (state.kind !== 'ready') {
    return (
      <p className="py-4 text-sm text-neutral-500" data-testid={`layout-tab-${state.kind}`} role="status">
        {state.kind === 'loading' ? '불러오는 중…' : '이 탭의 행을 읽지 못했습니다'}
      </p>
    )
  }

  const { page } = state
  const rowSource: TableRowSource = {
    load: async (cursor) => {
      try {
        const body = await fetchRows(cursor === null ? firstUrl : `${firstUrl}&cursor=${encodeURIComponent(cursor)}`)
        if (body === null) return { ok: false, message: '이 탭의 행을 읽지 못했습니다' }
        return {
          ok: true,
          value: {
            rows: (body.rows ?? []) as RowJson[],
            hasMore: body.hasMore === true,
            nextCursor: cursorOf(body),
            ...(cursor === null ? { columns: (body.columns ?? []) as ViewColumn[] } : {}),
          },
        }
      } catch {
        return { ok: false, message: '연결에 실패했습니다' }
      }
    },
    create: async () => {
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ currentPageId: pageId }) })
        const body = (await res.json().catch(() => null)) as { row?: RowJson } | null
        if (res.ok && body?.row !== undefined) return { ok: true, value: { row: body.row, skippedPages: 0, skippedLinks: 0 } }
        return { ok: false, message: res.status === 403 ? '이 데이터베이스에 행을 만들 권한이 없습니다' : '새 행을 만들지 못했습니다' }
      } catch {
        return { ok: false, message: '새 행을 만들지 못했습니다' }
      }
    },
    empty: (
      <p className="px-2 text-sm text-neutral-500" data-testid="layout-tab-empty">
        {tab.filter === null ? '관련 항목이 없습니다' : '조건에 맞는 관련 항목이 없습니다'}
      </p>
    ),
  }
  const host: ScreenHost = { ...router, refresh, setSearch: () => {}, setPeriod: () => {}, period: () => ({}) }

  return (
    <div className="min-w-0" data-testid="layout-tab-rows">
      <TabSettings
        workspaceId={workspaceId}
        targetDataSourceId={tab.targetDataSourceId}
        filter={tab.filter}
        sorts={tab.sorts}
        columns={page.columns}
        names={page.peopleNames}
        titles={page.relationLabels}
        host={settings}
      />
      <ScreenRouterContext value={host}>
        <DatabaseTable
          key={state.key}
          workspaceId={workspaceId}
          viewId={tab.viewId}
          dataSourceId={tab.targetDataSourceId}
          tableName={tab.name}
          columns={page.columns.filter((c) => c.visible)}
          rows={page.rows}
          hasMore={page.hasMore}
          nextCursor={page.nextCursor}
          // 표의 구조(속성 · 옵션)는 탭에서 고치지 않는다 — 잘못 눌러 다른 표를 고치기 쉽다
          access={{ ...page.access, canEditStructure: false, canCreateRows: page.access.canCreateRows && page.canCreate }}
          viewAccess={CLOSED_VIEW}
          sorts={page.sorts}
          relationLabels={page.relationLabels}
          relationIcons={page.relationIcons}
          peopleNames={page.peopleNames}
          rollupValues={page.rollups}
          formulaPlan={page.formulaPlan}
          renderedAt={page.askedAt}
          peekBase={null}
          noQuickFilter
          chrome={TAB_CHROME}
          rowSource={rowSource}
        />
      </ScreenRouterContext>
    </div>
  )
}
