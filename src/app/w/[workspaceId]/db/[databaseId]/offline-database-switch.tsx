'use client'

/**
 * 데이터베이스의 "오프라인으로 쓰기" 스위치 — 첫 뷰의 처음 50행을 이 기기에 읽기 전용으로 내려받고 지운다 (OF-4 · F-12-04 · 정본 §3.7 [보강 OF-1] ⑤)
 *
 * 머리의 "오프라인" 창을 열 때에야 받는 청크다(`offline-database-button.tsx`) — 데이터베이스 화면의 첫 JS 를 늘리지 않는다. 끄기 · 상태 · 모양은
 * 페이지의 스위치와 함께 쓰는 `[pageId]/offline-switch-shell.tsx`.
 *
 *   - **켜기** — 라우트(`GET …/databases/{id}/offline`)에서 첫 뷰의 이름 · 보이는 열 · 처음 50행의 글자를 받아 IndexedDB 에 둔다(까닭
 *     `toggled` · 페이지와 같은 저장소 · `kind: 'database'`). 껍데기의 표는 껍데기의 첫 청크에 있어 따로 받아 둘 것이 없다(페이지의 편집기와 다르다)
 *   - 서버가 거부하면(정책 · 없는 데이터베이스) 까닭을 말하고 꺼진 채 둔다
 */

import { offlineDatabaseRecord, parseOfflineDatabasePayload, type OfflineStore } from '@/lib/offline/offline-store'
import { OFFLINE_DATABASE_ROWS } from '@/lib/offline/offline-table'

import { offlineDownloadError } from '../../[pageId]/offline-messages'
import { OfflineSwitchShell } from '../../[pageId]/offline-switch-shell'

const readDatabase = (store: OfflineStore, userId: string, databaseId: string) => store.getDatabase(userId, databaseId)

export function OfflineDatabaseSwitch({ workspaceId, databaseId, userId }: { workspaceId: string; databaseId: string; userId: string }) {
  return (
    <OfflineSwitchShell
      userId={userId}
      itemId={databaseId}
      read={readDatabase}
      download={async (store, say) => {
        const res = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}/offline`, { cache: 'no-store' })
        const body: unknown = await res.json().catch(() => null)
        if (!res.ok) {
          const error = typeof body === 'object' && body !== null ? (body as { error?: unknown }).error : null
          return say('off', offlineDownloadError(res.status, typeof error === 'string' ? error : null, '데이터베이스'))
        }
        const payload = parseOfflineDatabasePayload(body)
        if (payload === null || payload.databaseId !== databaseId) return say('off', offlineDownloadError(res.status, null, '데이터베이스'))
        const previous = await store.getDatabase(userId, databaseId)
        await store.put(offlineDatabaseRecord(payload, { userId, workspaceId, reason: 'toggled', now: Date.now(), previous }))
        say(
          'on',
          payload.truncated
            ? `처음 ${OFFLINE_DATABASE_ROWS}행을 내려받았습니다 — 네트워크 없이 볼 수 있습니다(읽기만).`
            : '이 기기에 내려받았습니다 — 네트워크 없이 볼 수 있습니다(읽기만).',
        )
      }}
    />
  )
}
