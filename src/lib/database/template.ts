/**
 * 데이터베이스 템플릿 — 템플릿 6c-1 · 6c-2조각 (F-08-02 · F-08-03)
 *
 *   6c-1  저장 모양과 서버 명령 — 템플릿 행 만들기 · 목록 · 버리기 · 뷰의 기본 템플릿
 *   6c-2  **템플릿으로 행 만들기** — 셀 · 본문 · 하위 페이지 · relation 을 옮긴다(`createRowFromTemplate`)
 *
 * 정본: 00-canonical-data-model.md §3.5 (`page.is_template` · 불변식 R1) · §3.6 (`view.default_template_page_id`)
 *       08-templates-automation.md F-08-02 · F-08-03
 *       판결 C-3 (DB 행은 `block` 의 행이다)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 템플릿은 표에서 숨긴 행이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 08 F-08-02 의 *"property 기본값은 별도 컬럼이 아니라 템플릿 페이지 자신의 property 값으로 저장 → 스키마 변경 시
 * 자동으로 같은 규칙 적용"* 그대로다. 템플릿은 `page.is_template = true` 인 행이고, 그 밖의 모든 것 — 셀 · 본문 ·
 * 하위 페이지 · 검색 색인 — 은 보통 행과 **완전히 같은 길**을 쓴다. 판결 C-3 의 연장이다: 별도 엔티티를 만들지 않는다.
 *
 * 그래서 이 파일이 하는 일은 작다. 갈라지는 자리는 셋뿐이다:
 *
 *   ① 태어날 때     `is_template = true`                          (`createRowIn` 의 한 칸)
 *   ② 목록          `is_template = true` — 불변식 R1 의 **반대쪽**
 *   ③ 버릴 때       `edit_structure` 를 묻는다 (아래)
 *
 * 나머지는 전부 행의 명령이 그대로 듣는다. 템플릿의 제목을 고치는 것은 `updateCells`(title 셀)이고, 본문을 고치는
 * 것은 협업 서버다. 템플릿만의 편집 명령을 만들지 않는다 — 만들면 행에 생긴 기능이 템플릿에 자동으로 오지 않는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * R1 의 반대쪽 — 템플릿은 표에 보이지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 불변식 R1(*"모든 뷰/API 쿼리는 기본 조건으로 `is_template=false` 를 강제한다"*)은 이 조각보다 먼저 서 있었다:
 * `query.ts`(뷰 질의) · `row.ts`(`listRows`) · `group.ts`(보드의 그룹 · 카운트 · 카드 이동) · `relation.ts`(연결
 * 대상 · 후보 · 제목 맵) · `rollup.ts`(집계에 넣는 행)이 전부 그 조건을 달고 있다. 그러므로 템플릿 행이 생겨도
 * 표 · 보드 · 목록 · 연결 후보 · 집계 어디에도 나타나지 않는다 — **그것이 이 조각을 먼저 쓸 수 있는 이유**다.
 *
 * 이 파일의 목록은 그 조건을 뒤집은 유일한 자리다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 권한 — 목록을 바꾸는 것과 안을 고치는 것은 다른 축이다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   목록을 읽는다            `view`
 *   템플릿을 만든다 · 버린다  `edit_structure`
 *   템플릿의 셀 · 본문을 고친다  `edit_content` (행 · 페이지의 보통 길 그대로)
 *
 * 만들기 · 버리기가 `edit_structure` 인 이유는 그것이 **모두의 `New ▾` 목록**을 바꾸기 때문이다 — 08 F-08-02 의
 * 엣지 케이스 *"템플릿 사용자에게 DB 편집 권한 없음 → 템플릿 목록 노출은 하되 생성 불가"* 가 가르는 자리다.
 *
 * 안을 고치는 것이 `edit_content` 로 남는 비대칭은 **의도한 것**이다. 이미 모든 행을 고칠 수 있는 사람에게 템플릿의
 * 오타만 잠글 이유가 없고, 그러려면 셀 쓰기 · 본문 쓰기 · 코멘트 …가 전부 "이 행이 템플릿인가"를 따로 알아야 한다.
 * 갈라지는 자리를 늘리는 대신 목록에 무엇이 서는지만 지킨다.
 *
 * 그 차이는 "내용 편집"(`edit_content` 레벨 · 6f-1)으로 드러난다 — 행은 만들고 템플릿은 못 만든다(`template.db.test.ts` ③).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 개수 상한 — 08 은 "제한 없음"이라고 적었다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 08 F-08-02 는 노션을 인용해 *"개수 제한 없음(You can make as many as you want)"* 이라고 적는다. 그럼에도 상한을
 * 두는 이유는 제품의 약속이 아니라 **고르는 화면** 때문이다: `New ▾` 는 페이지네이션이 없는 목록이고, 100개를 넘긴
 * 드롭다운은 이미 고를 수 없다. 페이지네이션이 생기면 이 상한을 올리거나 없앤다.
 */

