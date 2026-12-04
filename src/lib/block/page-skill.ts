/**
 * 페이지의 스킬 표시 — 만들기 · 풀기 · 설명 고치기 (68번 트랙 SK-1 · F-10-19)
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강 SK-1]
 *
 * 스킬은 **반복 작업의 지시문을 적은 보통 페이지에 세운 표시**다(`block.is_skill` · `skill_description` — 0179). 별도 엔티티가 아니라서 권한 · 버전 ·
 * 협업 · 검색 · 휴지통은 페이지 시스템이 그대로 맡는다. 이 파일은 그 표시를 쓰는 **서버 명령 하나**다 — MCP 의 `create-pages` · `update-page` 가
 * 부르고, 앱 화면(SK-2)도 같은 명령을 부른다. `/v1` 의 페이지 객체에는 싣지 않는다(노션 API 의 페이지 객체에 없는 필드 — 정본 [보강 SK-1] ⑥).
 *
 * 누가 할 수 있는가 — 그 페이지의 `edit_content` 가 있는 **멤버**다(`can(caps, 'edit_content')`). **게스트는 못 한다**: 스킬은 "저장된 프롬프트"라
 * 편집 권한이 곧 지시문 주입 권한이고, 게스트는 그 지시문을 따를 에이전트를 가진 워크스페이스의 바깥 사람이다(10 F-10-19 엣지 케이스).
 * 잠긴 페이지는 거부한다(`locked` — 표시를 바꾸는 것도 지시문의 성격을 바꾸는 편집이다). 휴지통의 페이지는 없는 것이다(`not_found`).
 *
 * 설명은 **한 줄**이다 — 공백 덩어리는 한 칸으로 접고 앞뒤를 자른다(CHECK 이 같은 모양만 받는다). 1~300자(코드포인트). 비면 설명 없음(NULL).
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withReadTransaction, withTransaction, type Tx } from '../db/tx.ts'
import { recordActivity } from '../notification/activity.ts'
import { can } from '../permissions/levels.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { isLocked } from '../permissions/lock.ts'
import { maySetSkillsIn } from '../workspace/security-policy.ts'
import { PageError } from './page.ts'

export const SKILL_DESCRIPTION_MAX = 300

export type SkillPatch = {
  /** 스킬로 만드는가(true) · 푸는가(false). 없으면 지금 그대로. */
  readonly isSkill?: boolean
  /** 설명 — 글이면 고치고, `null` 이면 지우고, 없으면 그대로. 풀 때는 주지 않는다(설명도 함께 없어진다). */
  readonly description?: string | null
}

export type SkillState = { readonly isSkill: boolean; readonly description: string | null }

/** 설명 글을 저장할 모양으로 — 공백을 접고 자른다 · 비면 null · 300자(코드포인트)를 넘으면 undefined(틀림). 순수. */
export function normalizeSkillDescription(raw: string): string | null | undefined {
  const text = raw.replace(/\s+/g, ' ').trim()
  if (text === '') return null
  return [...text].length > SKILL_DESCRIPTION_MAX ? undefined : text
}

export async function setPageSkill(ctx: SessionContext, pageId: string, patch: SkillPatch): Promise<SkillState & { readonly changed: boolean }> {
  return withTransaction((tx) => setPageSkillIn(tx, ctx, pageId, patch))
}

