'use client'

/**
 * 속성(표시) 패널 (F-04-12 · 정본 §3.6 · §3.5 [보강 P-1]) — `view-toolbar.tsx` 에서 나눔 (HC-8). "속성" 단추를 누를 때에야 읽는다(번들 예산).
 */

import { useState } from 'react'
import dynamic from 'next/dynamic'
import type { DateLook } from '@/lib/database/date-look'
import { gaugeChoice, numberFormatChoice, takesDateLook } from '@/lib/database/derived-format'
import type { ShowAs } from '@/lib/database/gauge'
import type { NumberFormat } from '@/lib/database/number-format'
import type { RollupPage } from '@/lib/database/rollup-functions'
import {
  SUB_ITEM_DISPLAYS,
  cardDisplayHint,
  SUB_ITEM_FILTER_SCOPES,
  subItemDisplayLabel,
  subItemFilterScopeLabel,
  subItemScopeCaption,
  subItemScopeHintFor,
  type SubItemDisplay,
  type SubItemFilterScope,
} from '@/lib/database/sub-item-scope'
import { subItemPairOf, type ViewColumn } from '@/lib/database/view-columns'
import { TYPE_ICON } from './cell-view'
import { DateFormatPickerLazy, NumberFormatPickerLazy, ShowAsPickerLazy } from './editors-lazy'
import { Popover } from './group-controls'

// 지운 속성 목록도 속성 패널이 설 때에야 읽는다(PR-1)
const DeletedProperties = dynamic(() => import('./deleted-properties'))

/** 패널 맨 위의 켜고 끄기 — `disabled` 는 쓰지 않는다(누른 단추가 포커스를 잃으면 Esc 가 패널을 닫지 못한다). */
function ViewSwitch({ label, testId, state, busy, onToggle }: { label: string; testId: string; state: boolean | 'mixed'; busy: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={state}
      aria-disabled={busy}
      data-testid={testId}
      onClick={() => {
        if (!busy) onToggle()
      }}
      className="flex w-full items-center gap-2 text-left text-sm"
    >
      <span aria-hidden className="flex h-4 w-4 items-center justify-center rounded border border-neutral-400 text-xs dark:border-neutral-500">
        {state === true ? '✓' : state === 'mixed' ? '−' : ''}
      </span>
      {label}
    </button>
  )
}

