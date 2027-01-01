'use client'

/**
 * "오프라인으로 쓰기" 스위치 — 이 기기에 페이지를 내려받고 지운다 (OF-2 · F-12-04 · 정본 §3.7 [보강 OF-1] ②)
 *
 * 페이지 메뉴를 열 때에야 받는 청크다(`offline-toggle.tsx`) — 페이지 화면의 첫 JS 를 늘리지 않는다. 끄기 · 상태 · 모양은 데이터베이스의
 * 스위치와 함께 쓰는 `offline-switch-shell.tsx`.
 *
 *   - **켜기** — 라우트에서 본문 상태 · 제목 · 아이콘 · 커버 · 서버 판을 받아 IndexedDB 에 둔다(까닭 `toggled`) → 껍데기 안에서 오프라인
 *     편집기의 청크를 받아 둔다(`offline-warm.ts` — 받아 두지 않으면 네트워크 없이 열 수 없다). 진행은 아래 줄이 말한다
 *   - **끄기** — 남은 까닭이 없으면 사본을 지운다. 보존본(확인받지 못한 편집)은 지우지 않는다 — 연결된 채 이 페이지를 열면 보낸다
 *   - 서버가 거부하면(정책 · 없는 페이지) 까닭을 말하고 꺼진 채 둔다
 */

import { offlineRecord, parseOfflinePayload, type OfflineStore } from '@/lib/offline/offline-store'
import { warmOfflineEditor } from '@/lib/offline/offline-warm'

import { offlineDownloadError } from './offline-messages'
import { OfflineSwitchShell } from './offline-switch-shell'

const readPage = (store: OfflineStore, userId: string, pageId: string) => store.get(userId, pageId)

export function OfflineSwitch({ workspaceId, pageId, userId }: { workspaceId: string; pageId: string; userId: string }) {
  return (
    <OfflineSwitchShell
      userId={userId}
      itemId={pageId}
      read={readPage}
      download={async (store, say) => {
        const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/offline`, { cache: 'no-store' })
        const body: unknown = await res.json().catch(() => null)
        if (!res.ok) {
          const error = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : null
          return say('off', offlineDownloadError(res.status, typeof error === 'string' ? error : null))
        }
        const payload = parseOfflinePayload(body)
        if (payload === null) return say('off', offlineDownloadError(res.status, null))
        const previous = await store.get(userId, pageId)
        await store.put(offlineRecord(payload, { userId, workspaceId, reason: 'toggled', now: Date.now(), previous }))
        say('downloading', '편집기를 받아 두는 중…')
        const warmed = await warmOfflineEditor()
        say(
          'on',
          warmed
            ? '이 기기에 내려받았습니다 — 네트워크 없이 열 수 있습니다.'
            : '이 기기에 내려받았습니다 — 다만 편집기를 받아 두지 못해 네트워크 없이는 열리지 않을 수 있습니다.',
        )
      }}
    />
  )
}