import type { SessionContext } from '../auth/session-context.ts'
import { withCommandTransaction, withReadTransaction, type Tx } from '../db/tx.ts'
import { titleFromPlainText } from '../block/page.ts'
import { readPageIcon, type PageIcon } from '../block/page-icon.ts'
import { orderKeysBetween } from '../block/order-key.ts'
import { trashSubtreeRows } from '../block/trash-rows.ts'
import { DuplicateError, duplicateSubtree, type SubtreeRow } from '../block/duplicate.ts'
import { readableScopes } from '../permissions/effective.ts'
import { isUuid } from '../ids.ts'
import {
  createRowIn,
  isRowFailure,
  openDataSource,
  readRow,
  viewPrefillIn,
  type CellFiller,
  type RowCell,
  type RowPlace,
  type RowResult,
  type RowSummary,
} from './row.ts'
import type { FilterNode } from './filter.ts'
import { withoutMissingOptions } from './options.ts'
import { withoutLeftPeople } from './people.ts'
import type { CellValue } from './property-types.ts'
import type { WriteOrigin } from '../automation/trigger-route.ts'
import { REPEAT_RULE_COLUMNS, ruleOfRow, type RepeatPauseReason, type RepeatRuleRow, type TemplateRepeatBrief } from './template-repeat.ts'

/** 한 표가 가질 수 있는 템플릿 수(머리말). */
export const MAX_TEMPLATES_PER_SOURCE = 100

/** 이름을 주지 않고 만든 템플릿. 화면이 "제목 없음"을 그리는 대신 부를 이름이 있어야 목록에서 고를 수 있다. */
export const DEFAULT_TEMPLATE_NAME = '새 템플릿'

export const MAX_TEMPLATE_NAME_LENGTH = 200

export type TemplateFailure =
  | 'not_found'
  | 'forbidden'
  /** 상한을 넘었다(머리말). */
  | 'too_many'
  | 'invalid_value'
  /** 템플릿이 복제 상한(페이지 · 블록 수)을 넘는다 — `duplicate.ts` 의 `too_large`. */
  | 'too_large'
  /** 템플릿의 하위 페이지가 깊이 상한을 넘는다 — `duplicate.ts` 의 `too_deep`. */
  | 'too_deep'
  /** 데이터베이스(구조) · 행 페이지가 잠겼다(7f-2 · F-06-16) — 풀어야 고친다. */
  | 'locked'

export type TemplateResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: TemplateFailure }

const fail = (reason: TemplateFailure): TemplateResult<never> => ({ ok: false, reason }) as const

/**
 * 행의 실패 어휘를 템플릿의 것으로 옮긴다.
 *
 * `schema_conflict` · `version_conflict` 같은 것은 이 경로에서 나올 수 없다(버전을 주지 않는다). 남는 것은
 * 권한과 값이고, 모르는 것은 `invalid_value` 로 접는다 — 템플릿 라우트가 행의 어휘를 그대로 내보내면 화면이
 * 두 어휘를 다 알아야 한다.
 */
export function fromRowFailure(v: RowResult<never>): TemplateResult<never> {
  // `RowResult<never>` 의 성공 쪽은 `value: never` 라 있을 수 없다. 타입을 좁히려고 둔 가지다.
  if (v.ok) return fail('invalid_value')
  // 잠금(7f-2)도 그대로 싣는다 — `invalid_value` 로 접으면 "값을 확인하세요"가 되어 풀면 되는 일을 입력 탓으로 말한다.
  if (v.reason === 'not_found' || v.reason === 'forbidden' || v.reason === 'locked') return fail(v.reason)
  return fail('invalid_value')
}

// ── 만들기 ────────────────────────────────────────────────────────────

export type CreateTemplateInput = {
  /** 템플릿의 이름 — 그 행의 **title 셀**이다(08: 템플릿 이름 = 템플릿 페이지의 제목). */
  readonly title?: string
}

/**
 * 템플릿 행을 만든다. **빈 템플릿이다** — 셀도 본문도 비어 있고, 채우는 것은 보통 행을 고치는 길이다.
 *
 * `createRowIn` 을 그대로 쓴다. status 의 기본 옵션도 보통 행과 똑같이 받는다(`defaultCells`) — 템플릿이 받은 그
 * 값은 나중에 사본에 그대로 실리므로, 받지 않게 만들면 "템플릿으로 만든 행만 상태가 빈다"가 된다.
 */
