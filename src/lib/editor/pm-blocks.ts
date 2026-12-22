/**
 * ProseMirror 문서에서 "블록"을 찾고 읽는 유틸.
 *
 * `commands.ts` 와 플러그인들이 공유한다. 여기서 하는 일은 두 가지뿐이다.
 *
 *   ① `blockContainer` 를 위치·id 로 찾아 그 구성요소(내용 노드 / 자식 그룹)를
 *      한 객체로 정리한다
 *   ② PM 노드를 `block-rules.ts` 가 받는 `RuleBlock` 으로 옮긴다
 *
 * ②가 이 파일의 요점이다. 규칙은 ProseMirror 를 모르고, ProseMirror 는 규칙을
 * 모른다. 둘을 잇는 자리를 한 곳으로 모아두면 규칙을 바꿀 때 커맨드를 건드리지
 * 않고, 커맨드를 바꿀 때 규칙을 건드리지 않는다.
 */

import type { Node as PmNode, ResolvedPos } from '@tiptap/pm/model'
import { attrRecord, blockIdOf } from './attr-read.ts'

import { isSyncedCopyProps, SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { acceptsChildren, isRefType, specOf, type BlockFormat, type BlockType } from '../block/types.ts'
import type { RuleBlock } from './block-rules.ts'
import { inlineToRuns } from './pm-adapter.ts'
import { blockTypeOfNode, TABLE_CELL_NODE } from './schema.ts'
import { flattenVisible, type TreeNodeLike, type VisibleIndex } from './tree.ts'

export type ContainerInfo = {
  readonly id: string
  /** 컨테이너 노드 **앞**의 위치. */
  readonly pos: number
  readonly node: PmNode
  /** 내용 노드(paragraph·heading·divider…) 앞의 위치. */
  readonly contentPos: number
  readonly contentNode: PmNode
  /** 자식 그룹. 없으면 null. */
  readonly groupPos: number | null
  readonly groupNode: PmNode | null
}

export function describeContainer(node: PmNode, pos: number): ContainerInfo {
  const contentNode = node.child(0)
  const contentPos = pos + 1
  const hasGroup = node.childCount > 1
  return {
    id: blockIdOf(node),
    pos,
    node,
    contentPos,
    contentNode,
    groupPos: hasGroup ? contentPos + contentNode.nodeSize : null,
    groupNode: hasGroup ? node.child(1) : null,
  }
}

/**
 * 하위 페이지 참조가 **대체할** 블록인가 — 글자 없는 글 블록이고 자식이 없다.
 *
 * `/페이지` 를 친 줄이 빈 줄로 남지 않게 한다. 자리를 정하는 곳은 서버 명령 하나다(`block/page-refs.ts` `placePageRefAt`) —
 * 편집기는 캐럿이 있던 블록 id 만 넘긴다(HANDOFF §3.3-119).
 */
export function isBlankLeaf(info: ContainerInfo): boolean {
  return info.contentNode.isTextblock && info.contentNode.content.size === 0 && (info.groupNode === null || info.groupNode.childCount === 0)
}

/**
 * 이 위치가 표의 셀 안인가(Phase 2 1d). 셀은 블록의 내용 노드가 아니다 — `containerAt` 은 표의 컨테이너를 돌려준다. 블록을 다루는
 * 명령(병합 · 분할 · 들여쓰기 · 바꾸기)은 셀 안에서 물러선다 — 셀 안의 키는 `table.ts` 가 받는다.
 */
export const inTableCell = ($pos: ResolvedPos): boolean => $pos.parent.type.name === TABLE_CELL_NODE

/** 이 위치를 담고 있는 가장 가까운 `blockContainer`. */
export function containerAt($pos: ResolvedPos): ContainerInfo | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.type.name === 'blockContainer') {
      return describeContainer(node, $pos.before(depth))
    }
  }
  return null
}

/**
 * id 로 컨테이너를 찾는다.
 *
 * 커맨드는 구조를 고친 **뒤에** 대상을 다시 찾는 방식으로 짜여 있다.
 * 수동으로 위치를 매핑하는 것보다 이쪽이 틀릴 여지가 적다 — 위치 매핑 실수는
 * "블록이 엉뚱한 데로 갔다"로 나타나고 재현이 어렵다.
 */
