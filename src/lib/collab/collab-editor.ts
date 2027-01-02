/**
 * 협업 편집기의 상태 — 편집 플러그인을 본문 Y.Doc 에 붙인다 (F-05-01 · F-05-15 · CRDT 6a조각)
 *
 * 정본: 판결 X-1(본문의 정본은 Y.Doc) · HANDOFF §3.2-14(변환에 넘기는 스키마) · §3.2-15(서식 거울 · 기록)
 *
 * Phase 0 편집기(`editor/create-editor.ts` `createDocumentState`)와 **같은 편집 플러그인 목록**(`editingPlugins`)을 쓰고,
 * 바뀌는 것은 셋이다.
 *
 *   ① 문서가 받은 문서가 아니라 **Y.Doc 의 본문 프래그먼트**다 — `ySyncPlugin` 이 Y.Doc 을 비추고 편집을 Y.Doc 에 쓴다.
 *     상태의 스키마는 `collabSchema`(파사드)이고 **`doc` 을 넘기지 않는다** — 넘기면 `state.schema` 가 `blockSchema` 가 되어
 *     바인딩이 Y 요소를 만들다 던진 것을 원본 Y.Doc 에서 지운다(§3.2-14)
 *   ② 되돌리기가 ProseMirror history 가 아니라 **`yUndoPlugin`** 이다 — 이 참여자가 쓴 편집만 되돌리고 다른 참여자의 편집은
 *     남긴다(F-05-15). 키맵의 Mod-z · Mod-Shift-z 도 그 짝으로 바꾼다(`EditorKeymapDeps.history`)
 *   ③ 명령이 던지면 **키를 삼킨다**(`swallowCommandErrors`) — 수선이 도착하기 전까지 문서가 스키마를 어길 수 있다(HANDOFF §7).
 *     구조 위반을 여기서 고치지 않는다 — 고치는 곳은 로그 저장소 한 곳이다(§3.2-14, 둘이 고치면 옮긴 블록이 복제된다)
 *
 * 연결(provider) · 닫힘 처리 · 오프라인 보존은 이 파일이 아니다 — 상태만 만든다. 그래서 EditorView 없이 검사한다
 * (`testing/collab-peers.ts` `headless`).
 */

