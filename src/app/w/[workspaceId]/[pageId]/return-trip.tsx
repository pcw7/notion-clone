'use client'

/**
 * 되돌아간 자리 — 방문 기록 · 스크롤 복원 (59번 트랙 NV-2 · F-07-12) — 그리는 것이 없다
 *
 * 정본: 00-canonical-data-model.md §3.9 [보강 NV-0] ⑦ [NV-2 고침] · ⑨ [NV-2]
 *
 *   · `VisitMark`(페이지 화면 · 피크) — 서버 렌더의 표지를 붙인다. 같은 표지를 두 번째로 붙이면 라우터가 받아 둔 렌더(뒤로 · 앞으로)를 다시 그린
 *     것이라 방문 라우트를 부른다 — 서버는 그 열기를 보지 못했다. 브라우저가 문서째 되살려도(`pageshow` 의 `persisted`) 부른다. 404(그 사이 지워졌거나
 *     볼 수 없게 됐다)면 화면을 서버에 다시 물어 안내 화면에서 멈춘다(⑥). 부품이 새로 서며 처음 붙이는 표지(새로 연 것)도 알린다 — 조회만
 *     (`fresh` · 조회 분석 VA-1 · 정본 §3.8 [보강 VA-0] ②). 서 있는 부품에 온 새 표지(다시 그림 — `router.refresh`)는 알리지 않는다.
 *   · `ScrollRestore`(페이지 화면만) — 히스토리 항목마다 스크롤 자리를 적고, 같은 항목으로 돌아오면 본문(협업 편집기 — 늦게 붙는다)이 자라는 동안
 *     그 자리로 맞춘다. 사람이 먼저 움직이면 · 5초가 지나면 멈춘다. Navigation API 가 없는 브라우저는 브라우저에 맡긴다.
 *   · `NewestRender`(페이지 화면 · IB-4) — 본문 위의 행 피크는 같은 페이지의 다른 항목이다(`?peek=`). 여닫아도 화면은 그대로 서 있는데, 뒤로 · 앞으로는
 *     라우터가 **그 항목을 열 때** 받아 둔 렌더를 다시 준다 — 남이 고쳐 피크를 열 때 새로 받은 제목 · 아이콘이 닫으면서 옛 값으로 돌아간다(이 탭에서
 *     고친 것은 `router.refresh()` 가 받아 둔 것을 버려 괜찮다). 이미 본 렌더가 다시 오면 가장 늦게 받은 것을 그대로 둔다(다시 서는 화면은 새로
 *     시작하므로 해당이 없다).
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

import { createRenderMarks, createScrollMemory, restoreTarget, restoreY } from '@/lib/nav/return-trip'

/** 이 탭에서 붙인 렌더 표지 · 항목마다의 스크롤 자리 — 화면이 내려가도 남는다(돌아왔을 때 읽는다). */
const renderMarks = createRenderMarks()
const scrollMemory = createScrollMemory()

/** 복원을 지키는 시간 — 그 뒤에 자란 문서는 따라가지 않는다(늦게 뜬 그림이 사람의 자리를 옮기지 않게). */
const RESTORE_MS = 5000

/** 사람이 움직였다는 신호 — 하나라도 오면 복원을 멈춘다(사람이 이긴다). */
const HUMAN_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const

/**
 * Navigation API(TypeScript 의 DOM 타입에 아직 없다) — 읽는 것만. `key` 를 쓴다 — Next 가 라우터 상태마다 `replaceState` 를 불러 `id` 는 바뀐다.
 */
type NavigationLike = EventTarget & { readonly currentEntry: { readonly key: string } | null }

/** 서 있는 화면이 기억하는 렌더의 수 — 피크를 여닫은 만큼 는다. */
const RENDERS_KEPT = 50

export function NewestRender({ render, children }: { render: string; children: ReactNode }) {
  const [held, setHeld] = useState<{ readonly children: ReactNode; readonly seen: readonly string[] }>({ children, seen: [render] })
  if (held.seen.includes(render)) return held.children
  setHeld({ children, seen: [render, ...held.seen].slice(0, RENDERS_KEPT) })
  return children
}