export function findContainerById(doc: PmNode, id: string): ContainerInfo | null {
  let found: ContainerInfo | null = null
  doc.descendants((node, pos) => {
    if (found) return false
    if (node.type.name === 'blockContainer' && blockIdOf(node) === id) {
      found = describeContainer(node, pos)
      return false
    }
    return true
  })
  return found
}

/** 내용 노드의 타입 이름을 우리 블록 타입으로. */
export function blockTypeOf(contentNode: PmNode): BlockType {
  return blockTypeOfNode(contentNode.type.name)
}

/**
 * **이 문서 안에서** 이 블록 밑에 자식을 둘 수 있는가.
 *
 * 레지스트리의 `canHaveChildren` 만 보면 안 된다(블록을 두고는 `acceptsChildren` — 토글 제목 TH-1). `page` 는 레지스트리상 자식을
 * 가질 수 있지만(페이지 트리), 본문 문서의 `page_ref` 노드 밑은 **그 페이지의
 * 문서**다. `validateDoc` 이 "두 문서가 같은 블록을 소유한다"며 저장을 거부한다.
 * 여기서 먼저 막지 않으면 사용자는 들여쓰기·드롭이 된 것을 보고 나서
 * "저장하지 못했습니다"만 받는다.
 *
 * 들여쓰기(Tab)와 드롭(F-01-08)이 이 판정을 공유한다 — 두 벌로 두면 한쪽만 고쳐진다.
 */
export function canNestUnder(info: ContainerInfo): boolean {
  const type = blockTypeOf(info.contentNode)
  // 참조(하위 페이지 · 인라인 데이터베이스 — I-1b) 밑으로는 들이지 않는다 — 그 밑은 그 블록의 것이다
  if (isRefType(type)) return false
  // 컬럼의 틀(Phase 2 1c) 밑으로는 들여쓰지 않는다 — 컬럼 목록의 자식은 컬럼뿐이고, 컬럼은 블록의 형제가 아니다.
  if (specOf(type).layout) return false
  // 표(Phase 2 1d) — 행은 내용 노드 안에 산다. 다른 블록이 표의 자식이 될 수 없다.
  if (specOf(type).childrenInContent) return false
  // 동기화 블록의 사본(SB-1 · SY4) — 내용은 원본에 있다. 자식을 받지 않는다.
  if (type === SYNCED_BLOCK_TYPE && isSyncedCopyProps(info.contentNode.attrs.props)) return false
  // 제목은 토글 제목일 때만(TH-1)
  return acceptsChildren(type, info.contentNode.attrs.props)
}

/** 이 위치를 감싼 가장 가까운 컬럼의 블록 id — 컬럼 밖이면 null(Phase 2 1c). 병합이 컬럼 경계를 넘지 않게 본다. */
export function columnIdAt($pos: ResolvedPos): string | null {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const node = $pos.node(depth)
    if (node.type.name === 'blockContainer' && node.firstChild?.type.name === 'column') return blockIdOf(node)
  }
  return null
}

/** 컨테이너가 배치의 틀(컬럼 목록 · 컬럼)인가. */
export const isLayoutContainer = (container: PmNode): boolean =>
  container.firstChild !== null && specOf(blockTypeOfNode(container.firstChild.type.name)).layout === true

/**
 * 규칙 함수의 입력으로 옮긴다.
 *
 * `collapsed` 는 문서에 없다 — F-01-13 이 접힘을 뷰어별 상태로 두라고 했기
 * 때문이다(`document.ts` 머리말). 그래서 밖에서 받는다.
 */
export function toRuleBlock(info: ContainerInfo, isCollapsed: (id: string) => boolean): RuleBlock {
  const type = blockTypeOf(info.contentNode)
  return {
    type,
    title: specOf(type).hasRichText ? inlineToRuns(info.contentNode.content) : [],
    properties: attrRecord(info.contentNode, 'props') as Record<string, unknown>,
    format: attrRecord(info.contentNode, 'format') as BlockFormat,
    hasChildren: info.groupNode !== null && info.groupNode.childCount > 0,
    collapsed: isCollapsed(info.id),
  }
}

