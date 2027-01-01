'use client'

/**
 * 페이지 트리 끌어 놓기의 표시 상태 · 손잡이(SD-2 · F-02-08) (HC-9 에서 `sidebar.tsx` 에서 나눴다)
 *
 * 포인터 추적 · 놓을 자리 판정 · 서버 호출은 **지연 로드 모듈**(`sidebar-tree-drag.ts`)이다. 사이드바는 모든 `/w/` 화면의 처음 받는 JS 에
 * 들어 있어 번들 예산이 빠듯하다 — 여기에는 줄에 붙일 핸들러 · 표시 상태만 둔다.
 */

import { useEffect, useMemo, useRef, useState } from 'react'
import type { useRouter } from 'next/navigation'

import type { SortedSections } from '@/lib/block/tree-drop'
import { setSectionFlag } from '@/lib/nav/sidebar-sections'
import { updateSectionPrefs, type getSidebarStore } from './sidebar-state'
import type { TreeDragEnv, TreeDragState, TreeMoveRequest } from './sidebar-tree-drag'
import type { TreeDragHandlers } from './sidebar-tree'
import type { SidebarNode, SidebarTeamspace } from './sidebar'

const loadTreeDrag = () => import('./sidebar-tree-drag')
const TREE_IDLE: TreeDragState = { dragging: null, drop: null }

export function useTreeDrag({
  workspaceId,
  tree,
  privatePages,
  teamspaces,
  sorted,
  busy,
  store,
  router,
  onNote,
}: {
  workspaceId: string
  tree: SidebarNode[]
  privatePages: SidebarNode[]
  teamspaces: SidebarTeamspace[]
  /** 마지막 수정순인 구역(SS-2). */
  sorted: SortedSections
  busy: boolean
  store: ReturnType<typeof getSidebarStore>
  router: ReturnType<typeof useRouter>
  onNote: (note: { readonly text: string; readonly tone: 'error' } | null) => void
}) {
  // 트리 끌어 놓기(SD-2) — 표시 상태 · 지금 값을 돌려주는 환경(끄는 동안 트리가 새로 와도 낡지 않게 렌더마다 갱신) · 끌기 뒤 클릭 삼키기
  const [treeDrag, setTreeDrag] = useState<TreeDragState>(TREE_IDLE)
  const [treeConfirm, setTreeConfirm] = useState<TreeMoveRequest | null>(null)
  const dragEnv = useRef<TreeDragEnv | null>(null)
  const swallowTreeClick = useRef(false)

  useEffect(() => {
    dragEnv.current = {
      workspaceId,
      parts: () => ({ tree, privatePages, teamspaces, sorted }),
      busy: () => busy,
      isExpanded: (id) => store.getSnapshot().expanded.has(id),
      onState: setTreeDrag,
      onError: (text) => onNote(text === null ? null : { text, tone: 'error' }),
      onExpand: (id) => store.expandAll([id]),
      onSection: (key, collapsed) => updateSectionPrefs((p) => setSectionFlag(p, 'collapsed', key, collapsed)),
      onConfirm: setTreeConfirm,
      onMoved: () => router.refresh(),
      swallowClick: swallowTreeClick,
    }
  }, [workspaceId, tree, privatePages, teamspaces, sorted, busy, store, router, onNote])
  const treeHandlers = useMemo<TreeDragHandlers>(
    () => ({
      warm: () => {
        void loadTreeDrag()
      },
      // 마우스 · 펜만 — 터치는 스크롤과 싸운다(터치 손은 페이지의 옮기기 고르개를 쓴다)
      pointerDown: (event, id) => {
        const env = dragEnv.current
        if (env === null || event.button !== 0 || event.pointerType === 'touch') return
        const start = { x: event.clientX, y: event.clientY }
        void loadTreeDrag().then((m) => m.startTreeDrag(env, start, id))
      },
      keyDown: (event, id) => {
        const env = dragEnv.current
        if (env === null || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const row = event.currentTarget.closest<HTMLElement>('[data-tree-id]')
        if (row === null) return
        const direction = event.key === 'ArrowUp' ? -1 : 1
        void loadTreeDrag().then((m) => m.moveByKey(env, id, row, direction))
      },
      click: (event) => {
        if (!swallowTreeClick.current) return
        swallowTreeClick.current = false
        event.preventDefault()
      },
    }),
    [],
  )
  const treeDragValue = useMemo(() => ({ state: treeDrag, handlers: treeHandlers }), [treeDrag, treeHandlers])
  return { treeDrag, treeDragValue, treeConfirm, setTreeConfirm }
}