export function VisitMark({ workspaceId, pageId, render }: { workspaceId: string; pageId: string; render: string }) {
  const router = useRouter()
  /** 이 부품이 이미 본 표지(와 그 페이지) — 개발 모드(Strict)의 두 번째 effect 를 "다시 그림" 으로 세지 않는다. */
  const handled = useRef<{ readonly pageId: string; readonly render: string } | null>(null)

  useEffect(() => {
    /** `fresh` — 새로 연 것(최근 방문은 서버 렌더가 남겼다 · 조회만 · 조회 분석 VA-1). 아니면 되돌아간 열기(방문 + 조회). */
    const record = (fresh: boolean): void => {
      void fetch(
        `/api/workspaces/${workspaceId}/pages/${pageId}/visit`,
        fresh ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"fresh":true}' } : { method: 'POST' },
      )
        .then((res) => {
          // 없거나 볼 수 없다 — 받아 둔 화면을 걷고 서버의 판정(404 · 접근 요청)을 그린다
          if (res.status === 404) router.refresh()
        })
        // 기록은 편의 기능이다 — 실패해도 화면을 건드리지 않는다(`recordVisit` 머리말)
        .catch(() => undefined)
    }
    const seen = handled.current
    if (seen?.render !== render) {
      // 서 있는 부품에 온 같은 페이지의 새 표지 — 서버가 같은 화면을 다시 그렸다(`router.refresh`). 조회가 아니다(정본 [보강 VA-0] ②).
      // 다른 페이지면(피크가 다른 행으로) 새로 연 것이다
      const standing = seen !== null && seen.pageId === pageId
      handled.current = { pageId, render }
      // 두 번째로 붙는 표지 — 받아 둔 렌더를 다시 그렸다(되돌아간 열기). 처음 붙는 표지는 서버가 그 렌더에서 방문을 이미 남겼다
      if (!renderMarks.firstMount(render)) record(false)
      else if (!standing) record(true)
    }
    const onShow = (event: PageTransitionEvent): void => {
      if (event.persisted) record(false)
    }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [workspaceId, pageId, render, router])

  return null
}

export function ScrollRestore() {
  // 레이아웃 효과 — 커밋 안에서 적어 둔 자리를 읽는다(그 뒤에 오는 브라우저의 잘린 복원 · 스크롤 사건보다 먼저)
  useLayoutEffect(() => {
    const navigation = (window as { navigation?: NavigationLike }).navigation
    const entryKey = navigation?.currentEntry?.key
    if (navigation === undefined || entryKey === undefined) return
    const path = window.location.pathname
    const target = restoreTarget(scrollMemory.recall(entryKey), path, window.location.hash)
    let restoring = target !== null

    const remember = (): void => {
      // 이 화면에 있는 동안만 적는다 — 떠나는 사이의 사건이 다음 화면의 자리를 적지 않게. 적는 곳은 **지금 항목**이다 — 본문 위의 피크를 여닫으면
      // 화면은 그대로인데 항목이 는다(IB-4)
      const key = navigation.currentEntry?.key
      if (!restoring && key !== undefined && window.location.pathname === path) scrollMemory.remember(key, { y: window.scrollY, path })
    }
    let observer: ResizeObserver | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const stop = (): void => {
      if (!restoring) return
      restoring = false
      observer?.disconnect()
      if (timer !== null) clearTimeout(timer)
      for (const type of HUMAN_INPUT) window.removeEventListener(type, stop, true)
      remember()
    }
    const apply = (): void => {
      if (!restoring || target === null) return
      window.scrollTo(0, restoreY(target, document.documentElement.scrollHeight, window.innerHeight))
    }

    if (restoring) {
      for (const type of HUMAN_INPUT) window.addEventListener(type, stop, { capture: true, passive: true })
      // 관찰을 걸면 다음 프레임에 한 번 오고(브라우저의 복원 뒤) · 본문이 붙어 문서가 자랄 때마다 다시 온다
      observer = new ResizeObserver(apply)
      observer.observe(document.body)
      timer = setTimeout(stop, RESTORE_MS)
      apply()
    }
    window.addEventListener('scroll', remember, { passive: true })
    // 굴리지 않고 생긴 항목(피크를 열었다 · 닫았다)에도 그 자리를 남긴다
    navigation.addEventListener('currententrychange', remember)
    return () => {
      stop()
      window.removeEventListener('scroll', remember)
      navigation.removeEventListener('currententrychange', remember)
    }
  }, [])

  return null
}
