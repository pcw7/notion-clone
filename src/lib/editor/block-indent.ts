/**
 * 들여쓰기 · 내어쓰기 — `Tab` · `Shift+Tab` (F-01-07 · 여러 블록은 F-01-08 · 정본 §3.4 [보강 BS-1])
 *
 * 대상은 블록 선택이면 고른 루트 모두, 글 선택이 여러 블록에 걸치면 걸친 최상위 블록들, 그 밖(캐럿)은 그 블록 하나다.
 * 같은 부모 아래에서 붙어 있는 대상들이 **한 덩이**로 움직이고, 한 블록은 덩이가 하나인 경우일 뿐이다. 모두 한 트랜잭션이다.
 *
 * 덩이는 **뒤에서 앞으로** 옮긴다 — 한 덩이를 옮기는 편집은 그 덩이의 앞 형제 끝보다 뒤만 바꾸므로 앞의 덩이들의 위치가 그대로다.
 * 그래서 위치를 옮겨 셈하거나 블록마다 문서를 훑을 일이 없다.
 */

import { Fragment, type Node as PmNode, type ResolvedPos } from '@tiptap/pm/model'
import { NodeSelection, TextSelection, type Command, type EditorState, type Transaction } from '@tiptap/pm/state'

import { specOf } from '../block/types.ts'
import { blockIdOf } from './attr-read.ts'
import { BlockSelection, isBlockSelection, rootsBetween, selectBlocksById } from './block-selection.ts'
import { NO_COLLAPSE, type CommandDeps } from './commands.ts'
import { blockTypeOf, canNestUnder, containerAt, describeContainer, findContainerById, inTableCell, isLayoutContainer } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'
import { dropBreaksExclusion } from './synced-block.ts'

/** 움직일 블록들(컨테이너 앞 위치 · 문서 차례 · 겹침 없음). 블록을 다루지 않는 자리(표의 칸 · 블록 밖)면 null. */
function indentTargets(state: EditorState): readonly number[] | null {
  const selection = state.selection
  if (isBlockSelection(selection)) return selection.rootPositions
  if (inTableCell(selection.$from)) return null
  const from = containerAt(selection.$from)
  if (from === null) return null
  const to = containerAt(selection.$to)
  return to === null || to.pos === from.pos ? [from.pos] : rootsBetween(state.doc, from.pos, to.pos)
}

/** 붙어 있는 형제끼리 한 덩이 — 다음 블록의 자리가 앞 블록의 끝과 같은 것은 이웃한 형제뿐이다. */
function siblingRuns(doc: PmNode, positions: readonly number[]): number[][] {
  const runs: number[][] = []
  let end = -1
  for (const pos of positions) {
    if (pos === end) runs[runs.length - 1]!.push(pos)
    else runs.push([pos])
    end = pos + doc.nodeAt(pos)!.nodeSize
  }
  return runs
}

const runEnd = (doc: PmNode, run: readonly number[]): number => run[run.length - 1]! + doc.nodeAt(run[run.length - 1]!)!.nodeSize

