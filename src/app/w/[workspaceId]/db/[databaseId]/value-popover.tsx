/**
 * 필터 규칙의 값 단추를 감싸는 상자(사람 · 관련 행) — 닫기는 Esc · 바깥(포커스가 이 부품을 떠나면). **Esc 는 여기서 멈춘다** — 필터
 * 패널(`Popover`)까지 닫지 않게.
 */

import type { ReactNode } from 'react'

import { containsAcrossLayers } from '../../anchored-layer'

export function ValuePopover({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="relative"
      onKeyDown={(e) => {
        if (open && e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }
      }}
      onBlur={(e) => {
        // 고르개는 몸으로 내보낸 층이다(10j-3b) — DOM 의 contains 는 포털을 모른다
        if (!containsAcrossLayers(e.currentTarget, e.relatedTarget as Node | null)) onClose()
      }}
    >
      {children}
    </div>
  )
}
