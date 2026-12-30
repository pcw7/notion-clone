/**
 * 버튼 블록의 액션을 복사한다 — 복제 · 붙여넣기 (BB-1 · F-08-06)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 BB-1] (자동화 엔진 ⑰ 의 버튼 블록 · 0083)
 *
 * 액션은 `automation(kind = 'button_block', host_page_id = 그 블록)` 에 있어서 블록 id 가 바뀌면 따라오지 않는다. 두 길이 있다.
 *
 *   ⓐ 서버의 복제(`duplicate.ts`) — 옛 블록 → 새 블록 지도로 같은 트랜잭션에서 복사한다(`copyButtonAutomation` 을 직접 부른다).
 *   ⓑ 편집기의 복제 · 붙여넣기 — 클라이언트가 새 id 를 주고 그 버튼 노드에만 `copied_from`(옛 블록 id)을 남긴다. 서버는 그 블록의
 *      automation 이 없을 때 **버튼을 읽거나 · 고치거나 · 누르는 그 길에서** 표시를 보고 복사한다(`adoptCopiedButton`) — 그 길의 권한을 그대로
 *      쓰는 까닭: 투영은 권한을 보지 않고 마지막 편집자만 남기는데, 복사는 "원본과 대상을 모두 고칠 수 있는 **그 사람**"이 해야 한다.
 *
 * 두 길 모두 **원본 페이지의 `edit_content`** 를 요구한다 — 원본 버튼을 누르는 문턱과 같다. 볼 수만 있는 사람이 복제 · 붙여넣기로 사본을
 * 만들어 원본의 웹훅(봉인된 주소 · 비밀 머리글)을 제 페이지에서 부를 수 있게 되면 권한이 올라간다.
 *
 * 규칙: 같은 워크스페이스만 · 새 automation 의 만든 사람은 복사한 사람 · 이름 · 액션은 그대로 · **웹훅의 서명 키(`signSealed` ·
 * `signedAt` · WH-1)는 복사하지 않는다**(사본은 서명 없이 보내다 사본의 편집기에서 새로 만든다) · 받는 주소의 봉인 · 머리글은 복사한다.
 * 이미 있으면 덮지 않는다 — 블록마다 하나(`ux_automation_button_block`)라 두 번째에는 복사하지 않는다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import type { Tx } from '../db/tx.ts'
import { BUTTON_TYPE, copiedFromOf } from '../block/button.ts'
import { ownerPageOf } from '../block/body-write.ts'
import { remapBody, remapRunList, type PageIdMap } from '../block/duplicate-remap.ts'
import { sanitizeRichText } from '../contracts/rich-text.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { isLocked } from '../permissions/lock.ts'
import type { EditorBlock } from '../editor/document.ts'

export type ButtonCopyOutcome = 'copied' | 'exists' | 'no_source'

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 복사할 액션의 설정 — 서명 키는 뺀다 · 지도가 있으면 복제된 서브트리를 가리키는 글의 페이지 멘션을 사본으로 옮긴다. */
function copiedConfig(type: string, config: unknown, pages: PageIdMap | undefined): unknown {
  if (!isRecord(config)) return config
  if (type === 'send_webhook') {
    const rest = { ...config }
    delete rest.signSealed
    delete rest.signedAt
    return rest
  }
  if (pages === undefined) return config
  // 함께 복제된 페이지를 여는 버튼은 사본을 연다(BO-1) — 바깥의 페이지는 그대로
  if (type === 'open_page_or_url' && isRecord(config.target) && config.target.kind === 'page' && typeof config.target.pageId === 'string') {
    return { ...config, target: { kind: 'page', pageId: pages.get(config.target.pageId) ?? config.target.pageId } }
  }
  if (type === 'insert_blocks' && Array.isArray(config.blocks)) {
    return { ...config, blocks: remapBody({ blocks: config.blocks as EditorBlock[] }, pages, randomUUID).blocks }
  }
  if (type === 'send_notification' && Array.isArray(config.message)) {
    return { ...config, message: remapRunList(sanitizeRichText(config.message) ?? [], pages) }
  }
  return config
}

/**
 * 옛 버튼 블록의 automation 을 새 블록으로 복사한다 — 권한은 부르는 쪽이 보았다.
 *
 * @param pages 서버의 복제일 때 원본 페이지 → 사본 페이지 지도(액션 안의 글이 가리키는 페이지를 사본으로 · 없으면 그대로)
 */