export async function createTemplate(
  ctx: SessionContext,
  dataSourceId: string,
  input: CreateTemplateInput = {},
): Promise<TemplateResult<RowSummary>> {
  const raw = input.title ?? DEFAULT_TEMPLATE_NAME
  if (typeof raw !== 'string') return fail('invalid_value')
  const title = raw.trim().slice(0, MAX_TEMPLATE_NAME_LENGTH) || DEFAULT_TEMPLATE_NAME

  return withCommandTransaction(async (tx) => {
    // 권한을 먼저 본다 — 못 보는 사람에게 개수를 알려 주지 않는다.
    const gate = await openDataSource(tx, ctx, dataSourceId, 'edit_structure')
    if (isRowFailure(gate)) return fromRowFailure(gate)

    const counted = await tx.queryOne<{ n: string }>(
      `SELECT count(*) AS n FROM page p JOIN block b ON b.id = p.id
        WHERE p.data_source_id = $1 AND p.is_template AND b.lifecycle = 'live'`,
      [dataSourceId],
    )
    if (Number(counted.n) >= MAX_TEMPLATES_PER_SOURCE) return fail('too_many')

    const created = await createRowIn(tx, ctx, dataSourceId, {
      isTemplate: true,
      // title 프로퍼티가 없는 표는 없다(`createDatabase` 가 만든다). 없으면 이름 없는 템플릿이 되는데, 그때도
      // 만들기를 거부하지는 않는다 — 이름은 셀이고 셀은 나중에 채울 수 있다.
      ...(gate.titlePropertyId === null
        ? {}
        : { cells: [{ propertyId: gate.titlePropertyId, value: { type: 'title' as const, title: titleFromPlainText(title) } }] }),
    })
    return created.ok ? ({ ok: true, value: created.value } as const) : fromRowFailure(created)
  })
}

// ── 목록 ──────────────────────────────────────────────────────────────

export type TemplateSummary = {
  readonly id: string
  /** title 셀의 평문. 비어 있으면 화면이 "제목 없음"을 고른다. */
  readonly title: string
  /** 템플릿 행 페이지의 아이콘(8c-3a) — 이 템플릿으로 만든 행이 물려받는다(복제가 `format` 을 옮긴다). 없으면 null. */
  readonly icon: PageIcon | null
  readonly lastEditedAt: Date
}

/** 목록의 한 줄 — 반복이 걸렸으면 그 규칙과 멈춘 까닭(RP-2 · `TemplateRepeatBrief` 머리말). 없으면 null. */
export type TemplateListItem = TemplateSummary & { readonly repeat: TemplateRepeatBrief | null }

/**
 * 이 표의 템플릿 — 불변식 R1 의 반대쪽(머리말).
 *
 * `view` 만 있으면 읽을 수 있다. 08 의 *"템플릿 목록 노출은 하되 생성 불가"* 가 그것이다 — 고를 수 있어야 `New ▾`
 * 가 쓸모 있고, 고른 뒤 만들 수 있는지는 행 생성 권한이 따로 판정한다.
 *
 * 순서는 `order_key` 다. 템플릿도 행이라 같은 형제 키 공간에 서 있고(`UNIQUE (parent_id, order_key)`), 새 템플릿은
 * 맨 뒤에 붙는다 — 목록의 순서가 만든 순서다.
 */
export async function listTemplates(
  ctx: SessionContext,
  dataSourceId: string,
): Promise<TemplateResult<readonly TemplateListItem[]>> {
  return withReadTransaction(async (tx) => {
    const gate = await openDataSource(tx, ctx, dataSourceId, 'view')
    if (isRowFailure(gate)) return fromRowFailure(gate)

    // 반복(RP-2)은 같은 질의에 붙인다 — 템플릿마다 닻이 하나뿐이라(ux_automation_template_repeat) 줄이 늘지 않는다. 읽기 권한은 목록과 같다
    // (`getTemplateRepeat` 도 `view`)
    const rows = await tx.query<
      { id: string; properties: { title?: unknown } | null; page_icon: unknown; last_edited_at: Date } & (
        | (RepeatRuleRow & { paused_reason: RepeatPauseReason | null })
        | { frequency: null }
      )
    >(
      `SELECT b.id, b.properties, b.format -> 'page_icon' AS page_icon, b.last_edited_at,
              ${REPEAT_RULE_COLUMNS}, r.paused_reason
         FROM page p JOIN block b ON b.id = p.id
         LEFT JOIN automation a ON a.kind = 'template_repeat' AND a.host_page_id = b.id
         LEFT JOIN template_repeat r ON r.id = a.id
        WHERE p.data_source_id = $1 AND p.is_template AND b.lifecycle = 'live'
        ORDER BY b.order_key COLLATE "C", b.id
        LIMIT $2`,
      [dataSourceId, MAX_TEMPLATES_PER_SOURCE],
    )
    return {
      ok: true,
      value: rows.map((row) => ({
        id: row.id,
        title: plainTitle(row.properties),
        icon: readPageIcon(row.page_icon),
        lastEditedAt: row.last_edited_at,
        repeat: row.frequency === null ? null : { rule: ruleOfRow(row), pausedReason: row.paused_reason },
      })),
    } as const
  })
}

