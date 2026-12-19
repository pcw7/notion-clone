/**
 * 본문 안의 표로 들어가기 — 골라진 데이터베이스 블록의 Enter (IB-1b · F-04-14 · DOM 없음)
 *
 * 블록 수식의 Enter(`equation-block.ts` `openEquationCommand`)와 같은 모양이다. 표가 서 있지 않으면(읽는 중 · 미리보기) 물러서서 지금까지의 Enter 가
 * 일한다. 나오는 길은 표의 Esc 다(`inline-database.tsx`).
 */

import { NodeSelection, type Command, type EditorState } from '@tiptap/pm/state'

import { blockIdOf } from './attr-read.ts'
import { isBlockSelection } from './block-selection.ts'
import { DATABASE_REF_NODE } from './schema.ts'

/** 골라진 데이터베이스 블록의 id — 노드 선택 또는 블록 하나의 선택. 아니면 null. */
export function selectedDatabaseRefId(state: EditorState): string | null {
  const { selection } = state
  const container =
    selection instanceof NodeSelection ? selection.$from.parent : isBlockSelection(selection) && selection.rootPositions.length === 1 ? state.doc.nodeAt(selection.rootPositions[0]!) : null
  // 원자 블록이라 그 안의 노드 선택은 그 블록 자신뿐이다
  return container?.type.name === 'blockContainer' && container.firstChild?.type.name === DATABASE_REF_NODE ? blockIdOf(container) || null : null
}

/** Enter — 표의 첫 칸으로(`enter`). 표가 없으면 false(다음 명령으로). */
export function enterInlineDatabaseCommand(enter: (databaseId: string) => boolean): Command {
  return (state, dispatch) => {
    const id = selectedDatabaseRefId(state)
    return id !== null && dispatch !== undefined && enter(id)
  }
}