// ── 화면 순서 ─────────────────────────────────────────────────────────

export type VisibleBlock = TreeNodeLike & {
  readonly id: string
  /** 컨테이너 노드 **앞**의 위치. */
  readonly pos: number
  readonly collapsed: boolean
  readonly children: VisibleBlock[]
}

function treeFromGroup(
  group: PmNode,
  groupPos: number,
  isCollapsed: (id: string) => boolean,
): VisibleBlock[] {
  const out: VisibleBlock[] = []
  // `groupPos` 는 그룹 노드 **앞**이므로 첫 자식은 그 다음이다.
  let pos = groupPos + 1
  group.forEach((container) => {
    const info = describeContainer(container, pos)
    // 컬럼의 틀(Phase 2 1c)은 화면의 줄이 아니다 — 그 안의 블록을 이 자리에 세운다(이웃 · 블록 선택이 보이지 않는 틀에 멈추지 않게).
    if (isLayoutContainer(container)) {
      if (info.groupNode && info.groupPos !== null) out.push(...treeFromGroup(info.groupNode, info.groupPos, isCollapsed))
      pos += container.nodeSize
      return
    }
    out.push({
      id: info.id,
      pos,
      collapsed: isCollapsed(info.id),
      children:
        info.groupNode && info.groupPos !== null
          ? treeFromGroup(info.groupNode, info.groupPos, isCollapsed)
          : [],
    })
    pos += container.nodeSize
  })
  return out
}

/**
 * 화면 순서로 평탄화한 블록 인덱스.
 *
 * `visibleNeighbors()` 가 쓰던 것을 밖으로 낸 것이다 — 멀티 블록 선택
 * (F-01-09)의 범위 확장은 "이웃"만으로는 부족하고 **깊이**가 필요하다
 * (선택된 블록의 자손을 건너뛰려면 어디까지가 자손인지 알아야 한다).
 * `VisibleEntry.depth` 가 그 답을 이미 갖고 있다.
 */
export function visibleBlocks(
  doc: PmNode,
  isCollapsed: (id: string) => boolean,
): VisibleIndex<VisibleBlock> {
  if (doc.childCount === 0) return flattenVisible<VisibleBlock>([])
  // 동기화 블록 사본의 중첩 편집기(SB-3)는 문서 자신이 루트 그룹이다 — 첫 자식이 0 에 선다(그룹 "앞" 이 -1)
  if (doc.type.name === 'blockGroup') return flattenVisible(treeFromGroup(doc, -1, isCollapsed))
  // 루트 blockGroup 은 doc 의 첫 자식이므로 그 앞 위치가 0 이다.
  return flattenVisible(treeFromGroup(doc.child(0), 0, isCollapsed))
}

/**
 * 화면에 보이는 이전 / 다음 블록.
 *
 * **트리 순서가 아니라 화면 순서다.** F-01-19: "접힌 토글 뒤에서 Backspace →
 * 토글 subtree 전체와 병합되는 것처럼 보이면 안 된다. 접힌 토글 **제목**과
 * 병합하되 자식은 그대로 토글에 남긴다." 트리 순서로 계산하면 접힌 토글의
 * 마지막 자손(화면에 없는 블록)과 합쳐진다.
 *
 * 접힘을 걸러내는 일은 `tree.ts` 의 `flattenVisible()` 이 이미 하고 테스트도
 * 거기 있다. 여기서는 PM 문서를 그 모양으로 옮기기만 한다.
 */
export function visibleNeighbors(
  doc: PmNode,
  blockId: string,
  isCollapsed: (id: string) => boolean,
): { previous: string | null; next: string | null } {
  const index = visibleBlocks(doc, isCollapsed)
  return {
    previous: index.previous(blockId)?.node.id ?? null,
    next: index.next(blockId)?.node.id ?? null,
  }
}