/** 투영된 제목(`block.properties.title`)의 평문. 정본은 title 셀이지만 목록에 셀을 조인할 이유가 없다(투영의 목적). */
function plainTitle(properties: { title?: unknown } | null): string {
  const raw = properties?.title
  if (!Array.isArray(raw)) return ''
  return raw
    .map((run) => (typeof run === 'object' && run !== null ? String((run as { plain_text?: unknown }).plain_text ?? '') : ''))
    .join('')
}

// ── 버리기 ────────────────────────────────────────────────────────────

/**
 * 템플릿을 휴지통으로 보낸다.
 *
 * 행과 같은 축이다(`block.lifecycle` · X-3) — 복원하면 목록에 돌아온다. 셀도 본문도 건드리지 않는다.
 *
 * **기본 지정은 풀지 않는다.** 08 F-08-03 이 *"기본 템플릿이 삭제됨 → 지정 해제, 빈 페이지로 폴백"* 이라고 적은
 * 결과는 읽는 쪽이 만든다(`view.ts` `liveDefaultTemplate` — 살아 있는 템플릿을 가리킬 때만 값을 준다). 저장된
 * 값을 지우지 않는 이유는 `group_by` 와 같다: **복원하면 지정이 돌아온다.** 지워 버리면 되살린 템플릿을 다시
 * 기본으로 찍어야 하고, 그 정보는 어디에도 남아 있지 않다.
 *
 * 영구 삭제는 다르다 — 그때는 0026 의 FK(`ON DELETE SET NULL`)가 지정을 푼다. 돌아올 것이 없기 때문이다.
 */
export async function deleteTemplate(ctx: SessionContext, templateId: string): Promise<TemplateResult<null>> {
  if (!isUuid(templateId)) return fail('not_found')

  return withCommandTransaction(async (tx) => {
    const row = await tx.queryMaybe<{ data_source_id: string }>(
      `SELECT p.data_source_id
         FROM page p JOIN block b ON b.id = p.id
        WHERE p.id = $1 AND b.workspace_id = $2 AND b.lifecycle = 'live' AND p.is_template
        FOR UPDATE OF b`,
      [templateId, ctx.workspaceId],
    )
    if (row === null) return fail('not_found')

    const gate = await openDataSource(tx, ctx, row.data_source_id, 'edit_structure')
    if (isRowFailure(gate)) return fromRowFailure(gate)

    // TR-2 — 템플릿 행도 하위 페이지를 가질 수 있다 · 행과 같은 한 길(활동 · 웹훅은 템플릿이면 내지 않는다 — 웹훅은 안에서 거른다)
    await trashSubtreeRows(tx, ctx, templateId)
    return { ok: true, value: null } as const
  })
}

// ── 템플릿으로 행 만들기 ──────────────────────────────────────────────

