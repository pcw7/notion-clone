/**
 * 사이드바 페이지 트리 끌어 놓기의 규칙 — SD-2 (F-02-08 · DOM 없음)
 *
 * 정본: 00-canonical-data-model.md [보강 SD-1](옮기기의 `position` — 같은 부모 아래의 형제 앞 · 뒤)
 *
 * 화면은 줄의 세로 자리와 포인터의 y 만 넘긴다. 이 파일이 ① 줄의 어느 쪽에 놓았는가(앞 · 뒤 · 안) ② 거기에 놓을 수 있는가 ③ 서버의
 * 옮기기 호출 본문(`MoveBody`)을 정한다. **권한은 서버가 판정한다** — 여기는 "의미가 없는 놓기"(자기 · 자손 위 · 제자리 · 데이터베이스
 * 안)만 걸러 화면이 헛된 표시를 하지 않게 한다. "공유됨" 섹션의 줄은 섹션 목록에 넣지 않으므로 끌 수도 놓을 수도 없다.
 */

export type DropZone = 'before' | 'after' | 'inside'

/** 줄의 위 · 아래 이만큼(비율)은 "앞" · "뒤" — 가운데는 "안". */
export const EDGE_RATIO = 0.25

/** 판정에 필요한 트리의 모양 — 사이드바의 노드에서 필요한 것만. */
export type DropNode = { readonly id: string; readonly kind: 'page' | 'database'; readonly children: readonly DropNode[] }

/** 옮길 곳 — 서버 옮기기 본문의 앞부분과 같은 모양. */
export type MoveDest = { targetParentId: string | null } | { targetTeamspaceId: string } | { targetPrivate: true }

/** 서버 옮기기 호출의 본문 — `move-page-control.tsx` 의 `MoveBody` 와 같다. */
export type MoveBody = MoveDest & { position?: { before: string } | { after: string } }

/** 한 섹션의 최상위 — 그 섹션에 최상위로 놓일 때의 목적지와 지금의 최상위 차례. */
export type DropSection = { readonly dest: MoveDest; readonly nodes: readonly DropNode[] }

/**
 * 줄 안의 어느 자리인가 — `offsetY` 는 줄 위쪽에서 잰 포인터 y, `height` 는 줄 높이. 위 25% 는 앞 · 아래 25% 는 뒤 · 가운데는 안.
 * 데이터베이스 줄에는 "안" 이 없다(그 아래는 표의 행이다) — 위 · 아래 절반씩.
 */
export function dropZone(offsetY: number, height: number, kind: 'page' | 'database'): DropZone {
  if (height <= 0) return 'inside'
  const ratio = offsetY / height
  if (kind === 'database') return ratio < 0.5 ? 'before' : 'after'
  if (ratio < EDGE_RATIO) return 'before'
  if (ratio > 1 - EDGE_RATIO) return 'after'
  return 'inside'
}

type Found = { node: DropNode; parent: DropNode | null; siblings: readonly DropNode[]; section: DropSection }

function find(sections: readonly DropSection[], id: string): Found | null {
  const walk = (nodes: readonly DropNode[], parent: DropNode | null, section: DropSection): Found | null => {
    for (const node of nodes) {
      if (node.id === id) return { node, parent, siblings: nodes, section }
      const inner = walk(node.children, node, section)
      if (inner !== null) return inner
    }
    return null
  }
  for (const section of sections) {
    const hit = walk(section.nodes, null, section)
    if (hit !== null) return hit
  }
  return null
}

function contains(node: DropNode, id: string): boolean {
  return node.children.some((child) => child.id === id || contains(child, id))
}

/**
 * 끄는 줄을 대상 줄의 `zone` 에 놓을 때 보낼 본문. 놓을 수 없거나 결과가 지금과 같으면 null(호출하지 않는다 · 표시도 없다).
 *
 * - 자기 자신 · 자기 자손 위는 null(자기 안으로 들어가는 순환) · 섹션에 없는 줄(공유됨)은 끌 수도 놓을 수도 없다.
 * - 앞 · 뒤 — 대상 줄의 부모(섹션 최상위면 섹션의 목적지) 아래에 `position: { before | after: 대상 id }`. 바로 앞 형제의 "뒤" ·
 *   바로 뒤 형제의 "앞" 은 제자리라 null.
 * - 안 — `{ targetParentId: 대상 id }`(서버가 맨 끝 자식으로 둔다). 데이터베이스 줄 · 이미 맨 끝 자식이면 null.
 */
