/**
 * 설정 — 읽기 · 쓰기 (설정 정보구조 8g-1조각 · F-17-12)
 *
 * 정본: 00-canonical-data-model.md §3.1 [보강] 설정 정보구조 ② · ④ · ⑤
 *
 * 무엇이 있고 누가 보고 고치는가는 레지스트리(`registry.ts`)가 선언한다. 여기에는 **키마다 값이 사는 자리 하나**(`STORES`)와, 그 선언으로
 * 판정하는 곳 하나가 있다 — 화면과 라우트는 이 결과를 그대로 쓴다(판정을 다시 짓지 않는다).
 *
 *   · 값은 그 설정이 이미 사는 칸에 그대로다(정본 ②) — `"user".name` · `workspace.name` · `security_policy` 의 칸. 전용 칸이 없는
 *     설정은 `setting_value` 의 한 줄이다(8h — 테마 · `storedAccountSetting`)
 *   · 보이지 않는 설정은 읽기 목록에 없고 쓰기는 `forbidden` 이다. 모르는 키는 `not_found`(④)
 *   · 값은 레지스트리의 규칙으로 고친 뒤 쓴다(`normalizeSettingValue`) — 맞지 않으면 `invalid_value`
 *   · 요금제 게이트(⑦ · 4b-3) — 정의의 `requires` 가 거짓인 워크스페이스에서는 보이되 읽기 전용(`planRequired`)이고 쓰기는
 *     `plan_required`. 쓰기는 그 트랜잭션에서 다시 묻는다(화면의 판정은 표시일 뿐이다)
 *   · 마지막 쓰기가 이긴다 — 설정은 CRDT 대상이 아니다(⑥)
 */

import { isLoginSession, type SessionContext } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { entitlement } from '../billing/entitlement.ts'
import { pageIconJson } from '../block/page-icon.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { isUsableIcon, moveIconFileReference } from '../file/icon-reference.ts'
import { parseWorkspaceIconValue, readWorkspaceIcon, workspaceIconValue } from '../workspace/icon.ts'
import {
  readSecurityPolicyIn,
  readSkillCreatorsIn,
  writeSkillCreatorsIn,
  writeExportPolicyIn,
  writeMemberInviteGuestsPolicyIn,
  writeMemberRequestAddMembersPolicyIn,
  writeMemberRequestAddGuestsPolicyIn,
  writeGuestRequestMembershipPolicyIn,
  writeNonmemberRequestPolicyIn,
  writeDuplicatePolicyIn,
  writePublishPolicyIn,
} from '../workspace/security-policy.ts'
import {
  DEFAULT_THEME,
  SETTINGS,
  canEditSetting,
  isTheme,
  canSeeSetting,
  normalizeSettingValue,
  requiredEntitlement,
  settingDefinition,
  type SettingControl,
  type SettingDefinition,
  type SettingKey,
  type SettingSectionId,
  type SettingValue,
  type SettingValueOf,
} from './registry.ts'
import { TIME_ZONE_AUTO, isTimeZoneSetting } from './time-zone.ts'
import { DEFAULT_WEEK_START_SETTING, isWeekStartSetting, type WeekStartSetting } from './week-start.ts'

/** 사람 전용 표지(레지스트리의 `humanOnly`)가 붙은 설정인가. */
const isHumanOnly = (definition: SettingDefinition): boolean => definition.humanOnly === true

type Store<V extends SettingValue> = {
  readonly read: (tx: Tx, ctx: SessionContext) => Promise<V>
  readonly write: (tx: Tx, ctx: SessionContext, value: V) => Promise<void>
  /** 그 줄 아래의 안내 한 줄 — 값과 함께 읽는다(없으면 null). 운영자의 게시 차단(6b-3b)처럼 설정 밖의 것이 그 설정을 덮을 때. */
  readonly notice?: (tx: Tx, ctx: SessionContext) => Promise<string | null>
  /** 레지스트리의 규칙만으로 못 가리는 값(DB 를 봐야 하는 것 — 아이콘의 그림 파일). 거짓이면 `invalid_value`. */
  readonly accepts?: (tx: Tx, ctx: SessionContext, value: V) => Promise<boolean>
}