/**
 * 템플릿을 복제해 새 행을 만든다 — 08 F-08-02 의 *"`New ▾` 에서 해당 템플릿 선택 시 그 상태로 새 행 생성"*.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 복제이지 참조가 아니다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 08: *"템플릿으로 생성한 페이지는 이후 자유롭게 수정 가능하며, **템플릿 원본과 링크되지 않는다** — 템플릿 변경은
 * 기존 행에 소급되지 않는다."* 그래서 만든 뒤 두 행은 남남이다. 어디에도 "이 행은 저 템플릿에서 왔다"를 적지 않는다.
 *
 * 옮겨 오는 것은 셋이다.
 *
 *   셀 값      `page_property_value` 를 그대로 복사한다(사이드카는 `createRowIn` 이 파생한다)
 *   본문 · 하위 페이지  6a 의 복제 엔진(`duplicateSubtree`) — 뿌리만 **행**으로 만든다
 *   relation 엣지      대상을 **그대로** 물려준다(아래)
 *
 * rollup 은 옮길 것이 없다 — 읽을 때 계산한다(§3.3-167).
 *
 * ──────────────────────────────────────────────────────────────────────
 * relation 은 재매핑하지 않는다 — 08 이 경고한 그대로다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 복제의 규칙은 *"안쪽은 사본을, 바깥은 원본을"*(§3.2-34)인데, relation 의 대상은 **언제나 바깥**이다: 대상은 다른
 * 표(또는 같은 표)의 **행**이고 복제 범위(템플릿과 그 본문의 하위 페이지)에 들어 있지 않다. 그래서 규칙을 그대로
 * 적용하면 "원본 유지"이고, 08 의 경고 *"relation property를 템플릿에 채워두면 그 템플릿으로 만든 모든 페이지가
 * 동일 대상을 참조한다"* 와 같은 동작이 된다. **의도된 것**이다 — "이 프로젝트에 속한 작업" 템플릿의 쓸모가 거기 있다.
 *
 * 단 **볼 수 없는 대상은 잇지 않는다.** `linkRows` 가 볼 수 없는 행을 연결하지 못하게 막는 것과 같은 이유다(양방향이면
 * 거울상이 그 행에 쓰인다 — 볼 수 없는 행을 고치게 된다). 몇 개를 못 이었는지는 돌려준다(`skippedLinks`) — 화면이
 * 말할 수 있게(§3.3-174). 엣지를 쓰는 경로이므로 **거울상을 같은 트랜잭션에 함께 쓰고 건드리는 행을 id 순으로
 * 잠근다**(relation 5a · 0024 의 지연 제약 트리거가 커밋에서 검사한다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 제목에는 꼬리표를 붙이지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 복제는 사본에 ` (1)` 을 붙인다(§3.2-34). 여기서는 붙이지 않는다 — 만들어지는 것은 사본이 아니라 **새 항목**이고,
 * "주간 회의 (1)" 은 복제의 말이지 템플릿의 말이 아니다. 제목도 셀이므로 셀 복사 규칙에 예외를 두지 않는다(08 이
 * property 기본값을 템플릿 페이지 자신의 property 값으로 둔 것과 같은 이유). 호출자가 title 셀을 주면 그것이 이긴다.
 */

export type CreateFromTemplateInput = {
  /**
   * 템플릿과 함께 쓰는 셀. 기본은 템플릿의 값을 **덮는다** — 08 의 엣지 케이스 *"보드 뷰에서 그룹 컬럼값과 템플릿 property 가
   * 충돌 → 그룹 컬럼값이 템플릿 값을 덮어씀"* 이다(보드의 열에서 만든 카드는 그 열의 값이어야 한다).
   */
  readonly cells?: readonly RowCell[]
  /**
   * 누가 이기나 — `given`(기본 · 보드의 열) 또는 `template`(버튼의 `add_page_to` — 08 *"The values from the template overwrite the
   * values from the button"* · 정본 §3.10 [보강] 자동화 엔진 ⑨). `template` 이면 준 셀은 템플릿이 정하지 않은 칸에만 들어간다.
   */
  readonly precedence?: 'given' | 'template'
  /** 누가 채웠나 — 자동화가 `automation` 을 준다(5a-2). */
  readonly filledBy?: CellFiller
  /** 쓰기의 출처 — DB automation 이 받을지 정한다(5b-2). */
  readonly origin?: WriteOrigin
  /**
   * 이 뷰에서 만든다 — 그 필터가 정하는 값이 **템플릿의 값을 이긴다**(준 셀보다는 진다 · 정본 §3.5 [보강] 필터가 걸린 뷰에서 만든 행 ⑤ —
   * 목표가 "만든 사람의 화면에서 사라지지 않는다" 다). 필터가 정하지 않는 칸에서는 템플릿이 그대로 이긴다.
   */
  readonly viewFilter?: FilterNode | null
  /** 기준 행의 바로 위 · 아래에 선다(IR-1). 없으면 맨 뒤. */
  readonly place?: RowPlace
}

export type TemplateRow = {
  readonly row: RowSummary
  /** 볼 수 없어서 복제하지 않은 하위 페이지 수. */
  readonly skippedPages: number
  /** 대상을 볼 수 없어서 잇지 않은 연결 수. */
  readonly skippedLinks: number
}

type TemplateEdge = { property_id: string; to_page_id: string; order_idx: string; readable: boolean; full: boolean }

export async function createRowFromTemplate(
  ctx: SessionContext,
  dataSourceId: string,
  templateId: string,
  input: CreateFromTemplateInput = {},
): Promise<TemplateResult<TemplateRow>> {
  return withCommandTransaction((tx) => createRowFromTemplateIn(tx, ctx, dataSourceId, templateId, input))
}