export default function PropertiesPanel({
  workspaceId,
  dataSourceId,
  onRestored,
  columns,
  busy,
  canEditStructure,
  onToggle,
  rollupColumns,
  onNumberFormat,
  onShowAs,
  onDateLook,
  onSubItems,
  filterScope,
  onFilterScope,
  display,
  displayKind,
  onDisplay,
  onDependencies,
  wrapAll,
  lines,
  onClose,
}: {
  workspaceId: string
  dataSourceId: string
  /** 지운 속성을 되살린 뒤 — 서버 렌더를 다시 받는다(컬럼 · 셀 값). */
  onRestored: () => void
  columns: ViewColumn[]
  busy: boolean
  /** 표의 구조를 고칠 수 있나 — 아니면 하위 항목 · 종속 관계의 스위치와 "지운 속성"이 서지 않는다(나만 보는 뷰의 속성 패널은 보이기 · 표시 방식만 연다 — OV-2). */
  canEditStructure: boolean
  onToggle: (propertyId: string, visible: boolean) => Promise<boolean>
  /** 롤업의 상태(DF-2) — 결과가 수 · 날짜인지, 물려받는 형식이 무엇인지. */
  rollupColumns: RollupPage['columns']
  /** 숫자 · 수식 · 롤업의 표시 형식(NF-1 · DF-2) — 표 머리가 없는 보드 · 갤러리에서도 고른다. 표의 구조를 고칠 수 있을 때만 선다. */
  onNumberFormat: (propertyId: string, format: NumberFormat | null) => Promise<boolean>
  onShowAs: (propertyId: string, showAs: ShowAs | null) => Promise<boolean>
  /** 날짜 · 만든 · 고친 시각의 표시 형식(DF-1) — 이 뷰의 설정이라 보이기와 같은 권한이다. */
  onDateLook: (propertyId: string, look: DateLook) => Promise<boolean>
  /** 하위 항목 켜기 · 끄기(2b-2). 끄면 짝은 일반 relation 으로 남는다(연결은 그대로). */
  onSubItems: (on: boolean) => Promise<boolean>
  /** 하위 항목의 표시 범위(P-2) — 하위 항목을 펴는 표 · 목록에만 온다. 없으면 고르개를 세우지 않는다. */
  filterScope?: SubItemFilterScope
  onFilterScope: (scope: SubItemFilterScope) => Promise<boolean>
  /** 하위 항목의 표시 방식(P-3) — 표시 범위가 올 때만 고르개가 선다. */
  display: SubItemDisplay
  /** 표시 고르개의 종류 — 표 · 목록(토글로 중첩 · 평평한 목록 + 범위) · 카드 뷰(카드 속성 · 평평한 목록 — K-1) · 없음. */
  displayKind: 'tree' | 'card' | null
  onDisplay: (display: SubItemDisplay) => Promise<boolean>
  /** 종속 관계 켜기 · 끄기(2b-3). 날짜는 옮기지 않는다. */
  onDependencies: (on: boolean) => Promise<boolean>
  /** 모든 열 줄바꿈(WR-1) — 표 모양에만 온다. */
  wrapAll?: { state: boolean | 'mixed'; onToggle: () => void }
  /** 세로 구분선(VL-1) — 표 모양에만 온다. */
  lines?: { state: boolean; onToggle: () => void }
  onClose: () => void
}) {
  const subItemsOn = subItemPairOf(columns) !== null
  const dependenciesOn = columns.some((c) => c.type === 'relation' && c.relation.dependencies === 'blocked_by')
  // 고르개를 펼친 숫자 · 날짜 속성(NF-1 · DF-1)
  const [formatting, setFormatting] = useState<string | null>(null)
  // "숫자 형식" 이 서는 열과 지금 값(DF-2) — 표 머리와 같은 함수
  const numberChoices = new Map(columns.map((c) => [c.propertyId, numberFormatChoice(c, rollupColumns[c.propertyId])]))
  // 막대 · 고리(NG-1)를 고를 수 있는 열과 지금 설정
  const gaugeChoices = new Map(columns.map((c) => [c.propertyId, gaugeChoice(c, rollupColumns[c.propertyId])]))
  return (
    <Popover label="속성" testId="db-properties-panel" onClose={onClose}>
      {(wrapAll !== undefined || lines !== undefined) && (
        <div className="mb-1 flex flex-col gap-1 border-b border-neutral-200 pb-2 dark:border-neutral-800">
          {wrapAll !== undefined && <ViewSwitch label="모든 열 줄바꿈" testId="db-wrap-all" state={wrapAll.state} busy={busy} onToggle={wrapAll.onToggle} />}
          {lines !== undefined && <ViewSwitch label="세로 구분선" testId="db-vertical-lines" state={lines.state} busy={busy} onToggle={lines.onToggle} />}
        </div>
      )}
      <ul className="flex flex-col gap-1">
        {columns.map((column) => (
          <li key={column.propertyId}>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={column.visible}
                // 제목은 숨길 수 없다(F-04-12). 서버도 막는다(`title_required`).
                disabled={busy || column.type === 'title'}
                onChange={(e) => void onToggle(column.propertyId, e.target.checked)}
                data-testid="db-property-toggle"
                data-property-id={column.propertyId}
              />
              <span aria-hidden className="w-5 text-neutral-400">
                {TYPE_ICON[column.type]}
              </span>
              {column.name}
              {column.type === 'title' && <span className="text-xs text-neutral-400">항상 보임</span>}
            </label>
            {canEditStructure && numberChoices.get(column.propertyId) != null && (
              <>
                <button
                  type="button"
                  aria-expanded={formatting === column.propertyId}
                  aria-label={`${column.name} 숫자 형식`}
                  data-testid="db-property-number-format"
                  data-property-id={column.propertyId}
                  onClick={() => setFormatting((now) => (now === column.propertyId ? null : column.propertyId))}
                  className="ml-12 rounded px-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  숫자 형식 ▾
                </button>
                {formatting === column.propertyId && (
                  <NumberFormatPickerLazy
                    choice={numberChoices.get(column.propertyId)!}
                    busy={busy}
                    onPick={(format) => {
                      if (format === numberChoices.get(column.propertyId)!.value) setFormatting(null)
                      else void onNumberFormat(column.propertyId, format).then((ok) => ok && setFormatting(null))
                    }}
                  />
                )}
              </>
            )}
            {canEditStructure && gaugeChoices.get(column.propertyId) != null && (
              <>
                <button
                  type="button"
                  aria-expanded={formatting === `show:${column.propertyId}`}
                  aria-label={`${column.name} 보이기`}
                  data-testid="db-property-show-as"
                  data-property-id={column.propertyId}
                  onClick={() => setFormatting((now) => (now === `show:${column.propertyId}` ? null : `show:${column.propertyId}`))}
                  className={`${numberChoices.get(column.propertyId) != null ? 'ml-2' : 'ml-12'} rounded px-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800`}
                >
                  보이기 ▾
                </button>
                {/* 골라도 접지 않는다 — 색 · 나눌 값을 이어 고른다 */}
                {formatting === `show:${column.propertyId}` && (
                  <ShowAsPickerLazy gauge={gaugeChoices.get(column.propertyId)!} busy={busy} onShowAs={(showAs) => onShowAs(column.propertyId, showAs)} />
                )}
              </>
            )}
            {takesDateLook(column, rollupColumns[column.propertyId]) && (
              <>
                <button
                  type="button"
                  aria-expanded={formatting === column.propertyId}
                  aria-label={`${column.name} 날짜 형식`}
                  data-testid="db-property-date-format"
                  data-property-id={column.propertyId}
                  onClick={() => setFormatting((now) => (now === column.propertyId ? null : column.propertyId))}
                  className="ml-12 rounded px-1 text-sm text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                >
                  날짜 형식 ▾
                </button>
                {/* 골라도 접지 않는다 — 날짜 · 시간 형식을 이어 고른다 */}
                {formatting === column.propertyId && <DateFormatPickerLazy value={column} busy={busy} onPick={(look) => void onDateLook(column.propertyId, look)} />}
              </>
            )}
          </li>
        ))}
      </ul>
      {/* 하위 항목(2b-2 · F-03-18) — 데이터베이스 설정이다. 켜면 "상위 항목" · "하위 항목" 속성이 생기고 표 · 목록이 트리가 된다. 표의 구조라
          나만 보는 뷰에서도 구조를 고칠 수 있는 사람에게만 선다(OV-2). */}
      {canEditStructure && (
        <label className="mt-1 flex items-center gap-2 border-t border-neutral-200 pt-2 text-sm dark:border-neutral-800">
          <input
            type="checkbox"
            checked={subItemsOn}
            disabled={busy}
            onChange={(e) => void onSubItems(e.target.checked)}
            data-testid="db-subitems-switch"
          />
          하위 항목
          <span className="text-xs text-neutral-400">{subItemsOn ? '끄면 일반 관계형 속성으로 남습니다' : '행 안에 행을 둡니다'}</span>
        </label>
      )}
      {/* 하위 항목의 표시 방식(P-3 · 정본 §3.5 [보강 P-1] ⑦) — 토글로 중첩 · 평평한 목록. 뷰의 공유 설정이다. */}
      {subItemsOn && displayKind !== null && (
        <label className="flex items-center gap-2 pl-6 text-sm">
          표시
          <select
            value={display}
            disabled={busy}
            onChange={(e) => void onDisplay(e.target.value as SubItemDisplay)}
            data-testid="db-subitems-display"
            className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
          >
            {SUB_ITEM_DISPLAYS.map((d) => (
              <option key={d} value={d}>
                {subItemDisplayLabel(d, displayKind === 'card')}
              </option>
            ))}
          </select>
        </label>
      )}
      {subItemsOn && displayKind === 'card' && (
        <span className="pl-6 text-xs text-neutral-400" data-testid="db-subitems-display-hint">
          {cardDisplayHint(display)}
        </span>
      )}
      {/* 하위 항목의 표시 범위(P-2 · 정본 §3.5 [보강 P-1]) — 필터를 거는 층(평평한 목록이면 들어오는 행 — "포함"). 뷰의 공유 설정이다. */}
      {subItemsOn && filterScope !== undefined && (
        <label className="flex flex-col gap-1 pl-6 text-sm">
          <span className="flex items-center gap-2">
            <span data-testid="db-subitems-filter-scope-caption">{subItemScopeCaption(display)}</span>
            <select
              value={filterScope}
              disabled={busy}
              onChange={(e) => void onFilterScope(e.target.value as SubItemFilterScope)}
              data-testid="db-subitems-filter-scope"
              className="rounded border border-neutral-200 bg-white px-1.5 py-0.5 text-sm dark:border-neutral-700 dark:bg-neutral-900"
            >
              {SUB_ITEM_FILTER_SCOPES.map((scope) => (
                <option key={scope} value={scope}>
                  {subItemFilterScopeLabel(scope)}
                </option>
              ))}
            </select>
          </span>
          <span className="text-xs text-neutral-400" data-testid="db-subitems-filter-scope-hint">
            {subItemScopeHintFor(display, filterScope)}
          </span>
        </label>
      )}
      {/* 종속 관계(2b-3 · F-03-18) — "선행 작업" · "후행 작업" 속성이 생긴다. 서로를 막는 순환은 거부한다. */}
      {canEditStructure && (
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={dependenciesOn}
            disabled={busy}
            onChange={(e) => void onDependencies(e.target.checked)}
            data-testid="db-dependencies-switch"
          />
          종속 관계
          <span className="text-xs text-neutral-400">{dependenciesOn ? '끄면 일반 관계형 속성으로 남습니다' : '작업 사이의 선후를 둡니다'}</span>
        </label>
      )}
      {/* 지운 속성(PR-1 · F-03-02) — 이 패널이 서야 읽는 조각이다(번들 예산). 속성을 고칠 수 있는 사람에게만 선다(나만 보는 뷰의 패널에도 구조 권한이 없으면 없다 — OV-2). */}
      {canEditStructure && <DeletedProperties workspaceId={workspaceId} dataSourceId={dataSourceId} onRestored={onRestored} />}
    </Popover>
  )
}