/** 움직이기 전의 선택을 움직인 문서에 되살린다 — 블록은 id 로 찾고, 글 선택은 같은 블록의 같은 글자에 둔다. */
function restoreSelection(state: EditorState, tr: Transaction): void {
  const selection = state.selection
  if (isBlockSelection(selection)) {
    const ids = selection.blockIds
    const anchorId = blockIdOf(selection.$anchorBlock.nodeAfter!)
    let next: BlockSelection | null = null
    if (!selection.picked) {
      // 이어진 범위는 늘리던 방향(anchor · head)을 지킨다 — 고른 블록이 같을 때만
      const anchor = findContainerById(tr.doc, anchorId)
      const head = findContainerById(tr.doc, blockIdOf(selection.$headBlock.nodeAfter!))
      const range = anchor === null || head === null ? null : BlockSelection.create(tr.doc, anchor.pos, head.pos)
      if (range !== null && range.blockIds.join() === ids.join()) next = range
    }
    next ??= selectBlocksById(tr.doc, ids, anchorId)
    if (next !== null) tr.setSelection(next)
    return
  }
  // 컨테이너는 통째로 옮겨지므로 컨테이너 안의 상대 위치는 그대로다
  const moved = ($pos: typeof selection.$anchor): number | null => {
    const before = containerAt($pos)
    const after = before === null ? null : findContainerById(tr.doc, before.id)
    return before === null || after === null ? null : after.pos + ($pos.pos - before.pos)
  }
  const anchor = moved(selection.$anchor)
  const head = moved(selection.$head)
  if (anchor === null || head === null) return
  tr.setSelection(selection instanceof NodeSelection ? NodeSelection.create(tr.doc, anchor) : TextSelection.create(tr.doc, anchor, head))
}

/** 대상의 id 가 다 있을 때의 덩이들 — 선택을 id 로 되살린다. */
function runsOf(state: EditorState): number[][] | null {
  const targets = indentTargets(state)
  if (targets === null || targets.some((pos) => blockIdOf(state.doc.nodeAt(pos)!) === '')) return null
  return siblingRuns(state.doc, targets)
}

/**
 * Tab — 덩이의 **바로 앞 형제**의 마지막 자식들로, 차례 그대로.
 *
 * 앞 형제가 없거나(그룹의 첫 블록) 자식을 가질 수 없는 덩이는 그대로 둔다. 하나도 못 움직이면 false.
 *
 * ⚠ 옮기기를 `delete + insert` 로 한다. `ReplaceAroundStep` 으로 노드 정체성을 유지하는 편이 이론상 낫지만, y-prosemirror 도 노드 이동을
 * 삭제+삽입으로 표현하므로 실질 차이가 없다.
 */