/** 부르는 쪽의 트랜잭션 안에서 — 자동화의 액션(5a-2)이 다른 액션과 한 트랜잭션으로 묶는다(AU1). */
export async function createRowFromTemplateIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  templateId: string,
  input: CreateFromTemplateInput = {},
): Promise<TemplateResult<TemplateRow>> {
  {
    // 행을 만드는 것이므로 `create_child` 다 — 템플릿을 **고르는** 것은 목록을 읽는 일이고(`view`), 만드는 것은
    // 보통 행을 만드는 일과 같은 권한이다(08: *"템플릿 목록 노출은 하되 생성 불가"* 의 반대쪽).
    const gate = await openDataSource(tx, ctx, dataSourceId, 'create_child')
    if (isRowFailure(gate)) return fromRowFailure(gate)

    const template = await tx.queryMaybe<SubtreeRow>(
      `SELECT b.id, b.parent_id, b.ancestor_path, b.properties, b.format
         FROM page p JOIN block b ON b.id = p.id
        WHERE p.id = $1 AND p.data_source_id = $2 AND p.is_template
          AND b.workspace_id = $3 AND b.lifecycle = 'live'`,
      [isUuid(templateId) ? templateId : null, dataSourceId, ctx.workspaceId],
    )
    if (template === null) return fail('not_found')
    return copyRowIn(tx, ctx, dataSourceId, gate, template, input)
  }
}

/** `openDataSource` 가 연 문 — 행을 복사하는 몸체(`copyRowIn`)가 받는다. */
export type RowGate = Exclude<Awaited<ReturnType<typeof openDataSource>>, RowResult<never>>

/** 몸체의 입력 — 템플릿으로 만들 때와 같다. 행 복제(DR-1)만 원본 바로 뒤에 놓는다(`placeAfterSource`). */
export type CopyRowInput = CreateFromTemplateInput & { readonly placeAfterSource?: boolean }

/**
 * 한 행(템플릿이든 보통 행이든)을 **새 행으로 복사하는 몸체** — 템플릿으로 만들기(F-08-02)와 행 복제(DR-1)가 함께 쓴다.
 *
 * 부르는 쪽이 이미 한 것: 문(`gate` — `create_child`) · 원본이 이 표의 살아 있는 행인지 · 원본을 볼 수 있는지. 갈라지는 것은 그 앞뿐이고
 * (템플릿은 `is_template` 인 행 · 복제는 아닌 행), 셀 · 본문 · 엣지를 옮기는 규칙은 같다 — 그래서 한 곳에 둔다. 두 벌이면 한쪽만 고쳐진다.
 *
 * 읽기 전용 · 계산 속성(만든 시각 · 만든 사람 · 마지막 편집 · 수식 · 롤업 · 고유 ID · 검증)은 옮기지 않는다 — 새 행의 규칙대로 새로 정해진다.
 */