/** 운영자가 웹 게시를 막았을 때 "웹 게시" 줄의 안내(6b-3b · 정본 [보강] 모더레이션 조치 ⑦) — 토글은 소유자의 값 그대로다. */
export const PUBLISHING_BLOCKED_SETTING_NOTICE =
  '운영 정책에 따라 이 워크스페이스의 웹 게시가 막혔습니다 — 이 설정으로 풀 수 없습니다. 게시한 페이지와 웹에 공개한 폼은 내려졌습니다.'

/**
 * 전용 칸이 없는 계정 설정 — `setting_value` 의 한 줄(정본 [보강] 설정 값 표 · 테마 ① · ②). 행이 없으면 `fallback` 이다. 읽은 값이 지금의
 * 모양에 맞지 않으면(선택지가 줄었을 때) 역시 `fallback` — 행은 그대로 둔다(되돌아오면 다시 맞는다).
 */
function storedAccountSetting<V extends SettingValue>(
  key: SettingKey,
  fallback: V,
  accept: (raw: unknown) => raw is V,
): Store<V> {
  return {
    read: async (tx, ctx) => {
      const row = await tx.queryMaybe<{ value: unknown }>(
        `SELECT value FROM setting_value WHERE scope = 'account' AND user_id = $1 AND key = $2`,
        [ctx.userId, key],
      )
      return row !== null && accept(row.value) ? row.value : fallback
    },
    write: async (tx, ctx, value) => {
      await tx.query(
        `INSERT INTO setting_value (scope, user_id, key, value, updated_by)
         VALUES ('account', $1, $2, $3::jsonb, $1)
         ON CONFLICT (user_id, key) WHERE scope = 'account'
         DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [ctx.userId, key, JSON.stringify(value)],
      )
    },
  }
}

/**
 * 전용 칸이 없는 워크스페이스 설정 — `setting_value` 의 한 줄(scope `workspace`). 행이 없으면 `fallback`(계정 설정과 같은 모양 · 7c-1).
 */
function storedWorkspaceSetting<V extends SettingValue>(
  key: SettingKey,
  fallback: V,
  accept: (raw: unknown) => raw is V,
): Store<V> {
  return {
    read: async (tx, ctx) => {
      const row = await tx.queryMaybe<{ value: unknown }>(
        `SELECT value FROM setting_value WHERE scope = 'workspace' AND workspace_id = $1 AND key = $2`,
        [ctx.workspaceId, key],
      )
      return row !== null && accept(row.value) ? row.value : fallback
    },
    write: async (tx, ctx, value) => {
      await tx.query(
        `INSERT INTO setting_value (scope, workspace_id, key, value, updated_by)
         VALUES ('workspace', $1, $2, $3::jsonb, $4)
         ON CONFLICT (workspace_id, key) WHERE scope = 'workspace'
         DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [ctx.workspaceId, key, JSON.stringify(value), ctx.userId],
      )
    },
  }
}

/**
 * 알림 설정 한 칸 — `user_notification_pref` 의 불리언 칸(NE-2). 행이 없으면 DDL 기본값을 돌려주려고 `COALESCE` 대신 같은 기본값을 여기 둔다
 * (`email` 켬 · `always_send_email` 끔 — 0182 의 DEFAULT 와 같아야 한다). 쓰기는 그 칸만 upsert — 행이 없으면 만들고 다른 칸은 DDL 기본값.
 */
function notificationPrefStore(column: 'email' | 'always_send_email'): Store<boolean> {
  const fallback = column === 'email'
  return {
    read: async (tx, ctx) => {
      const row = await tx.queryMaybe<{ v: boolean }>(`SELECT ${column} AS v FROM user_notification_pref WHERE user_id = $1`, [ctx.userId])
      return row === null ? fallback : row.v
    },
    write: async (tx, ctx, value) => {
      await tx.query(
        `INSERT INTO user_notification_pref (user_id, ${column}) VALUES ($1, $2)
         ON CONFLICT (user_id) DO UPDATE SET ${column} = EXCLUDED.${column}`,
        [ctx.userId, value],
      )
    },
  }
}