/** 같은 일을 주어진 트랜잭션 안에서(공개 API · MCP 의 쓰기 길 — `setPageIconIn` 과 같은 까닭). 같으면 쓰지 않는다(`changed: false` · 활동 없음). */
export async function setPageSkillIn(tx: Tx, ctx: SessionContext, pageId: string, patch: SkillPatch): Promise<SkillState & { readonly changed: boolean }> {
  let description: string | null | undefined
  if (patch.description !== undefined) {
    if (patch.description === null) description = null
    else {
      description = normalizeSkillDescription(patch.description)
      if (description === undefined) throw new PageError('invalid_skill', `스킬 설명은 ${SKILL_DESCRIPTION_MAX}자 이하여야 합니다.`)
    }
  }
  if (patch.isSkill === false && description !== undefined && description !== null) {
    throw new PageError('invalid_skill', '스킬을 풀면서 설명을 줄 수 없습니다.')
  }

  // 대상 행을 먼저 잠그고 권한 · 잠금을 묻는다 — 잠그는 명령(`setPageLock`)과 같은 행에 줄을 선다.
  const target = await tx.queryMaybe<{ is_skill: boolean; skill_description: string | null }>(
    `SELECT is_skill, skill_description FROM block
      WHERE id = $1 AND workspace_id = $2 AND type = 'page' AND lifecycle = 'live'
      FOR UPDATE`,
    [pageId, ctx.workspaceId],
  )
  if (target === null) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
  const caps = await effectiveCaps(tx, ctx, pageId)
  if (!can(caps, 'view')) throw new PageError('not_found', '페이지를 찾을 수 없습니다.')
  if (!can(caps, 'edit_content')) throw new PageError('forbidden', '이 페이지를 고칠 권한이 없습니다.')
  if (ctx.role === 'guest') throw new PageError('forbidden', '게스트는 스킬을 만들거나 고칠 수 없습니다.')
  if (await isLocked(tx, pageId)) throw new PageError('locked', '잠긴 페이지입니다. 잠금을 풀어야 스킬 표시를 바꿀 수 있습니다.')

  const nextIsSkill = patch.isSkill ?? target.is_skill
  if (!nextIsSkill && description !== undefined && description !== null) {
    throw new PageError('invalid_skill', '스킬이 아닌 페이지에는 설명을 둘 수 없습니다. 먼저 스킬로 만드세요.')
  }
  const nextDescription = !nextIsSkill ? null : description !== undefined ? description : target.skill_description

  const state: SkillState = { isSkill: nextIsSkill, description: nextDescription }
  if (nextIsSkill === target.is_skill && nextDescription === target.skill_description) return { ...state, changed: false }

  // "스킬을 만들 수 있는 사람"(SK-2 · 0180) — 켜기 · 설명 고치기는 설정을 본다. **끄기는 늘 된다**(안전한 쪽 · 설정을 바꿔도 이미 있는 스킬은 그대로라
  // 멤버가 못 만든 스킬을 끌 수 있어야 한다). 앱 화면 · MCP(create-pages · update-page 의 is_skill)가 이 한 명령을 타므로 둘이 같다.
  if (nextIsSkill && !(await maySetSkillsIn(tx, ctx))) {
    throw new PageError('forbidden', '이 워크스페이스에서는 소유자 · 멤버 관리자만 스킬을 만들거나 설명을 고칠 수 있습니다.')
  }

  await tx.query(
    `UPDATE block
        SET is_skill = $3,
            skill_description = $4,
            last_edited_by = $5,
            last_edited_at = now(),
            version = version + 1
      WHERE id = $1 AND workspace_id = $2`,
    [pageId, ctx.workspaceId, nextIsSkill, nextDescription, ctx.userId],
  )
  const change = nextIsSkill === target.is_skill ? 'described' : nextIsSkill ? 'enabled' : 'disabled'
  await recordActivity(tx, ctx, { pageId, type: 'page.skill_changed', payload: { change } })
  return { ...state, changed: true }
}

/** 페이지 화면이 그리는 스킬의 모양 — 표시 · 설명 · 이 사람이 무엇을 할 수 있는가(SK-2). 판정은 `setPageSkillIn` 이 다시 한다. */
export type SkillView = {
  readonly isSkill: boolean
  readonly description: string | null
  /** 스킬 표시를 켜거나 설명을 고칠 수 있는가 — 편집 권한 · 게스트 아님 · 잠기지 않음 · 워크스페이스 설정(`skill_creators`). */
  readonly canSet: boolean
  /** 스킬 표시를 끌 수 있는가 — 설정과 무관하다(끄기는 안전한 쪽). */
  readonly canUnset: boolean
  /** 켜기가 막힌 까닭이 설정(관리자만)인가 — 화면이 사유를 보인다. */
  readonly adminsOnly: boolean
}

/** 이 페이지의 스킬 표시와 이 사람이 할 수 있는 일. 볼 수 없거나 살아 있는 페이지가 아니면 null. */
export async function readSkillView(ctx: SessionContext, pageId: string): Promise<SkillView | null> {
  return withReadTransaction(async (tx) => {
    const target = await tx.queryMaybe<{ is_skill: boolean; skill_description: string | null }>(
      `SELECT is_skill, skill_description FROM live_block WHERE id = $1 AND workspace_id = $2 AND type = 'page'`,
      [pageId, ctx.workspaceId],
    )
    if (target === null) return null
    const caps = await effectiveCaps(tx, ctx, pageId)
    if (!can(caps, 'view')) return null
    const canEdit = can(caps, 'edit_content') && ctx.role !== 'guest' && !(await isLocked(tx, pageId))
    const allowed = canEdit && (await maySetSkillsIn(tx, ctx))
    return {
      isSkill: target.is_skill,
      description: target.skill_description,
      canSet: allowed,
      canUnset: canEdit,
      adminsOnly: canEdit && !allowed,
    }
  })
}
