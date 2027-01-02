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
import { redoCommand, undoCommand, ySyncPlugin, ySyncPluginKey, yUndoPlugin } from 'y-prosemirror'
import { EditorState, Selection, type Plugin } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'

import { isBlockSelection } from '../editor/block-selection.ts'
import { cursorPlugins, editingPlugins, type EditorDeps } from '../editor/create-editor.ts'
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
    // 떨어진 블록 선택(NS-1)은 바인딩이 되돌리게 두지 않는다 — 두 끝으로 글 선택을 만들어 사이의 안 고른 블록까지 덮는다. 비우면
    // `BlockSelection.map` 이 블록 id 로 옮기고 사라진 것만 뺀다
    if (view !== null && isBlockSelection(view.state.selection) && view.state.selection.picked) binding.beforeTransactionSelection = null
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
      ...cursorPlugins(),
      ...extra,
    ],
  })
  surviveRemovedSelection(state)
  return { state, deps: collabDeps }
}