const isBoolean = (raw: unknown): raw is boolean => typeof raw === 'boolean'

/** 키마다 값이 사는 자리. 키를 더하면 타입이 여기를 요구한다. */
const STORES: { readonly [K in SettingKey]: Store<SettingValueOf<K>> } = {
  'account.name': {
    read: async (tx, ctx) => (await tx.queryOne<{ name: string }>(`SELECT name FROM "user" WHERE id = $1`, [ctx.userId])).name,
    write: async (tx, ctx, value) => {
      await tx.query(`UPDATE "user" SET name = $2 WHERE id = $1`, [ctx.userId, value])
    },
  },
  'account.theme': storedAccountSetting('account.theme', DEFAULT_THEME, isTheme),
  // 언어와 지역(LR-1) — 기본은 `auto`(기기의 쿠키 · 각 화면의 기본 주 시작). 읽은 값이 맞지 않으면 `auto`
  'account.time_zone': storedAccountSetting('account.time_zone', TIME_ZONE_AUTO, isTimeZoneSetting),
  'account.week_start': storedAccountSetting('account.week_start', DEFAULT_WEEK_START_SETTING, isWeekStartSetting),
  // 프라이버시(AC-5) — 조회 기록은 0002 의 `analytics_opt_out`(17 F-17-03 의 계정 층)을 뒤집어 · 발견 가능성은 전용 칸(0160). 둘 다 사람 전용
  // 칸이다(`tg_human_only_actor` — 토큰 행위자는 DB 가 거부한다)
  'account.show_view_history': {
    read: async (tx, ctx) =>
      !(await tx.queryOne<{ opt_out: boolean }>(`SELECT analytics_opt_out AS opt_out FROM "user" WHERE id = $1`, [ctx.userId])).opt_out,
    write: async (tx, ctx, value) => {
      await tx.query(`UPDATE "user" SET analytics_opt_out = $2 WHERE id = $1`, [ctx.userId, !value])
    },
  },
  'account.discoverable_by_email': {
    read: async (tx, ctx) =>
      (await tx.queryOne<{ discoverable: boolean }>(`SELECT discoverable_by_email AS discoverable FROM "user" WHERE id = $1`, [ctx.userId])).discoverable,
    write: async (tx, ctx, value) => {
      await tx.query(`UPDATE "user" SET discoverable_by_email = $2 WHERE id = $1`, [ctx.userId, value])
    },
  },
  // 알림 메일(NE-2) — 값은 `user_notification_pref`(0182). 행이 없으면 DDL 기본값(email 켬 · always 끔)이고, 쓰기는 upsert 라 다른 칸은 그대로다.
  // `setting_value` 에 두지 않는다 — 예약 트리거(`schedule_notification_email`)가 이 표를 읽는다
  'account.notify_email': notificationPrefStore('email'),
  'account.notify_always_email': notificationPrefStore('always_send_email'),
  'workspace.name': {
    read: async (tx, ctx) =>
      (await tx.queryOne<{ name: string }>(`SELECT name FROM workspace WHERE id = $1`, [ctx.workspaceId])).name,
    write: async (tx, ctx, value) => {
      await tx.query(`UPDATE workspace SET name = $2 WHERE id = $1`, [ctx.workspaceId, value])
    },
  },
  // 워크스페이스 아이콘(WI-1) — 올린 그림은 그 파일의 참조다(페이지 아이콘과 같은 장부 · 같은 트랜잭션). 옛 값을 줄을 잠그고 읽어야 두 사람이
  // 겹쳐 바꿀 때 참조 수가 어긋나지 않는다
  'workspace.icon': {
    read: async (tx, ctx) =>
      workspaceIconValue(
        readWorkspaceIcon((await tx.queryOne<{ icon: unknown }>(`SELECT icon FROM workspace WHERE id = $1`, [ctx.workspaceId])).icon),
      ),
    accepts: async (tx, ctx, value) => {
      const icon = parseWorkspaceIconValue(value)
      return icon === null || (icon !== undefined && (await isUsableIcon(tx, ctx, icon)))
    },
    write: async (tx, ctx, value) => {
      const row = await tx.queryOne<{ icon: unknown }>(`SELECT icon FROM workspace WHERE id = $1 FOR NO KEY UPDATE`, [ctx.workspaceId])
      const after = parseWorkspaceIconValue(value) ?? null
      await tx.query(`UPDATE workspace SET icon = $2::jsonb WHERE id = $1`, [
        ctx.workspaceId,
        after === null ? null : JSON.stringify(pageIconJson(after)),
      ])
      await moveIconFileReference(tx, ctx, readWorkspaceIcon(row.icon), after)
    },
  },
  // 조회 분석(VA-1) — 0001 의 칸 그대로. 끄면 수집이 서고 페이지 분석의 조회가 비워진다(행은 남는다 · 정본 [보강 VA-0] ④). 사람 전용 칸이다
  // (0161 이 0159 의 workspace 트리거에 더했다 — 토큰 행위자는 DB 가 거부한다)
  'workspace.analytics_enabled': {
    read: async (tx, ctx) =>
      (await tx.queryOne<{ enabled: boolean }>(`SELECT analytics_enabled AS enabled FROM workspace WHERE id = $1`, [ctx.workspaceId])).enabled,
    write: async (tx, ctx, value) => {
      await tx.query(`UPDATE workspace SET analytics_enabled = $2 WHERE id = $1`, [ctx.workspaceId, value])
    },
  },
  'workspace.allow_nonmember_page_access_request': {
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowNonmemberPageAccessRequest,
    write: (tx, ctx, value) => writeNonmemberRequestPolicyIn(tx, ctx.workspaceId, value),
  },
  // 웹 게시(6a-1) — 끄면 게시한 주소도 곧바로 닫힌다(공개 경로가 런타임에 묻는다 · 정본 [정정] 웹 게시 ③⑨)
  'workspace.allow_publish_sites_and_forms': {
    // 소유자의 설정 값 그대로 — 운영자의 잠금(6b-3a)은 설정을 바꾸지 않는다(효과 정책은 `allowPublish`)
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowPublishSetting,
    write: (tx, ctx, value) => writePublishPolicyIn(tx, ctx.workspaceId, value),
    notice: async (tx, ctx) => ((await readSecurityPolicyIn(tx, ctx.workspaceId)).publishingBlocked ? PUBLISHING_BLOCKED_SETTING_NOTICE : null),
  },
  // 다른 워크스페이스로 복제(DU-2) — 끄면 공개 화면의 `복제` 가 사라진다(공개 경로가 런타임에 묻는다)
  'workspace.allow_duplicate_to_other_workspace': {
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowDuplicateToOtherWorkspace,
    write: (tx, ctx, value) => writeDuplicatePolicyIn(tx, ctx.workspaceId, value),
  },
  // 보안 정책(6e-1 · 정본 [보강] 보안 정책) — 멤버의 내보내기 · 게스트 초대
  'workspace.allow_export': {
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowExport,
    write: (tx, ctx, value) => writeExportPolicyIn(tx, ctx.workspaceId, value),
  },
  // 커스텀 이모지(7c-1) — 기본은 멤버도 올린다
  'workspace.emoji_owners_only': storedWorkspaceSetting('workspace.emoji_owners_only', false, isBoolean),
  // 웹훅 스위치(10n-70) — 기본은 켜짐. 끄면 걸기 · 쌓기 · 보내기가 모두 선다(`notification/webhook-switch.ts`)
  'workspace.allow_webhooks': storedWorkspaceSetting('workspace.allow_webhooks', true, isBoolean),
  // 스킬을 만들 수 있는 사람(SK-2 · 0180) — 바꿔도 이미 있는 스킬은 그대로다
  'workspace.skill_creators': {
    read: (tx, ctx) => readSkillCreatorsIn(tx, ctx.workspaceId),
    write: (tx, ctx, value) => writeSkillCreatorsIn(tx, ctx.workspaceId, value),
  },
  'workspace.allow_member_invite_guests': {
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowMemberInviteGuests,
    write: (tx, ctx, value) => writeMemberInviteGuestsPolicyIn(tx, ctx.workspaceId, value),
  },
  // 멤버 추가 요청(RQ-3) — 끄면 새 요청을 받지 않는다 · 이미 있는 요청은 관리자가 계속 처리한다
  'workspace.allow_member_request_add_members': {
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowMemberRequestAddMembers,
    write: (tx, ctx, value) => writeMemberRequestAddMembersPolicyIn(tx, ctx.workspaceId, value),
  },
  // 게스트 추가 요청(RQ-4) — 끄면 새 요청을 받지 않는다 · 이미 있는 요청은 관리자가 계속 처리한다
  'workspace.allow_member_request_add_guests': {
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowMemberRequestAddGuests,
    write: (tx, ctx, value) => writeMemberRequestAddGuestsPolicyIn(tx, ctx.workspaceId, value),
  },
  // 게스트의 멤버 요청(RQ-5) — 끄면 새 요청을 받지 않는다 · 이미 있는 요청은 관리자가 계속 처리한다
  'workspace.allow_guest_request_membership': {
    read: async (tx, ctx) => (await readSecurityPolicyIn(tx, ctx.workspaceId)).allowGuestRequestMembership,
    write: (tx, ctx, value) => writeGuestRequestMembershipPolicyIn(tx, ctx.workspaceId, value),
  },
  // 휴지통 보관 기간(4b-3) — 버리는 명령이 이 칸을 읽어 `purge_after` 를 적는다. 바꿔도 이미 버린 것은 그대로다(정본 [보강] ③)
  'workspace.trash_days': {
    read: async (tx, ctx) =>
      (await tx.queryOne<{ days: number }>(`SELECT trash_days AS days FROM workspace WHERE id = $1`, [ctx.workspaceId])).days,
    write: async (tx, ctx, value) => {
      await tx.query(`UPDATE workspace SET trash_days = $2 WHERE id = $1`, [ctx.workspaceId, value])
    },
  },
}

