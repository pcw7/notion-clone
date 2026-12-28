/**
 * 열 더하기(HC-6 — `database-table.tsx` 에서 옮겼다) — 맨 뒤의 `+` 와 열 머리의 끼워 넣기(HM-1)가 같이 쓰는 명령, 새로 선 열의 포커스.
 */

import { useContext, useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react'

import { OpenToolsContext, type useScreenRouter } from './screen-router'
import { expectColumn, takeArrival } from './column-signals'
import type { PropertyPlace } from '@/lib/database/view'
import { relationOf, rollupOf, type ViewColumn } from '@/lib/database/view-columns'
import { normalizeUniqueIdPrefix } from '@/lib/database/unique-id-format'
import { isAutoMetaType, isMvpPropertyType, type AutoMetaType, type MvpPropertyType } from '@/lib/database/property-types'
import * as api from './table-api'

/** 틀린 접두사의 이유 — 저장 CHECK(0050)과 같은 규칙을 사람 말로. */
export const PREFIX_RULE = '접두사는 영숫자 2~7자입니다(비우면 번호만 보입니다).'

export function useAddColumns({
  theadRef,
  viewId,
  columns,
  setAnnouncement,
  setColumns,
  writeSchema,
  workspaceId,
  dataSourceId,
  router,
}: {
  theadRef: RefObject<HTMLTableSectionElement | null>
  viewId: string
  columns: ViewColumn[]
  setAnnouncement: (say: string) => void
  setColumns: Dispatch<SetStateAction<ViewColumn[]>>
  writeSchema: <T>(request: () => Promise<T>) => Promise<T>
  workspaceId: string
  dataSourceId: string
  router: ReturnType<typeof useScreenRouter>
}) {
  const openTools = useContext(OpenToolsContext)
  const headerButton = (propertyId: string) => theadRef.current?.querySelector<HTMLElement>(`th[data-property-id="${propertyId}"] [data-testid="db-column-menu"]`)
  // 만든 열이 그려지면 보이게 굴리고 포커스를 그 머리에 — 다시 읽어 표가 새로 선 뒤에도(`column-signals.ts`)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const arrival = takeArrival(viewId, columns)
      if (arrival === null) return
      if (arrival.say !== null) setAnnouncement(arrival.say)
      if (arrival.propertyId === null) return
      const button = headerButton(arrival.propertyId)
      button?.closest('th')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      button?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
    // 열이 바뀔 때만 본다 — `headerButton` · `setAnnouncement` 는 같은 것을 가리킨다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewId, columns])

  /** 새 열을 화면의 그 자리에 — 끼워 넣기가 아니거나 기준이 없으면 맨 뒤(서버와 같다). */
  const putNewColumns = (added: readonly ViewColumn[], place?: PropertyPlace) =>
    setColumns((current) => {
      const base = place === undefined ? -1 : current.findIndex((c) => c.propertyId === place.propertyId)
      if (base < 0) return [...current, ...added]
      const at = place?.side === 'left' ? base : base + 1
      // 같은 표의 양방향 relation 은 둘째(반대쪽)가 맨 뒤다
      return [...current.slice(0, at), ...added.slice(0, 1), ...current.slice(at), ...added.slice(1)]
    })
  /** 끼워 넣은 열은 보이게 굴리고 포커스를 둔다. */
  const expectPlaced = (propertyId: string | undefined, place?: PropertyPlace) => {
    if (place !== undefined && propertyId !== undefined) expectColumn(viewId, { propertyId, say: null })
  }

  const addColumn = async (name: string, type: MvpPropertyType | AutoMetaType, place?: PropertyPlace): Promise<string | null> => {
    const result = await writeSchema(() => api.addColumn(workspaceId, dataSourceId, name, type, undefined, place))
    if (!result.ok) return result.message
    const property = result.value
    // 이 명령은 셀 타입과 만든 · 고친 시각과 사람(PT-3)만 만든다. relation 은 `addRelationColumn` 이 다른 명령으로 만든다.
    const cellType = property.type
    if (!isMvpPropertyType(cellType) && !isAutoMetaType(cellType)) return null
    // 다시 읽지 않고 붙인다. 이미 불러온 행들을 버리면 "더 보기"로 모은 것이 사라진다.
    // 기존 행에는 이 컬럼의 값이 없으므로 빈 값으로 그려진다.
    expectPlaced(property.id, place)
    putNewColumns(
      [
        {
          propertyId: property.id,
          name: property.name,
          type: cellType,
          visible: true,
          orderKey: property.orderKey,
          width: null,
          wrap: false,
          // status 는 만드는 순간 옵션 셋이 함께 생긴다 — 스키마 응답이 싣고 온다.
          options: property.options ?? [],
        },
      ],
      place,
    )
    return null
  }

  /** relation 컬럼을 만든다. 같은 표에 양방향이면 컬럼이 **둘** 생긴다 — 서버가 짚어 준 것을 전부 붙인다. */
  const addRelationColumn = async (input: api.AddRelationInput): Promise<string | null> => {
    const result = await writeSchema(() => api.addRelation(workspaceId, dataSourceId, input))
    if (!result.ok) return result.message
    const added = result.value.flatMap((property): ViewColumn[] => {
      // 서버(`readColumns`)와 같은 함수로 읽는다 — 방금 만든 컬럼과 새로고침한 컬럼이 같게 동작하도록.
      const relation = relationOf(property.config)
      if (relation === null) return []
      return [
        {
          propertyId: property.id,
          name: property.name,
          type: 'relation',
          visible: true,
          orderKey: property.orderKey,
          width: null,
          wrap: false,
          options: [],
          relation,
        },
      ]
    })
    // 기존 행에는 이 컬럼의 값이 없다 — `readRelationValue` 가 빈 연결로 읽는다.
    expectPlaced(added[0]?.propertyId, input.place)
    putNewColumns(added, input.place)
    return null
  }

  /**
   * 고유 ID 컬럼을 만든다(2a-2). **붙이지 않고 다시 읽는다** — 있던 행이 만든 순서대로 번호를 받는데(서버가 채운다) 이 표가 들고
   * 있는 행에는 번호가 없다. 컬럼이 늘면 `page.tsx` 의 key 가 바뀌어 표가 새로 마운트되고 번호가 실린 행을 받는다. "더 보기"로
   * 모은 행은 버려진다 — 표마다 한 번 하는 구조 변경이다.
   */
  const addUniqueIdColumn = async (name: string, prefix: string, place?: PropertyPlace): Promise<string | null> => {
    // 서버와 같은 함수로 먼저 본다 — 서버의 답(`invalid_config`)은 무엇이 틀렸는지 말하지 않는다.
    if (!normalizeUniqueIdPrefix(prefix).ok) return PREFIX_RULE
    const result = await api.addColumn(workspaceId, dataSourceId, name, 'unique_id', prefix, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /** 버튼 컬럼을 만든다(5a-3) — 다시 읽는다(버튼 열은 서버가 세운다 · 고유 ID 와 같은 길). 액션은 "버튼 설정"에서. */
  const addButtonColumn = async (name: string, place?: PropertyPlace): Promise<string | null> => {
    const result = await api.addColumn(workspaceId, dataSourceId, name, 'button', undefined, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /** 검증 컬럼을 만든다(VF-2) — 소유자 사람 속성이 함께 생기므로 다시 읽는다. 낮은 요금제면 서버가 `plan_required` 로 거절한다. */
  const addVerificationColumn = async (name: string, place?: PropertyPlace): Promise<string | null> => {
    const result = await api.addColumn(workspaceId, dataSourceId, name, 'verification', undefined, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /**
   * rollup 컬럼을 만든다. 늘 하나다(반대쪽에 생기는 것이 없다).
   *
   * 값은 붙이지 않는다 — 어디에도 저장되지 않으므로 응답에 실을 것이 없다. 컬럼이 늘면 `useRollupValues` 가 그것을
   * 알아채고 **이미 불러온 행 전부**의 칸을 다시 묻는다(그 훅 머리말 ①).
   */
  const addRollupColumn = async (input: api.AddRollupInput): Promise<string | null> => {
    const result = await writeSchema(() => api.addRollup(workspaceId, dataSourceId, input))
    if (!result.ok) return result.message
    const property = result.value
    // 서버(`readColumns`)와 같은 함수로 읽는다 — 방금 만든 컬럼과 새로고침한 컬럼이 같게 동작하도록.
    const rollup = rollupOf(property.config)
    if (rollup === null) return null
    expectPlaced(property.id, input.place)
    putNewColumns(
      [
        {
          propertyId: property.id,
          name: property.name,
          type: 'rollup',
          visible: true,
          orderKey: property.orderKey,
          width: null,
          wrap: false,
          options: [],
          rollup,
        },
      ],
      input.place,
    )
    return null
  }

  /**
   * 수식 컬럼을 만든다(2i-3a). **붙이지 않고 다시 읽는다** — 계산 계획(`formulaPlan`)은 서버 렌더가 표의 속성 전부로 만든다. 컬럼이 늘면
   * `page.tsx` 의 key 가 바뀌어 표가 새로 서고 새 계획으로 계산한다(고유 ID 와 같은 길).
   */
  const addFormulaColumn = async (name: string, expression: string, place?: PropertyPlace): Promise<string | null> => {
    const result = await api.addFormula(workspaceId, dataSourceId, name, expression, place)
    if (!result.ok) return result.message
    expectPlaced(result.value.id, place)
    router.refresh()
    return null
  }

  /** "속성 추가" 폼의 명령 — 맨 뒤의 `+` 와 끼워 넣기 폼이 같이 쓴다(끼워 넣기는 `place` 를 싣는다). */
  const addCallbacks = (place?: PropertyPlace) => {
    const placed = place === undefined ? {} : { place }
    return {
      onAdd: (name: string, type: MvpPropertyType | AutoMetaType) => addColumn(name, type, place),
      onAddRelation: (input: api.AddRelationInput) => addRelationColumn({ ...input, ...placed }),
      onAddRollup: (input: api.AddRollupInput) => addRollupColumn({ ...input, ...placed }),
      onAddUniqueId: (name: string, prefix: string) => addUniqueIdColumn(name, prefix, place),
      onAddButton: (name: string) => addButtonColumn(name, place),
      onAddVerification: (name: string) => addVerificationColumn(name, place),
      onAddFormula: (name: string, expression: string) => addFormulaColumn(name, expression, place),
    }
  }

  return { openTools, headerButton, addCallbacks }
}
