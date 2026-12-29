/**
 * 블록 메뉴 — 화면 (F-01-08 시나리오 4 · F-12-13)
 *
 * ⚠ `'use client'` 를 달지 않는다 — `block-gutter.tsx` 와 같은 이유(이미 클라이언트
 * 그래프 안이고, 함수 props 는 경계를 넘지 못한다).
 *
 * 어떤 항목이 켜져 있는지, 키 하나가 커서를 어디로 옮기는지는 전부
 * `lib/editor/block-menu.ts` 가 정한다. 여기서 하는 일은 그리기 · 포커스 · 클립보드뿐이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 접근성 (F-12-13)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본: *"포커스 트랩 + `esc` 닫기 + 닫은 뒤 원래 요소로 포커스 복귀."*
 *
 *   - `role="menu"` / `menuitem` / 하위 메뉴는 `menuitemradio` + `aria-checked`
 *   - **roving tabindex** — 커서가 있는 항목만 `tabIndex=0`. 포커스는 늘 한 곳에 있다
 *   - 꺼진 항목은 `disabled` 가 아니라 `aria-disabled` — `disabled` 는 포커스를 받지
 *     못해서 화살표로 지나가다 멈출 곳이 사라진다(그래서 커서 규칙이 건너뛴다)
 *   - 닫히면 **에디터로 포커스를 돌려준다.** 블록 선택은 그대로라 이어서
 *     `Mod+Shift+↑↓` 같은 키를 칠 수 있다. 바깥을 눌러 닫았으면 돌려주지 않는다 —
 *     누른 곳이 포커스를 가져가야 한다
 */

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { EditorView } from '@tiptap/pm/view'

import type { InlineDatabaseHost } from '@/lib/editor/inline-database-host'
import {
  blockLinkPath,
  blockMenuItems,
  databaseShapeMenuOf,
  firstEnabled,
  navigateMenu,
  setBlockColorCommand,
  setCodeWrapSelectionCommand,
  setCodeViewSelectionCommand,
  setQuoteSizeSelectionCommand,
  type BlockMenuAction,
  type DatabaseWideMenu,
  type MenuCursor,
  type MenuItem,
} from '@/lib/editor/block-menu'
import { codeBlockInfo } from '@/lib/editor/code-block'
import { listStartOf } from '@/lib/block/list-marker'
import { listMenuItem, setListFormatCommand, setListStartCommand } from '@/lib/editor/list-menu'
import { copyText } from '@/lib/editor/copy-text'
import {
  deleteBlockSelectionCommand,
  duplicateBlockSelectionCommand,
  isBlockSelection,
  turnSelectionIntoCommand,
} from '@/lib/editor/block-selection'
import type { CommandDeps } from '@/lib/editor/commands'
import { editTableStructureCommand, TABLE_ANNOUNCE_EVENT, tableMoveMessage, withTableStructureItems } from '@/lib/editor/table-structure'
import { ownHostsOf } from '@/lib/block/embed-origin'
import { pdfSwapOf, swapBookmarkEmbedCommand, swapFilePdfCommand } from '@/lib/editor/file-block-commands'
import { fileMetaOfResponse } from '@/lib/editor/file-meta'
import { isPdfMime } from '@/lib/file/limits'
import { rememberColor } from '@/lib/editor/last-color'
import { placeMenu } from '@/lib/editor/submenu-place'
import { Submenu, SubmenuItemBody } from './menu-submenu'
import { syncedOriginalsIn, wrapInSyncedBlockCommand } from '@/lib/editor/synced-block'

