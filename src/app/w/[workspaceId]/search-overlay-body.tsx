'use client'

/**
 * 검색 오버레이의 몸 — 입력 칸 아래의 전부 (W7 · F-07-01 · BD-7)
 *
 * 정본: 07-search-navigation.md F-07-01 · F-07-04
 *
 * 창의 틀 · 입력 칸 · 검색어는 껍데기(`search-overlay.tsx` — 그 머리말이 여는 키 · 포커스 격리를 설명한다)가 쥐고, 여기는 늦게 받는다.
 * 창이 열려 있는 동안만 산다 — 결과 · 자리 · 고르개 · 검색 기록의 id 는 닫으면 함께 사라지고, 닫았다 열어도 기억할 것(정렬 · 필터 · 고른
 * 사람의 이름)만 껍데기의 ref 에 둔다(`recall` · `remember`).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 같은 컴포넌트가 "이동"과 "검색" 둘을 한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-07-01: *"입력 0자 = '이동 모드'(최근 방문), 1자 이상 = '검색 모드'.
 * **같은 컴포넌트가 상태만 바꾼다.**"* 그래서 빈 상태의 데이터(`recent`)는
 * 서버 레이아웃이 이미 읽어서 내려준다 — `listRecent` 가 권한으로 걸러서 준다.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'

import { DEFAULT_SEARCH_SORT, SEARCH_SORTS, type SearchSort } from '@/lib/search/sort'
import {
  NO_SEARCH_FILTERS,
  SEARCH_EDITED_RANGES,
  SEARCH_ME,
  activeFilterCount,
  effectiveSearchFilters,
  narrowsWithoutQuery,
  searchFilterParams,
  type SearchEditedRange,
  type SearchFilters,
} from '@/lib/search/search-filters'
import { useRouter } from 'next/navigation'
import dynamic from 'next/dynamic'

import { LEFT_USER } from '@/lib/database/left-user'
import { splitHighlight } from '@/lib/search/highlight'
import { DATABASE_GLYPH } from '@/lib/block/page-icon'
import { isStaleList, useHeldEnter } from '@/lib/ui/picker-enter'
import type { PeopleNames } from './db/[databaseId]/cell-view'
import { PageIconView } from './page-icon-view'
import { appActionsFor, formatCommandShortcut, rankByQuery, type CommandAction, type CommandShortcut } from '@/lib/nav/command-actions'
import { usePageCommands, type PageCommand } from './page-commands'
import { openShortcutsPanel, requestSidebarToggle, toggleThemeNow } from './app-commands'
import { isMacPlatform } from '@/lib/shortcuts/platform'
import type { RecentRow, SearchHitRow, SearchMemory, SearchTeamspace } from './search-shared'

/**
 * 사람 고르개(10a-3b)는 칩을 누른 뒤에야 선다 — 지연 로드한다(BD-1). 고르개가 끌고 오는 표 API · 자동화 · 버튼 말들(약 9KB)은 검색만 하는
 * 사람에게 필요 없다. 칩에 마우스를 올리거나 포커스하면 미리 받는다.
 */
const PeopleEditor = dynamic(() => import('./db/[databaseId]/people-editor').then((m) => m.PeopleEditor))
const prefetchPeopleEditor = (): void => {
  void import('./db/[databaseId]/people-editor').catch(() => undefined)
}

/** 줄이 여는 주소 — 데이터베이스는 `/db/{id}`(페이지 주소는 데이터베이스를 받지 않는다 · 사이드바와 같은 갈림 · 10p-2). */
function rowHref(workspaceId: string, row: Pick<SearchHitRow, 'pageId' | 'kind'>): string {
  return row.kind === 'database' ? `/w/${workspaceId}/db/${row.pageId}` : `/w/${workspaceId}/${row.pageId}`
}

/** 사람 필터 둘(10a-3b) — 만든 사람 · 최종 편집자. */
type PersonFilter = 'createdBy' | 'editedBy'

const UNTITLED = '제목 없음'

/**
 * 입력이 멈춘 뒤 질의까지의 시간.
 *
 * F-07-01 의 권고가 200~300ms 다. 짧은 쪽을 고른다 — 한국어는 한 글자가 곧
 * 유효한 쿼리라(CJK 1자) 기다림이 영문보다 빨리 체감된다.
 */
const DEBOUNCE_MS = 200

/**
 * 검색 기록(VA-5 · 정본 §3.8 [보강 VA-0] [VA-5] ①) — 결과가 선 말이 이만큼 그대로면 검색 하나다(글자마다 가는 질의는 세지 않는다). 그 전에
 * 결과를 열면 그때 하나와 열기 하나. 한 번 연 검색창에서 같은 말은 같은 id(서버가 한 행으로 받는다 — 정렬 · 필터를 바꿔도 하나).
 */
const SEARCH_SETTLE_MS = 1500