/** 키로 고른 자리 — 값의 모양은 레지스트리가 이미 맞췄다(`normalizeSettingValue`). */
const storeOf = (key: SettingKey): Store<SettingValue> => STORES[key] as Store<SettingValue>

/** 보는 사람의 지역 설정 — 시간대 · 주 시작(LR-1). 읽기만(권한은 `SessionContext` 가 이미 증명). 한 번의 읽기 트랜잭션. */
export type ViewerLocalePreferences = { readonly timeZone: string; readonly weekStart: WeekStartSetting }

export async function readViewerLocalePreferences(ctx: SessionContext): Promise<ViewerLocalePreferences> {
  return withReadTransaction(async (tx) => ({
    timeZone: await STORES['account.time_zone'].read(tx, ctx),
    weekStart: await STORES['account.week_start'].read(tx, ctx),
  }))
}

/** 설정 화면의 한 항목. */
export type SettingItem = {
  readonly key: SettingKey
  readonly section: SettingSectionId
  readonly label: string
  readonly description: string
  readonly control: SettingControl
  readonly value: SettingValue
  /** 이 사람이 고칠 수 있는가 — 아니면 읽기 전용으로 선다. */
  readonly editable: boolean
  /** 요금제가 막는가(⑦) — 참이면 `editable` 은 거짓이고 화면은 "요금제 필요"를 붙인다. */
  readonly planRequired: boolean
  /** 그 줄 아래의 안내 한 줄(6b-3b) — 없으면 null. */
  readonly notice: string | null
}