export type BlockMenuProps = {
  view: EditorView
  deps: CommandDeps
  /** 프레임 기준 좌표. */
  top: number
  left: number
  workspaceId: string
  pageId: string
  /** `restoreFocus`: 에디터로 포커스를 돌려줄 것인가. */
  onClose: (restoreFocus: boolean) => void
  onNotice: (message: string) => void
  /** 코드 블록의 언어 목록 · 캡션 입력을 연다(8a-2) — 둘 다 편집기 밖의 오버레이다(`body-editor.tsx`). */
  onCodeMenu?: (kind: 'language' | 'caption', blockId: string) => void
  /** 표를 데이터베이스로 바꾼다(TD-1) — 서버에 쌓인 뒤 요청해야 해서 협업 연결을 가진 편집기가 한다(`body-editor.tsx`). */
  onTableToDatabase?: (blockId: string) => void
  /** 블록 통째에 코멘트 쓰는 창을 연다(KM-1) — 코멘트를 쓸 수 없는 사람이면 없고 항목도 서지 않는다. */
  onComment?: (blockId: string) => void
  /** 다른 페이지로 옮기기(MV-1) — 고르는 창 · 서버 명령은 협업 연결을 가진 편집기가 한다(`body-editor.tsx`). 없으면 항목이 서지 않는다. */
  moveBlocks?: {
    readonly suggesting: boolean
    readonly online: boolean
    readonly open: (blockIds: readonly string[]) => void
    /** 블록을 그 자리의 하위 페이지로(MV-2) — 같은 재료(연결 · 제안 모드)라 함께 받는다. */
    readonly turnIntoPage: (blockIds: readonly string[]) => void
  }
  /** 본문 안의 표의 자리(IB-1b) — 고른 블록이 데이터베이스이면 "전체 폭"(FW-1)을 여기서 읽고 바꾼다. 없으면(읽기 전용 미리보기) 항목이 서지 않는다. */
  inlineHost?: Pick<InlineDatabaseHost, 'wideOf'>
  /**
   * 본문 안의 데이터베이스를 펼친 표 ↔ 링크 한 줄로(TI-1) — 편집기가 이름 맵 · 권한 · 서버 명령을 쥐고 있다. 없으면(읽기 전용 미리보기) 항목이 서지 않는다.
   * 펼친 표를 바꿀 수 있는가는 호스트가 안다(`InlineWide.page`). 링크 한 줄은 호스트에 붙지 않으므로 본문을 고칠 수 있는가(`canChangeLine`)로 서고 서버가 거부하면 까닭을 말한다.
   */
  databaseShape?: {
    readonly shapeOf: (databaseId: string) => boolean | undefined
    readonly canChangeLine: () => boolean
    readonly set: (databaseId: string, inline: boolean) => void
  }
}

/** 블록 하나를 골랐고 그것이 본문 안의 데이터베이스이며 이 사람이 "전체 폭"을 바꿀 수 있으면 그 값(FW-1) — 아니면 null(항목이 서지 않는다). */
function databaseWideOf(view: EditorView, host: BlockMenuProps['inlineHost']): DatabaseWideMenu | null {
  const sel = view.state.selection
  if (host === undefined || !isBlockSelection(sel) || sel.blockIds.length !== 1) return null
  const blockId = sel.blockIds[0]
  const wide = host.wideOf(blockId)
  return wide === null || wide.set === null ? null : { blockId, on: wide.on }
}

/** 메뉴 맨 아래 "마지막 편집" 한 줄의 높이(`.blk-menu-foot`) — 메뉴를 연 뒤에 온다. */
const EDIT_INFO_HEIGHT_PX = 29

