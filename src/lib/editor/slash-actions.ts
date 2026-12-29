/**
 * `/` 의 동작(SA-1 · F-01-04 · 정본 [보강 SA-1]) — 캐럿이 든 블록에 복제 · 삭제 · 옮기기 · 링크 · 코멘트 · 날짜 · 리마인더.
 *
 * 새 실행 코드를 두지 않는다: 블록의 동작은 블록 메뉴의 것(`block-menu-run.ts`)을, 켜고 끄는 판정은 블록 메뉴의 항목(`blockMenuItems`)과
 * 제안 모드의 다시 쓰기(`suggestTransaction`)를, 날짜 칩은 `@` 메뉴의 것(`mentionChipTransaction`)을 그대로 부른다.
 *
 * 메뉴가 열릴 때에야 받는다(첫 JS 밖 — `use-slash-actions.ts`).
 */

import { EditorState, type Command, type Transaction } from '@tiptap/pm/state'

import { blockMenuItems, type BlockMenuAction } from './block-menu.ts'
import { runBlockMenuAction, type BlockMenuRunContext, type BlockMenuTarget } from './block-menu-run.ts'
import { BlockSelection, deleteBlockSelectionCommand, duplicateBlockSelectionCommand } from './block-selection.ts'
import type { CommandDeps } from './commands.ts'
import { localDateString } from './date-mention.ts'
import { reminderMentionCandidates } from './date-mention-candidates.ts'
import { dateMentionPick, mentionChipTransaction, type MentionPick } from './mention-menu.ts'
import { containerAt } from './pm-blocks.ts'
import { closeSlashMenu, slashMenuState, type SlashActionKind } from './slash-menu.ts'
import { suggestTransaction } from './suggestion-mode.ts'
import { syncedOriginalsIn } from './synced-block.ts'

/** 화면이 아는 것 — 블록 메뉴를 여는 쪽이 건네는 것과 같다. */
export type SlashActionSituation = { readonly suggesting: boolean; readonly online: boolean; readonly canComment: boolean }

type EditingKind = 'duplicate' | 'delete'
const EDITS: Readonly<Record<EditingKind, (deps: CommandDeps) => Command>> = {
  duplicate: duplicateBlockSelectionCommand,
  delete: deleteBlockSelectionCommand,
}

/** `/리마인더` 는 `@remind내일` 을 고른 것과 같다. */
function chipPick(kind: 'date' | 'remind'): MentionPick {
  const today = localDateString()
  return kind === 'date' ? dateMentionPick(today, false) : dateMentionPick(reminderMentionCandidates('remind내일', today)[0]!.start, true)
}

/** 캐럿이 든 블록 — 손잡이 메뉴를 그 블록에서 연 것처럼 고른 상태. */
function caretBlockSelected(state: EditorState): { readonly state: EditorState; readonly blockId: string } | null {
  const info = containerAt(state.selection.$from)
  if (info === null) return null
  return { state: state.apply(state.tr.setSelection(BlockSelection.create(state.doc, info.pos))), blockId: info.id }
}

/** 지금 이 블록에서 할 수 없는 동작의 명령 id — `filterSlashCommands` 가 목록에서 뺀다. */
export function unavailableSlashActions(state: EditorState, deps: CommandDeps, situation: SlashActionSituation): ReadonlySet<string> {
  const out = new Set<string>()
  const selected = caretBlockSelected(state)
  if (selected === null) return out
  const items = blockMenuItems(selected.state, deps, [], null, null, () => false, null, { suggesting: situation.suggesting, online: situation.online }, situation.canComment)
  const enabled = (id: string): boolean => items.some((item) => item.id === id && item.enabled)
  // 제안 모드가 막는 편집인가는 dispatch 가 묻는 것과 같은 함수에 버리는 트랜잭션을 줘서 묻는다
  const passes = (from: EditorState, tr: Transaction | null): boolean => tr !== null && !('blocked' in suggestTransaction(from, tr))

  for (const kind of ['duplicate', 'delete'] as const) {
    let tried: Transaction | null = null
    // 거부 알림(`onRefused`)은 항목이 꺼져 있으면 부를 일이 없다
    if (enabled(kind)) EDITS[kind]({ ...deps, onRefused: undefined })(selected.state, (tr) => (tried = tr))
    if (!passes(selected.state, tried)) out.add(`action:${kind}`)
  }
  for (const id of ['move_to_page', 'copy_link', 'comment'] as const) if (!enabled(id)) out.add(`action:${id}`)
  const at = state.selection.head
  for (const kind of ['date', 'remind'] as const) if (!passes(state, mentionChipTransaction(state, at, at, chipPick(kind)))) out.add(`action:${kind}`)
  return out
}

/**
 * 고른 동작을 한다. `/쿼리` 를 먼저 지운다 — 편집 하나로 끝나는 동작(복제 · 삭제 · 칩)은 지우기와 **한 트랜잭션**이라 `Ctrl+Z` 한 번에
 * 돌아간다. 링크 · 코멘트 · 옮기기는 캐럿을 그 자리에 둔 채 블록 메뉴의 동작에 그 블록을 건넨다.
 */
export function runSlashAction(view: BlockMenuTarget, kind: SlashActionKind, context: BlockMenuRunContext): void {
  const menu = slashMenuState(view.state)
  if (!menu.active) return
  const cleared = closeSlashMenu(view.state.tr.delete(menu.from, view.state.selection.head))

  if (kind === 'date' || kind === 'remind') {
    // 지운 뒤의 문서에 칩을 — 같은 트랜잭션에 걸음을 잇는다
    const after = EditorState.create({ doc: cleared.doc, selection: cleared.selection })
    const chip = mentionChipTransaction(after, menu.from, menu.from, chipPick(kind))
    for (const step of chip?.steps ?? []) cleared.step(step)
    view.dispatch(cleared.scrollIntoView())
    view.focus()
    return
  }

  const info = containerAt(cleared.doc.resolve(menu.from))
  if (info === null) return
  const block = BlockSelection.create(cleared.doc, info.pos)
  const picked = EditorState.create({ doc: cleared.doc, selection: block })
  const action: BlockMenuAction =
    kind === 'move_to_page' ? { kind, blockIds: [info.id] } : kind === 'comment' ? { kind, blockId: info.id } : { kind }

  if (kind === 'duplicate' || kind === 'delete') {
    // 사본이 있을 수 있는 원본이 그 블록 안에 있으면 지우기 전에 묻는다 — 늦게 지우므로 진짜 편집기에 블록을 고른 채 맡긴다
    if (kind === 'delete' && syncedOriginalsIn(cleared.doc, block.rootPositions).length > 0) {
      view.dispatch(cleared.setSelection(block))
      runBlockMenuAction(view, action, context)
    } else {
      const merged: BlockMenuTarget = {
        state: picked,
        dom: view.dom,
        isDestroyed: view.isDestroyed,
        focus: () => view.focus(),
        dispatch: (edit) => {
          for (const step of edit.steps) cleared.step(step)
          view.dispatch(cleared.setSelection(edit.selection.map(cleared.doc, cleared.mapping.slice(cleared.mapping.maps.length))).scrollIntoView())
        },
      }
      runBlockMenuAction(merged, action, context)
    }
  } else {
    view.dispatch(cleared)
    // 읽기만 하는 동작이다 — 블록을 고른 상태는 그 동작에게만 보인다(편집기의 캐럿은 그대로)
    runBlockMenuAction({ state: picked, dom: view.dom, isDestroyed: view.isDestroyed, focus: () => view.focus(), dispatch: () => {} }, action, context)
  }
  view.focus()
}
