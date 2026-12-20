'use client'

/**
 * "이동" — F-02-08 의 목적지 피커.
 *
 * 사이드바 드래그 앤 드롭(W5-b)이 같은 연산의 다른 진입점이 된다. 그래서
 * 이 컴포넌트는 **목록과 호출만** 하고, 어디로 옮길 수 있는지는 서버가 정한다
 * (`listMovableTargets` · `listTeamspaceDestinations`). 자손 제외 · 권한 규칙이 화면과 서버 양쪽에 있으면
 * 언젠가 어긋나고, 그때 화면은 고를 수 있는데 서버는 거부하는 상태가 된다.
 *
 * 경로 라벨도 서버가 준다 — 볼 수 있는 조상의 제목만 온다. 후보 목록에서 조상 제목을 찾던 예전 방식은 볼 수 없는 조상을
 * 후보에 넣어야 성립했다(그래서 제목이 샜다).
 *
 * 7c-3: 자리는 페이지 · **워크스페이스 최상위 · teamspace 최상위** 셋이다. 뒤의 둘에는 옮기면 누가 보는지를 한 줄로 붙인다
 * (06 F-06-20 — 이동은 권한 전이다). 뿌리가 바뀌는 이동에 전체 권한이 없으면 서버가 거부하고 그 까닭을 말한다(`move-messages.ts`).
 *
 * 7c-13: 자리를 누르면 **먼저 미리보기를 받는다**(`…/move/preview` — 서버가 실제로 옮겨 보고 되돌린 결과). 볼 수 있는 사람이
 * 바뀌면 누가 못 보게 되고 누가 새로 보는지, 따로 공유된 하위 페이지가 여전히 열려 있는지를 보이고 **한 번 더 묻는다**. 바뀌지
 * 않으면 곧바로 옮긴다(`moveNeedsConfirm`). 미리보기가 거부하면 그 까닭을 말한다 — 옮기기와 같은 거부다.
 *
 * BD-3: 이 파일은 **단추 · 여닫기 · 메뉴와의 약속(`register` · `hold`)** 만 쥔다. 패널의 몸(`move-picker.tsx`)은 연 뒤에야 받는다 —
 * 메뉴("···")가 열리거나 단추에 올리거나 포커스하면 미리 받는다. 닫는 쪽(Esc · 바깥 누르기)이 이 파일에 있어 패널이 오기 전에 눌러도 닫힌다.
 */

import dynamic from 'next/dynamic'
import { TOPBAR_BUTTON } from '../topbar-style'
import { useEffect, useState } from 'react'
import { MENU_ROW, usePageMenu, usePageMenuOpen } from './page-menu'

import type { PageIcon } from '@/lib/block/page-icon'
import type { MoveKind } from './move-messages'

const MovePicker = dynamic(() => import('./move-picker').then((m) => m.MovePicker))
const prefetchPicker = (): void => {
  void import('./move-picker').catch(() => undefined)
}

export type MoveTargetOption = {
  id: string
  title: string
  /** 후보의 아이콘(8c-2) — 없으면 null(기본 글리프). */
  icon: PageIcon | null
  /** 루트→부모 순서의 볼 수 있는 조상 제목. */
  path: string[]
}

export type MoveTeamspaceOption = { id: string; name: string; icon: string | null }

export function MovePageControl({
  workspaceId,
  pageId,
  kind = 'page',
  currentParentId,
  currentTeamspaceId,
  currentPrivate = false,
  targets,
  teamspaces,
}: {
  workspaceId: string
  pageId: string
  /** 무엇을 옮기는가 — 문구만 다르다(TI-2). 옮기기의 주소 · 판정은 같다. */
  kind?: MoveKind
  /** 지금 놓인 부모 블록(본문 최상위면 그 페이지). 최상위면 null. */
  currentParentId: string | null
  /** 지금 teamspace 의 최상위에 있으면 그 teamspace. */
  currentTeamspaceId: string | null
  /** 지금 **내 개인 최상위**에 있는가(7c-7). 워크스페이스 최상위와 부모가 같아서(`workspace`) 따로 받는다. */
  currentPrivate?: boolean
  targets: MoveTargetOption[]
  /** 옮길 수 있는 teamspace 최상위(내가 둘 수 있는 것만). */
  teamspaces: MoveTeamspaceOption[]
}) {
  const [open, setOpen] = useState(false)
  const [filter, setFilter] = useState('')
  // 페이지 메뉴("···") 안이면 줄 모양 · 패널은 카드 자리(디자인-2b · `page-menu.tsx`)
  const menu = usePageMenu()
  const menuOpen = usePageMenuOpen()
  useEffect(() => {
    if (menuOpen) prefetchPicker()
  }, [menuOpen])
  useEffect(() => menu?.register('move', () => {
    setOpen(false)
  }), [menu])
  useEffect(() => {
    menu?.hold('move', open)
  }, [menu, open])
  useEffect(() => () => menu?.hold('move', false), [menu])

  return (
    <div className={menu ? '' : 'relative'}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        onPointerEnter={prefetchPicker}
        onFocus={prefetchPicker}
        aria-expanded={open}
        data-testid="move-open"
        className={menu ? MENU_ROW : TOPBAR_BUTTON}
      >
        {menu ? '옮기기' : '이동'}
      </button>

      {open && (
        <MovePicker
          workspaceId={workspaceId}
          pageId={pageId}
          kind={kind}
          inMenu={menu !== null}
          currentParentId={currentParentId}
          currentTeamspaceId={currentTeamspaceId}
          currentPrivate={currentPrivate}
          targets={targets}
          teamspaces={teamspaces}
          filter={filter}
          onFilter={setFilter}
          onDone={() => {
            setOpen(false)
            setFilter('')
          }}
        />
      )}
    </div>
  )
}
