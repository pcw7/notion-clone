'use client'

/**
 * 설정의 "시간대" 한 줄 — 자동 · 직접 고르기(검색되는 목록) (언어와 지역 트랙 LR-2 · 정본 [보강 LR-1] 화면)
 *
 * 일반 글자 행(`setting-row.tsx`)은 IANA 이름을 손으로 치게 한다 — 이 키 하나만 전용 컨트롤로 그린다(일반 행을 비틀지 않는다). 값은 그대로
 * `auto` 이거나 IANA 이름이고, 저장은 같은 설정 라우트다(서버가 `Intl` 로 다시 검증한다).
 *
 *   · 자동 — 지금 기기의 시간대를 따른다("자동(지금 기기: Asia/Seoul)")
 *   · 직접 고르기 — 검색 칸 + 목록(`(UTC+09:00) Asia/Seoul`). 고르는 즉시 저장한다. 고르기 전에는 저장된 값이 그대로다
 *
 * 저장하면 서버가 화면을 다시 그린다(`router.refresh`) — 레이아웃이 새 값을 클라이언트의 한 곳(`ViewerLocaleProvider`)으로 다시 내려줘 "오늘" ·
 * 날짜 표시가 새로 고침 없이 바뀐다.
 */

import { useId, useMemo, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'

import { TIME_ZONE_AUTO } from '@/lib/settings/time-zone'
import { allTimeZones, searchTimeZones, timeZoneLabel } from '@/lib/settings/time-zone-list'
import { useDeviceTimeZoneAfterMount } from '@/lib/settings/viewer-locale-client'
import { SETTING_OFFLINE, SETTING_SAVED, settingFailureMessage } from './settings-messages'

type Status = { readonly kind: 'saved' | 'error'; readonly text: string }

const subscribeNothing = () => () => {}
const MANUAL = 'manual'
/** 한 번에 보이는 목록의 수 — 더 찾으려면 검색한다. */
const RESULT_LIMIT = 100

export function TimeZoneRow(props: { workspaceId: string; settingKey: string; label: string; description: string; value: string }) {
  const router = useRouter()
  const id = useId()
  const device = useDeviceTimeZoneAfterMount()
  const [value, setValue] = useState(props.value)
  const [manual, setManual] = useState(props.value !== TIME_ZONE_AUTO)
  const [query, setQuery] = useState('')
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  // 목록은 브라우저가 붙은 뒤에 센다 — 서버(Node)와 브라우저의 `Intl` 시간대 목록이 다를 수 있어 서버 렌더에 싣지 않는다(하이드레이션 불일치)
  const mounted = useSyncExternalStore(subscribeNothing, () => true, () => false)
  // 목록은 직접 고르기를 열 때만 센다(IANA 400여 개) — 오프셋은 지금 기준
  const zones = useMemo(() => (manual && mounted ? allTimeZones() : []), [manual, mounted])
  const now = useMemo(() => new Date(), [])
  const shown = useMemo(() => (manual && mounted ? searchTimeZones(zones, query, now, RESULT_LIMIT) : []), [manual, mounted, zones, query, now])

  /** 저장하고 서버가 돌려준 값을 쥔다. 실패하면 false. */
  const save = async (next: string): Promise<boolean> => {
    if (saving) return false
    setSaving(true)
    setStatus(null)
    let res: Response | null = null
    let body: { value?: unknown; error?: string } | null = null
    try {
      res = await fetch(`/api/workspaces/${props.workspaceId}/settings/${encodeURIComponent(props.settingKey)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value: next }),
      })
      body = await res.json().catch(() => null)
    } catch {
      res = null
    }
    setSaving(false)
    if (res === null || !res.ok || typeof body?.value !== 'string') {
      setStatus({ kind: 'error', text: res === null ? SETTING_OFFLINE : settingFailureMessage(body?.error, { kind: 'text', maxLength: 64 }) })
      return false
    }
    setValue(body.value)
    setStatus({ kind: 'saved', text: SETTING_SAVED })
    router.refresh()
    return true
  }

  const chooseMode = (mode: string) => {
    if (mode === MANUAL) {
      setManual(true)
      return
    }
    // 자동으로 — 저장된 이름이 있으면 지운다(없으면 저장할 것이 없다)
    setManual(false)
    setQuery('')
    if (value !== TIME_ZONE_AUTO) {
      const before = value
      void save(TIME_ZONE_AUTO).then((saved) => {
        if (!saved) {
          setManual(true)
          setValue(before)
        }
      })
    }
  }

  const pick = (zone: string) => {
    void save(zone).then((saved) => {
      if (saved) setQuery('')
    })
  }

  return (
    <div
      data-testid="setting-row"
      data-setting-key={props.settingKey}
      className="flex flex-col gap-1.5 border-b border-neutral-100 py-4 last:border-b-0 dark:border-neutral-900"
    >
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-col gap-0.5">
          <label htmlFor={id} className="text-sm font-medium">
            {props.label}
          </label>
          <p id={`${id}-description`} className="text-xs text-neutral-500">
            {props.description}
          </p>
        </div>
        <div className="flex w-full flex-none flex-col gap-2 sm:w-72">
          <select
            id={id}
            data-testid="setting-control"
            aria-describedby={`${id}-description`}
            aria-busy={saving || undefined}
            value={manual ? MANUAL : TIME_ZONE_AUTO}
            onChange={(e) => chooseMode(e.target.value)}
            className="w-full rounded-md border border-neutral-300 bg-transparent px-2 py-1 text-sm dark:border-neutral-700"
          >
            <option value={TIME_ZONE_AUTO}>{device === null ? '자동' : `자동(지금 기기: ${device})`}</option>
            <option value={MANUAL}>직접 고르기</option>
          </select>
          {manual && (
            <>
              <p data-testid="time-zone-current" className="text-xs text-neutral-600 dark:text-neutral-300">
                {value === TIME_ZONE_AUTO ? '아직 고르지 않았습니다 — 아래에서 고르면 저장됩니다.' : mounted ? `지금: ${timeZoneLabel(value, now)}` : '지금: …'}
              </p>
              <input
                type="search"
                role="combobox"
                aria-expanded="true"
                aria-controls={`${id}-list`}
                aria-label="시간대 찾기"
                data-testid="time-zone-search"
                placeholder="도시 · 지역 · 오프셋으로 찾기 (예: Seoul, +09)"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full rounded-md border border-neutral-300 px-2 py-1 text-sm dark:border-neutral-700 dark:bg-neutral-900"
              />
              <ul
                id={`${id}-list`}
                role="listbox"
                aria-label="시간대 목록"
                data-testid="time-zone-list"
                className="max-h-56 overflow-y-auto rounded-md border border-neutral-200 text-sm dark:border-neutral-800"
              >
                {mounted && shown.length === 0 && (
                  <li data-testid="time-zone-empty" className="px-2 py-1.5 text-xs text-neutral-500">
                    찾는 시간대가 없습니다.
                  </li>
                )}
                {shown.map((zone) => (
                  <li key={zone} role="option" aria-selected={zone === value}>
                    <button
                      type="button"
                      data-testid="time-zone-option"
                      data-zone={zone}
                      onClick={() => pick(zone)}
                      className={`w-full px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800 ${zone === value ? 'font-medium' : ''}`}
                    >
                      {timeZoneLabel(zone, now)}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      {status !== null && (
        <p
          role={status.kind === 'error' ? 'alert' : 'status'}
          data-testid="setting-status"
          className={`text-xs ${status.kind === 'error' ? 'text-red-600' : 'text-neutral-500'}`}
        >
          {status.text}
        </p>
      )}
    </div>
  )
}
