'use client'

/**
 * 그룹 · 하위 그룹 패널 (F-04-11 · F-04-03 · 정본 §3.6 [보강 B-4] ⑥) — `view-toolbar.tsx` 에서 나눔 (HC-8).
 * "그룹" 단추를 누를 때에야 읽는다(번들 예산). `BoardSettings` 는 서버(`view-screen.ts`)가 만드는 이 패널의 설정 모양이다.
 */

import { CALCULATION_LABEL, calculationsFor, canCalculate, defaultCalculationFor, type Calculation } from '@/lib/database/calculations'
import type { GroupBy } from '@/lib/database/group'
import { isGroupableType, isMvpPropertyType } from '@/lib/database/property-types'
import type { ViewColumn } from '@/lib/database/view-columns'
import { BucketControls, FIELD, Popover, SubGroupDetail } from './group-controls'

/**
 * 보드의 그룹 설정(보드 4b조각). 보드 뷰일 때만 온다 — "그룹" 버튼과 패널이 그때만 그려진다.
 *
 * `groups` 는 서버가 읽은 그룹 전부(숨긴 것 포함 · 카운트)다. 패널은 초안을 두지 않는다 — 고르는 즉시 저장하고 서버
 * 렌더를 다시 받는다(보드가 `groupBy` 를 담은 key 로 새로 마운트된다).
 */
export type BoardSettings = {
  /** 그룹을 없앨 수 있다 — 표 · 목록(G-1). 보드는 늘 묶는다(`group_required`). */
  readonly allowNone?: boolean
  readonly groupBy: GroupBy | null
  readonly groups: readonly {
    readonly key: string
    readonly label: string
    readonly count: number
    readonly hidden: boolean
  }[]
  /** 하위 그룹(B-4c · 보드에서만) — 지금 설정 · 가로줄들(이름 · 행 수 · 숨김). 없으면 패널에 "하위 그룹" 칸이 서지 않는다. */
  readonly sub?: {
    readonly subGroupBy: GroupBy | null
    readonly lanes: readonly { readonly key: string; readonly label: string; readonly count: number; readonly hidden: boolean }[]
  }
}

/**
 * 그룹 기준 · 빈 그룹 숨김 · 그룹별 보이기 (F-04-11 · F-04-03).
 *
 * 고르는 즉시 저장한다(초안 없음) — 필터 패널과 달리 "값을 아직 안 넣은 규칙"이 없다. 그룹 기준을 바꾸면 숨긴 그룹
 * 목록은 버린다(키 공간이 다르다) — `hide_empty` 는 속성과 무관하므로 남긴다. 그룹 설정은 `edit_structure` 다(F-04-03
 * 의 분리) — 없는 사람에게는 잠긴 채로 보여 준다.
 *
 * 머리의 계산(2d-3 · F-04-16)도 여기서 고른다 — 보드 안에는 팝오버를 두지 않는다(`database-board.tsx` 머리말). "카드 수"가 기본이고,
 * 속성을 고르면 그 타입의 기본 함수(`defaultCalculationFor`)가 붙고 함수 칸이 열린다. 그룹 기준을 바꿔도 계산은 남는다(다른 속성의
 * 일이다). 저장값이 맞지 않게 됐으면(타입을 바꾼 뒤) 머리가 카드 수를 그리므로 여기도 "카드 수"로 보인다.
 */