import type * as Y from 'yjs'
import { createAbsolutePositionFromRelativePosition } from 'yjs'
import {
  absolutePositionToRelativePosition,
  redoCommand,
  undoCommand,
  ySyncPlugin,
  ySyncPluginKey,
  yUndoPlugin,
  yUndoPluginKey,
  type ProsemirrorBinding,
} from 'y-prosemirror'
import type { Node as PmNode, ResolvedPos } from '@tiptap/pm/model'
import { EditorState, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { attrString } from '../editor/attr-read.ts'
import { isBlockSelection } from '../editor/block-selection.ts'
import { cursorPlugins, editingPlugins, type EditorDeps } from '../editor/create-editor.ts'
import { containerAt, findContainerById, inTableCell } from '../editor/pm-blocks.ts'
import { tableCellKey } from '../editor/table.ts'
import { collabSchema } from './collab-schema.ts'

/**
 * 동기화 블록 사본의 묶기(`editor/synced-copy-binding.ts` · SB-2 · SB-3 되돌리기)가 쓰는 바인딩 — 여기서 다시 내보낸다. y-prosemirror 를
 * 가져오는 모듈이 하나 더 생기면 번들러가 첫 번들의 yjs · lib0 합치기를 풀어 처음 받는 JS 가 늘었다(재 봤다).
 */
export { ySyncPlugin, ySyncPluginKey, yUndoPlugin }

export type CollabEditor = {
  readonly state: EditorState
  /** `createEditor` 에 넘길 것 — 받은 것에 되돌리기 짝과 던진 명령 삼키기를 더했다. */
  readonly deps: EditorDeps
}

/** 바인딩(`ProsemirrorBinding`)에서 쓰는 것만 — y-prosemirror 1.3.7. */
type SyncBinding = {
  readonly doc: Y.Doc
  readonly mux: (run: () => void) => void
  readonly prosemirrorView: EditorView | null
  beforeTransactionSelection: { readonly type: string; readonly anchor: Y.RelativePosition | null } | null
  _observeFunction: (events: unknown, transaction: unknown) => void
}

/** `stack-item-added` · `stack-item-popped` 가 주는 것에서 쓰는 것만. */
type StackEvent = { readonly stackItem: { readonly meta: Map<unknown, unknown> }; readonly type: 'undo' | 'redo' }

/** 고른 노드가 이 변경으로 사라졌는가 — 바인딩이 그 자리에서 노드를 찾지 못한다. */
function selectedNodeIsGone(binding: SyncBinding): boolean {
  const selection = binding.beforeTransactionSelection
  if (selection === null || selection.type !== 'node' || selection.anchor === null) return false
  const at = createAbsolutePositionFromRelativePosition(selection.anchor, binding.doc)
  return at === null || at.type._item?.deleted === true || at.index >= at.type._length
}

/**
 * 고른 블록이 남의 손에 사라져도 그 변경을 그린다(TI-2).
 *
 * y-prosemirror 는 Y.Doc 의 변경을 그린 뒤 선택을 되돌린다. 노드 선택이면 그 자리에 노드가 있는지 보지 않고 `NodeSelection.create` 를 불러
 * 사라진 노드에서 **던지고**, 그 변경은 화면에 통째로 오지 않는다 — 낡은 화면이 남고, 다음 편집이 낡은 문서를 Y.Doc 에 실어 빠진 블록을 되살린다.
 * 하위 페이지 · 데이터베이스 참조가 그렇다: 서버가 빼고(옮기기 · 휴지통), 참조만 있는 페이지는 열자마자 첫 참조가 골라져 있다. 사라졌으면 되돌릴
 * 선택을 비워 변경을 그리게 하고, 그 자리에서 가장 가까운 곳을 고른다(비우기만 하면 본문 끝으로 간다).
 *
 * 편집기가 붙기 전에 부른다 — 바인딩은 붙을 때 `_observeFunction` 을 Y 관찰에 건다.
 */
function surviveRemovedSelection(state: EditorState): void {
  const binding = (ySyncPluginKey.getState(state) as { readonly binding: SyncBinding }).binding
  const observe = binding._observeFunction
  binding._observeFunction = (events, transaction) => {
    const view = binding.prosemirrorView
    // 블록 선택(이어진 범위 · 떨어진 것)은 바인딩이 되돌리게 두지 않는다 — 두 끝으로 글 선택을 만든다(NS-1 · BS-1). 비우면
    // `BlockSelection.map` 이 블록 id 로 옮기고 사라진 것만 뺀다
    if (view !== null && isBlockSelection(view.state.selection)) binding.beforeTransactionSelection = null
    if (view === null || !selectedNodeIsGone(binding)) return observe(events, transaction)
    const was = view.state.selection.from
    binding.beforeTransactionSelection = null
    observe(events, transaction)
    // 선택만 바꾼다 — 잠금 안이라 바인딩이 다시 Y.Doc 에 쓰지 않는다
    binding.mux(() => {
      const { doc, tr } = view.state
      view.dispatch(tr.setSelection(Selection.near(doc.resolve(Math.min(was, doc.content.size)), -1)).setMeta('addToHistory', false))
    })
  }
}

/** 되돌리기 항목에 적는 캐럿의 끝 하나 — 블록 id 와 그 블록 글 안의 자리(표 칸이면 행 id · 열 · 칸 안의 자리). */
type Place = { readonly blockId: string; readonly rowId: string; readonly column: number; readonly offset: number }

function placeAt($pos: ResolvedPos): Place | null {
  const info = $pos.parent.isTextblock ? containerAt($pos) : null
  if (info === null || info.id === '') return null
  if (!inTableCell($pos)) return { blockId: info.id, rowId: '', column: 0, offset: $pos.parentOffset }
  const rowId = attrString($pos.node($pos.depth - 1), 'rowId')
  return rowId === '' ? null : { blockId: info.id, rowId, column: $pos.index($pos.depth - 1), offset: $pos.parentOffset }
}

const samePlace = (a: Place | null, b: Place): boolean =>
  a !== null && a.blockId === b.blockId && a.rowId === b.rowId && a.column === b.column

/** 적어 둔 자리가 지금 문서의 어디인가 — 글이 짧아졌으면 끝. 블록(행 · 칸)이 없거나 글을 담지 않게 됐으면 null. */
function positionOf(doc: PmNode, place: Place): number | null {
  const info = findContainerById(doc, place.blockId)
  if (info === null) return null
  if (place.rowId === '') {
    return info.contentNode.isTextblock ? info.contentPos + 1 + Math.min(place.offset, info.contentNode.content.size) : null
  }
  let rowPos = info.contentPos + 1
  for (let r = 0; r < info.contentNode.childCount; r += 1) {
    const row = info.contentNode.child(r)
    if (row.attrs.rowId === place.rowId) {
      if (place.column >= row.childCount) return null
      let cellPos = rowPos + 1
      for (let c = 0; c < place.column; c += 1) cellPos += row.child(c).nodeSize
      return cellPos + 1 + Math.min(place.offset, row.child(place.column).content.size)
    }
    rowPos += row.nodeSize
  }
  return null
}

type Ends = { readonly anchor: Place; readonly head: Place }

/** 글 선택만 적는다 — 블록 선택의 되살리기는 블록 id 로 옮기는 `BlockSelection.map` 의 몫이다(NS-1 · BS-1). */
function endsOf(selection: Selection): Ends | null {
  if (!(selection instanceof TextSelection)) return null
  const anchor = placeAt(selection.$anchor)
  const head = placeAt(selection.$head)
  return anchor === null || head === null ? null : { anchor, head }
}

/** 항목 하나의 편집 전 · 편집 뒤의 캐럿. 되돌리기 ↔ 다시 하기를 오가도 같은 것을 든다. `to` 는 편집이 끝난 뒤(다음 항목 · 되돌릴 때)에 적는다. */
type Step = { readonly from: Ends | null; to?: Ends | null }

/** 편집 전에 알아야 하는 것 — 그때의 선택과 표가 적어 둔 칸(`tableCellKey`). */
type Held = { readonly selection: Selection; readonly cell: Selection | undefined }

/**
 * `before` 이번 dispatch 전 · `prior` 그때까지 마지막 내 편집의 직후 · `edited` 지금까지 마지막 내 편집의 직후.
 *
 * ⚠ 선택만 든다 — `EditorState` 를 들면 그 안의 이 플러그인 값이 또 그 앞 상태를 들어, 문서를 연 뒤의 상태가 모두 사슬로 남는다.
 */
type Tracked = { readonly before: Held | null; readonly prior: Selection | null; readonly edited: Selection | null }

const undoCaretKey = new PluginKey<Tracked>('undoCaret')

/**
 * 편집 전의 캐럿. 블록 메뉴의 표 편집은 표를 통째로 고른 채 나가고 명령이 캐럿을 적어 둔 칸(`tableCellKey`)으로 되돌린다 — 편집 뒤의
 * 캐럿이 **그 표의 칸**일 때만 적어 둔 칸을 편집 전의 자리로 본다. 그 밖의 블록 선택은 적지 않는다.
 */
function endsBefore(before: Held, after: Selection): Ends | null {
  const ends = endsOf(before.selection)
  if (ends !== null || !isBlockSelection(before.selection)) return ends
  const cell = before.cell === undefined ? null : endsOf(before.cell)
  const landed = endsOf(after)
  return cell !== null && landed !== null && cell.head.rowId !== '' && landed.head.rowId !== '' && cell.head.blockId === landed.head.blockId
    ? cell
    : null
}

/**
 * 되돌리기 · 다시 하기의 캐럿(FX-42).
 *
 * y-prosemirror 1.3.7 의 `yUndoPlugin` 도 항목에 선택을 적지만, `stack-item-popped` 가 **화면에 반영한 뒤**에 불려 그 되돌리기에는
 * 쓰이지 않는다 — 되살아나는 것은 누르기 직전 캐럿의 상대 위치다. 옮기기 · 들여쓰기처럼 Y 에서 지우고 넣은 편집은 그 위치가 다른 블록이
 * 된다. 적어 둔 선택은 `beforeTransactionSelection` 에 남아 **다음에 오는 남의 갱신**에 얹힌다.
 *
 * 그래서 블록 id 로 따로 적고 되돌린 뒤에 맞춘다. 상대 위치를 그대로 두는 것은 누르기 전 · 적어 둔 곳 · 지금이 같은 블록(칸)이고 그 글의
 * Y 타입이 살아남았을 때뿐이다(남이 그 블록 앞쪽에 친 글까지 따라간다). 블록이 없으면 손대지 않는다.
 *
 * 트랜잭션마다 하는 일은 선택의 참조를 붙드는 것뿐이고, 자리를 읽는 것은 항목이 새로 생길 때 · 되돌릴 때다.
 * `yUndoPlugin` **뒤에** 둔다 — 라이브러리의 `stack-item-popped` 처리보다 뒤에 들어야 남긴 선택을 지울 수 있다.
 */
function undoCaretPlugin(): Plugin<Tracked> {
  return new Plugin<Tracked>({
    key: undoCaretKey,
    state: {
      init: () => ({ before: null, prior: null, edited: null }),
      apply: (tr, value, oldState, newState) => {
        const edited = tr.docChanged && tr.getMeta(ySyncPluginKey) === undefined ? newState.selection : value.edited
        // 붙여 온 트랜잭션(appendTransaction)의 앞 상태는 이번 dispatch 전의 것이 아니다
        if (tr.getMeta('appendedTransaction') !== undefined) return { ...value, edited }
        return { before: { selection: oldState.selection, cell: tableCellKey.getState(oldState) }, prior: value.edited, edited }
      },
    },
    view: (view) => {
      const { binding } = ySyncPluginKey.getState(view.state) as { readonly binding: SyncBinding & Pick<ProsemirrorBinding, 'type' | 'mapping'> }
      const undoManager = yUndoPluginKey.getState(view.state)!.undoManager
      /** 이 선택의 두 끝이 얹힌 Y 타입 — 지워지고 새로 생긴 글이면 되돌린 뒤의 것과 다르다. */
      const typesOf = (selection: Selection): readonly unknown[] =>
        [selection.anchor, selection.head].map((pos) => {
          const relative = absolutePositionToRelativePosition(pos, binding.type, binding.mapping)
          return createAbsolutePositionFromRelativePosition(relative, binding.doc)?.type
        })
      let before: { readonly selection: Selection; readonly types: readonly unknown[] } | null = null

      const stepOf = (item: StackEvent['stackItem'] | null | undefined) => item?.meta.get(undoCaretKey) as Step | undefined
      const settle = (item: StackEvent['stackItem'] | undefined, edited: Selection | null): void => {
        const step = stepOf(item)
        if (step !== undefined && step.to === undefined && edited !== null) step.to = endsOf(edited)
      }

      const remember = (transaction: Y.Transaction): void => {
        if (transaction.origin !== undoManager) return
        const { selection } = view.state
        before = { selection, types: typesOf(selection) }
        if (undoManager.undoing) settle(undoManager.undoStack.at(-1), undoCaretKey.getState(view.state)!.edited)
      }
      const added = ({ stackItem }: StackEvent): void => {
        // 되돌리기 · 다시 하기가 만드는 반대쪽 항목은 꺼낸 항목의 것을 그대로 든다
        if (undoManager.undoing || undoManager.redoing) {
          const step = stepOf(undoManager.currStackItem)
          if (step !== undefined) stackItem.meta.set(undoCaretKey, step)
          return
        }
        const tracked = undoCaretKey.getState(view.state)!
        settle(undoManager.undoStack.at(-2), tracked.prior)
        if (tracked.before !== null) stackItem.meta.set(undoCaretKey, { from: endsBefore(tracked.before, view.state.selection) } satisfies Step)
      }
      const popped = ({ stackItem, type }: StackEvent): void => {
        binding.beforeTransactionSelection = null
        const step = stepOf(stackItem)
        const recorded = type === 'undo' ? step?.from : step?.to
        const was = before
        before = null
        const now = view.state.selection
        if (!recorded || was === null || isBlockSelection(now)) return
        const nowTypes = typesOf(now)
        const resolve = (end: 'anchor' | 'head', i: number): number | null => {
          const place = recorded[end]
          const stays =
            was.types[i] === nowTypes[i] &&
            samePlace(placeAt(was.selection[`$${end}`]), place) &&
            samePlace(placeAt(now[`$${end}`]), place)
          return stays ? now[end] : positionOf(view.state.doc, place)
        }
        const anchor = resolve('anchor', 0)
        const head = resolve('head', 1)
        if (anchor === null || head === null || (anchor === now.anchor && head === now.head)) return
        const { doc, tr } = view.state
        view.dispatch(tr.setSelection(TextSelection.between(doc.resolve(anchor), doc.resolve(head))).scrollIntoView())
      }

      binding.doc.on('beforeTransaction', remember)
      undoManager.on('stack-item-added', added)
      undoManager.on('stack-item-popped', popped)
      return {
        destroy: () => {
          binding.doc.off('beforeTransaction', remember)
          undoManager.off('stack-item-added', added)
          undoManager.off('stack-item-popped', popped)
        },
      }
    },
  })
}

/**
 * 본문 프래그먼트(`ydoc.getXmlFragment(BODY_FRAGMENT)`)에 붙은 편집기 상태.
 *
 * @param extra 편집 규칙이 아닌 플러그인 — 코멘트 하이라이트처럼 **본문을 바꾸지 않고 그리기만** 하는 것들.
 *   맨 뒤에 둔다: 키맵은 먼저 등록된 플러그인이 이기고, 이것들은 키를 잡지 않는다.
 */
export function createCollabEditorState(
  fragment: Y.XmlFragment,
  deps: EditorDeps,
  extra: readonly Plugin[] = [],
): CollabEditor {
  const collabDeps: EditorDeps = {
    ...deps,
    history: { undo: undoCommand, redo: redoCommand },
    swallowCommandErrors: true,
    // 다른 참여자 · 되돌리기가 Y.Doc 에서 가져온 것 — 바인딩이 표지를 단다. 제안 모드(SG-1)가 다시 쓰지 않는다
    isRemoteChange: (tr) => tr.getMeta(ySyncPluginKey) !== undefined,
  }
  const state = EditorState.create({
    schema: collabSchema,
    plugins: [
      ySyncPlugin(fragment) as Plugin,
      ...editingPlugins(collabDeps),
      yUndoPlugin() as Plugin,
      undoCaretPlugin(),
      ...cursorPlugins(),
      ...extra,
    ],
  })
  surviveRemovedSelection(state)
  return { state, deps: collabDeps }
}
