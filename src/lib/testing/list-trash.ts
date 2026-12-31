// 휴지통 전부 읽기 — 검사가 본다(HC-12). 제품의 길(`listTrashPage`)을 끝까지 넘긴다.
import { listTrashPage, type TrashEntry } from '../block/trash.ts'
import { decodeTrashCursor, NO_TRASH_FILTERS, type TrashCursor } from '../block/trash-query.ts'
import type { SessionContext } from '../auth/session-context.ts'

export async function listTrash(ctx: SessionContext): Promise<TrashEntry[]> {
  const all: TrashEntry[] = []
  let cursor: TrashCursor | null = null
  for (;;) {
    const page = await listTrashPage(ctx, NO_TRASH_FILTERS, cursor)
    all.push(...page.entries)
    if (page.nextCursor === null) return all
    cursor = decodeTrashCursor(page.nextCursor)
    if (cursor === null) throw new Error(`휴지통 커서를 읽지 못했다: ${page.nextCursor}`)
  }
}