export default function GroupPanel({
  columns,
  board,
  canEdit,
  busy,
  onSave,
  onSaveSub,
  onClose,
}: {
  columns: ViewColumn[]
  board: BoardSettings
  canEdit: boolean
  busy: boolean
  onSave: (next: GroupBy | null) => Promise<boolean>
  /** 하위 그룹을 저장한다(B-4c · 보드에서만). */
  onSaveSub?: (next: GroupBy | null) => Promise<boolean>
  onClose: () => void
}) {
  const groupable = columns.filter((c) => isGroupableType(c.type))
  const current = board.groupBy
  const dead = current !== null && !groupable.some((c) => c.propertyId === current.property_id)
  const locked = !canEdit || busy
  const calculable = columns.filter((c) => isMvpPropertyType(c.type))
  const calc = current?.calculation ?? null
  const calcColumn = calc === null ? undefined : calculable.find((c) => c.propertyId === calc.property_id)
  const liveCalc = calc !== null && calcColumn !== undefined && canCalculate(calcColumn.type, calc.function) ? calc : null

  const toggleHidden = (key: string, hidden: boolean) => {
    if (current === null) return
    const next = new Set(current.hidden ?? [])
    if (hidden) next.add(key)
    else next.delete(key)
    void onSave({ ...current, hidden: [...next] })
  }

  return (
    <Popover label="그룹" testId="db-group-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        그룹 기준
        <select
          aria-label="그룹 기준"
          data-testid="db-group-property"
          value={current?.property_id ?? ''}
          disabled={locked}
          onChange={(e) => {
            if (e.target.value === '') return
            void onSave({
              property_id: e.target.value,
              ...(current?.hide_empty ? { hide_empty: true } : {}),
              ...(current?.calculation ? { calculation: current.calculation } : {}),
            })
          }}
          className={FIELD}
        >
          {current === null && <option value="">속성을 고르세요…</option>}
          {dead && <option value={current.property_id}>지워진 속성</option>}
          {groupable.map((c) => (
            <option key={c.propertyId} value={c.propertyId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>

      {/* 표 · 목록은 그룹을 없앨 수 있다(G-1) — 평평한 표로 돌아간다 */}
      {board.allowNone === true && current !== null && (
        <button
          type="button"
          data-testid="db-group-clear"
          disabled={locked}
          onClick={() => void onSave(null)}
          className="self-start rounded-md px-2 py-1 text-sm text-neutral-600 hover:bg-[rgba(33,27,23,0.05)] disabled:opacity-50 dark:text-neutral-300 dark:hover:bg-white/5"
        >
          그룹 없애기
        </button>
      )}

      {groupable.length === 0 && (
        <p className="text-sm text-neutral-400" data-testid="db-group-none">
          선택 · 상태 · 체크박스 · 날짜 · 숫자 · 글 속성이 없습니다. 속성을 먼저 만드세요.
        </p>
      )}

      {current !== null && !dead && (
        // 열의 버킷 고르개(10n-27 · B-1 · B-2 · B-2b · B-3b) — 바꾸면 키 공간이 달라 숨김 목록은 버린다(`hidden` 을 싣지 않는다)
        <BucketControls
          type={groupable.find((c) => c.propertyId === current.property_id)?.type}
          value={current}
          locked={locked}
          testPrefix="db-group"
          axisLabel=""
          onChange={(patch) =>
            void onSave({
              property_id: current.property_id,
              ...(current.hide_empty ? { hide_empty: true } : {}),
              ...(current.calculation ? { calculation: current.calculation } : {}),
              ...patch,
            })
          }
        />
      )}

      {current !== null && !dead && (
        <>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              data-testid="db-group-hide-empty"
              checked={current.hide_empty === true}
              disabled={locked}
              onChange={(e) => void onSave({ ...current, hide_empty: e.target.checked })}
            />
            빈 그룹 숨기기
          </label>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            머리에
            <select
              aria-label="머리에 계산할 속성"
              data-testid="db-group-calc-property"
              value={liveCalc?.property_id ?? ''}
              disabled={locked}
              onChange={(e) => {
                const column = calculable.find((c) => c.propertyId === e.target.value)
                if (column === undefined || !isMvpPropertyType(column.type)) {
                  void onSave({ ...current, calculation: null })
                  return
                }
                void onSave({ ...current, calculation: { property_id: column.propertyId, function: defaultCalculationFor(column.type) } })
              }}
              className={FIELD}
            >
              <option value="">카드 수</option>
              {calculable.map((c) => (
                <option key={c.propertyId} value={c.propertyId}>
                  {c.name}
                </option>
              ))}
            </select>
            {liveCalc !== null && calcColumn !== undefined && isMvpPropertyType(calcColumn.type) && (
              <select
                aria-label="머리의 계산"
                data-testid="db-group-calc-function"
                value={liveCalc.function}
                disabled={locked}
                onChange={(e) =>
                  void onSave({ ...current, calculation: { property_id: liveCalc.property_id, function: e.target.value as Calculation } })
                }
                className={FIELD}
              >
                {calculationsFor(calcColumn.type).map((fn) => (
                  <option key={fn} value={fn}>
                    {CALCULATION_LABEL[fn]}
                  </option>
                ))}
              </select>
            )}
          </div>
          <ul aria-label="그룹 표시" className="flex flex-col gap-1">
            {board.groups.map((g) => (
              <li key={g.key}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    data-testid="db-group-visible"
                    data-group-key={g.key}
                    checked={!g.hidden}
                    disabled={locked}
                    onChange={(e) => toggleHidden(g.key, !e.target.checked)}
                  />
                  {g.label}
                  <span className="text-xs tabular-nums text-neutral-400">{g.count}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
      {board.sub !== undefined && onSaveSub !== undefined && current !== null && !dead && (
        // 하위 그룹(B-4c · 정본 [보강 B-4] ⑥) — 보드의 가로줄. 고르개는 열의 것과 같다
        <SubGroupSection
          columns={groupable.filter((c) => c.propertyId !== current.property_id)}
          sub={board.sub}
          locked={locked}
          onSave={onSaveSub}
        />
      )}
    </Popover>
  )
}

/**
 * 그룹 패널의 "하위 그룹" 칸(B-4c · 정본 [보강 B-4] ⑥ · 보드에서만) — 속성(없음 · 그룹 기준이 아닌 것) · 버킷 고르개(열과 같다) · 빈 가로줄 숨기기 ·
 * 가로줄마다 보이기.
 */
function SubGroupSection({
  columns,
  sub,
  locked,
  onSave,
}: {
  /** 고를 수 있는 속성 — 묶을 수 있고 그룹 기준이 아닌 것. */
  columns: readonly ViewColumn[]
  sub: NonNullable<BoardSettings['sub']>
  locked: boolean
  onSave: (next: GroupBy | null) => Promise<boolean>
}) {
  const now = sub.subGroupBy
  return (
    <div data-testid="db-sub-group" className="flex flex-col gap-2 border-t border-neutral-200 pt-2 dark:border-neutral-700">
      <label className="flex items-center gap-2 text-sm">
        하위 그룹
        <select
          aria-label="하위 그룹"
          data-testid="db-sub-group-property"
          value={now?.property_id ?? ''}
          disabled={locked}
          onChange={(e) => void onSave(e.target.value === '' ? null : { property_id: e.target.value })}
          className={FIELD}
        >
          <option value="">없음</option>
          {columns.map((c) => (
            <option key={c.propertyId} value={c.propertyId}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {now !== null && (
        <SubGroupDetail
          type={columns.find((c) => c.propertyId === now.property_id)?.type}
          now={now}
          lanes={sub.lanes}
          locked={locked}
          testPrefix="db-sub-group"
          axisLabel="가로줄의 "
          hideEmptyLabel="빈 가로줄 숨기기"
          listLabel="가로줄 표시"
          onSave={onSave}
        />
      )}
    </div>
  )
}
