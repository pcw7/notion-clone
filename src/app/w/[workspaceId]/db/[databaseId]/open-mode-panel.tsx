'use client'

/**
 * 행을 여는 방식 패널 (8n-2 · F-02-20 · 정본 §3.6 [보강] 페이지 열기 모드) — `view-toolbar.tsx` 에서 나눔 (HC-8). "열기" 단추를 누를 때에야 읽는다.
 */

import { OPEN_PAGES_IN, openPagesInLabel, type OpenPagesIn } from '@/lib/database/open-pages'
import { FIELD, Popover } from './group-controls'

/**
 * 행을 여는 방식(8n-2 · F-02-20 · 정본 §3.6 [보강] 페이지 열기 모드 ⑥) — 사이드 피크 · 가운데 피크 · 전체 페이지. 고르는 즉시 저장하고 화면이
 * 다시 읽어 행 링크가 바뀐다. 뷰의 설정이라 `edit_structure` 다.
 */
export default function OpenModePanel({
  value,
  locked,
  onSave,
  onClose,
}: {
  value: OpenPagesIn
  locked: boolean
  onSave: (mode: OpenPagesIn) => Promise<boolean>
  onClose: () => void
}) {
  return (
    <Popover label="열기" testId="db-open-mode-panel" onClose={onClose}>
      <label className="flex items-center gap-2 text-sm">
        행을 여는 방식
        <select
          aria-label="행을 여는 방식"
          data-testid="db-open-mode-select"
          value={value}
          disabled={locked}
          onChange={(e) => void onSave(e.target.value as OpenPagesIn)}
          className={FIELD}
        >
          {OPEN_PAGES_IN.map((mode) => (
            <option key={mode} value={mode}>
              {openPagesInLabel(mode)}
            </option>
          ))}
        </select>
      </label>
    </Popover>
  )
}
