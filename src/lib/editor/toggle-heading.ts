/**
 * 토글 제목 — 바꾸기의 표적 · 담기 · 펴기 (TH-1 · F-01-13 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 TH-1]
 *
 * 토글 제목은 새 타입이 아니라 `heading_N.properties.is_toggleable = true` 다(`block/types.ts`). 그래서 바꾸기의 표적은 (타입, 토글)
 * 한 쌍이고, 메뉴 · `/` · 입력 규칙이 그 쌍을 이름 하나(`toggle_heading_N`)로 부른다 — `applyTurnInto`(`commands.ts`)가 받는다.
 *
 *   ① **제목 → 토글 제목** — 그 제목 뒤의 형제들을 **같은 단계나 더 높은 단계의 제목이 나오기 전까지** 자식으로 담는다(노션 공식
 *      도움말: 바꾸면 *"제목 아래 콘텐츠가 접기 가능해진다"*). 하위 페이지 · 데이터베이스의 자리를 만나면 거기서 멈춘다 — 옮기면 그
 *      페이지의 경로(`ancestor_path`)가 바뀐다. 컬럼 · 토글 안의 끝에서 멈추는 것은 저절로다(형제만 본다). 글이 없는 제목은 담지 않는다
 *      (빈 줄에서 `/토글 제목` 으로 만들 때). 여러 블록을 한꺼번에 바꿀 때도 담지 않는다 — 고른 블록이 서로를 담아 겹친다.
 *   ② **토글 제목 → 자식을 받지 않는 종류**(보통 제목 · 코드 …) — 자식을 바로 뒤 형제로 편다. 접혀 있었어도 같다(숨은 글이 사라지지 않는다).
 *   ③ **토글 ↔ 토글 제목 · 단계 바꾸기** — 자식 · 접힘 · 블록 id 그대로(타입과 속성만 바뀐다 — `commands.ts`).
 *
 * 모두 부르는 쪽의 트랜잭션 하나 안에서 한다 — 되돌리기 한 번에 처음으로.
 */

import type { Node as PmNode } from '@tiptap/pm/model'
import type { Transaction } from '@tiptap/pm/state'

import { HEADING_TYPES, isHeadingType, isRefType, isToggleableHeading, type BlockType, type HeadingType } from '../block/types.ts'
import { blockTypeOf, findContainerById } from './pm-blocks.ts'
import { blockSchema } from './schema.ts'

/** 바꾸기의 토글 제목 표적 — 타입 이름이 아니다(저장하지 않는다 · 메뉴 · 명령 사이의 이름). */
export const TOGGLE_HEADING_TARGETS = ['toggle_heading_1', 'toggle_heading_2', 'toggle_heading_3'] as const
export type ToggleHeadingTarget = (typeof TOGGLE_HEADING_TARGETS)[number]

/** 바꾸기의 표적 — 블록 타입이거나 토글 제목. */
export type TurnIntoTarget = BlockType | ToggleHeadingTarget

const TARGET_SET: ReadonlySet<string> = new Set(TOGGLE_HEADING_TARGETS)

export function isToggleHeadingTarget(value: unknown): value is ToggleHeadingTarget {
  return typeof value === 'string' && TARGET_SET.has(value)
}

/** 제목 단계 → 토글 제목 표적. */
export const toggleHeadingTarget = (type: HeadingType): ToggleHeadingTarget => `toggle_${type}` as ToggleHeadingTarget

/** 표적 → 블록 타입 · 토글인가. */
export function resolveTurnInto(target: TurnIntoTarget): { readonly type: BlockType; readonly toggleable: boolean } {
  if (isToggleHeadingTarget(target)) return { type: target.slice('toggle_'.length) as HeadingType, toggleable: true }
  return { type: target, toggleable: false }
}

/** 지금 블록이 서 있는 표적 — 토글 제목이면 `toggle_heading_N`, 아니면 타입 그대로(메뉴의 지금 값). */
export function turnIntoTargetOf(type: BlockType, properties: unknown): TurnIntoTarget {
  return isHeadingType(type) && isToggleableHeading(type, properties) ? toggleHeadingTarget(type) : type
}

/** 제목 단계의 수(1 이 가장 높다). */
export const headingLevel = (type: HeadingType): number => HEADING_TYPES.indexOf(type) + 1

/** 내용 노드가 토글 제목인가 — 노드 뷰 · 접기 모두(`toggle-all.ts`)가 묻는다. */
export function isToggleHeadingNode(node: PmNode): boolean {
  return isToggleableHeading(blockTypeOf(node), node.attrs.props)
}

/**
 * ① 그 제목 뒤에서 담을 형제들(문서 차례) — 같은 단계나 더 높은 단계의 제목(토글이든 아니든) · 참조(하위 페이지 · 데이터베이스)의 자리에서
 * 멈춘다. `level` 은 바꾼 뒤의 단계다(제목 2 → 토글 제목 1 이면 제목 1 에서 멈춘다).
 */
export function absorbableSiblings(group: PmNode, index: number, level: number): PmNode[] {
  const out: PmNode[] = []
  for (let i = index + 1; i < group.childCount; i += 1) {
    const sibling = group.child(i)
    const content = sibling.firstChild
    if (sibling.type.name !== 'blockContainer' || content === null) break
    const type = blockTypeOf(content)
    if (isHeadingType(type) && headingLevel(type) <= level) break
    if (isRefType(type)) break
    out.push(sibling)
  }
  return out
}

/**
 * ① 담기 — 그 블록 뒤의 형제들을 자식 끝으로 옮긴다(트랜잭션에). 담은 수. 자식이 이미 있으면(정규화 전의 보통 제목) 그 뒤에 잇는다.
 */
export function absorbFollowing(tr: Transaction, blockId: string, level: number): number {
  const info = findContainerById(tr.doc, blockId)
  if (info === null) return 0
  const $pos = tr.doc.resolve(info.pos)
  const group = $pos.parent
  if (group.type.name !== 'blockGroup') return 0
  const taken = absorbableSiblings(group, $pos.index(), level)
  if (taken.length === 0) return 0
  const from = info.pos + info.node.nodeSize
  const to = from + taken.reduce((n, node) => n + node.nodeSize, 0)
  tr.delete(from, to)
  const fresh = findContainerById(tr.doc, blockId)
  if (fresh === null) return 0
  if (fresh.groupPos !== null && fresh.groupNode !== null) tr.insert(fresh.groupPos + fresh.groupNode.nodeSize - 1, taken)
  else tr.insert(fresh.contentPos + fresh.contentNode.nodeSize, blockSchema.nodes.blockGroup!.create(null, taken))
  return taken.length
}

/** ② 펴기 — 그 블록의 자식들을 바로 뒤 형제로(트랜잭션에 · 같은 차례). 편 수. */
export function liftChildrenAfter(tr: Transaction, blockId: string): number {
  const info = findContainerById(tr.doc, blockId)
  if (info === null || info.groupPos === null || info.groupNode === null) return 0
  const children: PmNode[] = []
  info.groupNode.forEach((child) => children.push(child))
  tr.delete(info.groupPos, info.groupPos + info.groupNode.nodeSize)
  const fresh = findContainerById(tr.doc, blockId)
  if (fresh === null) return 0
  tr.insert(fresh.pos + fresh.node.nodeSize, children)
  return children.length
}
