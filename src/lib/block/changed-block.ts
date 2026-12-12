/**
 * 이번 쓰기에서 바뀐 블록 중 문서 순서로 첫 블록 — 편집 활동(`block.updated`)이 가리킬 블록(UP-2 · 정본 [보강 UP-1] 끝)
 *
 * 쓰기 전 · 후의 본문(`EditorDoc`)을 견준다. 블록 하나의 "바뀜"은 그 블록 자신의 것(타입 · 제목 · 속성 · 서식)이다 — 자식의 바뀜은 자식의
 * 것이다. 새로 생긴 블록도 바뀐 것이다. **지운 블록 · 순서만 바뀐 것은 가리킬 블록이 없다** — 틀린 블록을 가리키느니 비운다(null).
 */

import type { ActivityInput } from '../notification/activity.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'

function fingerprint(block: EditorBlock): string {
  return JSON.stringify([block.type, block.title, block.properties ?? null, block.format ?? null])
}

function indexPrint(doc: EditorDoc): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const b of blocks) {
      out.set(b.id, fingerprint(b))
      walk(b.children ?? [])
    }
  }
  walk(doc.blocks)
  return out
}

export function firstChangedBlockId(before: EditorDoc, after: EditorDoc): string | null {
  const prints = indexPrint(before)
  let found: string | null = null
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const b of blocks) {
      if (found !== null) return
      if (prints.get(b.id) !== fingerprint(b)) {
        found = b.id
        return
      }
      walk(b.children ?? [])
    }
  }
  walk(after.blocks)
  return found
}

/** `block.updated` 의 입력 — 바뀐 블록을 알면 `block_id`(열 + payload — 댓글 알림과 같은 모양)를 싣는다. 모르면 싣지 않는다. */
export function blockUpdatedInput(pageId: string, blockId: string | null): ActivityInput {
  return blockId === null
    ? { pageId, type: 'block.updated' }
    : { pageId, type: 'block.updated', blockId, payload: { block_id: blockId } }
}