export async function copyButtonAutomation(
  tx: Tx,
  args: { readonly workspaceId: string; readonly fromBlockId: string; readonly toBlockId: string; readonly createdBy: string; readonly pages?: PageIdMap },
): Promise<ButtonCopyOutcome> {
  const source = await tx.queryMaybe<{
    id: string
    name: string | null
    label: string | null
    style: unknown
    trigger_mode: string
    enabled: boolean
    disabled_reason: string | null
  }>(
    `SELECT id, name, label, style, trigger_mode, enabled, disabled_reason FROM automation
      WHERE host_page_id = $1 AND kind = 'button_block' AND workspace_id = $2`,
    [args.fromBlockId, args.workspaceId],
  )
  if (source === null) return 'no_source'
  // 시스템이 끈 것(만든 사람이 떠남 · 실패가 이어짐 …)은 사본에서 다시 켠다 — 만든 사람이 새로 정해졌다. 사람이 끈 것은 그대로다.
  const enabled = source.disabled_reason === null ? source.enabled : true
  const created = await tx.queryMaybe<{ id: string }>(
    `INSERT INTO automation (id, workspace_id, kind, host_page_id, name, label, style, trigger_mode, enabled, created_by)
     VALUES ($1, $2, 'button_block', $3, $4, $5, $6::jsonb, $7, $8, $9)
     ON CONFLICT (host_page_id) WHERE kind = 'button_block' DO NOTHING
     RETURNING id`,
    [randomUUID(), args.workspaceId, args.toBlockId, source.name, source.label, source.style === null ? null : JSON.stringify(source.style), source.trigger_mode, enabled, args.createdBy],
  )
  if (created === null) return 'exists'
  const actions = await tx.query<{ order_idx: string; type: string; config: unknown }>(
    `SELECT order_idx, type, config FROM automation_action WHERE automation_id = $1 ORDER BY order_idx`,
    [source.id],
  )
  for (const action of actions) {
    await tx.query(
      `INSERT INTO automation_action (id, automation_id, order_idx, type, config) VALUES (gen_random_uuid(), $1, $2, $3, $4::jsonb)`,
      [created.id, action.order_idx, action.type, JSON.stringify(copiedConfig(action.type, action.config, args.pages))],
    )
  }
  return 'copied'
}

/** 이 블록에 아직 automation 이 없고 "어디서 왔나"가 있는가 — 읽는 길이 쓰기 트랜잭션을 열지 정한다. */
export async function hasPendingCopy(tx: Tx, ctx: SessionContext, blockId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ props: Record<string, unknown> | null; has_automation: boolean }>(
    `SELECT b.properties AS props,
            EXISTS (SELECT 1 FROM automation a WHERE a.host_page_id = b.id AND a.kind = 'button_block') AS has_automation
       FROM block b WHERE b.id = $1 AND b.workspace_id = $2 AND b.type = 'button'`,
    [blockId, ctx.workspaceId],
  )
  return row !== null && !row.has_automation && copiedFromOf(row.props) !== null
}

/**
 * 표시를 보고 복사한다 — 이 블록에 automation 이 없고 `copied_from` 이 있을 때, 아래를 **모두** 만족하면.
 *   · 옛 블록이 **같은 워크스페이스**의 버튼 블록이다(다른 워크스페이스면 복사하지 않는다 — "설정 없음")
 *   · 복사하는 사람이 옛 블록이 든 페이지(살아 있는)를 **고칠 수 있다** — 원본 버튼을 누를 수 있는 사람(볼 수만 있으면 복사하지 않는다)
 *   · 복사하는 사람이 대상 페이지를 **고칠 수 있고** 잠기지 않았다
 * 못 하면 조용히 아무것도 하지 않는다. 복사한 뒤에는 그 블록에 automation 이 있어 다시 복사되지 않는다.
 */
export async function adoptCopiedButton(tx: Tx, ctx: SessionContext, pageId: string, blockId: string): Promise<boolean> {
  const row = await tx.queryMaybe<{ props: Record<string, unknown> | null; has_automation: boolean }>(
    `SELECT b.properties AS props,
            EXISTS (SELECT 1 FROM automation a WHERE a.host_page_id = b.id AND a.kind = 'button_block') AS has_automation
       FROM block b WHERE b.id = $1 AND b.workspace_id = $2 AND b.type = 'button'`,
    [blockId, ctx.workspaceId],
  )
  if (row === null || row.has_automation) return false
  const from = copiedFromOf(row.props)
  if (from === null || from === blockId) return false

  const original = await tx.queryMaybe<{ type: string }>(`SELECT type FROM block WHERE id = $1 AND workspace_id = $2`, [from, ctx.workspaceId])
  if (original === null || original.type !== BUTTON_TYPE) return false
  const originalPage = await ownerPageOf(tx, ctx, from)
  if (originalPage === null) return false
  const live = await tx.queryMaybe<{ lifecycle: string }>(`SELECT lifecycle FROM block WHERE id = $1 AND workspace_id = $2 AND type = 'page'`, [originalPage, ctx.workspaceId])
  if (live === null || live.lifecycle !== 'live') return false
  // 원본도 고칠 수 있어야 한다 — 누르기의 문턱(`edit_content`)과 같다. 볼 수만 있는 사람이 붙여넣기(또는 `copied_from` 을 손으로 쓴
  // 본문)로 원본의 웹훅(봉인된 주소 · 머리글)을 제 페이지에서 부를 수 있게 되면 안 된다
  if (!can(await effectiveCaps(tx, ctx, originalPage), 'edit_content')) return false

  if (!can(await effectiveCaps(tx, ctx, pageId), 'edit_content') || (await isLocked(tx, pageId))) return false
  return (await copyButtonAutomation(tx, { workspaceId: ctx.workspaceId, fromBlockId: from, toBlockId: blockId, createdBy: ctx.userId })) === 'copied'
}