/** 이 사람에게 보이는 설정과 그 값 — 레지스트리의 순서로. 한 스냅샷에서 읽는다. */
export async function readSettings(ctx: SessionContext): Promise<SettingItem[]> {
  const visible = SETTINGS.filter((definition) => canSeeSetting(definition, ctx.role))
  return withReadTransaction(async (tx) => {
    const items: SettingItem[] = []
    for (const definition of visible) {
      const requires = requiredEntitlement(definition)
      const planRequired = requires !== null && !(await entitlement(ctx.workspaceId, requires, tx))
      items.push({
        key: definition.key,
        section: definition.section,
        label: definition.label,
        description: definition.description,
        control: definition.control,
        value: await storeOf(definition.key).read(tx, ctx),
        editable: canEditSetting(definition, ctx.role) && !planRequired,
        planRequired,
        notice: (await storeOf(definition.key).notice?.(tx, ctx)) ?? null,
      })
    }
    return items
  })
}

export type SettingFailure =
  /** 그런 설정이 없다. */
  | 'not_found'
  /** 볼 수 없거나 고칠 수 없다. */
  | 'forbidden'
  /** 값이 컨트롤의 규칙에 맞지 않는다(글자 수 · 빈 값 · 모양 · 범위). */
  | 'invalid_value'
  /** 이 워크스페이스의 요금제가 이 설정을 허락하지 않는다(⑦). */
  | 'plan_required'

