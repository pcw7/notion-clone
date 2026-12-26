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
 * `page.tsx` 가 종류에 따라 표 · 보드를 고른다.
 *
 * 이름 바꾸기(IB-2a) — 메뉴의 맨 위. 누르면 그 자리가 입력칸이 된다(Enter 저장 · Esc 취소 — 메뉴는 남는다). 이름의 규칙은 서버의 것이고 거부는 그 칸
 * 아래에 말한다.
 *
 * 본문 안의 표(IB-2a · 정본 §3.5 [보강 IB-1] ⑮)도 이 탭 줄을 쓴다 — `onPick` 을 주면 탭을 누를 때 주소로 가지 않고 그것을 부른다(링크는 그대로라
 * 새 탭으로는 데이터베이스 화면이 열린다 · 미리 받지 않는다). 만들기 · 지우기 뒤의 이동과 다시 읽기는 `useScreenRouter` 를 지나 그 자리가 받는다.
 *
 * 탭이 많으면 탭만 가로로 굴린다 — 메뉴와 "+" 는 늘 보인다. 메뉴는 층(`anchored-layer.tsx`)이라 굴리는 틀 · 화면 끝에서 잘리지 않는다.
 *
 * 뷰 지우기(8e-3b) — 뷰 메뉴에서 고르면 메뉴 안에서 한 번 더 묻는다. 데이터베이스에 **공유** 뷰가 하나뿐이면 서지 않는다(그릴 것이 없어진다).
 * **그 소스를 보는 마지막 공유 뷰**면 뷰만 지울 수 없다(소스마다 뷰가 적어도 하나 — `deleteView` 의 `last_view`). 노션처럼 *"Delete the view
 * and the data source"* 를 묻는다 — 소스를 휴지통으로 보내면(8e-3a) 그 뷰는 숨겨지고, 휴지통에서 되살리면 함께 돌아온다. 노션의 "뷰만
 * 지우기"(주인 없는 소스를 남기기)는 두지 않는다 — 뷰가 없는 소스는 어느 탭에서도 열 수 없다. 지우면 데이터베이스의 첫 뷰로 옮긴다. 내 나만 보는 뷰는
 * 하나뿐이어도 · 소스의 마지막이어도 늘 그 뷰만 지운다(서버는 공유 뷰만 센다 — OV-1 ⑦).
 *
 * 탭 옮기기(10n-18 · F-04-01 *"탭 드래그 재정렬"*) — 뷰 메뉴의 "왼쪽으로 · 오른쪽으로". 끌기의 대안이 먼저다(키보드로 닿는다 · WCAG
 * 2.5.7). 옮기면 서버 렌더를 다시 부른다(탭 목록은 서버가 순서대로 읽는다).
 *
 * 탭 끌기(10n-19 · 정본 [보강] 뷰 탭 순서 바꾸기 ⑤) — 탭을 잡고 4px 넘게 움직이면 끌기다(그 전에 놓으면 탭을 여는 클릭 그대로). 놓을
 * 자리는 `tab-drag.ts` 가 정하고(가운데를 넘은 탭의 다음) 끄는 동안 그 자리에 세로 줄을 그린다. 끌기를 마친 놓기는 탭을 열지 않는다. 탭 줄이 굴러갈 때
 * 손가락으로 미는 것은 굴리기다(옮기기는 메뉴로).
 *
 * 데이터베이스가 소스를 둘 이상 가지면(8e-2 · F-04-23 *"뷰 생성 시 어떤 data source 를 볼지 선택"*) "뷰 추가" 창이 볼 소스를 묻는다 —
 * 처음 값은 지금 뷰의 소스다. 소스가 하나면 묻지 않는다(서버가 그것을 고른다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 나만 보는 뷰 (OV-2 · F-04-01 · F-04-17 · 정본 [보강 OV-2])
 * ──────────────────────────────────────────────────────────────────────
 *
 * 탭 하나가 **누구의 것이냐**로 권한이 갈린다 — 공유 탭은 구조 권한(`canEdit`)이고, 내 나만 보는 탭은 볼 수 있으면 고친다(잠겨 있어도 · 서버 OV-1 ②).
 * 그래서 볼 수만 있는 사람 · 잠긴 데이터베이스에도 "+" 가 서고(`canAddPersonal`), 공유 탭의 메뉴는 "내 뷰로 복제"가 있어 볼 수만 있는 사람에게도 선다.
 * 내 탭에는 이름 뒤에 작은 자물쇠(와 스크린리더용 "나만 보기")가 서고, 공유 탭 뒤에 모여 선다. 옮기기 · 끌기는 같은 무리 안에서만이다(`tab-drag.ts`).
 *
 * "모두에게 보이기"는 되돌릴 수 없다(서버에 거꾸로 가는 길이 없다) — 지우기처럼 메뉴 안에서 한 번 더 묻는다. 제안 모드(`readOnly`)에서는 내 탭도 고치지 못한다.
 *
 * "+" 창은 구조를 고칠 수 있는 사람에게 맨 위에 두 가지 고르기(모두에게 보이기 · 나만 보기)를 준다 — 처음 값은 모두에게 보이기이고 창을 닫으면 돌아간다. 나만
 * 보기에는 폼 · 대시보드가 없다(서버 CHECK). 볼 수만 있는 사람은 고르기 없이 "나만 보는 뷰 추가" 한 줄과 종류만 본다. 고르기는 `menuitemradio` 라 ↑ ↓ 가
 * 종류 항목과 함께 돈다(`moveMenuFocus`).
 */

import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react'
import { Lock } from 'lucide-react'
import dynamic from 'next/dynamic'
import Link from '@/app/link'

import type { MvpViewType } from '@/lib/database/view'
import type { ViewTabsHead } from '@/lib/database/view-screen'
import { databaseHref } from '@/lib/database/open-pages'
import { copyText } from '@/lib/editor/copy-text'
import { TAB_DRAG_THRESHOLD,tabDropBefore, tabDropLineX, tabStepBefore, type TabBox } from '@/lib/database/tab-drag'
import { isExportableViewType } from '@/lib/export/view-export-types'
import { AnchoredLayer, containsAcrossLayers } from '../../anchored-layer'
import { moveMenuFocus } from './row-menu-keys'
import { useScreenRouter as useRouter } from './screen-router'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'

/** CSV 합치기 창(CV-2)은 처음 열 때 받는다. */
const CsvMergeDialog = dynamic(() => import('./csv-merge-dialog').then((m) => m.CsvMergeDialog), { ssr: false })

/** 탭의 종류 아이콘. 장식이다 — 이름이 곧 종류를 말한다. */
export const VIEW_TYPE_ICON: Readonly<Record<string, string>> = { table: '▦', board: '▥', list: '≡', gallery: '⊞', calendar: '▤', chart: '◔', timeline: '☰', form: '✎', map: '⌖' }
const VIEW_TYPE_LABEL: Readonly<Record<MvpViewType, string>> = { table: '표', board: '보드', list: '목록', gallery: '갤러리', calendar: '캘린더', chart: '차트', timeline: '타임라인', map: '지도' }
/** 이 화면이 만들 수 있는 종류(차트는 CH-2, 타임라인은 TL-2 에서 더했다). */
const CREATABLE: readonly MvpViewType[] = ['table', 'board', 'list', 'gallery', 'calendar', 'chart', 'timeline', 'map']

const MENU_ITEM =
  'block w-full rounded px-2 py-1 text-left text-sm hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800'

/** "+" 창이 만드는 뷰를 누가 보나 — 처음 값은 모두에게(창을 닫으면 돌아간다). */
type Audience = 'shared' | 'personal'
const AUDIENCE_LABEL: Readonly<Record<Audience, string>> = { shared: '모두에게 보이기', personal: '나만 보기' }

export function ViewTabs({
  workspaceId,
  databaseId,
  views,
  currentId,
  canEdit,
  canAddPersonal,
  canExport,
  canMerge,
  sources,
  onPick,
  readOnly = false,
  widgetId,
}: {
  workspaceId: string
  databaseId: string
  currentId: string
  /** 위젯을 전체로 연 화면(DB-2) — 탭은 대시보드를 고른 채지만 "뷰 링크 복사" 는 보고 있는 위젯의 주소(`?view=`)다. */
  widgetId?: string
  /** 본문 안의 표(IB-2a) — 탭을 그냥 누르면 주소로 가는 대신 이것을 부른다(머리말). */
  onPick?: (viewId: string) => void
  /** 제안 모드 — 내 나만 보는 탭도 고치지 못한다(OV-2). `canEdit` 는 부르는 쪽이 이미 닫는다. */
  readOnly?: boolean
  /*
   * 나머지(`viewTabsOf` 가 정한다) — `canExport` 는 CSV(F-04-26 · VE-1) · `sources` 는 이 데이터베이스의 소스들(부착 순서): 둘 이상이면 뷰를 만들 때
   * 고르고, `owned` 가 거짓(붙인 소스)이면 폼을 만들 수 없다 — 응답은 소유한 소스의 행이다(7a-3 · 정본 §3.6 끝 [보강] 폼 ⑧).
   */
} & ViewTabsHead) {
  const router = useRouter()
  const [menu, setMenu] = useState<'add' | 'current' | null>(null)
  /** 뷰 메뉴에서 "뷰 지우기"를 고르고 한 번 더 묻는 중이다. */
  const [askingDelete, setAskingDelete] = useState(false)
  /** 뷰 메뉴에서 "모두에게 보이기"를 고르고 한 번 더 묻는 중이다(OV-2 — 되돌릴 수 없다). */
  const [askingShare, setAskingShare] = useState(false)
  /** 이름을 고치는 중 — 치고 있는 글. */
  const [naming, setNaming] = useState<string | null>(null)
  const [nameError, setNameError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** "+" 창의 고르기(OV-2) — 구조를 고칠 수 있는 사람만 본다. 창을 닫으면 처음 값(모두에게)으로. */
  const [audience, setAudience] = useState<Audience>('shared')

  const current = views.find((view) => view.id === currentId) ?? null
  const [addSource, setAddSource] = useState(current?.dataSourceId ?? sources[0]?.id ?? '')

  // ── 이 탭에서 할 수 있는 일(OV-2) ─────────────────────────────────────────────
  /** 지금 탭이 내 나만 보는 탭인가. */
  const mine = current?.personal === true
  /** 지금 탭의 이름 · 종류 · 차례 · 지우기 — 내 탭은 볼 수 있으면(제안 모드가 아니면), 공유 탭은 구조 권한. */
  const canManage = current !== null && (mine ? !readOnly : canEdit)
  /** 나만 보는 뷰를 더하거나 복제할 수 있나 — 볼 수 있으면(잠겨도) · 제안 모드가 아니면. */
  const personalOk = canAddPersonal && !readOnly
  /** 복제할 수 있는 종류 — 폼 · 대시보드는 서버가 400(`unsupported_type`). */
  const duplicable = current !== null && current.type !== 'form' && current.type !== 'dashboard'
  const canDuplicateShared = canEdit && !mine && duplicable
  const canDuplicateMine = personalOk && duplicable
  /** 내 탭을 모두에게 보일 수 있나 — 구조를 고칠 수 있고 잠기지 않았을 때만(`canEdit` 가 둘을 이미 담는다). */
  const canShare = mine && !readOnly && canEdit
  /** CSV 의 행을 지금 보는 소스에 합친다(CV-2) — 대시보드는 행을 보는 뷰가 아니다 · 제안 모드에서는 닫는다. */
  const mergeSource = canMerge && !readOnly && current !== null && current.type !== 'dashboard' ? current.dataSourceId : null
  /** 합치기 창이 열린 소스 — 그 사이 탭을 옮겨도 창의 대상은 그대로다. */
  const [merging, setMerging] = useState<string | null>(null)
  /** "뷰 링크 복사"(DD-1)의 알림 — 그 탭에서의 것만 말한다. */
  const [linkNotice, setLinkNotice] = useState<{ viewId: string; text: string; failed: boolean } | null>(null)
  const notice = linkNotice !== null && linkNotice.viewId === currentId ? linkNotice : null
  // 성공의 알림은 잠깐만 — 실패는 주소를 직접 복사해야 하니 남긴다
  useEffect(() => {
    if (linkNotice === null || linkNotice.failed) return
    const timer = setTimeout(() => setLinkNotice(null), 4000)
    return () => clearTimeout(timer)
  }, [linkNotice])
  /** 공유 뷰의 수 — 마지막 공유 뷰는 지울 수 없고(서버가 공유만 센다), 내 탭은 세지 않는다. */
  const sharedCount = views.filter((view) => !view.personal).length

  const resetMenuState = () => {
    setAskingDelete(false)
    setAskingShare(false)
    setNaming(null)
    setAudience('shared')
  }
  const closeMenu = () => {
    resetMenuState()
    setMenu(null)
  }
  const toggle = (next: 'add' | 'current') => {
    setError(null)
    // 여는 순간 지금 뷰의 소스로 맞춘다 — 다른 탭에서 열었던 고르기가 남지 않게.
    if (next === 'add' && menu !== 'add') setAddSource(current?.dataSourceId ?? sources[0]?.id ?? '')
    resetMenuState()
    setMenu((open) => (open === next ? null : next))
  }

  // ── 메뉴 층의 포커스 · 닫기(`row-menu-button.tsx` 와 같은 태도) ────────────────────────
  /** 열린 메뉴의 단추를 품은 자리 — 층의 기준점이다. 닫혀 있으면 없다. */
  const anchorRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (menu === null) return
    const onDown = (event: MouseEvent) => {
      if (anchorRef.current === null || containsAcrossLayers(anchorRef.current, event.target as Node)) return
      setAskingDelete(false)
      setAskingShare(false)
      setNaming(null)
      setAudience('shared')
      setMenu(null)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [menu])
  // 층은 몸(body)의 끝에 선다 — 포커스를 옮기지 않으면 키보드로 닿지 못한다. 포커스를 쥔 것이 사라졌을 때(이름 · 지우기의 취소 · 실패)도 첫 항목으로
  // (고르기의 항목 `menuitemradio` 도 항목이다 — "+" 창의 첫 항목이 그것이다)
  const listing = menu !== null && naming === null && !askingDelete && !askingShare && !busy
  useEffect(() => {
    const panel = panelRef.current
    if (listing && panel !== null && !panel.contains(document.activeElement)) {
      panel.querySelector<HTMLElement>('[role^="menuitem"]:not([disabled])')?.focus({ preventScroll: true })
    }
  }, [listing, menu])
  /** 일이 끝나 닫는다 — 포커스는 그 메뉴의 단추로(그사이 바깥을 눌러 이미 닫혔으면 건드리지 않는다). */
  const finish = () => {
    anchorRef.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
    closeMenu()
  }
  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (menu === null || event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      event.preventDefault()
      finish()
    } else if (moveMenuFocus(panelRef.current, event.key)) event.preventDefault()
  }

  /** 이름 바꾸기(IB-2a) — 규칙(빈 이름 · 길이)은 서버가 본다. 거부되면 입력칸이 남고 그 아래에 까닭이 선다. */
  const rename = async () => {
    if (current === null || naming === null || busy) return
    if (naming === current.name) return finish()
    setBusy(true)
    setNameError(null)
    const result = await api.updateView(workspaceId, current.id, { name: naming })
    setBusy(false)
    if (!result.ok) {
      setNameError(result.message)
      return
    }
    finish()
    router.refresh()
  }
  const onNameKeyDown = (event: KeyboardEvent) => {
    // 한글을 조합하는 중의 Enter 는 조합의 확정이다 — 저장이 아니다
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      void rename()
    } else if (event.key === 'Escape') {
      // 고치기만 그만둔다 — 메뉴는 남는다
      event.preventDefault()
      event.stopPropagation()
      setNaming(null)
    }
  }

  /** 이 "+" 창이 만드는 뷰가 나만 보는 뷰인가 — 구조를 고칠 수 없는 사람은 고르기가 없고 늘 그렇다(OV-2). */
  const creatingPersonal = !canEdit || audience === 'personal'

  const create = async (type: MvpViewType) => {
    setBusy(true)
    setError(null)
    const result = await panelsApi.createView(workspaceId, databaseId, {
      type,
      name: VIEW_TYPE_LABEL[type],
      ...(sources.length > 1 && addSource !== '' ? { dataSourceId: addSource } : {}),
      ...(creatingPersonal ? { personal: true } : {}),
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    finish()
    router.push(`/w/${workspaceId}/db/${databaseId}?v=${result.value.id}`)
  }

  /** 폼(7a-3) — 일반 뷰와 다른 명령이다(`POST /databases/{id}/forms` · 첫 질문은 제목). 나만 보는 뷰는 폼이 될 수 없다. */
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
      finish()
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
    finish()
    router.refresh()
  }

  /** 지금 보는 뷰를 복제한다(OV-2) — `personal` 이면 내가 보던 그대로(내 개인 필터 · 정렬까지) 내 나만 보는 뷰로, 아니면 모두의 뷰로. 만든 뷰로 옮긴다. */
  const duplicate = async (personal: boolean) => {
    setBusy(true)
    setError(null)
    const result = await panelsApi.duplicateView(workspaceId, currentId, personal)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    finish()
    router.push(`/w/${workspaceId}/db/${databaseId}?v=${result.value.id}`)
  }

  /** 내 나만 보는 뷰를 모두에게 보인다(OV-2) — 되돌릴 수 없다. 같은 뷰가 공유 탭의 맨 뒤에 선다 · 서버 렌더를 다시 받는다. */
  const share = async () => {
    setBusy(true)
    setError(null)
    const result = await panelsApi.shareView(workspaceId, currentId)
    setBusy(false)
    if (!result.ok) {
      setAskingShare(false)
      setError(result.message)
      return
    }
    finish()
    router.refresh()
  }

  /** 지금 보는 뷰의 주소를 복사한다(DD-1) — 볼 수 있는 모두에게. 남의 나만 보는 뷰의 주소는 그 사람에게 기본 뷰로 선다(서버가 정한다). */
  const copyLink = async () => {
    setError(null)
    setLinkNotice(null)
    const href = databaseHref(workspaceId, databaseId, widgetId === undefined ? { v: currentId } : { view: widgetId })
    const url = `${window.location.origin}${href}`
    const ok = await copyText(url)
    // 예전 방식 복사가 임시 textarea 로 포커스를 가져갔을 수 있다 — 닫으며 메뉴 단추로 돌린다
    finish()
    setLinkNotice({ viewId: currentId, failed: !ok, text: ok ? '뷰 링크를 복사했습니다.' : `복사하지 못했습니다. 이 링크를 직접 복사하세요: ${url}` })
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
      finish()
    } finally {
      setBusy(false)
    }
  }

  // 탭 옮기기(10n-18) — 왼쪽은 같은 무리의 바로 앞 탭의 앞으로, 오른쪽은 바로 뒤 탭의 뒤로(그 뒤의 탭 앞 · 없으면 그 무리의 맨 뒤). 무리를 넘지 않는다(OV-2 · `tab-drag.ts`)
  const at = views.findIndex((view) => view.id === currentId)
  const stepLeft = tabStepBefore(views, currentId, -1)
  const stepRight = tabStepBefore(views, currentId, 1)
  const moveTab = async (direction: -1 | 1) => {
    const before = tabStepBefore(views, currentId, direction)
    if (before === undefined) return
    await moveTabTo(currentId, before)
  }
  const moveTabTo = async (viewId: string, before: string | null) => {
    setBusy(true)
    setError(null)
    const result = await panelsApi.moveViewTab(workspaceId, viewId, before)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    finish()
    router.refresh()
  }

  // 이 뷰가 그 소스를 보는 마지막 **공유** 뷰인가 — 그러면 지우기는 "뷰와 소스를 함께 휴지통으로"다(머리말). 내 나만 보는 탭은 아니다 · 볼 수 없는 소스의 뷰면 null(고칠 수도 없다)
  const currentSource = current?.dataSourceId ?? null
  const lastOfSource = !mine && currentSource !== null && views.filter((view) => !view.personal && view.dataSourceId === currentSource).length === 1
  const currentSourceName = sources.find((source) => source.id === currentSource)?.name ?? ''

  const remove = async () => {
    if (current === null) return
    setBusy(true)
    setError(null)
    const result =
      lastOfSource && currentSource !== null
        ? await (await import('./table-api-admin')).trashDataSource(workspaceId, currentSource)
        : await panelsApi.deleteView(workspaceId, current.id)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    finish()
    // 지운 탭은 없다 — 데이터베이스의 첫 뷰로(`?v=` 없이).
    router.push(`/w/${workspaceId}/db/${databaseId}`)
  }

  // ── 탭 줄 ────────────────────────────────────────────────────────
  const rowRef = useRef<HTMLDivElement>(null)
  // 고른 탭이 보이게 — 탭 줄만 굴린다(`scrollIntoView` 는 페이지까지 굴린다). 고른 탭이나 그 자리가 바뀔 때만 — 사람이 굴려 둔 것은 그대로
  useEffect(() => {
    const row = rowRef.current
    const tab = [...(row?.children ?? [])].find((el): el is HTMLElement => el instanceof HTMLElement && el.dataset.viewId === currentId)
    if (row === null || tab === undefined) return
    const right = tab.offsetLeft + tab.offsetWidth
    if (tab.offsetLeft < row.scrollLeft) row.scrollLeft = tab.offsetLeft
    else if (right > row.scrollLeft + row.clientWidth) row.scrollLeft = right - row.clientWidth
  }, [currentId, at])

  // ── 탭 끌기(10n-19) ────────────────────────────────────────────────
  /** 잡은 탭 · 잡은 x · 끌기가 시작됐는가(4px 를 넘었다). */
  const grab = useRef<{ id: string; startX: number; active: boolean } | null>(null)
  /** 끌기를 마친 놓기 뒤의 클릭은 탭을 열지 않는다. */
  const swallowClick = useRef(false)
  const [dragging, setDragging] = useState<string | null>(null)
  /** 놓일 자리의 세로 줄 — 탭 줄의 왼쪽에서 잰 x(굴린 만큼을 더한 것 — 줄은 탭과 함께 굴러간다). */
  const [lineX, setLineX] = useState<number | null>(null)
  const boxes = (): TabBox[] =>
    [...(rowRef.current?.querySelectorAll<HTMLElement>('[data-testid="db-view-tab"]') ?? [])].map((el) => {
      const r = el.getBoundingClientRect()
      return { id: el.dataset.viewId ?? '', left: r.left, width: r.width, personal: el.dataset.personal === 'true' }
    })
  const onTabPointerDown = (event: ReactPointerEvent<HTMLAnchorElement>, tab: { id: string; personal: boolean }) => {
    // 끌 수 있는 탭 — 내 탭은 볼 수 있으면, 공유 탭은 구조 권한(OV-2)
    if (!(tab.personal ? !readOnly : canEdit) || event.button !== 0 || busy) return
    // 손가락으로 미는 것은 굴리기다(굴러갈 때만 — 탭이 다 보이면 끌기 그대로)
    const row = rowRef.current
    if (event.pointerType === 'touch' && row !== null && row.scrollWidth > row.clientWidth) return
    grab.current = { id: tab.id, startX: event.clientX, active: false }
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
      const row = rowRef.current
      setLineX(x === null || row === null ? null : x - row.getBoundingClientRect().left + row.scrollLeft)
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
    // 브라우저가 손가락을 가져갔다(페이지를 굴린다) — 놓기가 오지 않는다
    const onCancel = () => {
      grab.current = null
      setDragging(null)
      setLineX(null)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
    }
  })

  return (
    <nav aria-label="뷰" className="flex min-w-0 flex-col gap-1">
      {/* 위로 맞춘다 — 굴림막대가 서면 틀이 높아져, 가운데로 맞추면 단추가 탭보다 내려앉는다 */}
      <div className="flex items-start gap-1 border-b border-[rgba(42,28,0,0.07)] pb-1 dark:border-neutral-800">
      {/* 굴리는 틀은 탭만 품는다 — 안쪽 여백(과 그만큼의 음수 바깥 여백)은 포커스 테가 틀에 잘리지 않게 */}
      <div ref={rowRef} data-testid="db-view-tabs" className="relative -m-0.5 flex min-w-0 items-center gap-1 overflow-x-auto p-0.5 [scrollbar-width:thin]">
        {lineX !== null && (
          <span aria-hidden data-testid="db-view-drop-line" style={{ left: lineX }} className="pointer-events-none absolute bottom-0 top-0 w-0.5 bg-blue-500" />
        )}
        {views.map((tab) => (
          <Link
            key={tab.id}
            href={`/w/${workspaceId}/db/${databaseId}?v=${tab.id}`}
            prefetch={onPick === undefined ? undefined : false}
            // 그냥 누르기만 온다 — 보조 키 · 가운데 단추는 브라우저의 새 탭이다(Next 의 `Link` 가 가른다)
            onNavigate={
              onPick === undefined
                ? undefined
                : (event) => {
                    event.preventDefault()
                    onPick(tab.id)
                  }
            }
            aria-current={tab.id === currentId ? (onPick === undefined ? 'page' : 'true') : undefined}
            data-testid="db-view-tab"
            data-view-type={tab.type}
            data-view-id={tab.id}
            data-personal={tab.personal ? 'true' : undefined}
            data-dragging={dragging === tab.id ? 'true' : undefined}
            // 나만 보는 탭은 마우스를 올리면 그렇다고 말한다(자물쇠는 장식이다 — 스크린리더는 아래의 sr-only 글을 읽는다)
            title={tab.personal ? '나만 보는 뷰' : undefined}
            // 링크의 브라우저 끌기(주소 끌어 놓기)는 끈다 — 탭 끌기와 겹친다
            draggable={false}
            onPointerDown={(event) => onTabPointerDown(event, tab)}
            onClick={(event) => {
              if (!swallowClick.current) return
              swallowClick.current = false
              event.preventDefault()
            }}
            // 보기 탭 — 디자인-6d(노션 실측: 높이 32px · 14px · 500 · 고른 탭은 따뜻한 회색 5% 바탕 · 둥글기 8px — 밑줄이 아니다)
            className={`flex h-8 shrink-0 items-center whitespace-nowrap rounded-lg px-2 text-sm font-medium ${dragging === tab.id ? 'opacity-50 ' : ''}${
              tab.id === currentId
                ? 'bg-[rgba(33,27,23,0.05)] text-[rgb(44,44,43)] dark:bg-white/5 dark:text-neutral-100'
                : 'text-[rgb(125,122,117)] hover:bg-[rgba(33,27,23,0.05)] dark:text-neutral-400 dark:hover:bg-white/5 dark:hover:text-neutral-200'
            }`}
          >
            <span aria-hidden className="mr-1 text-neutral-400">
              {VIEW_TYPE_ICON[tab.type] ?? '▦'}
            </span>
            {tab.name}
            {tab.personal && (
              <>
                <Lock aria-hidden data-testid="db-view-tab-lock" size={12} strokeWidth={1.75} className="ml-1 shrink-0 text-neutral-400 dark:text-neutral-500" />
                <span className="sr-only"> (나만 보기)</span>
              </>
            )}
          </Link>
        ))}
      </div>

        {current !== null && (
          <span ref={menu === 'current' ? anchorRef : undefined} className="relative mt-0.5 shrink-0" onKeyDown={menu === 'current' ? onMenuKeyDown : undefined}>
            <button
              type="button"
              aria-label={`${current.name} 뷰 메뉴`}
              aria-haspopup="menu"
              aria-expanded={menu === 'current'}
              data-testid="db-view-menu"
              onClick={() => toggle('current')}
              className="rounded px-1.5 py-1 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            >
              ⋯
            </button>
            {menu === 'current' && (
              // 표면은 층의 것이다 — 안쪽에 두면 굴러가는 층이 그림자와 1px 테를 자른다
              <AnchoredLayer testId="db-view-menu-panel" className="w-64 popover-surface p-1">
              <div ref={panelRef} role="menu" aria-label="뷰 메뉴">
                {canManage && naming === null && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-rename"
                    disabled={busy}
                    onClick={() => {
                      setNameError(null)
                      setAskingDelete(false)
                      setAskingShare(false)
                      setNaming(current.name)
                    }}
                    className={MENU_ITEM}
                  >
                    이름 바꾸기
                  </button>
                )}
                {naming !== null && (
                  <div className="px-1 pb-1">
                    <input
                      autoFocus
                      value={naming}
                      readOnly={busy}
                      aria-label="뷰 이름"
                      aria-invalid={nameError !== null}
                      data-testid="db-view-rename-input"
                      onFocus={(event) => event.currentTarget.select()}
                      onChange={(event) => setNaming(event.target.value)}
                      onKeyDown={onNameKeyDown}
                      className="w-full rounded border border-neutral-300 bg-transparent px-1.5 py-1 text-sm dark:border-neutral-700"
                    />
                    {nameError !== null && (
                      <p role="alert" data-testid="db-view-rename-error" className="pt-1 text-xs text-red-600 dark:text-red-400">
                        {nameError}
                      </p>
                    )}
                  </div>
                )}
                {/* 폼(7a-1)은 다른 종류로 바꾸지 않는다 — 설정 · 공개 주소가 남은 채 행을 그리는 뷰가 되면 안 된다 */}
                {(!canManage || current.type === 'form' ? [] : CREATABLE.filter((type) => type !== current.type)).map((type) => (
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
                {/* 공유 뷰의 복제 두 가지(OV-2) — 모두의 뷰로(구조를 고칠 수 있는 사람) · 내 나만 보는 뷰로(볼 수 있으면 — 내 개인 필터 · 정렬까지 가져온다) */}
                {canDuplicateShared && (
                  <button type="button" role="menuitem" data-testid="db-view-duplicate" disabled={busy} onClick={() => void duplicate(false)} className={MENU_ITEM}>
                    복제
                  </button>
                )}
                {canDuplicateMine && !mine && (
                  <button type="button" role="menuitem" data-testid="db-view-duplicate-mine" disabled={busy} onClick={() => void duplicate(true)} className={MENU_ITEM}>
                    내 뷰로 복제
                  </button>
                )}
                <button type="button" role="menuitem" data-testid="db-view-copy-link" disabled={busy} onClick={() => void copyLink()} className={MENU_ITEM}>
                  뷰 링크 복사
                  {mine && <span className="block text-xs text-neutral-500">나만 볼 수 있는 뷰입니다</span>}
                </button>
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
                {mergeSource !== null && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-merge-csv"
                    disabled={busy}
                    onClick={() => {
                      // 포커스를 메뉴 단추로 돌린 뒤 연다 — 창을 닫으면 그리로 돌아간다
                      finish()
                      setMerging(mergeSource)
                    }}
                    className={MENU_ITEM}
                  >
                    CSV 합치기
                  </button>
                )}
                {canManage && stepLeft !== undefined && (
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
                {canManage && stepRight !== undefined && (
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
                {/* 내 나만 보는 뷰의 복제(개인 뷰로) · 모두에게 보이기(되돌릴 수 없다 — 메뉴 안에서 한 번 더 묻는다) */}
                {mine && canDuplicateMine && (
                  <button type="button" role="menuitem" data-testid="db-view-duplicate-mine" disabled={busy} onClick={() => void duplicate(true)} className={MENU_ITEM}>
                    복제
                  </button>
                )}
                {canShare && !askingShare && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-publish"
                    disabled={busy}
                    onClick={() => {
                      setNaming(null)
                      setAskingDelete(false)
                      setAskingShare(true)
                    }}
                    className={MENU_ITEM}
                  >
                    모두에게 보이기
                  </button>
                )}
                {canManage && (mine || sharedCount > 1) && !askingDelete && (
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="db-view-delete"
                    disabled={busy}
                    onClick={() => {
                      setNaming(null)
                      setAskingShare(false)
                      setAskingDelete(true)
                    }}
                    className={`${MENU_ITEM} text-red-600 dark:text-red-400`}
                  >
                    뷰 지우기
                  </button>
                )}
                {askingShare && (
                  <div role="group" aria-label="모두에게 보이기" data-testid="db-view-publish-ask" className="mt-1 flex flex-col gap-1.5 px-2 py-1 text-xs">
                    <p>모두가 이 뷰를 보게 됩니다. 다시 나만 보기로 되돌릴 수는 없습니다.</p>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        data-testid="db-view-publish-confirm"
                        disabled={busy}
                        // 묻는 상자가 열리면 곧바로 Enter 로 확정할 수 있게.
                        autoFocus
                        onClick={() => void share()}
                        className="rounded bg-blue-600 px-2 py-1 text-white hover:bg-blue-700 disabled:opacity-40"
                      >
                        모두에게 보이기
                      </button>
                      <button
                        type="button"
                        data-testid="db-view-publish-cancel"
                        onClick={() => setAskingShare(false)}
                        className="rounded px-2 py-1 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                      >
                        취소
                      </button>
                    </div>
                  </div>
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
              </AnchoredLayer>
            )}
          </span>
        )}

        {(canEdit || personalOk) && (
          <span ref={menu === 'add' ? anchorRef : undefined} className="relative ml-1 mt-0.5 shrink-0" onKeyDown={menu === 'add' ? onMenuKeyDown : undefined}>
            <button
              type="button"
              aria-label="뷰 추가"
              aria-haspopup="menu"
              aria-expanded={menu === 'add'}
              data-testid="db-view-add"
              onClick={() => toggle('add')}
              className="rounded px-1.5 py-1 text-sm text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
            >
              +
            </button>
            {menu === 'add' && (
              <AnchoredLayer testId="db-view-add-panel" className="w-56 popover-surface p-1">
              <div ref={panelRef} role="menu" aria-label="뷰 추가">
                {canEdit ? (
                  // 구조를 고칠 수 있는 사람 — 누가 보나(OV-2). 처음 값은 모두에게, 창을 닫으면 돌아간다. 나만 보기에는 폼 · 대시보드가 없다
                  <div role="group" aria-label="누가 보나" data-testid="db-view-add-audience" className="mb-1 border-b border-neutral-100 pb-1 dark:border-neutral-800">
                    {(['shared', 'personal'] as const).map((value) => (
                      <button
                        key={value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={audience === value}
                        data-testid={`db-view-add-audience-${value}`}
                        disabled={busy}
                        onClick={() => setAudience(value)}
                        className={MENU_ITEM}
                      >
                        <span aria-hidden className="mr-1.5 inline-block w-3 text-neutral-400">
                          {audience === value ? '●' : '○'}
                        </span>
                        {AUDIENCE_LABEL[value]}
                      </button>
                    ))}
                  </div>
                ) : (
                  // 볼 수만 있는 사람 · 잠긴 데이터베이스 — 고르기가 없다. 나만 보는 뷰만 더한다
                  <p data-testid="db-view-add-personal-note" className="px-2 pb-1 pt-1 text-xs text-neutral-500">
                    나만 보는 뷰 추가
                  </p>
                )}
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
                {canEdit && !creatingPersonal && (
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
                )}
                {error !== null && (
                  <p role="alert" data-testid="db-view-add-error" className="px-2 pb-1 pt-1.5 text-xs text-red-600 dark:text-red-400">
                    {error}
                  </p>
                )}
              </div>
              </AnchoredLayer>
            )}
          </span>
        )}

        {busy && <span className="ml-2 mt-2 shrink-0 text-xs text-neutral-400">저장하는 중…</span>}
      </div>

      {/* 알림 자리는 늘 있다 — 글이 바뀌어야 읽어 준다. 비어 있으면 자리를 차지하지 않는다 */}
      <p role="status" data-testid="db-view-link-notice" className={notice === null ? 'sr-only' : 'break-all text-sm text-neutral-600 dark:text-neutral-300'}>
        {notice?.text}
      </p>

      {/* "+" 창이 열려 있으면 그 창 안에서 말한다(위) — 같은 글이 두 번 서지 않게 */}
      {error !== null && menu !== 'add' && (
        <p role="alert" data-testid="db-view-error" className="text-sm text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
      {merging !== null && <CsvMergeDialog workspaceId={workspaceId} dataSourceId={merging} onClose={() => setMerging(null)} onChanged={() => router.refresh()} />}
    </nav>
  )
}