export async function copyRowIn(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  gate: RowGate,
  template: SubtreeRow,
  input: CopyRowInput,
): Promise<TemplateResult<TemplateRow>> {
  {
    // ── 셀 ──
    // 지워진 · 읽기 전용이 된 프로퍼티의 값은 **무시한다**(08: *"템플릿에 저장된 property 가 이후 DB 에서 삭제됨 →
    // 해당 값은 무시"*). 남겨 두면 `prepareCells` 가 요청 전체를 거부해 그 템플릿으로는 영영 행을 못 만든다.
    const stored = await tx.query<{ property_id: string; value: CellValue }>(
      `SELECT v.property_id, v.value
         FROM page_property_value v
         JOIN property pr ON pr.id = v.property_id
        WHERE v.page_id = $1 AND pr.data_source_id = $2
          AND pr.deleted_at IS NULL AND pr.writable <> 'readonly'
          AND pr.type <> 'verification'`, // 검증 칸은 옮기지 않는다(VF-1 ⑨)
      [template.id, dataSourceId],
    )
    const given = input.cells ?? []
    // 그 속성에 없는 옵션을 가리키는 값도 무시한다(위와 같은 까닭 — 셀 쓰기가 그 속성의 옵션인지 묻는다 · `withoutMissingOptions`).
    // 사람 칸의 떠난 사람도 뺀다 — 새 행에서는 새로 드는 사람이라 거부된다(정본 [보강] 사람 속성 ⑫ⓓ · `withoutLeftPeople`)
    const fromTemplate = await withoutLeftPeople(
      tx,
      ctx.workspaceId,
      await withoutMissingOptions(tx, stored.map((s) => ({ propertyId: s.property_id, value: s.value }))),
    )
    // 뷰의 필터가 정한 값 — 준 셀이 정하지 않은 칸에(정본 §3.5 [보강] 필터가 걸린 뷰에서 만든 행 ⑤ · 맞지 않는 값은 버린다 ⑥)
    const chosen = [...given, ...(await viewPrefillIn(tx, ctx, gate, input.viewFilter, new Set(given.map((cell) => cell.propertyId))))]
    // 누가 이기나(위 `precedence`) — 진 쪽은 이긴 쪽이 정하지 않은 칸에만 들어간다
    const winners = input.precedence === 'template' ? fromTemplate : chosen
    const losers = input.precedence === 'template' ? chosen : fromTemplate
    const taken = new Set(winners.map((cell) => cell.propertyId))
    const cells: RowCell[] = [...losers.filter((cell) => !taken.has(cell.propertyId)), ...winners]

    // ── relation 엣지 ──
    // 잠그기 전에 **무엇을 잠글지** 알아야 한다. 대상 행이 살아 있고 템플릿이 아니어야 하며(`linkRows` 와 같은 조건),
    // 볼 수 있는지는 제목 맵 · 집계와 같은 축으로 묻는다(`perm_scope_id = ANY(readableScopes)`).
    const edges = await tx.query<TemplateEdge>(
      `SELECT e.property_id, e.to_page_id, e.order_idx,
              (tb.perm_scope_id = ANY($3::uuid[])) AS readable,
              -- 거울 칸이 "하나만"(limit one)인데 그 대상이 이미 다른 행을 가리킨다 — 새 행의 거울상을 더하면 하나를 넘는다(하위 항목의 "상위 항목" 이 그렇다)
              (sp.config->>'limit' = 'one' AND EXISTS (
                 SELECT 1 FROM relation_edge m WHERE m.property_id = sp.id AND m.from_page_id = e.to_page_id
              )) AS full
         FROM relation_edge e
         JOIN property pr ON pr.id = e.property_id
         LEFT JOIN property sp ON sp.id = pr.config->>'synced_property_id'
         JOIN page tp ON tp.id = e.to_page_id
         JOIN block tb ON tb.id = tp.id
        WHERE e.from_page_id = $1 AND pr.data_source_id = $2
          AND pr.deleted_at IS NULL AND pr.type = 'relation'
          AND tb.lifecycle = 'live' AND tp.is_template = false
        ORDER BY e.property_id, e.order_idx COLLATE "C"`,
      [template.id, dataSourceId, await readableScopes(tx, ctx)],
    )
    // 거울 칸이 가득 찬 연결은 잇지 않는다 — 말하지도 않는다(볼 수 없어서 못 잇는 것과 다르다 · 하위 항목은 원본에 남는다)
    const linkable = edges.filter((e) => e.readable && !e.full)

    // ── 복제 — 뿌리만 행으로 만든다 ──
    let created: RowResult<RowSummary> | null = null
    let copied
    try {
      copied = await duplicateSubtree(tx, ctx, template, {
        // 행은 컨테이너 바로 아래다 — 템플릿과 같은 깊이다.
        depth: template.ancestor_path.length,
        alsoLock: linkable.map((e) => e.to_page_id),
        // ★ 엔진이 주는 제목(`duplicateTitle` 의 꼬리표가 붙은 것)을 **쓰지 않는다.** 행 제목의 정본은 title
        //   셀이고(`row.ts`) 그것은 위에서 셀과 함께 복사했다 — 엔진의 제목은 `block.properties.title` 의
        //   투영이라 서식이 없다. 꼬리표가 붙지 않는 것도 여기서 따라 나온다(머리말).
        create: async () => {
          created = await createRowIn(tx, ctx, dataSourceId, {
            cells,
            filledBy: input.filledBy,
            origin: input.origin,
            ...(input.placeAfterSource === true ? { place: { rowId: template.id, side: 'below' } } : input.place === undefined ? {} : { place: input.place }),
          })
          if (!created.ok) throw new RowRejected(created)
          return created.value.id
        },
      })
    } catch (error) {
      if (error instanceof RowRejected) return fromRowFailure(error.failure)
      if (error instanceof DuplicateError) {
        if (error.code === 'too_large') return fail('too_large')
        if (error.code === 'too_deep') return fail('too_deep')
      }
      throw error
    }
    if (created === null || !(created as RowResult<RowSummary>).ok) throw new Error('사본 행이 만들어지지 않았다')

    // ── 엣지 — 대상은 그대로, 거울상은 함께 ──
    for (const edge of linkable) {
      await tx.query(
        `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx)
         VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [edge.property_id, copied.rootId, edge.to_page_id, edge.order_idx],
      )
    }
    await writeMirrors(tx, dataSourceId, copied.rootId, linkable)

    const summary = await readRow(tx, copied.rootId)
    if (summary === null) return fail('not_found')
    return {
      ok: true,
      value: { row: summary, skippedPages: copied.skipped, skippedLinks: edges.filter((e) => !e.readable).length },
    } as const
  }
}

/** 행 명령이 거부를 **값으로** 돌려주므로, 엔진 콜백 안에서는 예외로 바꿔 빠져나온다. */
class RowRejected extends Error {
  readonly failure: RowResult<never>

  constructor(failure: RowResult<never>) {
    super('행 만들기가 거부됐다')
    this.name = 'RowRejected'
    this.failure = failure
  }
}

/**
 * 양방향 relation 의 거울상 — **상대 행의 칸 맨 뒤**에 선다(칸마다 순서가 따로다 · `linkRows` 와 같은 규칙).
 *
 * 0024 의 지연 제약 트리거가 커밋에서 대칭을 검사하므로 **같은 트랜잭션**에서 써야 한다. 상대 행의 `block.version`
 * 은 올리지 않는다 — 그 행을 고친 사람이 없다(§3.2-31).
 */
async function writeMirrors(
  tx: Tx,
  dataSourceId: string,
  rowId: string,
  edges: readonly TemplateEdge[],
): Promise<void> {
  if (edges.length === 0) return
  const synced = new Map(
    (
      await tx.query<{ id: string; synced: string | null }>(
        `SELECT id, config->>'synced_property_id' AS synced FROM property
          WHERE data_source_id = $1 AND id = ANY($2::text[])`,
        [dataSourceId, [...new Set(edges.map((e) => e.property_id))]],
      )
    ).map((r) => [r.id, r.synced]),
  )
  for (const edge of edges) {
    const pair = synced.get(edge.property_id)
    if (pair == null) continue
    const tail = await tx.queryOne<{ max: string | null }>(
      `SELECT max(order_idx COLLATE "C") AS max FROM relation_edge WHERE property_id = $1 AND from_page_id = $2`,
      [pair, edge.to_page_id],
    )
    await tx.query(
      `INSERT INTO relation_edge (property_id, from_page_id, to_page_id, order_idx)
       VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
      [pair, edge.to_page_id, rowId, orderKeysBetween(tail.max, null, 1)[0]],
    )
  }
}

// ── 읽기(다른 명령이 쓴다) ────────────────────────────────────────────

/**
 * 이 id 가 **이 표의 살아 있는 템플릿**인가. 맞으면 그 행을 준다.
 *
 * 기본 템플릿을 지정할 때(`view.ts`)와 템플릿으로 행을 만들 때(6c-2) 둘 다 같은 질문을 한다 — 물어보는 곳이 둘이면
 * 한쪽만 휴지통을 빼먹는다. 권한은 **부르는 쪽**이 이미 봤다(둘 다 표를 열고 들어온다).
 */
export async function readLiveTemplate(
  tx: Tx,
  ctx: SessionContext,
  dataSourceId: string,
  templateId: string,
): Promise<RowSummary | null> {
  if (!isUuid(templateId)) return null
  const found = await tx.queryMaybe<{ id: string }>(
    `SELECT p.id FROM page p JOIN block b ON b.id = p.id
      WHERE p.id = $1 AND p.data_source_id = $2 AND p.is_template
        AND b.workspace_id = $3 AND b.lifecycle = 'live'`,
    [templateId, dataSourceId, ctx.workspaceId],
  )
  return found === null ? null : readRow(tx, templateId)
}

/**
 * 템플릿 편집 화면과 그 경로 API(ST-6)가 **같이 지나는** 문 — 이 id 가 이 데이터베이스의, 이 사람이 열 수 있는, 살아 있는 템플릿인가.
 *
 * 템플릿은 **data source** 의 것이다(`page.data_source_id`). 데이터베이스가 data source 를 여럿 가지면(8e-1) 첫 뷰의 것이 아닐 수 있다 —
 * 템플릿 자신의 data source 가 이 데이터베이스에 붙어 있고 원본도 볼 수 있어야 한다(2l-2). "만들기만"(6f-2b-1)은 표의 머리를 열지만
 * 템플릿은 표를 보는 사람의 것이다(`canViewAllRows`). 하나라도 어긋나면 null — 없는 것과 같다(존재를 새지 않는다).
 */
export async function openTemplateOfDatabase(
  ctx: SessionContext,
  database: {
    readonly dataSources: readonly { readonly id: string; readonly readable: boolean }[]
    readonly access: { readonly canViewAllRows: boolean }
  },
  templateId: string,
): Promise<{ readonly dataSourceId: string; readonly template: RowSummary } | null> {
  if (!database.access.canViewAllRows || !isUuid(templateId)) return null
  const source = await withReadTransaction((tx) =>
    tx.queryMaybe<{ data_source_id: string }>(`SELECT data_source_id FROM page WHERE id = $1`, [templateId]),
  )
  if (source === null || !database.dataSources.some((ds) => ds.id === source.data_source_id && ds.readable)) return null
  const dataSourceId = source.data_source_id
  const template = await withReadTransaction((tx) => readLiveTemplate(tx, ctx, dataSourceId, templateId))
  return template === null ? null : { dataSourceId, template }
}
