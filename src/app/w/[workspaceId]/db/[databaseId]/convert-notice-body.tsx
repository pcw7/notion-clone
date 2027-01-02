'use client'

/**
 * 타입 바꾸기의 결과와 "되돌리기" (UC-1 · F-03-14) — 모양은 행을 휴지통으로 보낸 안내(RW-1 · `UndoNotice`)와 같다. 되돌리기는 원래
 * 타입으로 바꾸기다 — 누르기 전에 서버에 아직 풀 수 있는지 묻는다(그사이 다른 곳에서 바뀌었으면 보통의 변환이 되어 버린다).
 */

import { useState } from 'react'

import { TYPE_LABEL } from '@/lib/database/property-type-label'
import type { ConvertNoticeEntry } from './convert-notice'
import { UndoNotice } from './row-menu-items'
import * as api from './table-api'
import { conversionUndo } from './table-api-admin'

const label = (type: string) => (TYPE_LABEL as Readonly<Record<string, string>>)[type] ?? type

/** 받침이 있으면(ㄹ 제외) "으로". */
function toward(word: string): string {
  const final = (word.charCodeAt(word.length - 1) - 0xac00) % 28
  return `${word}${final > 0 && final !== 8 ? '으로' : '로'}`
}

export function ConvertNoticeBody({
  workspaceId,
  dataSourceId,
  name,
  notice,
  onAnnounce,
  onDismiss,
}: {
  workspaceId: string
  dataSourceId: string
  name: string
  notice: ConvertNoticeEntry
  onAnnounce: (next: ConvertNoticeEntry) => void
  onDismiss: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** 되돌리면 비는 칸 수(그 뒤에 고친 칸) — 한 번 더 누르면 되돌린다. */
  const [lost, setLost] = useState<number | null>(null)

  const undo = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const available = await conversionUndo(workspaceId, dataSourceId, notice.propertyId)
    if (available?.from_type !== notice.from) {
      setBusy(false)
      setError('그사이 바뀌어 되돌릴 수 없습니다.')
      return
    }
    const result = await api.convertColumn(workspaceId, dataSourceId, notice.propertyId, notice.from, lost !== null)
    setBusy(false)
    if (!result.ok) {
      if (result.lost !== undefined) setLost(result.lost)
      else setError(result.message)
      return
    }
    onAnnounce({
      propertyId: notice.propertyId,
      from: notice.to,
      to: notice.from,
      lost: result.lost,
      // 처음 바꿀 때 지운 필터는 돌아오지 않는다 — 되돌린 결과에도 말한다
      filtersRemoved: notice.filtersRemoved + result.filtersRemoved,
      undone: result.undone,
    })
  }

  const parts = [
    notice.undone
      ? `‘${name}’ 속성: ${label(notice.from)} → ${toward(label(notice.to))} 되돌렸습니다.`
      : `‘${name}’ 속성: ${label(notice.from)} → ${toward(label(notice.to))} 바꿨습니다.`,
    notice.lost > 0 ? `${notice.lost.toLocaleString('ko-KR')}칸이 비었습니다.` : null,
    notice.filtersRemoved > 0 ? `지운 필터 규칙 ${notice.filtersRemoved.toLocaleString('ko-KR')}개는 되돌려도 돌아오지 않습니다.` : null,
    lost !== null ? `되돌리면 바꾼 뒤에 고친 ${lost.toLocaleString('ko-KR')}칸의 값이 사라집니다.` : null,
  ].filter((part) => part !== null)

  return (
    <UndoNotice
      testId="db-converted"
      undoTestId="db-convert-undo"
      dismissTestId="db-converted-dismiss"
      text={parts.join(' ')}
      error={error}
      busy={busy}
      undoLabel={lost === null ? '되돌리기' : '그래도 되돌리기'}
      onUndo={notice.undone ? undefined : () => void undo()}
      onDismiss={onDismiss}
    />
  )
}
