/**
 * 이 페이지의 토글을 모두 열기 · 닫기 — `Mod+Alt+T` (70번 트랙 KS-2 · F-12-01 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.1 끝 [보강 KS-2]
 *
 * 접힘은 **문서에 없다** — 보는 사람의 화면 상태다(`collapse-plugin.ts` 머리말 · F-01-13). 그래서 이 명령은 트랜잭션을 만들지 않는다
 * (Y.Doc 에 쓰지 않는다 · undo 에 쌓이지 않는다 · 읽기 전용에서도 된다). 화면이 준 `setCollapsedAll` 이 접힘 집합을 한 번에 고치고
 * 한 번 다시 그린다.
 *
 * 규칙: 자식이 있는 토글(접을 것이 있는 토글) 가운데 **하나라도 닫혀 있으면 모두 연다** · 모두 열려 있으면 모두 닫는다. 중첩된 토글도
 * 같다(접힌 토글 안의 토글까지 훑는다). 자식 없는 토글은 접을 것이 없어 세지 않는다. 대상이 없으면 키를 넘긴다.
 *
 * 토글 제목(`is_toggleable` 제목 · TH-1)도 토글과 같이 센다 — `isToggleContent` 한 곳.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import { blockIdOf } from './attr-read.ts'
import type { Command } from '@tiptap/pm/state'

import type { CommandDeps } from './commands.ts'
import { isToggleHeadingNode } from './toggle-heading.ts'

/** 접을 수 있는 내용 노드인가 — 토글과 토글 제목(TH-1). */
export function isToggleContent(node: PmNode): boolean {
  return node.type.name === 'toggle' || isToggleHeadingNode(node)
}

/** 자식이 있는 토글의 블록 id 들(문서 차례). */
export function collapsibleToggleIds(doc: PmNode): string[] {
  const ids: string[] = []
  doc.descendants((node) => {
    const name = node.type.name
    if (name === 'blockGroup') return true
    // 블록 내용(paragraph · heading …) 안에는 컨테이너가 없다 — 들어가지 않는다.
    if (name !== 'blockContainer') return false
    const id = blockIdOf(node)
    if (id !== '' && node.childCount > 1 && isToggleContent(node.child(0))) ids.push(id)
    return true
  })
  return ids
}

export type ToggleAllDeps = Pick<CommandDeps, 'isCollapsed'> & {
  /** 접힘을 한꺼번에 — 화면이 접힘 집합을 고치고 한 번 다시 그린다. 없으면 이 키는 없다. */
  setCollapsedAll?: (blockIds: readonly string[], collapsed: boolean) => void
}

/** `Mod+Alt+T` — 하나라도 닫혀 있으면 모두 열고, 모두 열려 있으면 모두 닫는다. */
export function toggleAllTogglesCommand(deps: ToggleAllDeps): Command {
  return (state, dispatch) => {
    const apply = deps.setCollapsedAll
    if (apply === undefined) return false
    const ids = collapsibleToggleIds(state.doc)
    if (ids.length === 0) return false
    if (dispatch) {
      const anyClosed = ids.some((id) => deps.isCollapsed(id))
      apply(ids, !anyClosed)
    }
    return true
  }
}
