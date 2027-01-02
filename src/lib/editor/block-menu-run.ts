/**
 * 블록 메뉴의 동작 실행 (F-01-08) — 무엇이 서는지는 `block-menu.ts` 가 정하고 여기서는 고른 동작을 한다.
 *
 * 부르는 곳은 둘이다: 블록 메뉴(`block-menu.tsx`)와 `/` 의 동작(SA-1 · `slash-actions.ts`). 실행이 두 벌이 되지 않게 여기 한 곳에 둔다.
 * 편집기 뷰를 통째로 받지 않는다 — `/` 쪽은 문서를 바꾸는 동작의 결과를 `/쿼리` 지우기와 한 트랜잭션으로 묶으려고 대신 받는 것을 건넨다.
 */

import type { EditorState, Transaction } from '@tiptap/pm/state'

import { ownHostsOf } from '../block/embed-origin.ts'
import { blockLinkPath, setBlockColorCommand, setCodeViewSelectionCommand, setCodeWrapSelectionCommand, setQuoteSizeSelectionCommand, type BlockMenuAction } from './block-menu.ts'
import { deleteBlockSelectionCommand, duplicateBlockSelectionCommand, isBlockSelection, turnSelectionIntoCommand } from './block-selection.ts'
import { BOOKMARK_REFRESH_MESSAGES, type BookmarkMetaSource } from './bookmark-meta.ts'
import { codeBlockInfo } from './code-block.ts'
import type { CommandDeps } from './commands.ts'
import { copyText } from './copy-text.ts'
import { swapBookmarkEmbedCommand, swapFilePdfCommand } from './file-block-commands.ts'
import { rememberColor } from './last-color.ts'
import { setListFormatCommand } from './list-menu.ts'
import { syncedOriginalsIn, wrapInSyncedBlockCommand } from './synced-block.ts'
import { editTableStructureCommand, TABLE_ANNOUNCE_EVENT, tableMoveMessage } from './table-structure.ts'

/** 동작이 편집기에서 쓰는 것 — `EditorView` 가 그대로 맞는다. */
export type BlockMenuTarget = {
  readonly state: EditorState
  dispatch(tr: Transaction): void
  readonly dom: HTMLElement
  readonly isDestroyed: boolean
  focus(): void
}

/** 동작이 편집기 밖에 맡기는 것 — 창 · 서버 명령 · 알림. */
export type BlockMenuRunContext = {
  readonly deps: CommandDeps
  readonly workspaceId: string
  readonly pageId: string
  readonly onNotice: (message: string) => void
  readonly onCodeMenu?: (kind: 'language' | 'caption', blockId: string) => void
  /** 페이지 링크 블록의 대상 고르개(LB-1). */
  readonly onLinkPage?: (blockId: string) => void
  readonly onTableToDatabase?: (blockId: string) => void
  readonly onComment?: (blockId: string) => void
  readonly moveBlocks?: {
    readonly open: (blockIds: readonly string[]) => void
    readonly turnIntoPage: (blockIds: readonly string[]) => void
  }
  readonly inlineHost?: { readonly wideOf: (databaseId: string) => { readonly set: ((on: boolean) => void) | null } | null }
  readonly databaseShape?: { readonly set: (databaseId: string, inline: boolean) => void }
  /** 북마크 카드의 기억(BK-1) — 다시 가져오기를 여기에 맡긴다. */
  readonly bookmarkMeta?: Pick<BookmarkMetaSource, 'refresh'>
}

export function runBlockMenuAction(view: BlockMenuTarget, action: BlockMenuAction, context: BlockMenuRunContext): void {
  const { deps, workspaceId, pageId, onNotice, onCodeMenu, onLinkPage, onTableToDatabase, onComment, moveBlocks, inlineHost, databaseShape, bookmarkMeta } = context
  const dispatch = view.dispatch.bind(view)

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
      void import('./synced-copy-view-impl.ts')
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
    case 'bookmark_refresh':
      void bookmarkMeta?.refresh(action.url).then((outcome) => onNotice(BOOKMARK_REFRESH_MESSAGES[outcome]))
      break
    case 'link_swap':
      onLinkPage?.(action.blockId)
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
      if (isBlockSelection(sel)) onCodeMenu?.(action.kind === 'code_language' ? 'language' : 'caption', sel.blockIds[0]!)
      break
    }
    case 'code_copy': {
      const sel = view.state.selection
      const info = isBlockSelection(sel) ? codeBlockInfo(view.state, sel.blockIds[0]!) : null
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
      const url = `${window.location.origin}${blockLinkPath(workspaceId, pageId, sel.blockIds[0]!)}`
      void copyText(url).then((ok) => {
        onNotice(ok ? '블록 링크를 복사했습니다.' : `복사하지 못했습니다. 이 링크를 직접 복사하세요: ${url}`)
        // 예전 방식 복사가 임시 textarea 로 포커스를 가져갔을 수 있다.
        view.focus()
      })
      break
    }
  }
}