/**
 * 질의의 결과.
 *
 * **"이동 모드(최근 방문)"가 이 합집합에 없다.** 그것은 저장할 상태가 아니라
 * `query` 가 비었다는 사실의 **파생**이다. 저장하면 "질의 결과"와 "입력이
 * 비었는가"라는 두 진실이 생기고, 둘을 맞추려면 입력이 바뀔 때마다 effect 안에서
 * 동기 setState 를 해야 한다 — lint 가 막는 연쇄 렌더가 정확히 그것이다.
 *
 * 그래서 이 값은 **비동기 응답에서만** 바뀐다.
 */
type QueryResult =
  | { kind: 'loading' }
  // `fuzzy` — 오타 대체의 결과(10p-3 · 맞는 결과가 0건이라 제목의 낱말 유사도로 찾았다)
  | { kind: 'results'; rows: SearchHitRow[]; fuzzy: boolean }
  | { kind: 'too_short'; minLength: number }
  | { kind: 'error' }
  /** 요금제가 팀스페이스 필터를 허락하지 않는다(10a-3b — 화면이 연 뒤 요금제가 내려갔다). 조용히 넓히지 않고 말한다. */
  | { kind: 'plan_required' }

/** 화면이 실제로 그리는 상태. `query` 와 `result` 에서 파생된다. */
type Mode = { kind: 'recent' } | QueryResult

/** 정렬의 이름(8l-2) — F-07-02 의 `Best Matches` · `Last Edited: Newest First` … 를 우리말로. */
const SORT_LABEL: Readonly<Record<SearchSort, string>> = {
  best: '가장 잘 맞는 순',
  edited_desc: '편집 — 최신 순',
  edited_asc: '편집 — 오래된 순',
  created_desc: '만든 때 — 최신 순',
  created_asc: '만든 때 — 오래된 순',
}

/** 편집 기간 칩의 말(10a-2). */
const EDITED_LABEL: Readonly<Record<SearchEditedRange, string>> = { day: '오늘', week: '7일', month: '30일', year: '1년' }

/** 사람 필터 칩의 이름(10a-3b). */
const PERSON_FILTER_LABEL: Readonly<Record<PersonFilter, string>> = { createdBy: '만든 사람', editedBy: '최종 편집자' }

/** 팀스페이스 필터의 요금제(10a-3b · 엔타이틀먼트 `search.teamspace_filter`). */
const TEAMSPACE_PLAN_NOTE = '팀스페이스로 좁히기는 Plus · Business · Enterprise 요금제에서 씁니다.'

const CHIP = 'rounded-full border px-2 py-0.5 aria-pressed:border-blue-500 aria-pressed:bg-blue-50 aria-pressed:text-blue-700 dark:aria-pressed:bg-blue-950 dark:aria-pressed:text-blue-300'

/** 오버레이의 작업 줄 하나 — 앱의 작업(CP-1) · 페이지의 작업(CP-2 · 단추가 등록한다). */
type OverlayAction = { readonly key: string; readonly label: string; readonly keywords: readonly string[]; readonly shortcut: CommandShortcut | null } & (
  | { readonly kind: 'app'; readonly action: CommandAction }
  | { readonly kind: 'page'; readonly command: PageCommand }
)

