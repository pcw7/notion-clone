'use client'

/**
 * 속성(컬럼) 추가 — F-03-02 · F-03-10(관계형) · F-03-11(롤업)
 *
 * 표 머리 오른쪽 끝의 `+`. 이름과 유형을 받아 맨 뒤에 붙인다(`addProperty` 가 맨 뒤에
 * 붙이는 것과 같은 자리). `title` 은 고를 수 없다 — 표마다 정확히 하나다(불변식 P1).
 *
 * 이 버튼은 `edit_structure` 가 있을 때만 그려진다(표가 정한다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 관계형은 다른 명령이다 (relation 5b-2조각)
 * ──────────────────────────────────────────────────────────────────────
 *
 * relation 은 셀 타입이 아니고(`APP_PROPERTY_TYPES` 머리말) 만드는 데 **대상 표**가 필요하다 — 그래서 `onAdd` 가 아니라
 * `onAddRelation` 으로 나간다(`POST …/relations`). 유형에서 "관계형"을 고르면 세 가지가 더 보인다:
 *
 *   연결할 데이터베이스   볼 수 있는 표만(`GET …/databases`). "관계형"을 **고를 때** 읽는다 — 폼을 열 때마다 읽지 않는다.
 *   반대쪽에도 표시       양방향. 대상 표에 역방향 속성이 **따로** 생긴다 — 그 이름을 받는다. 대상 표의 `edit_structure` 가
 *                         없으면 서버가 거부하고(`forbidden`) **아무것도 만들지 않는다**(HANDOFF §3.2-31).
 *   하나만 연결           `limit: 'one'`. 고르면 있던 연결이 그것으로 바뀐다.
 *
 * 같은 표를 고르고 "반대쪽에도 표시"를 끄면 속성 하나가 양쪽으로 동작한다(자기 짝) — 서버가 정한다. 이 폼은 그 네 모양을
 * 따로 설명하지 않는다: 고른 대로 보내고, 생긴 컬럼을 그린다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 롤업은 3단이다 — 관계 → 속성 → 계산 (rollup 5c-2조각)
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-03-11 시나리오 그대로다. **관계가 먼저인 이유**는 그것이 대상 표를 정하기 때문이다 — 무엇을 모을 수 있는지(대상 표의
 * 프로퍼티)도, 어떤 계산이 되는지(그 프로퍼티의 타입)도 거기서 나온다. 그래서 관계를 고르면 그 표의 스키마를 읽고
 * (`GET …/properties` — 볼 수 있을 때만), 속성을 고르면 그 타입이 고를 수 있는 함수만 남긴다(`rollupFunctionsFor`).
 *
 * 관계형 속성이 하나도 없으면 만들 수 없다 — 먼저 만들라고 말한다. rollup 은 relation 위에서만 성립한다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * ID 는 표에 하나다 (고유 ID 2a-2조각)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 이미 ID 속성이 보이면 유형 목록에서 뺀다(불변식 U1 — 서버도 `unique_id_exists` 로 막는다. 숨긴 ID 는 이 표가 모르므로 그때는
 * 서버의 답을 그대로 보인다). 고르면 접두사 칸이 선다 — 비워도 된다(번호만 보인다). 만들면 있던 행이 만든 순서대로 번호를
 * 받으므로 화면은 붙이지 않고 **다시 읽는다**(`onAddUniqueId` — 표가 그 일을 한다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 수식은 식을 받는다 (수식 2i-3a조각)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 고르면 식 편집기가 선다(`formula-editor.tsx` — 치는 동안 같은 함수로 검사 · 첫 행 미리보기 · 속성 · 함수 넣기 · 2i-3b). 화면의 검사가
 * 틀렸다면 "추가"를 막는다. 서버도 식을 읽고(고리 · 깊이까지) 틀리면 이유와 몇 번째 글자인지를 돌려준다(폼이 그대로 보인다 · 식은
 * 지우지 않는다). 만들면 다시 읽는다(`onAddFormula` — 계산 계획이 새로 서야 한다). 계산 계획이 없는 표에는 "수식"이 서지 않는다.
 */

import { useEffect, useMemo, useRef, useState } from 'react'

