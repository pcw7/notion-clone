'use client'

/**
 * "오프라인으로 쓰기" 스위치의 몸 — 페이지(`offline-switch.tsx`)와 데이터베이스(`db/[databaseId]/offline-database-switch.tsx`)가 함께 쓴다 (HC-13)
 *
 * 상태 · 끄기(까닭 `toggled` 를 뺀다 — 남은 까닭이 없으면 사본을 지운다 · F-12-04 의 GC) · 모양이 여기 있고, 다른 것은 저장돼 있는 것을 읽는
 * 법(`read`)과 내려받는 법(`download`)뿐이다. IndexedDB 를 못 쓰는 브라우저면 스위치를 끄고 그렇게 말한다.
 */

import { useEffect, useRef, useState } from 'react'

import { openOfflineStore, type OfflineStore } from '@/lib/offline/offline-store'

import { MENU_ROW } from './page-menu'

export type OfflinePhase = 'checking' | 'off' | 'on' | 'downloading' | 'removing' | 'unavailable'

export function OfflineSwitchShell({
  userId,
  itemId,
  read,
  download,
}: {
  userId: string
  /** 페이지 id 또는 데이터베이스 id. */
  itemId: string
  /** 이 기기에 있는 것 — 렌더마다 같은 함수여야 한다(모듈에 둔다). */
  read: (store: OfflineStore, userId: string, itemId: string) => Promise<{ readonly reasons: readonly string[] } | null | undefined>
  /** 켜기 — 받아 저장하고 결과를 `say` 로 말한다. 던지면 "연결에 실패했습니다". */
  download: (store: OfflineStore, say: (next: OfflinePhase, message: string) => void) => Promise<void>
}) {
  const [phase, setPhase] = useState<OfflinePhase>('checking')
  const [status, setStatus] = useState('')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    void (async () => {
      const store = await openOfflineStore()
      if (store === null) {
        if (alive.current) setPhase('unavailable')
        return
      }
      try {
        const record = await read(store, userId, itemId)
        if (alive.current) setPhase(record?.reasons.includes('toggled') ? 'on' : 'off')
      } catch {
        if (alive.current) setPhase('unavailable')
      } finally {
        store.close()
      }
    })()
    return () => {
      alive.current = false
    }
  }, [userId, itemId, read])

  const say = (next: OfflinePhase, message: string): void => {
    if (!alive.current) return
    setPhase(next)
    setStatus(message)
  }

  const turnOn = async (): Promise<void> => {
    say('downloading', '내려받는 중…')
    const store = await openOfflineStore()
    if (store === null) return say('unavailable', '')
    try {
      await download(store, say)
    } catch {
      say('off', '연결에 실패했습니다.')
    } finally {
      store.close()
    }
  }

  const turnOff = async (): Promise<void> => {
    say('removing', '지우는 중…')
    const store = await openOfflineStore()
    if (store === null) return say('unavailable', '')
    try {
      const left = await store.release(userId, itemId, 'toggled')
      say('off', left === null ? '이 기기에서 지웠습니다.' : '스위치를 껐습니다 — 자동 내려받기가 남겨 둔 사본은 그대로입니다.')
    } catch {
      say('on', '지우지 못했습니다.')
    } finally {
      store.close()
    }
  }

  const on = phase === 'on' || phase === 'removing'
  const busy = phase === 'checking' || phase === 'downloading' || phase === 'removing'
  return (
    <div className="flex flex-col">
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-busy={busy}
        disabled={busy || phase === 'unavailable'}
        data-testid="offline-toggle"
        data-state={phase}
        onClick={() => void (on ? turnOff() : turnOn())}
        className={`${MENU_ROW} justify-between`}
      >
        오프라인으로 쓰기
        <span aria-hidden className={`relative h-3.5 w-6 rounded-full transition-colors ${on ? 'bg-green-600' : 'bg-neutral-300 dark:bg-neutral-600'}`}>
          <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all ${on ? 'left-3' : 'left-0.5'}`} />
        </span>
      </button>
      {(status !== '' || phase === 'unavailable') && (
        <p role="status" data-testid="offline-status" className="whitespace-normal px-2 pb-1 text-xs leading-snug text-neutral-500">
          {phase === 'unavailable' ? '이 브라우저에서는 오프라인으로 저장할 수 없습니다.' : status}
        </p>
      )}
    </div>
  )
}
