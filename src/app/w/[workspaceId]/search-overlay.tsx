'use client'

/**
 * 검색 오버레이의 껍데기 — W7 (F-07-01)
 *
 * 정본: 07-search-navigation.md F-07-01 · F-07-04
 *
 * 전역 키(검색 열기 · 링크 복사 · 열린 창에서 AI 에게 묻기)의 판정은 레지스트리의 전역 키 하나다(`matchedShortcutKey` · `matchesShortcut` · KS-3).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 껍데기와 몸 (BD-7)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 이 파일은 모든 `/w` 화면의 처음 받는 JS 에 든다. 그래서 **열림 · 여는 키 · 포커스 · 창의 틀 · 입력 칸과 검색어 · 링크 복사와 알림**만
 * 쥐고, 필터 · 정렬 · 결과 · 작업 · 질의 · 검색 기록은 `search-overlay-body.tsx` 가 늦게 받는다(한가할 때 · 사이드바의 검색 단추에
 * 올릴 때 미리). **입력 칸은 몸이 도착해도 다시 만들지 않는다** — 한글 조합 중에 바뀌면 글자가 깨진다. 몸이 오기 전의 Esc · 배경
 * 누르기 · AI 에게 묻기는 여기서 한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * `cmd+K` 의 분기 조건은 "텍스트가 선택되어 있는가"다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-07-01 이 헬프센터를 대조해 확정한 규칙이다: 같은 문서가 `cmd/ctrl+K` 를
 * "opens search" 로도, *"With text selected, press `cmd/ctrl + K` to add a link"*
 * 로도 기술한다. 즉 **"커서가 블록 안에 있는가"가 아니라 "선택이 있는가"** 다.
 *
 * 링크 편집(`promptLink`)은 아직 에디터에 연결되지 않았지만(`keymap.ts` 가
 * 선택적 의존으로 받고 아무도 넘기지 않는다), 규칙은 지금 지킨다 — 나중에
 * 링크를 붙일 때 이 분기를 다시 찾아 고치게 하지 않기 위해서다.
 * `cmd/ctrl+P` 는 그 충돌이 없는 우회 경로다(F-07-01).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 에디터를 지키는 것은 포커스 격리다 — `stopPropagation()` 이 아니다
 * ──────────────────────────────────────────────────────────────────────
 *
 * ↑↓ 는 에디터의 블록 선택 이동에, Enter 는 블록 분할에 걸려 있다(`keymap.ts`).
 * 결과를 고르는 Enter 가 본문을 쪼개면 안 된다.
 *
 * 처음에는 슬래시 메뉴의 교훈(HANDOFF §6 — *"`window` capture 리스너의
 * `preventDefault()` 는 ProseMirror 를 막지 못한다"*)을 그대로 적용해 이 보호를
 * `stopPropagation()` 이 한다고 적었다. **반사실로 확인해 보니 틀렸다** — 그 줄을
 * 빼고 `npm run e2e` 를 돌려도 135개가 전부 통과한다.
 *
 * 진짜 이유는 이렇다: 이 오버레이는 **레이아웃에 있어 에디터 DOM 밖**이고, 열리면
 * 포커스가 오버레이의 입력창으로 간다. ProseMirror 의 `handleKeyDown` 은
 * `view.dom` 에 달린 리스너이므로, 타깃이 그 밖이면 **이벤트 경로에 `view.dom` 이
 * 아예 없다.** 슬래시 메뉴는 달랐다 — 거기서는 포커스가 에디터에 남아 있었다.
 *
 * `stopPropagation()` 은 남겼다. `window` 에 keydown 리스너를 다는 컴포넌트가
 * 이미 여럿이고(사이드바 · 블록 거터 · 공유 패널), 그중 하나가 Enter 나 화살표를
 * 집는 순간 load-bearing 이 된다. 다만 **증명하지 못한 것을 증명한 것처럼 적지
 * 않는다**(§5).
 *
 * **IME 조합 중에는 가로채지 않는다.** 조합 중의 Enter 는 한글 후보 확정이다.
 * 가로채면 한국어로 검색할 수가 없다.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'

import { useFocusTrap } from '@/app/use-focus-trap'
import { copyText } from '@/lib/editor/copy-text'
import { navKeyOf } from '@/lib/nav/nav-keys'
import { pageIdInPath } from '@/lib/search/page-id-in-path'
import { matchedShortcutKey, matchesShortcut } from '@/lib/shortcuts/match'
import {
  SEARCH_OPEN_EVENT,
  loadSearchBody,
  loadedSearchBody,
  prefetchSearchBody,
  type RecentRow,
  type SearchMemory,
  type SearchTeamspace,
} from './search-shared'

export function SearchOverlay({
  workspaceId,
  recent,
  teamspaces,
  teamspaceFilterAllowed,
  aiAsk = false,
}: {
  workspaceId: string
  /** 빈 상태(F-07-04). 서버가 권한으로 걸러서 준다. */
  recent: RecentRow[]
  /** 팀스페이스 필터의 후보(10a-3b) — 사이드바와 같은 목록(`listMyTeamspaces`). */
  teamspaces: SearchTeamspace[]
  /** 요금제가 팀스페이스 필터를 허락하는가(10a-3b — 표시 전용 · 서버가 질의를 만들 때 다시 묻는다). */
  teamspaceFilterAllowed: boolean
  /**
   * "AI 에게 묻기" 줄을 세우는가(QA-1 · 정본 [보강 QA-0] ②) — AI 를 지금 쓸 수 있을 때만(공급자 · 스위치 · 게스트가 아님 — 표시 전용 ·
   * 판정은 게이트가 다시 한다). 줄은 결과 맨 아래(Enter 의 첫 줄을 바꾸지 않는다 · ↑ 한 번이면 닿는다)이고 `/ai?q=` 로 간다.
   */
  aiAsk?: boolean
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const currentPageId = pageIdInPath(usePathname())
  // 몸이 도착했음을 알려 다시 그리는 셈(몸 자체는 `search-shared` 가 쥔다) · 받지 못했는가
  const [, setArrived] = useState(0)
  const [failed, setFailed] = useState(false)

  const inputRef = useRef<HTMLInputElement>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  /** 열기 전에 포커스를 갖고 있던 요소. Esc 로 닫으면 여기로 돌려준다(F-07-01). */
  const returnFocusRef = useRef<Element | null>(null)
  /** 닫았다 열어도 기억하는 것 — 몸이 읽고 쓴다. */
  const memoryRef = useRef<SearchMemory | null>(null)
  const recall = useCallback(() => memoryRef.current, [])
  const remember = useCallback((memory: SearchMemory) => {
    memoryRef.current = memory
  }, [])
  /** 몸의 키 처리가 걸려 있는가 — 아니면 Esc 따위는 껍데기의 것이다. */
  const bodyKeysRef = useRef(false)

  const close = useCallback(() => {
    setOpen(false)
    setQuery('')
    setFailed(false)
    // 원래 자리로 포커스를 돌려준다. ProseMirror 는 선택을 기억하므로
    // `view.dom` 에 포커스를 주면 캐럿이 있던 자리로 돌아온다.
    const back = returnFocusRef.current
    returnFocusRef.current = null
    if (back instanceof HTMLElement) back.focus()
  }, [])

  const openNow = useCallback(() => {
    setOpen((wasOpen) => {
      // 이미 열려 있으면 포커스를 빼앗지 않는다 — 두 번 누른 것이다.
      if (!wasOpen) returnFocusRef.current = document.activeElement
      return true
    })
  }, [])

  // ── 여는 단축키 ─────────────────────────────────────────────────────
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const matched = matchedShortcutKey(event, 'open-search')
      if (matched === null) return

      // ★ `cmd+K` 는 **선택이 있으면** 링크 편집이다(F-07-01). 그때는 비켜준다.
      //   `cmd+P` 에는 그 충돌이 없다.
      if (matched.endsWith('k')) {
        const selection = window.getSelection()
        const hasSelection = selection !== null && !selection.isCollapsed && selection.toString() !== ''
        if (hasSelection) return
        // 코멘트 입력칸의 캐럿이 링크 안이면 그 링크를 고치는 키다(CF-1)
        if (event.target instanceof Element && event.target.getAttribute('data-caret-link') === 'true') return
      }

      // `cmd+P` 는 브라우저 인쇄를, `cmd+K` 는 일부 브라우저의 검색창을 연다.
      event.preventDefault()
      // 에디터의 keymap 까지 가면 안 된다(§6 — preventDefault 로는 못 막는다).
      event.stopPropagation()
      openNow()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [openNow])

  // 사이드바 버튼 등 밖에서 여는 경로.
  useEffect(() => {
    const onOpen = () => openNow()
    window.addEventListener(SEARCH_OPEN_EVENT, onOpen)
    return () => window.removeEventListener(SEARCH_OPEN_EVENT, onOpen)
  }, [openNow])

  // Tab 은 창 안에서만 돈다(FT-1) — 돌려주는 일은 위 close() 가 한다(PM 의 캐럿 자리로).
  useFocusTrap(boxRef, { enabled: open, restoreFocus: false })

  // 열리면 입력창으로 포커스를 옮긴다.
  //
  // **이것이 에디터를 지키는 메커니즘이다**(머리말 참조). 반사실로 확인했다 —
  // 이 한 줄을 끄면 `npm run e2e` 에서 8개가 실패한다. 타이핑이 본문으로 들어가고
  // (오버레이 입력창이 아니라), Enter 가 엉뚱한 페이지를 열고, 결과가 안 바뀐다.
  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  // ── 몸 (BD-7) ───────────────────────────────────────────────────────
  // 하이드레이션 뒤 한가할 때 미리 받는다.
  useEffect(() => {
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(prefetchSearchBody, { timeout: 5000 })
      return () => window.cancelIdleCallback(id)
    }
    const timer = setTimeout(prefetchSearchBody, 1000)
    return () => clearTimeout(timer)
  }, [])
  // 열었는데 아직이면 받는다 — 앞에서 실패했으면 여기서 다시 받는다. 이미 와 있어도 한 번 더 그린다: 몸이 그린 뒤 · 이 효과의 앞에 왔으면
  // 알려 줄 곳이 여기뿐이다(그냥 지나치면 "불러오는 중…" 에 멈춘다).
  useEffect(() => {
    if (!open) return
    let alive = true
    loadSearchBody().then(
      () => {
        if (alive) setArrived((n) => n + 1)
      },
      () => {
        if (alive) setFailed(true)
      },
    )
    return () => {
      alive = false
    }
  }, [open])

  /** 작업을 한 뒤의 짧은 알림(링크 복사 · 실패) — 오버레이를 닫은 뒤에도 몇 초 남는다. */
  const [notice, setNotice] = useState<{ readonly text: string; readonly error: boolean } | null>(null)
  useEffect(() => {
    if (notice === null) return
    const timer = setTimeout(() => setNotice(null), 3000)
    return () => clearTimeout(timer)
  }, [notice])

  /** 그 페이지의 정식 주소를 복사한다 — 팔레트의 "링크 복사"(CP-1)와 `Ctrl/Cmd + L`(NV-1)이 함께 쓴다. 클립보드가 거부하면 말한다(07 엣지). */
  const copyPageLink = useCallback(
    (pageId: string) => {
      const url = `${window.location.origin}/w/${workspaceId}/${pageId}`
      void copyText(url).then((ok) =>
        setNotice(ok ? { text: '링크를 복사했습니다.', error: false } : { text: '링크를 복사하지 못했습니다 — 브라우저가 클립보드를 막았습니다.', error: true }),
      )
    },
    [workspaceId],
  )

  // ── 링크 복사 단축키(NV-1 · F-07-12 · 정본 §3.9 [보강 NV-0] ⑤) ──
  // 페이지가 열린 화면에서만 가로챈다 — 다른 화면에서는 브라우저의 Ctrl+L(주소창)이 그대로 선다.
  useEffect(() => {
    if (currentPageId === null) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (navKeyOf(event) !== 'copy-link') return
      event.preventDefault()
      copyPageLink(currentPageId)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [currentPageId, copyPageLink])

  // "AI 에게 묻기"(QA-1) — 글이 있고 AI 를 쓸 수 있을 때의 글
  const askQuery = aiAsk && query.trim() !== '' ? query.trim() : null

  /** AI 에게 묻는다(QA-1) — 채팅 화면이 새 대화의 첫 턴으로 보낸다. 글이 없으면 채팅 화면만(AI-6 의 단축키와 같다). */
  const askAi = useCallback(
    (q: string | null) => {
      close()
      router.push(q === null ? `/w/${workspaceId}/ai` : `/w/${workspaceId}/ai?q=${encodeURIComponent(q)}`)
    },
    [close, router, workspaceId],
  )

  // ── 열려 있는 동안의 키 가운데 껍데기의 것 ──────────────────────────
  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      // IME 조합 중의 Enter · Esc 는 조합의 것이다.
      if (event.isComposing) return
      // Shift + Ctrl/Cmd + J(QA-1 · 노션의 Q&A 단축키) — 열린 검색 창의 글을 AI 에게 묻는다. 여기(window 의 capture)서 멈춰 AI-6 의 단축키
      // (window 의 bubble)가 빈 채팅 화면으로 한 번 더 가지 않게 한다
      if (matchesShortcut(event, 'ai-chat')) {
        event.preventDefault()
        event.stopPropagation()
        askAi(askQuery)
        return
      }
      // 나머지는 몸의 것이다 — 몸이 아직이면(받는 중 · 실패) 여기서 Esc 로 닫고, 화살표 · Enter 는 바깥의 리스너에 내려보내지 않는다.
      if (bodyKeysRef.current) return
      if (!['ArrowDown', 'ArrowUp', 'Enter', 'Escape'].includes(event.key)) return
      event.stopPropagation()
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [open, askAi, askQuery, close])

  // 작업 뒤의 알림(CP-1) — 오버레이가 닫혀도 남는다
  const noticeView =
    notice === null ? null : (
      <div
        role={notice.error ? 'alert' : 'status'}
        data-testid="command-notice"
        className={`fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-md px-3 py-2 text-sm shadow-lg ${notice.error ? 'bg-red-600 text-white' : 'bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900'}`}
      >
        {notice.text}
      </div>
    )
  if (!open) return noticeView
  const Body = loadedSearchBody

  return (
    <div
      // 배경을 누르면 닫는다. 키보드 사용자에게는 Esc 가 같은 일을 하므로
      // 이 div 자체는 포커스 대상이 아니다.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close()
      }}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 pt-[10vh]"
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label="검색"
        data-testid="search-overlay"
        className="flex max-h-[70vh] w-[92vw] max-w-xl flex-col overflow-hidden rounded-lg bg-white shadow-2xl dark:bg-neutral-900"
      >
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="페이지 검색 또는 이동"
          aria-label="검색어"
          data-testid="search-input"
          // 브라우저의 자동완성 드롭다운이 결과 목록을 가린다.
          autoComplete="off"
          className="w-full flex-none border-b border-neutral-200 bg-transparent px-4 py-3 text-base outline-none dark:border-neutral-700"
        />
        {Body !== null ? (
          <Body
            workspaceId={workspaceId}
            recent={recent}
            teamspaces={teamspaces}
            teamspaceFilterAllowed={teamspaceFilterAllowed}
            currentPageId={currentPageId}
            query={query}
            askQuery={askQuery}
            inputRef={inputRef}
            recall={recall}
            remember={remember}
            keysRef={bodyKeysRef}
            close={close}
            askAi={askAi}
            copyPageLink={copyPageLink}
            setNotice={setNotice}
          />
        ) : failed ? (
          <p role="alert" data-testid="search-body-failed" className="px-4 py-6 text-sm text-red-600 dark:text-red-400">
            불러오지 못했습니다 — 닫았다 열면 다시 시도합니다
          </p>
        ) : (
          <p role="status" data-testid="search-body-loading" className="px-4 py-6 text-sm text-neutral-400">
            불러오는 중…
          </p>
        )}
      </div>
    </div>
  )
}