export function SearchOverlayBody({
  workspaceId,
  recent,
  teamspaces,
  teamspaceFilterAllowed,
  currentPageId,
  query,
  askQuery,
  inputRef,
  recall,
  remember,
  keysRef,
  close,
  askAi,
  copyPageLink,
  setNotice,
}: {
  workspaceId: string
  recent: RecentRow[]
  teamspaces: SearchTeamspace[]
  teamspaceFilterAllowed: boolean
  currentPageId: string | null
  /** 입력 칸의 글 — 껍데기가 쥔다. */
  query: string
  /** "AI 에게 묻기" 줄의 글 — 줄을 세우지 않으면 null. */
  askQuery: string | null
  inputRef: RefObject<HTMLInputElement | null>
  /** 닫았다 열어도 기억하는 것 — 처음에 읽고, 바뀔 때 적는다. */
  recall: () => SearchMemory | null
  remember: (memory: SearchMemory) => void
  /** 이 몸의 키 처리가 걸려 있는 동안 참 — 껍데기가 Esc 따위를 넘겨 준다. */
  keysRef: RefObject<boolean>
  close: () => void
  askAi: (q: string | null) => void
  copyPageLink: (pageId: string) => void
  setNotice: (notice: { readonly text: string; readonly error: boolean }) => void
}) {
  const router = useRouter()
  // 정렬(8l-2 · F-07-02) — 기본은 가장 잘 맞는 순. 오버레이를 닫았다 열어도 고른 것을 기억한다(같은 세션 동안).
  const [sort, setSort] = useState<SearchSort>(() => recall()?.sort ?? DEFAULT_SEARCH_SORT)
  // `key` — 어느 물음의 답인가(FX-26). 옛 결과에서는 Enter 가 고르지 않는다
  const [result, setResult] = useState<(QueryResult & { readonly key: string }) | null>(null)
  const [index, setIndex] = useState(0)
  // 입력이 바뀌면 첫 줄로 — 작업(CP-1)은 결과보다 먼저 서므로 옛 자리가 다른 줄을 가리키지 않게
  const [indexedQuery, setIndexedQuery] = useState(query)
  if (indexedQuery !== query) {
    setIndexedQuery(query)
    setIndex(0)
  }
  // 필터(10a-2 · F-07-03) — 정렬처럼 닫았다 열어도 기억한다. "이 페이지 안에서" 는 지금 페이지일 때만 효과가 있다(옮겨 가면 저절로 풀린다)
  const [chosen, setChosen] = useState<SearchFilters>(() => recall()?.chosen ?? NO_SEARCH_FILTERS)
  // 팀스페이스는 후보에 있고 요금제가 허락할 때만 효과가 있다(10a-3b — 나가거나 보관되면 저절로 풀린다)
  const teamspaceIds = useMemo(() => teamspaces.map((t) => t.id), [teamspaces])
  const filters = useMemo<SearchFilters>(
    () => effectiveSearchFilters(chosen, { currentPageId, teamspaceIds, teamspaceAllowed: teamspaceFilterAllowed }),
    [chosen, currentPageId, teamspaceIds, teamspaceFilterAllowed],
  )
  // 사람 필터의 고르개(10a-3b) — 펼친 것 하나 · 고른 사람의 이름(고른 순간에 안다 — 주소에 싣지 않으므로 다시 읽어 올 일이 없다)
  const [picker, setPicker] = useState<PersonFilter | null>(null)
  const [names, setNames] = useState<PeopleNames>(() => recall()?.names ?? {})
  useEffect(() => {
    remember({ sort, chosen, names })
  }, [remember, sort, chosen, names])
  const narrows = useMemo(() => narrowsWithoutQuery(filters), [filters])
  const filterQuery = useMemo(
    () =>
      searchFilterParams(filters)
        .map(([key, value]) => `&${key}=${encodeURIComponent(value)}`)
        .join(''),
    [filters],
  )

  // 찾는 중 — 검색어가 있거나, 좁히는 필터가 있다(검색어 없이 필터로만 · 정본 §3.9 [보강] 검색 필터 ③)
  const searching = query.trim() !== '' || narrows
  /**
   * 입력이 비면 **무조건** 이동 모드다 — 낡은 `result` 를 보지 않는다.
   * 지우고 있는 중에 앞 글자의 결과가 잠깐 비치는 일이 없다.
   */
  const mode: Mode = !searching ? { kind: 'recent' } : (result ?? { kind: 'loading' })

  /**
   * 화면에 보이는 줄. 이동 모드면 최근 방문, 검색 모드면 결과.
   *
   * `mode` 에서 파생하지 않는다 — `mode` 는 매 렌더 새 객체라 의존성으로 두면
   * 메모가 매번 깨진다. 실제 입력인 `searching` · `result` · `recent` 를 본다.
   */
  const rows = useMemo((): SearchHitRow[] => {
    if (!searching) {
      return recent.map((r) => ({
        pageId: r.id,
        kind: 'page' as const,
        title: r.title,
        icon: r.icon,
        snippet: '',
        breadcrumb: [],
        lastEditedAt: '',
        titleHit: false,
      }))
    }
    return result?.kind === 'results' ? result.rows : []
  }, [searching, result, recent])

  // 작업(CP-1 · F-07-11) — 입력이 있을 때만 · 결과 위에 선다(07 *"액션 우선"*). 고르는 차례는 작업 → 결과가 한 줄로 잇는다.
  // 페이지의 작업(CP-2) — 지금 주소의 페이지에서 단추가 등록한 것(권한이 없으면 단추가 등록하지 않는다). 앱의 작업과 같은 규칙으로 맞춘다.
  const pageCommands = usePageCommands()
  const actions = useMemo((): OverlayAction[] => {
    const app = appActionsFor({ pageId: currentPageId }).map((action): OverlayAction => ({
      kind: 'app', key: action.id, label: action.label, keywords: action.keywords, shortcut: action.shortcut, action,
    }))
    const page = pageCommands
      .filter((command) => command.pageId === currentPageId)
      .map((command): OverlayAction => ({ kind: 'page', key: command.id, label: command.label, keywords: command.keywords, shortcut: null, command }))
    return rankByQuery(query, [...app, ...page])
  }, [query, currentPageId, pageCommands])
  // "AI 에게 묻기"(QA-1) — 글이 있고 AI 를 쓸 수 있으면 맨 아래 한 줄(작업 → 결과 → 이 줄로 잇는다)
  const askIndex = actions.length + rows.length
  const count = askIndex + (askQuery === null ? 0 : 1)

  // 검색 기록(VA-5) — 이 검색창에서 찾은 말마다 id. 닫으면 이 몸과 함께 사라진다(다시 열어 찾은 같은 말은 새 검색이다)
  const searchLog = useRef(new Map<string, string>())
  const logSearch = useCallback(
    (raw: string, opened: boolean) => {
      const q = raw.trim()
      if (q.length < 2) return
      const id = searchLog.current.get(q) ?? crypto.randomUUID()
      searchLog.current.set(q, id)
      void fetch(`/api/workspaces/${workspaceId}/search/log`, {
        method: 'POST',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id, q, opened }),
      }).catch(() => undefined)
    },
    [workspaceId],
  )
  useEffect(() => {
    if (result?.kind !== 'results') return
    const timer = setTimeout(() => logSearch(query, false), SEARCH_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [result, query, logSearch])

  // ── 질의 (debounce + 이전 요청 취소) ────────────────────────────────
  /** 지금 묻는 것 — 검색어 · 정렬 · 필터. 이동 모드는 빈 글이다(최근 방문은 늘 지금의 것). */
  const askedKey = searching ? `${query.trim()}&sort=${sort}${filterQuery}` : ''
  const answered = useMemo(
    () => (!searching ? { for: '' } : result === null ? null : { for: result.key, failed: result.kind === 'error' || result.kind === 'plan_required' }),
    [searching, result],
  )
  useEffect(() => {
    const q = query.trim()
    // 찾는 중이 아니면(빈 입력 · 좁히는 필터 없음) 아무것도 하지 않는다. **여기서 setState 를 하지 않는 것이
    // 중요하다** — 이동 모드는 파생이므로 쓸 상태가 없다.
    if (!searching) return

    // ★ 이전 요청을 취소한다. F-07-01 이 L 난이도의 근거로 든 것이 이
    //   "요청 취소·경쟁 조건"이다 — 취소하지 않으면 늦게 도착한 옛 응답이
    //   새 응답을 덮어써서, 타이핑을 멈춘 순간 결과가 한 글자 전으로 돌아간다.
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const url = `/api/workspaces/${workspaceId}/search?q=${encodeURIComponent(q)}&sort=${sort}${filterQuery}`
      void fetch(url, { signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) {
            // 팀스페이스 필터의 요금제(10a-3b) — 다른 실패와 가른다(조용히 넓히지 않고 그 까닭을 말한다)
            const body = (await res.json().catch(() => null)) as { error?: unknown } | null
            setResult({ kind: res.status === 403 && body?.error === 'plan_required' ? 'plan_required' : 'error', key: askedKey })
            return
          }
          const data = (await res.json()) as {
            tooShort?: boolean
            minLength?: number
            results?: SearchHitRow[]
            fuzzy?: boolean
          }
          setResult(
            data.tooShort
              ? { kind: 'too_short', minLength: data.minLength ?? 2, key: askedKey }
              : { kind: 'results', rows: data.results ?? [], fuzzy: data.fuzzy === true, key: askedKey },
          )
          setIndex(0)
        })
        .catch((error: unknown) => {
          // 취소는 오류가 아니다. 이것을 구분하지 않으면 타이핑하는 동안
          // 오류 메시지가 계속 깜빡인다.
          if (error instanceof DOMException && error.name === 'AbortError') return
          setResult({ kind: 'error', key: askedKey })
        })
    }, DEBOUNCE_MS)

    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query, sort, workspaceId, searching, filterQuery, askedKey])

  // ── 열려 있는 동안의 키 ─────────────────────────────────────────────
  const openRow = useCallback(
    (row: SearchHitRow) => {
      // 검색에서 연 결과(VA-5)
      if (searching) logSearch(query, true)
      // 닫기가 포커스를 되돌리므로 이동보다 먼저 부른다 — 순서를 바꾸면
      // 새 페이지가 마운트된 뒤에 옛 요소로 포커스를 주려다 아무 일도 안 된다.
      close()
      router.push(rowHref(workspaceId, row))
    },
    [close, router, workspaceId, searching, query, logSearch],
  )

  // 기억해 둔 Enter(FX-26) — 새 결과의 첫 줄을 연다. 결과가 없으면 아무 일도 없다
  const pending = useHeldEnter(askedKey, answered, () => {
    if (rows[0]) openRow(rows[0])
  })

  /**
   * 작업을 한다(CP-1) — 닫기가 포커스를 되돌리므로 먼저 닫는다(`openRow` 와 같은 까닭). 이미 있는 길만 부른다: 페이지 만들기(사이드바의 "새
   * 페이지" 와 같은 개인 최상위) · 설정의 테마(단축키와 같은 함수) · 사이드바의 접기(같은 일을 이벤트로) · 화면 이동. 링크 복사는 클립보드가
   * 거부하면 조용히 넘기지 않고 말한다(07 엣지).
   */
  const runAction = useCallback(
    (item: OverlayAction) => {
      close()
      // 페이지의 작업(CP-2) — 등록한 단추의 함수 그대로
      if (item.kind === 'page') {
        item.command.run()
        return
      }
      const action = item.action
      switch (action.id) {
        case 'new-page':
          void fetch(`/api/workspaces/${workspaceId}/pages`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ privateTop: true }),
          })
            .then(async (res) => {
              const data = (await res.json().catch(() => null)) as { page?: { id?: string } } | null
              if (!res.ok || typeof data?.page?.id !== 'string') throw new Error('create failed')
              router.push(`/w/${workspaceId}/${data.page.id}`)
              router.refresh()
            })
            .catch(() => setNotice({ text: '새 페이지를 만들지 못했습니다.', error: true }))
          return
        case 'copy-link':
          if (currentPageId !== null) copyPageLink(currentPageId)
          return
        case 'toggle-theme':
          toggleThemeNow(workspaceId, () => router.refresh())
          return
        case 'toggle-sidebar':
          requestSidebarToggle()
          return
        case 'open-settings':
          router.push(`/w/${workspaceId}/settings`)
          return
        case 'open-inbox':
          router.push(`/w/${workspaceId}/inbox`)
          return
        case 'go-home':
          router.push(`/w/${workspaceId}`)
          return
        case 'open-shortcuts':
          // 오버레이가 닫히며 포커스를 돌려준 뒤에 연다 — 패널이 "열기 전의 자리"를 팔레트의 입력칸으로 잡지 않게(KS-1)
          window.setTimeout(openShortcutsPanel, 0)
          return
      }
    },
    [close, copyPageLink, currentPageId, router, workspaceId, setNotice],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // IME 조합 중의 Enter 는 한글 후보 확정이다. 가로채면 한국어로 검색할 수 없다.
      if (event.isComposing) return
      // Shift + Ctrl/Cmd + J 는 껍데기가 한다.
      if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) return

      // 사람 고르개가 펼쳐져 있으면(10a-3b) ↑↓ · Enter 는 고르개의 것이다 — 여기(window 의 capture)서 멈추면 고르개의 입력까지 가지 않는다.
      // Esc 는 고르개만 닫는다(덮개는 그대로).
      if (picker !== null) {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          setPicker(null)
          inputRef.current?.focus()
        }
        return
      }

      // 에디터·사이드바의 window 리스너까지 내려보내지 않는다. `preventDefault()`
      // 로는 막을 수 없다(§6) — 그건 브라우저 기본 동작만 막는다.
      //
      // ⚠ **이 줄이 지금 에디터를 지키고 있는 것은 아니다.** 반사실로 확인했다:
      //   빼고 `npm run e2e` 를 돌려도 135개가 전부 통과한다. 에디터가 안전한
      //   진짜 이유는 **포커스 격리**다 — 오버레이가 열리면 포커스가 이 입력창으로
      //   가고, ProseMirror 의 `handleKeyDown` 은 `view.dom` 의 리스너이므로
      //   이벤트 경로에 `view.dom` 이 아예 없다. (슬래시 메뉴(#27)는 달랐다.
      //   거기서는 포커스가 에디터에 남아 있어서 타깃이 `view.dom` 안이었다.)
      //
      //   그래도 남겨 두는 이유: `window` 에 keydown 리스너를 다는 컴포넌트가
      //   이미 여럿이다(사이드바 · 블록 거터 · 공유 패널). 그중 하나가 Enter 나
      //   화살표를 집는 순간 이 줄이 load-bearing 이 된다.
      event.stopPropagation()

      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      // 작업과 결과는 한 줄로 잇는다(CP-1) — 0..작업 수-1 이 작업, 그 뒤가 결과. 줄이 하나도 없어도 Enter 는 받는다(FX-26 — 찾는 중)
      if (event.key === 'ArrowDown') {
        event.preventDefault()
        pending.arrow(count > 0)
        if (count > 0) setIndex((i) => (i + 1) % count)
      } else if (event.key === 'ArrowUp') {
        event.preventDefault()
        pending.arrow(count > 0)
        if (count > 0) setIndex((i) => (i - 1 + count) % count)
      } else if (event.key === 'Enter') {
        event.preventDefault()
        const at = Math.min(index, count - 1)
        // 작업 줄은 기기에서 바로 거른 것이라 기다리지 않는다
        if (at >= 0 && at < actions.length) {
          runAction(actions[at]!)
          return
        }
        const enter = pending.enter(event.repeat)
        if (enter === 'hold' || event.repeat) return
        // "AI 에게 묻기" 는 맨 아래 줄이다 — 답이 오기 전에는 결과가 없어 첫 줄로 보일 뿐이라 기다린다(↑ 로 골랐으면 바로 묻는다)
        if (at === askIndex && askQuery !== null) askAi(askQuery)
        else if (enter === 'pick') {
          const row = rows[at - actions.length]
          if (row) openRow(row)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    keysRef.current = true
    return () => {
      keysRef.current = false
      window.removeEventListener('keydown', onKeyDown, true)
    }
  }, [rows, actions, count, index, close, openRow, runAction, picker, askAi, askQuery, askIndex, inputRef, keysRef, pending])

  const mac = isMacPlatform()

  /** 사람 필터 값의 이름 — 나 · 고른 사람(모르면 떠난 사용자). */
  const personName = (value: string): string => (value === SEARCH_ME ? '나' : Object.hasOwn(names, value) ? names[value]! : LEFT_USER)

  /** 사람 필터를 고른다(10a-3b) — 한 사람 · 고르개를 닫고 입력으로 돌아간다. */
  const pickPerson = (which: PersonFilter, value: string | null) => {
    setChosen((f) => ({ ...f, [which]: value }))
    setPicker(null)
    inputRef.current?.focus()
  }

  /** 사람 필터 칩 — 누르면 고르개를 펼치고 접는다. 포커스를 옮기지 않는다(고르개의 입력이 받는다 · 접힘은 그 입력이 포커스를 잃을 때). */
  const personChip = (which: PersonFilter, testId: string) => {
    const value = filters[which]
    return (
      <button
        type="button"
        aria-pressed={value !== null}
        aria-expanded={picker === which}
        data-testid={testId}
        onPointerEnter={prefetchPeopleEditor}
        onFocus={prefetchPeopleEditor}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setPicker((p) => (p === which ? null : which))}
        className={CHIP}
      >
        {PERSON_FILTER_LABEL[which]}
        {value !== null && `: ${personName(value)}`} ▾
      </button>
    )
  }

  return (
    <>
      {/* 필터(10a-2 · F-07-03) — 입력 아래에 늘 선다(치기 전에도 고른다) · 누르면 입력으로 돌아간다 */}
      <div data-testid="search-filters" className="flex flex-none flex-wrap items-center gap-1 border-b border-neutral-100 px-4 py-1.5 text-xs text-neutral-600 dark:border-neutral-800 dark:text-neutral-300">
        <button
          type="button"
          aria-pressed={filters.titleOnly}
          data-testid="search-filter-title"
          onClick={() => {
            setChosen((f) => ({ ...f, titleOnly: !f.titleOnly }))
            inputRef.current?.focus()
          }}
          className={CHIP}
        >
          제목만
        </button>
        <button
          type="button"
          aria-pressed={filters.createdBy === 'me'}
          data-testid="search-filter-mine"
          onClick={() => {
            setChosen((f) => ({ ...f, createdBy: f.createdBy === 'me' ? null : 'me' }))
            inputRef.current?.focus()
          }}
          className={CHIP}
        >
          내가 만든
        </button>
        {personChip('createdBy', 'search-filter-creator')}
        {personChip('editedBy', 'search-filter-editor')}
        <select
          aria-label="편집 기간"
          data-testid="search-filter-edited"
          value={filters.edited ?? ''}
          onChange={(event) => {
            const value = event.target.value
            setChosen((f) => ({ ...f, edited: (SEARCH_EDITED_RANGES as readonly string[]).includes(value) ? (value as SearchEditedRange) : null }))
            inputRef.current?.focus()
          }}
          className="rounded-full border border-neutral-200 bg-transparent px-1.5 py-0.5 dark:border-neutral-700"
        >
          <option value="">편집 — 언제든</option>
          {SEARCH_EDITED_RANGES.map((range) => (
            <option key={range} value={range}>
              편집 — {EDITED_LABEL[range]}
            </option>
          ))}
        </select>
        {/* 팀스페이스(10a-3b) — 내가 멤버인 것 · 요금제가 허락하지 않으면 고르개 대신 그 까닭 */}
        {teamspaces.length > 0 &&
          (teamspaceFilterAllowed ? (
            <select
              aria-label="팀스페이스"
              data-testid="search-filter-teamspace"
              value={filters.teamspace ?? ''}
              onChange={(event) => {
                const value = event.target.value
                setChosen((f) => ({ ...f, teamspace: value === '' ? null : value }))
                inputRef.current?.focus()
              }}
              className="max-w-[10rem] rounded-full border border-neutral-200 bg-transparent px-1.5 py-0.5 dark:border-neutral-700"
            >
              <option value="">팀스페이스 — 전체</option>
              {teamspaces.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          ) : (
            <span data-testid="search-filter-teamspace-locked" title={TEAMSPACE_PLAN_NOTE} className="rounded-full border border-dashed border-neutral-200 px-2 py-0.5 text-neutral-400 dark:border-neutral-700">
              팀스페이스 🔒
            </span>
          ))}
        {currentPageId !== null && (
          <button
            type="button"
            aria-pressed={filters.within !== null}
            data-testid="search-filter-within"
            onClick={() => {
              setChosen((f) => ({ ...f, within: f.within === currentPageId ? null : currentPageId }))
              inputRef.current?.focus()
            }}
            className={CHIP}
          >
            이 페이지 안에서
          </button>
        )}
        {activeFilterCount(filters) > 0 && (
          <button
            type="button"
            data-testid="search-filter-clear"
            onClick={() => {
              setChosen(NO_SEARCH_FILTERS)
              inputRef.current?.focus()
            }}
            className="ml-auto text-neutral-400 hover:text-neutral-600"
          >
            필터 풀기
          </button>
        )}
      </div>
      {/* 사람 고르개(10a-3b) — 칩 줄 아래 제자리에(떠 있으면 대화상자가 자른다). 표의 사람 칸과 같은 고르개 · 맨 위 "나" */}
      {picker !== null && (
        <div
          data-testid="search-filter-person"
          data-filter={picker}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPicker(null)
          }}
          className="flex-none border-b border-neutral-100 px-4 py-1.5 dark:border-neutral-800"
        >
          <PeopleEditor
            // 다른 사람 필터로 바꾸면 새로 — 찾던 말을 넘기지 않고 입력이 포커스를 받는다
            key={picker}
            inline
            workspaceId={workspaceId}
            current={filters[picker] === null || filters[picker] === SEARCH_ME ? [] : [filters[picker]!]}
            names={names}
            leading={
              <button
                type="button"
                data-testid="search-filter-person-me"
                data-picked={filters[picker] === SEARCH_ME || undefined}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pickPerson(picker, filters[picker] === SEARCH_ME ? null : SEARCH_ME)}
                className="mb-1 flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
              >
                <span className="w-3 text-xs text-blue-600" aria-hidden>
                  {filters[picker] === SEARCH_ME ? '✓' : ''}
                </span>
                <span className="flex-1">나</span>
              </button>
            }
            onChange={(ids, known) => {
              setNames((n) => ({ ...n, ...known }))
              // 한 사람 — 새로 든 사람이 값이다. 고른 사람을 다시 고르면 푼다
              const current = filters[picker]
              pickPerson(picker, ids.find((id) => id !== current) ?? null)
            }}
          />
        </div>
      )}
      {/* 정렬(8l-2) — 찾는 동안만 뜻이 있다(빈 입력은 최근 방문). F-07-02 의 다섯 그대로. */}
      {searching && (
        <label className="flex flex-none items-center gap-2 border-b border-neutral-100 px-4 py-1 text-xs text-neutral-500 dark:border-neutral-800">
          정렬
          <select
            data-testid="search-sort"
            value={sort}
            onChange={(event) => setSort(event.target.value as SearchSort)}
            className="rounded border border-neutral-200 bg-transparent px-1 py-0.5 dark:border-neutral-700"
          >
            {SEARCH_SORTS.map((s) => (
              <option key={s} value={s}>
                {SORT_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="min-h-0 flex-1 overflow-auto" data-testid="search-results">
        {/* 작업(CP-1 · F-07-11) — 입력에 맞는 것만 · 결과 위 · 단축키가 있으면 함께 적는다(07 *"학습 유도"*) */}
        {actions.length > 0 && (
          <>
            <p className="px-4 pt-3 text-xs font-medium text-neutral-400">작업</p>
            <ul role="listbox" aria-label="작업" data-testid="command-actions">
              {actions.map((action, i) => (
                <li key={action.key}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === index}
                    data-testid="command-action"
                    data-action={action.key}
                    onMouseEnter={() => setIndex(i)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => runAction(action)}
                    className={`flex w-full items-center justify-between px-4 py-2 text-left text-sm ${i === index ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
                  >
                    <span>{action.label}</span>
                    {action.shortcut !== null && (
                      <kbd className="text-xs text-neutral-400">{formatCommandShortcut(action.shortcut, mac)}</kbd>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {!searching && rows.length > 0 && (
          <p className="px-4 pt-3 text-xs font-medium text-neutral-400">최근 방문</p>
        )}

        {/* 오타 대체(10p-3 · 정본 §3.9 [보강] 검색 오타 대체 ⑤) — 맞는 결과가 아니라는 것을 먼저 말한다 */}
        {mode.kind === 'results' && mode.fuzzy && rows.length > 0 && (
          <p className="px-4 pt-3 text-xs text-neutral-500 dark:text-neutral-400" data-testid="search-fuzzy">
            일치하는 결과가 없어 비슷한 제목을 보여 줍니다.
          </p>
        )}

        {rows.length > 0 && (
          <ul role="listbox" aria-label={searching ? '검색 결과' : '최근 방문'} aria-busy={isStaleList(askedKey, answered)}>
            {rows.map((row, i) => (
              <li key={row.pageId}>
                <a
                  href={rowHref(workspaceId, row)}
                  role="option"
                  aria-selected={actions.length + i === index}
                  data-testid="search-hit"
                  data-page-id={row.pageId}
                  data-kind={row.kind}
                  // 마우스가 지나가면 선택을 옮긴다 — 키보드 선택과 마우스
                  // 호버가 따로 보이면 Enter 가 어디로 갈지 알 수 없다.
                  onMouseEnter={() => setIndex(actions.length + i)}
                  onClick={(event) => {
                    // `cmd+click`(새 탭)은 브라우저에게 맡긴다(F-07-01) — 결과를 연 것이다(VA-5).
                    if (event.metaKey || event.ctrlKey || event.shiftKey) {
                      if (searching) logSearch(query, true)
                      return
                    }
                    event.preventDefault()
                    openRow(row)
                  }}
                  className={`block px-4 py-2 ${
                    actions.length + i === index ? 'bg-neutral-100 dark:bg-neutral-800' : ''
                  }`}
                >
                  <span className="block truncate text-sm">
                    <PageIconView
                      icon={row.icon}
                      fallback
                      glyph={row.kind === 'database' ? DATABASE_GLYPH : undefined}
                      className="mr-1.5 align-[-0.125em]"
                    />
                    <Highlighted text={row.title || UNTITLED} query={searching ? query : ''} />
                    {row.verification === 'verified' && (
                      <span data-testid="search-result-verified" title="검증됨" className="ml-1.5 text-xs text-emerald-600">✓</span>
                    )}
                    {row.verification === 'expired' && (
                      <span data-testid="search-result-expired" className="ml-1.5 text-xs text-amber-600">만료</span>
                    )}
                  </span>

                  {row.breadcrumb.length > 0 && (
                    <span className="mt-0.5 block truncate text-xs text-neutral-400">
                      {row.breadcrumb.map((b) => b.title || UNTITLED).join(' / ')}
                    </span>
                  )}

                  {row.snippet !== '' && (
                    <span className="mt-0.5 block truncate text-xs text-neutral-500 dark:text-neutral-400">
                      <Highlighted text={row.snippet} query={query} />
                    </span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        )}

        {mode.kind === 'loading' && rows.length === 0 && (
          <p className="px-4 py-6 text-sm text-neutral-400">찾는 중…</p>
        )}

        {mode.kind === 'results' && mode.rows.length === 0 && (
          <p className="px-4 py-6 text-sm text-neutral-500" data-testid="search-empty">
            검색 결과가 없습니다.
            {/* 어떤 필터가 줄였는지(07 엣지) — 위의 "필터 풀기" 로 넓힌다 */}
            {activeFilterCount(filters) > 0 && ` 필터 ${activeFilterCount(filters)}개가 걸려 있습니다 — 위의 "필터 풀기" 로 넓혀 보세요.`}
          </p>
        )}

        {/* 짧은 쿼리는 오류가 아니다 — 타이핑하는 중이다. 무엇이 더 필요한지만 알린다. */}
        {mode.kind === 'too_short' && (
          <p className="px-4 py-6 text-sm text-neutral-400">
            {mode.minLength}자 이상 입력하세요.
          </p>
        )}

        {mode.kind === 'plan_required' && (
          <p role="alert" data-testid="search-plan-required" className="px-4 py-6 text-sm text-amber-700 dark:text-amber-400">
            {TEAMSPACE_PLAN_NOTE} 팀스페이스 필터를 풀어 보세요.
          </p>
        )}

        {mode.kind === 'error' && (
          <p role="alert" className="px-4 py-6 text-sm text-red-600 dark:text-red-400">
            검색하지 못했습니다. 잠시 뒤 다시 시도하세요.
          </p>
        )}

        {mode.kind === 'recent' && rows.length === 0 && (
          <p className="px-4 py-6 text-sm text-neutral-400">
            최근 방문한 페이지가 없습니다. 검색어를 입력하세요.
          </p>
        )}

        {/* AI 에게 묻기(QA-1 · F-10-06) — 맨 아래 한 줄 · ↑↓ 로 닿는다 · 채팅 화면이 새 대화로 묻는다 */}
        {askQuery !== null && (
          <ul role="listbox" aria-label="AI" className="border-t border-neutral-100 dark:border-neutral-800">
            <li>
              <button
                type="button"
                role="option"
                aria-selected={index === askIndex}
                data-testid="search-ask-ai"
                onMouseEnter={() => setIndex(askIndex)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => askAi(askQuery)}
                className={`flex w-full items-center gap-2 px-4 py-2 text-left text-sm ${index === askIndex ? 'bg-neutral-100 dark:bg-neutral-800' : ''}`}
              >
                <span aria-hidden="true" className="text-violet-500">✦</span>
                <span className="min-w-0 flex-1 truncate">AI 에게 묻기: “{askQuery}”</span>
                <kbd className="shrink-0 text-xs text-neutral-400">{mac ? '⇧⌘J' : 'Ctrl+Shift+J'}</kbd>
              </button>
            </li>
          </ul>
        )}
      </div>

      <p className="flex-none border-t border-neutral-200 px-4 py-2 text-xs text-neutral-400 dark:border-neutral-700">
        ↑↓ 이동 · Enter 열기 · Esc 닫기
      </p>
    </>
  )
}

/** 일치 구간을 `<mark>` 로 감싼다. 계산은 순수 함수가 한다(`highlight.ts`). */
function Highlighted({ text, query }: { text: string; query: string }) {
  const parts = useMemo(() => splitHighlight(text, query), [text, query])
  return (
    <>
      {parts.map((part, i) =>
        part.hit ? (
          <mark key={i} className="bg-amber-200 text-inherit dark:bg-amber-700/60">
            {part.text}
          </mark>
        ) : (
          <span key={i}>{part.text}</span>
        ),
      )}
    </>
  )
}