import { AUTO_META_TYPES, MVP_PROPERTY_TYPES, type AutoMetaType, type MvpPropertyType } from '@/lib/database/property-types'
import { DEFAULT_ROLLUP_FUNCTION, ROLLUP_FUNCTION_LABEL, resolveRollupSource, type RollupFunction } from '@/lib/database/rollup-functions'
import type { PropertySummary } from '@/lib/database/property-schema'
import * as api from './table-api'
import * as panelsApi from './table-api-panels'
import { TYPE_ICON, TYPE_LABEL } from './cell-view'
import { FormulaEditorLazy as FormulaEditor } from './editors-lazy'
import { checkFormulaDraft, type FormulaPlan } from '@/lib/database/formula-plan'
import { AnchoredLayer } from '../../anchored-layer'
import { useDatabaseSearch } from './use-database-search'

type AddableType = Exclude<MvpPropertyType, 'title'> | AutoMetaType | 'relation' | 'rollup' | 'unique_id' | 'formula' | 'button' | 'verification'

const ADDABLE_TYPES: readonly AddableType[] = [
  ...MVP_PROPERTY_TYPES.filter((t): t is Exclude<MvpPropertyType, 'title'> => t !== 'title'),
  // 만든 · 고친 시각과 사람(PT-3) — 칸이 없다. 만들면 행 페이지 블록의 값을 보여 준다
  ...AUTO_META_TYPES,
  'relation',
  'rollup',
  'formula',
  'unique_id',
  // 버튼(자동화 5a-3) — 만들면 액션 0개. "버튼 설정"(열 머리 메뉴)에서 액션을 더한다.
  'button',
  // 검증(VF-2) — 낮은 요금제에서도 목록에 선다. 만들면 서버가 `plan_required` 로 거절하고 폼이 그 말을 보인다. 표에 하나뿐이다.
  'verification',
]

/** 이 표의 relation 컬럼 — rollup 이 탈 수 있는 것. 대상 표는 그 config 가 정한다. */
export type RelationChoice = {
  readonly propertyId: string
  readonly name: string
  readonly targetDataSourceId: string
}

const FIELD =
  'rounded border border-neutral-300 bg-transparent px-2 py-1 text-sm text-neutral-900 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:text-neutral-100'

