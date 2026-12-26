'use client'

/**
 * 종을 누르면 서는 메뉴(`reminder-bell.tsx`) — 처음 열 때 받는다(템플릿 편집 화면의 첫 JS 예산 · DF-1).
 */

import { useState } from 'react'

import type { DateReminderJson } from '@/lib/database/reminder'
import { isDateOnlyStart, leadLabel, leadsFor } from '@/lib/database/reminder-leads'
import { useViewerTimeZone } from '@/lib/settings/viewer-locale-client'
import { AnchoredLayer } from '../../anchored-layer'
import * as panelsApi from './table-api-panels'

export function ReminderMenu(props: {
  workspaceId: string
  rowId: string
  propertyId: string
  propertyName: string
  start: string | null
  reminder: DateReminderJson | null
  align: 'left' | 'right'
  onChange: (next: DateReminderJson | null) => void
  onClose: () => void
}) {
  const { reminder, start } = props
  const zone = useViewerTimeZone()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const dateOnly = start === null || isDateOnlyStart(start)

  const choose = async (lead: number | null) => {
    setBusy(true)
    setError(null)
    const result =
      lead === null
        ? await panelsApi.clearReminder(props.workspaceId, props.rowId, props.propertyId)
        : await panelsApi.setReminder(props.workspaceId, props.rowId, props.propertyId, lead, zone)
    setBusy(false)
    if (!result.ok) {
      setError(result.message)
      return
    }
    props.onChange(lead === null ? null : (result.value as DateReminderJson))
    props.onClose()
  }

  return (
    <AnchoredLayer align={props.align === 'right' ? 'end' : 'start'}>
      <div
        role="menu"
        aria-label={`${props.propertyName} 알림`}
        data-testid="db-reminder-menu"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            props.onClose()
          }
        }}
        className="w-44 popover-surface p-1 text-sm"
      >
        <p className="px-2 py-1 text-xs text-neutral-500">알림</p>
        {start !== null &&
          leadsFor(start).map((lead) => (
            <button
              key={lead}
              type="button"
              role="menuitemradio"
              aria-checked={reminder?.leadMinutes === lead}
              data-testid="db-reminder-option"
              data-lead={lead}
              disabled={busy}
              onClick={() => void choose(lead)}
              className="flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-neutral-100 disabled:opacity-50 dark:hover:bg-neutral-800"
            >
              {leadLabel(lead, dateOnly)}
              {reminder?.leadMinutes === lead && <span aria-hidden>✓</span>}
            </button>
          ))}
        {reminder !== null && (
          <button
            type="button"
            role="menuitem"
            data-testid="db-reminder-off"
            disabled={busy}
            onClick={() => void choose(null)}
            className="mt-1 w-full rounded border-t border-neutral-100 px-2 py-1 text-left text-neutral-500 hover:bg-neutral-100 disabled:opacity-50 dark:border-neutral-800 dark:hover:bg-neutral-800"
          >
            알림 없음
          </button>
        )}
        {error !== null && (
          <p role="alert" data-testid="db-reminder-error" className="px-2 py-1 text-xs text-red-600">
            {error}
          </p>
        )}
      </div>
    </AnchoredLayer>
  )
}