export function moveBodyForDrop(sections: readonly DropSection[], draggedId: string, targetId: string, zone: DropZone): MoveBody | null {
  if (draggedId === targetId) return null
  const dragged = find(sections, draggedId)
  const target = find(sections, targetId)
  if (dragged === null || target === null) return null
  if (contains(dragged.node, targetId)) return null

  if (zone === 'inside') {
    if (target.node.kind === 'database') return null
    if (target.node.children.at(-1)?.id === draggedId) return null
    return { targetParentId: target.node.id }
  }

  // 데이터베이스 아래에는 페이지를 끼워 넣지 않는다 — 그 자리는 표의 행이다
  if (target.parent?.kind === 'database') return null
  const at = target.siblings.findIndex((sibling) => sibling.id === targetId)
  if (zone === 'before' && target.siblings[at - 1]?.id === draggedId) return null
  if (zone === 'after' && target.siblings[at + 1]?.id === draggedId) return null
  const dest: MoveDest = target.parent === null ? target.section.dest : { targetParentId: target.parent.id }
  return { ...dest, position: zone === 'before' ? { before: targetId } : { after: targetId } }
}

/**
 * 같은 부모 안에서 순서만 바뀌는 옮기기인가 — 끄는 줄의 지금 부모(부모 노드면 그 id · 섹션 최상위면 섹션의 목적지)와 본문의 목적지가
 * 같으면 true. 아니면 볼 수 있는 사람이 바뀔 수 있어 미리보기 · 확인(7c-13)을 거친다.
 */
export function isReorder(sections: readonly DropSection[], draggedId: string, body: MoveBody): boolean {
  const dragged = find(sections, draggedId)
  if (dragged === null) return false
  const current: MoveDest = dragged.parent === null ? dragged.section.dest : { targetParentId: dragged.parent.id }
  if ('targetParentId' in current) return 'targetParentId' in body && body.targetParentId === current.targetParentId
  if ('targetTeamspaceId' in current) return 'targetTeamspaceId' in body && body.targetTeamspaceId === current.targetTeamspaceId
  return 'targetPrivate' in body
}

/**
 * 가장자리 자동 스크롤(SD-3) — 끄는 포인터가 스크롤 상자의 위 · 아래 `zone` px 안에 있으면 그 프레임에 굴릴 px.
 * 위는 음수 · 아래는 양수 · 가장자리에 가까울수록 빠르다(안쪽 끝 0 → 가장자리 `max`) · 상자 밖으로 나간 포인터는 끝값으로 묶는다 ·
 * 영역 밖(가운데)은 0. 상자가 `2 * zone` 보다 낮으면 두 영역이 겹치지 않게 `zone` 을 반으로 줄인다.
 */
export function edgeScrollDelta(pointerY: number, top: number, bottom: number, options: { readonly zone: number; readonly max: number }): number {
  const height = bottom - top
  if (!(height > 0)) return 0
  const zone = Math.min(options.zone, height / 2)
  if (!(zone > 0)) return 0
  const fromTop = top + zone - pointerY
  if (fromTop > 0) return -options.max * Math.min(1, fromTop / zone)
  const fromBottom = pointerY - (bottom - zone)
  if (fromBottom > 0) return options.max * Math.min(1, fromBottom / zone)
  return 0
}

/** 사이드바의 섹션들 → 판정용 섹션. "공유됨" 은 넣지 않는다. */
export function buildDropSections(parts: {
  readonly tree: readonly DropNode[]
  readonly privatePages: readonly DropNode[]
  readonly teamspaces: readonly { readonly id: string; readonly pages: readonly DropNode[] }[]
}): DropSection[] {
  return [
    { dest: { targetParentId: null }, nodes: parts.tree },
    { dest: { targetPrivate: true }, nodes: parts.privatePages },
    ...parts.teamspaces.map((teamspace) => ({ dest: { targetTeamspaceId: teamspace.id }, nodes: teamspace.pages })),
  ]
}