export function AddColumn({
  workspaceId,
  dataSourceId,
  tableName,
  relations,
  hasUniqueId,
  hasVerification,
  onAdd,
  onAddRelation,
  onAddRollup,
  onAddUniqueId,
  onAddFormula,
  onAddButton,
  onAddVerification,
  formulaPlan,
  previewCells,
  defaultOpen = false,
  insert,
}: {
  /**
   * 열 머리 곁의 "왼쪽 · 오른쪽에 속성 추가"(HM-1) — 있으면 `+` 단추 없이 폼만 선다(닫으면 `onClose` · "닫기" 단추가 함께 선다). 자리는 부르는
   * 쪽의 콜백이 싣는다.
   */
  insert?: { readonly side: 'left' | 'right'; readonly onClose: (made: boolean) => void }
  /** 연 채로 마운트한다 — 지연 로드한 몸이 껍데기(`column-controls-lazy.tsx`)의 누름을 이어받는다(BD-4). */
  defaultOpen?: boolean
  workspaceId: string
  /** 이 표. 대상 목록에서 "이 표"를 짚어 주는 데만 쓴다. */
  dataSourceId: string
  /** 역방향 속성 이름의 기본값 — 대상 표에서 보면 그 칸은 "이 표의 행들"이다. */
  tableName: string
  /** rollup 이 탈 수 있는 관계. 비어 있으면 "먼저 관계형 속성을 만드세요". */
  relations: readonly RelationChoice[]
  /** 이 표에 ID 속성이 이미 보인다 — 유형 목록에서 뺀다(U1). */
  hasUniqueId: boolean
  /** 이 표에 검증 속성이 이미 보인다 — 유형 목록에서 뺀다(표에 하나 · 서버도 `verification_exists`). */
  hasVerification: boolean
  /** 실패하면 사람이 읽을 이유를, 성공하면 `null` 을 돌려준다. */
  onAdd: (name: string, type: MvpPropertyType | AutoMetaType) => Promise<string | null>
  onAddRelation: (input: api.AddRelationInput) => Promise<string | null>
  onAddRollup: (input: api.AddRollupInput) => Promise<string | null>
  onAddUniqueId: (name: string, prefix: string) => Promise<string | null>
  onAddFormula: (name: string, expression: string) => Promise<string | null>
  /** 버튼 속성을 만든다(5a-3) — 표가 다시 읽는다(버튼 열은 서버가 세운다). */
  onAddButton: (name: string) => Promise<string | null>
  /** 검증 속성을 만든다(VF-2) — 소유자 사람 속성이 함께 생기므로 표가 다시 읽는다. */
  onAddVerification: (name: string) => Promise<string | null>
  /** 수식의 계산 계획(2i-3b) — 편집기가 표의 속성을 읽는다. 없으면 "수식"이 서지 않는다. */
  formulaPlan: FormulaPlan | null
  /** 미리보기에 쓸 첫 행의 칸. 행이 없으면 null(결과 타입만 보인다). */
  previewCells: Readonly<Record<string, unknown>> | null
}) {
  const [open, setOpen] = useState(defaultOpen)
  const [name, setName] = useState('')
  const [type, setType] = useState<AddableType>('rich_text')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)

  // 롤업
  const [relationId, setRelationId] = useState('')
  /** 고른 관계의 대상 표의 프로퍼티. `null` 이면 아직 읽는 중이거나 읽지 못했다. */
  const [targets, setTargets] = useState<readonly PropertySummary[] | null>(null)
  const [targetPropId, setTargetPropId] = useState('')
  const [fn, setFn] = useState<RollupFunction>(DEFAULT_ROLLUP_FUNCTION)

  // 관계형
  // 대상 표 — 폼이 열려 있고 "관계형"일 때 읽는다. 표가 많으면(상한 200) 이름으로 찾는다(RL-1)
  const [target, setTarget] = useState('')
  const targetSelectRef = useRef<HTMLSelectElement>(null)
  const [twoWay, setTwoWay] = useState(false)
  const [inverseName, setInverseName] = useState(tableName)
  const [limitOne, setLimitOne] = useState(false)
  // 표마다 "구조를 고칠 수 있나"(10n-49 · HANDOFF §3.2-293) — 대상을 고를 때 한 번 묻는다. 모르는 동안은 막지 않는다(서버가 다시 묻는다)
  const [structureOf, setStructureOf] = useState<Readonly<Record<string, boolean>>>({})

  // 고유 ID
  const [prefix, setPrefix] = useState('')

  // 수식
  const [expression, setExpression] = useState('')

  useEffect(() => {
    if (open) nameRef.current?.focus()
  }, [open])

  const search = useDatabaseSearch(workspaceId, open && type === 'relation')
  const databases = search.databases

  const close = (made = false) => {
    setOpen(false)
    search.setQuery('')
    setName('')
    setType('rich_text')
    setError(null)
    setTarget('')
    setTwoWay(false)
    setInverseName(tableName)
    setLimitOne(false)
    setRelationId('')
    setTargets(null)
    setTargetPropId('')
    setFn(DEFAULT_ROLLUP_FUNCTION)
    setPrefix('')
    setExpression('')
    insert?.onClose(made)
  }
  const label = insert === undefined ? '속성 추가' : insert.side === 'left' ? '왼쪽에 속성 추가' : '오른쪽에 속성 추가'

  /** 고른 관계의 **대상 표**의 프로퍼티를 읽는다. 볼 수 없는 표면 빈 목록이다(그 표의 내용을 알려 주지 않는다). */
  const loadTargets = async (choice: RelationChoice | undefined) => {
    setTargets(null)
    setTargetPropId('')
    if (choice === undefined) return
    const result = await panelsApi.readProperties(workspaceId, choice.targetDataSourceId)
    if (!result.ok) {
      setError(result.message)
      setTargets([])
      return
    }
    setTargets(result.value)
  }

  const pickType = async (next: AddableType) => {
    setType(next)
    setError(null)
    if (next === 'rollup') {
      // 관계가 대상 표를 정한다 — 고르는 순간 그 표의 스키마를 읽는다(머리말).
      await loadTargets(relations.find((r) => r.propertyId === relationId) ?? relations[0])
      return
    }
  }

  // 고르지 않았거나 고른 표가 지금 목록(검색 결과)에 없으면 첫 표다 — `<select>` 가 그렇게 보이므로 보내는 값도 그래야 한다.
  const targetId = databases?.some((d) => d.dataSourceId === target) ? target : (databases?.[0]?.dataSourceId ?? '')
  const isRelation = type === 'relation'

  // "반대쪽에도 표시"는 대상 표에 속성을 만든다 — 그 표의 구조를 고칠 수 없으면 미리 끈다(10n-49). 같은 표는 묻지 않는다(이 폼을 연 사람은 고칠 수 있다)
  const asksStructure = isRelation && targetId !== '' && targetId !== dataSourceId
  useEffect(() => {
    if (!asksStructure || Object.hasOwn(structureOf, targetId)) return
    let live = true
    void panelsApi.canEditStructureOf(workspaceId, targetId).then((result) => {
      if (live) setStructureOf((current) => ({ ...current, [targetId]: result.ok && result.value }))
    })
    return () => {
      live = false
    }
  }, [asksStructure, structureOf, targetId, workspaceId])
  const twoWayBlocked = asksStructure && structureOf[targetId] === false
  const sendsTwoWay = twoWay && !twoWayBlocked

  // ── 롤업: 관계 → 속성 → 계산 ──
  // 고르지 않았으면 각 목록의 첫째다(`<select>` 가 그렇게 보인다).
  const isRollup = type === 'rollup'
  // 모을 수 있는 것은 **셀 타입**뿐이다 — relation · rollup · 사람은 안 된다(rollup 의 rollup 금지 · 정본). 계산은 대상 타입이 고를 수
  // 있는 것만 — 서버가 같은 규칙으로 다시 검사한다. 관계 · 대상 바꾸기(10n-39)와 같은 함수다(`resolveRollupSource`).
  const source = resolveRollupSource({ relations, relationId, targets, targetId: targetPropId, fn })
  const relation = source.relation
  const targetChoices = source.targetChoices
  const targetProp = source.target
  const functions = source.functions
  const chosenFn = source.target === undefined ? DEFAULT_ROLLUP_FUNCTION : source.fn

  // ── 수식: 치는 동안 같은 함수로 검사한다 ──
  const formulaCheck = useMemo(
    () => (formulaPlan === null ? null : checkFormulaDraft(formulaPlan, expression, { previewCells })),
    [formulaPlan, expression, previewCells],
  )

  const incomplete =
    name.trim() === '' ||
    (isRelation && (targetId === '' || (sendsTwoWay && inverseName.trim() === ''))) ||
    (isRollup && (relation === undefined || targetProp === undefined)) ||
    (type === 'formula' && formulaCheck?.kind !== 'ok')

  return (
    <div className={insert === undefined ? 'relative' : 'absolute inset-x-0 bottom-0'}>
      {insert === undefined && (
        <button
          type="button"
          data-testid="db-add-column"
          aria-label="속성 추가"
          aria-expanded={open}
          title="속성 추가"
          onClick={() => (open ? close(false) : setOpen(true))}
          className="w-full rounded px-2 text-base text-neutral-400 hover:bg-neutral-100 dark:hover:bg-neutral-800"
        >
          +
        </button>
      )}

      {open && (
        <AnchoredLayer align="end">
        <form
          role="dialog"
          aria-label={label}
          data-testid="db-add-column-form"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              close()
            }
          }}
          onSubmit={async (e) => {
            e.preventDefault()
            if (incomplete || busy) return
            setBusy(true)
            const failure =
              type === 'unique_id'
                ? await onAddUniqueId(name, prefix)
                : type === 'button'
                ? await onAddButton(name)
                : type === 'verification'
                ? await onAddVerification(name)
                : type === 'formula'
                ? await onAddFormula(name, expression)
                : type === 'rollup'
                ? await onAddRollup({
                    name,
                    relationPropertyId: relation?.propertyId ?? '',
                    targetPropertyId: targetProp?.id ?? '',
                    function: chosenFn,
                  })
                : type === 'relation'
                ? await onAddRelation({
                    name,
                    targetDataSourceId: targetId,
                    ...(sendsTwoWay ? { twoWay: { name: inverseName } } : {}),
                    ...(limitOne ? { limit: 'one' as const } : {}),
                  })
                : await onAdd(name, type)
            setBusy(false)
            if (failure === null) close(true)
            else setError(failure)
          }}
          className={`flex ${
            type === 'formula' ? 'w-80' : 'w-64'
          } flex-col gap-2 popover-surface p-3 text-left font-normal`}
        >
          <input
            ref={nameRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="속성 이름"
            aria-label="속성 이름"
            maxLength={200}
            className={FIELD}
          />
          <select
            value={type}
            onChange={(e) => void pickType(e.target.value as AddableType)}
            aria-label="속성 유형"
            className={FIELD}
          >
            {ADDABLE_TYPES.filter((t) => (t !== 'unique_id' || !hasUniqueId) && (t !== 'verification' || !hasVerification) && (t !== 'formula' || formulaPlan !== null)).map((t) => (
              <option key={t} value={t}>
                {TYPE_ICON[t]} {TYPE_LABEL[t]}
              </option>
            ))}
          </select>

          {isRelation && (
            <>
              {/* 이름으로 찾기(RL-1) — 서버가 거른다(상한 200 밖의 표도 찾는다). Enter 는 폼을 보내지 않고 아래 목록으로 간다 · ↓ 도 같다 */}
              <input
                type="search"
                value={search.query}
                onChange={(e) => search.setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.key === 'Enter' || e.key === 'ArrowDown') && !e.nativeEvent.isComposing) {
                    e.preventDefault()
                    targetSelectRef.current?.focus()
                  }
                }}
                placeholder="데이터베이스 이름으로 찾기"
                aria-label="연결할 데이터베이스 검색"
                data-testid="db-relation-target-search"
                autoComplete="off"
                className={FIELD}
              />
              <select
                ref={targetSelectRef}
                value={targetId}
                onChange={(e) => setTarget(e.target.value)}
                disabled={databases === null || databases.length === 0}
                aria-label="연결할 데이터베이스"
                data-testid="db-relation-target"
                className={FIELD}
              >
                {databases === null && <option value="">불러오는 중…</option>}
                {databases !== null && databases.length === 0 && (
                  <option value="">{search.query.trim() === '' ? '연결할 데이터베이스가 없습니다' : '맞는 데이터베이스가 없습니다'}</option>
                )}
                {(databases ?? []).map((d) => (
                  <option key={d.dataSourceId} value={d.dataSourceId}>
                    {/* `<option>` 은 글자만 담는다 — 표의 아이콘(8c-3b)이 이모지면 이름 앞의 글자다. 이미지 · 없으면 이름만(그림은 못 싣는다). */}
                    {d.icon?.type === 'emoji' ? `${d.icon.emoji} ` : ''}
                    {d.name}
                    {/* 데이터베이스가 data source 를 여럿 가지면 항목은 소스마다 하나다(8e-1) — 소스 이름으로 가른다. */}
                    {d.sourceName !== null ? ` · ${d.sourceName}` : ''}
                    {d.dataSourceId === dataSourceId ? ' (이 표)' : ''}
                  </option>
                ))}
              </select>
              {search.capped && (
                <p data-testid="db-relation-target-capped" className="text-xs text-neutral-500">
                  표가 많아 일부만 보입니다 — 이름으로 찾아 좁히세요
                </p>
              )}

              <label className="flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                <input
                  type="checkbox"
                  checked={sendsTwoWay}
                  disabled={twoWayBlocked}
                  onChange={(e) => setTwoWay(e.target.checked)}
                  data-testid="db-relation-twoway"
                  // 반대쪽 구조 권한을 묻는 상태(FX-11 진단) — 답이 오기 전에는 막지 않는다(서버가 만들 때 다시 묻는다)
                  data-structure={!asksStructure ? 'none' : structureOf[targetId] === undefined ? 'pending' : structureOf[targetId] ? 'ok' : 'blocked'}
                />
                반대쪽에도 표시
              </label>
              {twoWayBlocked && (
                <p data-testid="db-relation-twoway-blocked" className="text-xs text-neutral-500">
                  그 표의 구조를 고칠 수 없어(권한 또는 잠금) 반대쪽에 속성을 만들 수 없습니다
                </p>
              )}
              {sendsTwoWay && (
                <input
                  value={inverseName}
                  onChange={(e) => setInverseName(e.target.value)}
                  placeholder="반대쪽 속성 이름"
                  aria-label="반대쪽 속성 이름"
                  data-testid="db-relation-inverse-name"
                  maxLength={200}
                  className={FIELD}
                />
              )}

              <label className="flex items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                <input
                  type="checkbox"
                  checked={limitOne}
                  onChange={(e) => setLimitOne(e.target.checked)}
                  data-testid="db-relation-limit-one"
                />
                하나만 연결
              </label>
            </>
          )}

          {type === 'unique_id' && (
            <>
              <input
                value={prefix}
                onChange={(e) => setPrefix(e.target.value)}
                placeholder="접두사(선택) — 예: TASK"
                aria-label="ID 접두사"
                data-testid="db-unique-id-prefix"
                maxLength={7}
                autoComplete="off"
                className={FIELD}
              />
              <p className="text-xs text-neutral-500">영숫자 2~7자 · 대문자로 보입니다. 있던 행은 만든 순서대로 번호를 받습니다.</p>
            </>
          )}

          {type === 'formula' && formulaPlan !== null && formulaCheck !== null && (
            <FormulaEditor plan={formulaPlan} value={expression} onChange={setExpression} check={formulaCheck} />
          )}

          {isRollup &&
            (relations.length === 0 ? (
              <p data-testid="db-rollup-no-relation" className="text-xs text-neutral-500">
                먼저 관계형 속성을 만드세요. 롤업은 관계를 타고 값을 모읍니다.
              </p>
            ) : (
              <>
                <select
                  value={relation?.propertyId ?? ''}
                  onChange={(e) => {
                    setRelationId(e.target.value)
                    void loadTargets(relations.find((r) => r.propertyId === e.target.value))
                  }}
                  aria-label="관계"
                  data-testid="db-rollup-relation"
                  className={FIELD}
                >
                  {relations.map((r) => (
                    <option key={r.propertyId} value={r.propertyId}>
                      {r.name}
                    </option>
                  ))}
                </select>

                <select
                  value={targetProp?.id ?? ''}
                  onChange={(e) => setTargetPropId(e.target.value)}
                  disabled={targets === null || targetChoices.length === 0}
                  aria-label="모을 속성"
                  data-testid="db-rollup-target"
                  className={FIELD}
                >
                  {targets === null && <option value="">불러오는 중…</option>}
                  {targets !== null && targetChoices.length === 0 && <option value="">모을 수 있는 속성이 없습니다</option>}
                  {targetChoices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>

                <select
                  value={chosenFn}
                  onChange={(e) => setFn(e.target.value as RollupFunction)}
                  disabled={functions.length === 0}
                  aria-label="계산"
                  data-testid="db-rollup-function"
                  className={FIELD}
                >
                  {functions.map((f) => (
                    <option key={f} value={f}>
                      {ROLLUP_FUNCTION_LABEL[f]}
                    </option>
                  ))}
                </select>
              </>
            ))}

          <div className="flex justify-end gap-1">
            {insert !== undefined && (
              <button type="button" data-testid="db-insert-column-close" onClick={() => close()} className="rounded px-2 py-1 text-sm text-neutral-500">
                닫기
              </button>
            )}
            {/* `aria-disabled` — 보내는 동안 끄면 포커스가 사라져 Esc 가 닿지 않는다. 다시 보내기는 onSubmit 이 거른다 */}
            <button
              type="submit"
              disabled={incomplete}
              aria-disabled={busy || undefined}
              className="rounded-md border border-neutral-300 px-3 py-1 text-sm text-neutral-900 disabled:opacity-40 aria-disabled:opacity-40 dark:border-neutral-700 dark:text-neutral-100"
            >
              {busy ? '추가하는 중…' : '추가'}
            </button>
          </div>
          {(error ?? (isRelation ? search.error : null)) && (
            <p role="alert" className="text-xs text-red-600">
              {error ?? search.error}
            </p>
          )}
        </form>
        </AnchoredLayer>
      )}
    </div>
  )
}