export function indentCommand(deps: CommandDeps = NO_COLLAPSE): Command {
  return (state, dispatch) => {
    const runs = runsOf(state)
    if (runs === null) return false
    const tr = state.tr
    const collapsed: string[] = []
    for (const run of [...runs].reverse()) {
      const first = run[0]!
      const $first = tr.doc.resolve(first)
      if ($first.parent.type !== blockSchema.nodes.blockGroup || $first.index() === 0) continue
      const prevNode = $first.parent.child($first.index() - 1)
      const prev = describeContainer(prevNode, first - prevNode.nodeSize)
      // 자식을 가질 수 없는 블록 밑으로 넣지 않는다 — heading 뿐 아니라 하위 페이지 참조도다. 스키마는 둘 다 허용하지만 저장할 때
      // `validateDoc` 이 거부한다.
      if (!canNestUnder(prev)) continue
      // 동기화 블록의 배제(SY5)를 깨는 덩이만 빼고 나머지를 옮긴다. 덩이가 하나면 가드가 까닭을 알리며 막는다(전과 같다)
      if (runs.length > 1 && dropBreaksExclusion(tr.doc, prev.pos, 'child', run)) continue

      const end = runEnd(tr.doc, run)
      const moving = tr.doc.slice(first, end).content
      tr.delete(first, end)
      if (prev.groupPos !== null && prev.groupNode !== null) tr.insert(prev.groupPos + prev.groupNode.nodeSize - 1, moving)
      else tr.insert(prev.contentPos + prev.contentNode.nodeSize, blockSchema.nodes.blockGroup.create(null, moving))
      if (deps.isCollapsed(prev.id)) collapsed.push(prev.id)
    }
    if (!tr.docChanged) return false
    restoreSelection(state, tr)
    if (dispatch) {
      // 접힌 블록 안으로 들여쓰면 방금 만진 블록이 화면에서 사라진다.
      for (const id of collapsed) deps.expand?.(id)
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

/**
 * Shift+Tab — 덩이를 부모의 바로 뒤로 한 단 올린다.
 *
 * 덩이 뒤에 남는 형제는 올라간 덩이의 **마지막 블록의 자식**(이미 있는 자식들 뒤)이 된다 — 모든 블록이 화면의 같은 줄에 남는다.
 * 마지막 블록이 자식을 못 받거나 넘기면 동기화 블록의 배제를 깨면, 뒤 형제는 옛 부모에 두고 덩이만 올린다.
 */
export function outdentCommand(deps: CommandDeps = NO_COLLAPSE): Command {
  return (state, dispatch) => {
    const runs = runsOf(state)
    if (runs === null) return false
    const tr = state.tr
    const collapsed: string[] = []
    let swallowed = false
    for (const run of [...runs].reverse()) {
      const first = run[0]!
      const $first = tr.doc.resolve(first)
      // 루트 blockGroup 은 doc 의 직속이라 올릴 곳이 없다.
      if ($first.depth <= 1) continue
      const parent = $first.node($first.depth - 1)
      // 컬럼의 직속 블록은 내어쓰지 않는다(Phase 2 1c) — 올라가면 컬럼 목록 안의 맨 블록이 된다(컬럼 목록의 자식은 컬럼뿐). 키는 삼킨다.
      if (isLayoutContainer(parent)) {
        swallowed = true
        continue
      }
      const end = runEnd(tr.doc, run)
      // 컬럼 바로 안으로 올라가면 안 되는 블록(컬럼 목록)
      if (liftBreaksColumn($first, tr.doc.slice(first, end).content)) continue

      const groupEnd = $first.end()
      let moving = tr.doc.slice(first, end).content
      const followers = tr.doc.slice(end, groupEnd).content
      const lastPos = run[run.length - 1]!
      const last = describeContainer(tr.doc.nodeAt(lastPos)!, lastPos)
      const followerPositions: number[] = []
      followers.forEach((_, offset) => followerPositions.push(end + offset))
      const adopt = followers.childCount > 0 && canNestUnder(last) && !dropBreaksExclusion(tr.doc, lastPos, 'child', followerPositions)
      if (adopt) {
        const group = blockSchema.nodes.blockGroup.create(null, last.groupNode === null ? followers : last.groupNode.content.append(followers))
        moving = moving.replaceChild(moving.childCount - 1, last.node.copy(Fragment.from([last.contentNode, group])))
        // 접힌 블록이 넘겨받으면 방금 보던 줄이 사라진다.
        if (deps.isCollapsed(last.id)) collapsed.push(last.id)
      }

      // 뒤(부모의 바로 뒤)에 먼저 넣는다 — 앞에서 지울 위치가 그대로다
      const parentPos = $first.before($first.depth - 1)
      tr.insert(parentPos + parent.nodeSize, moving)
      const to = adopt ? groupEnd : end
      // 부모의 자식이 하나도 남지 않으면 그룹째 지운다(스키마의 그룹은 비어 있을 수 없다)
      if (first === $first.start() && to === groupEnd) tr.delete(first - 1, to + 1)
      else tr.delete(first, to)
    }
    if (!tr.docChanged) return swallowed
    restoreSelection(state, tr)
    if (dispatch) {
      for (const id of collapsed) deps.expand?.(id)
      dispatch(tr.scrollIntoView())
    }
    return true
  }
}

/** 부모의 바로 뒤가 컬럼 바로 안일 때, 거기 설 수 없는 타입이 덩이에 있는가(`$first` 는 덩이의 첫 블록 앞). */
function liftBreaksColumn($first: ResolvedPos, moving: Fragment): boolean {
  if ($first.depth < 4) return false
  const owner = $first.node($first.depth - 3)
  const excluded = specOf(blockTypeOf(owner.child(0))).excludedChildTypes ?? []
  let found = false
  moving.forEach((container) => {
    if (excluded.includes(blockTypeOf(container.child(0)))) found = true
  })
  return found
}