export type SettingResult =
  | { readonly ok: true; readonly value: SettingValue }
  | { readonly ok: false; readonly reason: SettingFailure }

/**
 * 설정 하나를 바꾼다 — 판정 · 요금제 · 값 검사를 쓰기 앞에서 하고, 쓴 뒤의 값을 다시 읽어 준다. 요금제는 값보다 먼저 묻는다 — 바꿀 수
 * 없는 사람에게 값의 규칙을 말해도 소용이 없다.
 */
export async function updateSetting(ctx: SessionContext, key: string, raw: unknown): Promise<SettingResult> {
  const definition = settingDefinition(key)
  if (definition === null) return { ok: false, reason: 'not_found' }
  if (!canEditSetting(definition, ctx.role)) return { ok: false, reason: 'forbidden' }
  // 내 계정의 설정(이름 · 테마 · 프라이버시)은 사람이 로그인한 세션으로만 — 위임 · API 토큰은 사람의 계정을 고치지 못한다(API-1 ② · AC-5).
  // 워크스페이스 범위의 사람 전용 설정(모두의 조회 수집 스위치 — 조회 분석 VA-1)도 그렇다
  if ((definition.scope === 'account' || isHumanOnly(definition)) && !isLoginSession(ctx)) return { ok: false, reason: 'forbidden' }
  const value = normalizeSettingValue(definition, raw)
  const requires = requiredEntitlement(definition)

  const store = storeOf(definition.key)
  return withCommandTransaction(async (tx): Promise<SettingResult> => {
    if (requires !== null && !(await entitlement(ctx.workspaceId, requires, tx))) return { ok: false, reason: 'plan_required' }
    if (value === null || (store.accepts !== undefined && !(await store.accepts(tx, ctx, value)))) {
      return { ok: false, reason: 'invalid_value' }
    }
    // 감사 로그(F-11-12 — 6d-1) — 워크스페이스의 설정만(내 계정의 이름 · 테마는 보안 기록이 아니다) · 바뀌었을 때만 · 앞뒤 값과 함께
    const audited = definition.scope === 'workspace'
    const before = audited ? await store.read(tx, ctx) : null
    await store.write(tx, ctx, value)
    const after = await store.read(tx, ctx)
    if (audited && JSON.stringify(before) !== JSON.stringify(after)) {
      await recordForContextIn(tx, ctx, 'workspace.setting_changed', {
        target: { type: 'setting', id: definition.key },
        setting: { key: definition.key, before, after },
      })
    }
    return { ok: true, value: after }
  })
}
