'use client'

/**
 * 도구줄의 "그룹"을 가리키는 안내 — 데이터베이스 화면과 본문 안의 데이터베이스가 같이 쓴다 (IB-3 · IB-5a · F-04-11)
 *
 * 본문의 도구줄은 접혀 있을 수 있어, 그때만 펴고 그룹 패널까지 여는 단추가 함께 선다(`OpenGroupToolsContext`).
 */

import { useContext } from 'react'

import { OpenGroupToolsContext } from './screen-router'

export function OpenGroupToolsButton() {
  const open = useContext(OpenGroupToolsContext)
  if (open === null) return null
  return (
    <button type="button" data-testid="db-group-hidden-open" onClick={open} className="ml-1 rounded px-1 underline underline-offset-2 hover:bg-neutral-100 dark:hover:bg-neutral-800">
      그룹 열기
    </button>
  )
}

/** 그룹 속성이 지워진 보드(`not_grouped`) — 저절로 다른 속성을 고르지 않는다. */
export function BoardNeedsGroup({ canEdit }: { readonly canEdit: boolean }) {
  return (
    <p className="px-2 text-sm text-neutral-500" data-testid="db-board-needs-group">
      이 보드의 그룹 속성이 지워졌습니다.{' '}
      {canEdit ? '도구줄의 "그룹"에서 그룹 기준을 다시 고르세요.' : '고칠 수 있는 사람이 그룹 기준을 다시 골라야 합니다.'}
      {canEdit && <OpenGroupToolsButton />}
    </p>
  )
}