export function BlockMenu({ view, deps, top, left, workspaceId, pageId, onClose, onNotice, onCodeMenu, onTableToDatabase, onComment, moveBlocks, inlineHost, databaseShape }: BlockMenuProps) {
  // 여는 순간의 선택으로 계산한다. 메뉴가 열려 있는 동안 문서는 바뀌지 않는다.
  const buildItems = (pdfFiles: ReadonlySet<string>): MenuItem[] =>
    withTableStructureItems(view.state, blockMenuItems(
      view.state,
      deps,
      ownHostsOf([window.location.origin]),
      databaseWideOf(view, inlineHost),
      databaseShapeMenuOf(
        view.state,
        databaseShape === undefined
          ? undefined
          : {
              shapeOf: databaseShape.shapeOf,
              canChange: (id, current) => (current ? inlineHost?.wideOf(id)?.page === true : databaseShape.canChangeLine()),
            },
      ),
      (fileId) => pdfFiles.has(fileId),
      listMenuItem(view.state),
      moveBlocks === undefined ? null : { suggesting: moveBlocks.suggesting, online: moveBlocks.online },
      onComment !== undefined,
    ))
  const [pdfFiles, setPdfFiles] = useState<ReadonlySet<string>>(() => new Set())
  // 연결 · 제안 모드가 바뀌면 "다른 페이지로 옮기기…"(MV-1)가 켜지고 꺼진다 — 그때와 PDF 임을 알았을 때만 다시 셈한다
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const items = useMemo(() => buildItems(pdfFiles), [pdfFiles, moveBlocks?.online, moveBlocks?.suggesting])
  // 파일 블록 하나를 골랐으면 그 파일이 PDF 인지 묻는다(PD-1) — 맞으면 "PDF로 펼치기" 가 선다(파일 카드의 MIME 은 블록에 없다)
  useEffect(() => {
    const sel = view.state.selection
    if (!isBlockSelection(sel) || sel.blockIds.length !== 1) return
    const swap = pdfSwapOf(view.state, sel.blockIds[0])
    if (swap === null || swap.from !== 'file' || swap.fileId === null) return
    const fileId = swap.fileId
    const controller = new AbortController()
    fetch(`/api/workspaces/${workspaceId}/files/${fileId}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        const meta = fileMetaOfResponse(body)
        if (meta !== null && isPdfMime(meta.mime)) setPdfFiles(new Set([fileId]))
      })
      .catch(() => {})
    return () => controller.abort()
    // 여는 순간의 선택으로 한 번만 — 메뉴가 열려 있는 동안 문서는 바뀌지 않는다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [cursor, setCursor] = useState<MenuCursor>(() => ({ index: firstEnabled(items), sub: null }))
  // "시작 번호…"(LN-1) — 메뉴 안의 입력칸. 열려 있는 동안 커서가 옮겨져도 포커스를 가져가지 않는다
  const [startEdit, setStartEdit] = useState<{ headIds: readonly string[]; text: string } | null>(null)
  // 마우스를 올린 상위 항목의 하위 메뉴는 포커스를 옮기지 않고 보여만 준다.
  const [peek, setPeek] = useState<number | null>(null)
  // 둘째 하위 메뉴(표 → 행 색)를 마우스로 펼친 항목 — 하위 메뉴 안의 자리
  const [peekChild, setPeekChild] = useState<number | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const itemRefs = useRef(new Map<string, HTMLButtonElement>())
  // 블록 하나에 열었으면 그 블록의 마지막 편집(ED-2 · F-11-15) — 메뉴 맨 아래 · 저장되지 않은 블록 · 여러 블록이면 없다.
  const [editInfo, setEditInfo] = useState<{ text: string; absolute: string } | null>(null)
  useEffect(() => {
    const sel = view.state.selection
    if (!isBlockSelection(sel) || sel.blockIds.length !== 1) return
    const controller = new AbortController()
    fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/edit-info?block=${encodeURIComponent(sel.blockIds[0])}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { edited?: { label: string; stamp: string; absolute?: string } | null } | null) => {
        if (body?.edited) setEditInfo({ text: `마지막 편집 ${body.edited.label} · ${body.edited.stamp}`, absolute: body.edited.absolute ?? '' })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [view, workspaceId, pageId])

  // 좁은 화면 · 화면 아래쪽 블록에서도 화면 안에 선다(MV-2) — 포커스가 화면을 굴리기 전에 한 번만. 연 뒤에는 움직이지 않는다
  useLayoutEffect(() => {
    const el = rootRef.current
    if (!el) return
    el.style.left = `${left}px`
    el.style.top = `${top}px`
    const sel = view.state.selection
    const move = placeMenu(
      el.getBoundingClientRect(),
      { width: document.documentElement.clientWidth, height: window.innerHeight },
      isBlockSelection(sel) && sel.blockIds.length === 1 ? EDIT_INFO_HEIGHT_PX : 0,
    )
    el.style.left = `${left + move.x}px`
    el.style.top = `${top + move.y}px`
  }, [view, top, left])

  // roving tabindex — 커서가 가리키는 항목에 포커스. 그리는 순간에 바로 옮긴다(layout) — 뒤로 미루면, 마우스를 올리자마자 누를 때 메뉴가
  // 닫히며 편집기에 준 포커스를 이 효과가 도로 가져갔다가 항목이 사라져 `body` 에 남는다(고른 뒤의 Ctrl+Z 가 아무 일도 하지 않았다).
  useLayoutEffect(() => {
    if (startEdit !== null) return
    const top = items[cursor.index]
    const child = cursor.sub === null ? undefined : top?.children?.[cursor.sub]
    const id = cursor.sub === null ? top?.id : cursor.leaf == null ? child?.id : child?.children?.[cursor.leaf]?.id
    if (id) itemRefs.current.get(id)?.focus()
  }, [cursor, items, startEdit])

  // 바깥을 누르면 닫는다. capture 로 받아야 에디터가 먼저 selection 을 옮기기 전에 본다.
  useEffect(() => {
    const onDown = (event: PointerEvent): void => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) onClose(false)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [onClose])

  const dispatch = view.dispatch.bind(view)

  const run = (action: BlockMenuAction): void => {
    switch (action.kind) {
      case 'turn_into':
        turnSelectionIntoCommand(action.type, deps)(view.state, dispatch)
        break
      case 'color':
        setBlockColorCommand(action.color)(view.state, dispatch)
        rememberColor(action.color)
        break
      case 'quote_size':
        setQuoteSizeSelectionCommand(action.large)(view.state, dispatch)
        break
      case 'duplicate':
        duplicateBlockSelectionCommand(deps)(view.state, dispatch)
        break
      case 'move_to_page':
        moveBlocks?.open(action.blockIds)
        break
      case 'turn_into_page':
        moveBlocks?.turnIntoPage(action.blockIds)
        break
      case 'comment':
        onComment?.(action.blockId)
        break
      case 'delete': {
        // 사본이 있는 원본을 지우면 묻는다(⑬ · SB-4) — 고른 블록(서브트리)에 원본이 있을 때만 사본 수를 묻는다
        const sel = view.state.selection
        const originals = isBlockSelection(sel) ? syncedOriginalsIn(view.state.doc, sel.rootPositions) : []
        if (originals.length === 0 || !isBlockSelection(sel)) {
          deleteBlockSelectionCommand(deps)(view.state, dispatch)
          break
        }
        const picked = sel.blockIds.join()
        void import('@/lib/editor/synced-copy-view-impl')
          .then((m) => m.confirmDeleteOriginals(workspaceId, originals))
          .then((ok) => {
            const now = view.state.selection
            // 묻는 사이 선택이 바뀌었으면 지우지 않는다
            if (ok && !view.isDestroyed && isBlockSelection(now) && now.blockIds.join() === picked) deleteBlockSelectionCommand(deps)(view.state, view.dispatch.bind(view))
          })
        break
      }
      case 'code_wrap':
        setCodeWrapSelectionCommand(action.wrap)(view.state, dispatch)
        break
      case 'code_view':
        setCodeViewSelectionCommand(action.view)(view.state, dispatch)
        break
      case 'list_format':
        setListFormatCommand(action.headIds, action.format)(view.state, dispatch)
        break
      case 'table_edit': {
        const before = view.state.doc
        editTableStructureCommand(action.blockId, action.change, deps.newId)(view.state, dispatch)
        // 옮겼으면 알린다(TB-1) — 제안 모드가 막았으면 문서가 그대로라 말하지 않는다.
        const message = tableMoveMessage(action.change)
        if (message !== null && view.state.doc !== before) view.dom.dispatchEvent(new CustomEvent(TABLE_ANNOUNCE_EVENT, { bubbles: true, detail: message }))
        break
      }
      case 'table_fit_width': {
        // 본문 폭은 그 표의 감싸개 — 칼럼 · 토글 안이면 그 자리의 폭이다.
        const wrap = view.dom.querySelector<HTMLElement>(`[data-block-id="${action.blockId}"] .blk-table`)
        if (wrap) {
          // `clientWidth` 는 안쪽 여백까지다 — 빼고, 겹친 바깥 테두리의 1px 도 뺀다(열 폭의 합 + 1 이 표의 폭).
          const style = getComputedStyle(wrap)
          const px = Math.floor(wrap.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) - 1
          editTableStructureCommand(action.blockId, { kind: 'fit_width', px }, deps.newId)(view.state, dispatch)
        }
        break
      }
      case 'table_to_database':
        onTableToDatabase?.(action.blockId)
        break
      case 'embed_swap':
        swapBookmarkEmbedCommand(action.blockId, ownHostsOf([window.location.origin]))(view.state, dispatch)
        break
      case 'pdf_swap':
        // 메뉴가 서 있다는 것이 "올린 PDF" 라는 뜻이다(서기 전에 MIME 을 물었다) — 되돌릴 때는 높이만 버린다
        swapFilePdfCommand(action.blockId, () => true)(view.state, dispatch)
        break
      // 동기화 블록(SB-1 · SB-4) — 감싸기 · 해제는 그 블록의 머리 단추가 한다(원본은 모두 해제 ⑫ⓑ · 사본은 중첩 편집기의 내용으로 ⑫ⓐ)
      case 'synced_wrap':
        wrapInSyncedBlockCommand(deps.newId)(view.state, dispatch)
        break
      case 'synced_unsync':
        view.dom.querySelector<HTMLButtonElement>(`[data-block-id="${action.blockId}"] > .blk-synced_block .blk-synced-unsync`)?.click()
        break
      // 전체 폭(FW-1) — 그 표의 부품이 낙관적으로 바꾸고 저장한다(실패하면 되돌리고 그 블록 위에서 말한다)
      case 'database_full_width':
        inlineHost?.wideOf(action.blockId)?.set?.(action.on)
        break
      // 펼친 표 ↔ 링크 한 줄(TI-1) — 서버 명령이다. 이름 맵을 고치고 노드 뷰만 다시 그린다(문서 · 선택은 그대로)
      case 'database_inline':
        databaseShape?.set(action.blockId, action.inline)
        break
      case 'code_language':
      case 'code_caption': {
        const sel = view.state.selection
        if (isBlockSelection(sel)) onCodeMenu?.(action.kind === 'code_language' ? 'language' : 'caption', sel.blockIds[0])
        break
      }
      case 'code_copy': {
        const sel = view.state.selection
        const info = isBlockSelection(sel) ? codeBlockInfo(view.state, sel.blockIds[0]) : null
        if (info === null) break
        void copyText(info.text).then((ok) => {
          onNotice(ok ? '코드를 복사했습니다.' : '코드를 복사하지 못했습니다. 코드 블록에서 직접 골라 복사하세요.')
          view.focus()
        })
        break
      }
      case 'copy_link': {
        const sel = view.state.selection
        if (!isBlockSelection(sel)) break
        // 여러 블록을 골랐으면 첫 블록의 링크다.
        const url = `${window.location.origin}${blockLinkPath(workspaceId, pageId, sel.blockIds[0])}`
        void copyText(url).then((ok) => {
          onNotice(ok ? '블록 링크를 복사했습니다.' : `복사하지 못했습니다. 이 링크를 직접 복사하세요: ${url}`)
          // 예전 방식 복사가 임시 textarea 로 포커스를 가져갔을 수 있다.
          view.focus()
        })
        break
      }
    }
  }

  const activate = (item: MenuItem): void => {
    if (!item.enabled) return
    if (item.children) {
      const at = items.indexOf(item)
      if (at >= 0) setCursor({ index: at, sub: firstEnabled(item.children) })
      else {
        // 둘째 하위 메뉴를 여는 항목(표 → 행 색)
        const index = items.findIndex((top) => top.children?.includes(item))
        setCursor({ index, sub: items[index]!.children!.indexOf(item), leaf: firstEnabled(item.children) })
      }
      return
    }
    if (item.action?.kind === 'list_start') {
      setStartEdit({ headIds: item.action.headIds, text: String(item.action.value) })
      return
    }
    if (item.action) run(item.action)
    onClose(true)
  }

  // 비우면 1 · 0~9999 의 정수가 아니면 적용하지 않고 입력칸에 남는다
  const startValue = startEdit === null ? null : startEdit.text.trim() === '' ? 1 : /^\d+$/.test(startEdit.text.trim()) ? listStartOf({ list_start_index: Number(startEdit.text) }) : null
  const applyStart = (): void => {
    if (startEdit === null || startValue === null) return
    setListStartCommand(startEdit.headIds, startValue)(view.state, dispatch)
    onClose(true)
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    // 입력칸의 키는 메뉴의 화살표 · Enter 규칙이 가져가지 않는다
    if (event.target instanceof HTMLInputElement) {
      event.stopPropagation()
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.preventDefault()
        applyStart()
      } else if (event.key === 'Escape') {
        event.preventDefault()
        setStartEdit(null)
      } else if (event.key === 'Tab') {
        event.preventDefault()
      }
      return
    }
    const nav = navigateMenu(items, cursor, event.key)
    if (nav.kind === 'none') return
    event.preventDefault()
    event.stopPropagation()
    if (nav.kind === 'move') {
      setPeek(null)
      setPeekChild(null)
      setCursor(nav.cursor)
    } else if (nav.kind === 'activate') {
      activate(nav.item)
    } else {
      onClose(true)
    }
  }

  const register = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) itemRefs.current.set(id, el)
    else itemRefs.current.delete(id)
  }

  return (
    <div ref={rootRef} role="menu" aria-label="블록 메뉴" className="blk-menu" style={{ top, left }} onKeyDown={onKeyDown}>
      {items.map((item, i) => {
        const open = !!item.children && ((cursor.index === i && cursor.sub !== null) || peek === i)
        return (
          <div key={item.id} className="blk-menu-row">
            <button
              ref={register(item.id)}
              type="button"
              role={item.toggle ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={item.toggle ? (item.checked ?? false) : undefined}
              data-testid={item.id === 'database_full_width' ? 'block-menu-db-full-width' : item.id === 'database_inline' ? 'block-menu-db-inline' : undefined}
              aria-disabled={!item.enabled}
              aria-haspopup={item.children ? 'menu' : undefined}
              aria-expanded={item.children ? open : undefined}
              tabIndex={cursor.index === i && cursor.sub === null ? 0 : -1}
              className="blk-menu-item"
              onMouseEnter={() => {
                if (!item.enabled) return
                setCursor({ index: i, sub: null })
                setPeek(item.children ? i : null)
              }}
              onClick={() => activate(item)}
            >
              {/* 설명이 있으면(MV-1 — 꺼진 까닭) 이름 아래 한 줄 */}
              {item.description === undefined ? (
                <span>{item.label}</span>
              ) : (
                <span className="flex min-w-0 flex-col text-left">
                  <span>{item.label}</span>
                  <span className="blk-menu-hint whitespace-normal">{item.description}</span>
                </span>
              )}
              {item.children ? (
                <span aria-hidden className="blk-menu-hint">▸</span>
              ) : item.toggle ? (
                // 켜져 있으면 표시가 선다 — 페이지 메뉴의 "전체 폭"과 같은 스위치 꼴(`page-appearance-control.tsx`)
                <span aria-hidden className={`blk-menu-switch${item.checked ? ' blk-menu-switch-on' : ''}`}>
                  <span />
                </span>
              ) : item.shortcut ? (
                <span className="blk-menu-hint">{item.shortcut.replace('Mod', 'Ctrl')}</span>
              ) : null}
            </button>

            {open && item.children && (
              <Submenu label={item.label}>
                {item.children.map((child, j) => {
                  const here = cursor.index === i && cursor.sub === j
                  const childOpen = !!child.children && here && (cursor.leaf != null || peekChild === j)
                  const button = (
                    <button
                      ref={register(child.id)}
                      type="button"
                      // 동작 항목(언어 바꾸기… · 캡션… · 코드 복사 — 8a-2)은 고르는 항목이 아니다 — 라디오로 읽히지 않게.
                      role={child.toggle ? 'menuitemcheckbox' : child.checked === undefined ? 'menuitem' : 'menuitemradio'}
                      aria-checked={child.toggle || child.checked !== undefined ? (child.checked ?? false) : undefined}
                      aria-disabled={!child.enabled}
                      aria-haspopup={child.children ? 'menu' : undefined}
                      aria-expanded={child.children ? childOpen : undefined}
                      tabIndex={here && cursor.leaf == null ? 0 : -1}
                      className="blk-menu-item"
                      onMouseEnter={() => {
                        if (!child.enabled) return
                        setCursor({ index: i, sub: j })
                        setPeekChild(child.children ? j : null)
                      }}
                      onClick={() => activate(child)}
                    >
                      <SubmenuItemBody item={child} />
                    </button>
                  )
                  return (
                    <Fragment key={child.id}>
                      {child.separatorBefore && <div role="separator" className="my-1 border-t border-neutral-200 dark:border-neutral-700" />}
                      {child.children === undefined ? (
                        button
                      ) : (
                        <div className="blk-menu-row">
                          {button}
                          {childOpen && (
                            <Submenu label={child.label}>
                              {child.children.map((leaf, k) => (
                                <button
                                  key={leaf.id}
                                  ref={register(leaf.id)}
                                  type="button"
                                  role="menuitemradio"
                                  aria-checked={leaf.checked ?? false}
                                  aria-disabled={!leaf.enabled}
                                  tabIndex={here && cursor.leaf === k ? 0 : -1}
                                  className="blk-menu-item"
                                  onMouseEnter={() => leaf.enabled && setCursor({ index: i, sub: j, leaf: k })}
                                  onClick={() => activate(leaf)}
                                >
                                  <SubmenuItemBody item={leaf} />
                                </button>
                              ))}
                            </Submenu>
                          )}
                        </div>
                      )}
                    </Fragment>
                  )
                })}
              </Submenu>
            )}
          </div>
        )
      })}
      {startEdit !== null && (
        <div role="group" aria-label="시작 번호" className="blk-menu-start">
          <label>
            시작 번호
            <input
              autoFocus
              type="text"
              inputMode="numeric"
              value={startEdit.text}
              aria-invalid={startValue === null}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) => setStartEdit({ ...startEdit, text: event.currentTarget.value })}
            />
          </label>
        </div>
      )}
      {editInfo !== null && (
        <div role="none" data-testid="block-edit-info" className="blk-menu-foot" title={editInfo.absolute}>
          {editInfo.text}
        </div>
      )}
    </div>
  )
}
