'use client'

/**
 * 본문 안의 표 하나 — 묶음을 읽어 데이터베이스 화면의 표를 그대로 세운다 (IB-1b · F-04-14 · F-04-13 · 정본 §3.5 [보강 IB-1])
 *
 * 묶음은 `GET …/databases/{db}/screen`(IB-1a)이다 — 데이터베이스 화면의 서버 준비와 같은 함수의 답이라 표는 고치지 않는다. 표가
 * `router.refresh()` 로 청하는 "화면 다시 읽기"는 여기서 **이 묶음만** 다시 읽는 일이 된다(`screen-router.ts`).
 *
 * ── 떨어지는 길 ──
 * 아직 본문 안에서 그리지 않는 뷰(표 · 목록이 아니다 · 그룹) · 볼 수 없는 원본 · 없어진 것 · 처음 읽기의 실패 → 노드 뷰의 읽기 전용 미리보기
 * (`host.show(id, 'preview')`). 이미 선 표는 다시 읽기가 실패해도 그대로 둔다.
 *
 * ── 다시 읽는 때 ──
 * 아직 구독하지 않는다(IB-1c). 다시 화면에 들 때 · 탭이 다시 보일 때, 마지막으로 읽거나 **만진** 지 15초가 넘었고 포커스가 표 밖이면 다시 읽는다.
 * 읽는 사이 만졌으면 그 답은 버린다(고치기 전의 값이 되돌아와 보인다). 달라졌을 때만 새로 세우고, 더 불러 둔 행이 있으면 표가 제자리에서 다시
 * 읽는다(`liveTick` — 새로 세우면 처음 10행으로 줄어든다).
 */

import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

import { createGate, WIDGET_READ_CONCURRENCY } from '@/lib/database/dashboard-grid'
import { INLINE_PREVIEW_FRESH_MS } from '@/lib/database/inline-preview'
import type { ScreenBundle } from '@/lib/database/screen-bundle'

import { containsAcrossLayers } from '../anchored-layer'
import type { DatabaseTable } from '../db/[databaseId]/database-table'
import { ScreenRouterContext } from '../db/[databaseId]/screen-router'
import { WithoutTableChanges } from '../db/[databaseId]/use-table-changes'
import type { InlineDatabaseProps } from './inline-databases'

type TableBundle = Extract<ScreenBundle, { state: 'ok' }>
type Ready = { readonly bundle: TableBundle; readonly Table: typeof DatabaseTable; readonly round: number }

/** 한 페이지에 여럿이어도 동시에 셋까지(대시보드의 위젯과 같은 수). */
const gate = createGate(WIDGET_READ_CONCURRENCY)

/** `null` 은 읽지 못했다(끊김 · 서버 오류) · `unfit` 은 본문 안에 세울 표가 없다(머리말). */
async function readScreen(workspaceId: string, databaseId: string): Promise<TableBundle | 'unfit' | null> {
  const release = await gate.acquire()
  try {
    const res = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}/screen`)
    if (!res.ok) return res.status === 404 ? 'unfit' : null
    const bundle = (await res.json()) as ScreenBundle
    return bundle.state === 'ok' ? bundle : 'unfit'
  } catch {
    return null
  } finally {
    release()
  }
}

/** 표가 그리다 던지면 그 표만 미리보기로 — 페이지 전체(치던 본문)가 내려가지 않게. */
class TableGuard extends Component<{ readonly onError: () => void; readonly children: ReactNode }, { readonly failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  componentDidCatch(): void {
    this.props.onError()
  }
  render(): ReactNode {
    return this.state.failed ? null : this.props.children
  }
}

export function InlineDatabase({ host, entry: { id, container, visible }, workspaceId, suggesting }: InlineDatabaseProps) {
  const router = useRouter()
  const [ready, setReady] = useState<Ready | null>(null)
  const [tick, setTick] = useState(0)
  /** `at` 마지막으로 읽기 시작했거나 만진 때 · `text` 지금 선 표의 데이터(만졌으면 모른다 — 빈 글). */
  const reading = useRef({ seq: 0, busy: false, at: Number.NEGATIVE_INFINITY, text: '' })
  const readyRef = useRef<Ready | null>(null)

  const put = useCallback(
    (next: Ready | null) => {
      readyRef.current = next
      setReady(next)
      // 표는 React 가 그린 뒤에 상자에 선다(아래) — 빈 상자가 잠깐 보이지 않게
      if (next === null) host.show(id, 'preview')
    },
    [host, id],
  )

  const read = useCallback(
    async (automatic: boolean) => {
      const state = reading.current
      if (automatic && (state.busy || Date.now() - state.at < INLINE_PREVIEW_FRESH_MS || containsAcrossLayers(container, document.activeElement))) return
      const seq = (state.seq += 1)
      const started = (state.at = Date.now())
      state.busy = true
      const [bundle, code] = await Promise.all([readScreen(workspaceId, id), import('../db/[databaseId]/database-table').catch(() => null)])
      if (seq !== state.seq) return
      state.busy = false
      if (automatic && state.at !== started) return
      const shown = readyRef.current
      if (bundle === null || code === null) {
        if (shown === null) put(null)
        return
      }
      if (bundle === 'unfit') {
        put(null)
        return
      }
      const text = JSON.stringify(bundle.table)
      let round = shown?.round ?? 0
      if (automatic && shown !== null && shown.bundle.contentKey === bundle.contentKey) {
        if (container.querySelectorAll('[data-row-id]').length > bundle.table.rows.length) setTick((n) => n + 1)
        else if (text !== state.text) round += 1
      }
      state.text = automatic ? text : ''
      put({ bundle, Table: code.DatabaseTable, round })
    },
    [container, id, put, workspaceId],
  )

  useEffect(() => {
    if (!visible) return
    const again = () => {
      if (document.visibilityState === 'visible') void read(true)
    }
    again()
    document.addEventListener('visibilitychange', again)
    return () => document.removeEventListener('visibilitychange', again)
  }, [visible, read])
  // 내려갔으면 늦게 온 답을 버린다 — 같은 데이터베이스의 새 자리(지웠다 되돌린 블록)를 건드리지 않게
  useEffect(() => {
    const state = reading.current
    return () => {
      Object.assign(state, { seq: state.seq + 1, busy: false, at: Number.NEGATIVE_INFINITY })
    }
  }, [])

  const standing = ready !== null
  useLayoutEffect(() => {
    if (standing) host.show(id, 'table')
  }, [host, id, standing])
  // 제안 모드를 켰다(단축키) — 치던 칸은 저장하고 닫는다
  useEffect(() => {
    const active = document.activeElement
    if (suggesting && active instanceof HTMLElement && containsAcrossLayers(container, active)) active.blur()
  }, [container, suggesting])

  const screenRouter = useMemo(() => ({ ...router, refresh: () => void read(false) }), [router, read])
  if (ready === null) return null
  const { bundle, Table, round } = ready
  const { access, viewAccess, ...data } = bundle.table
  const closed = suggesting && (access.canEditContent || access.canCreateRows || access.canEditStructure)

  const touch = () => Object.assign(reading.current, { at: Date.now(), text: '' })
  /** 표가 쓰지 않은 Esc(편집 취소 · 고르기 풀기 다음) — 나가서 이 블록을 고른다. 층(body 로 나간 팝오버)의 것은 아니다. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !container.contains(event.target as Node)) return
    event.preventDefault()
    event.stopPropagation()
    host.leave(id)
  }
  return (
    <ScreenRouterContext value={screenRouter}>
      <WithoutTableChanges>
        <div onKeyDown={onKeyDown} onFocusCapture={touch} onPointerDownCapture={touch} onKeyDownCapture={touch}>
          <LockBar workspaceId={workspaceId} databaseId={id} lock={bundle.lock} onDone={() => void read(false)} />
          {closed && (
            <p role="note" data-testid="inline-db-suggesting" className="mb-1 text-xs text-neutral-500">
              제안 모드에서는 본문 안의 표를 고칠 수 없습니다 — 표의 값은 제안으로 남지 않습니다.
            </p>
          )}
          <TableGuard key={`${bundle.contentKey} ${round}`} onError={() => put(null)}>
            <Table
              {...data}
              access={closed ? { ...access, canEditContent: false, canCreateRows: false, canEditStructure: false } : access}
              viewAccess={closed ? { canEditContent: false, canEditStructure: false } : viewAccess}
              liveTick={tick}
            />
          </TableGuard>
        </div>
      </WithoutTableChanges>
    </ScreenRouterContext>
  )
}

/** 구조 잠금(LO-1) — 미리보기의 줄과 같다(`node-views.ts` `renderInlinePreview`): 잠겼으면 누구에게나 표시 · 풀 수 있는 사람에게는 단추. */
function LockBar({ workspaceId, databaseId, lock, onDone }: { readonly workspaceId: string; readonly databaseId: string; readonly lock: TableBundle['lock']; readonly onDone: () => void }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle')
  if (!lock.locked && !lock.canToggle) return null
  const toggle = async () => {
    setState('busy')
    const ok = await fetch(`/api/workspaces/${workspaceId}/databases/${databaseId}/lock`, { method: lock.locked ? 'DELETE' : 'PUT' }).then(
      (res) => res.ok,
      () => false,
    )
    setState(ok ? 'idle' : 'failed')
    if (ok) onDone()
  }
  return (
    <div className="blk-database-lock" data-testid="inline-db-lock-bar">
      {lock.locked && (
        <span className="blk-database-locked" data-testid="inline-db-locked" title="잠긴 데이터베이스 — 속성 · 뷰 · 템플릿 · 이름을 고칠 수 없습니다(행과 값은 고칩니다)">
          {lock.note === null ? '🔒 잠김' : `🔒 잠김 · ${lock.note}`}
        </span>
      )}
      {lock.canToggle && (
        <button type="button" className="blk-database-lock-toggle" data-testid="inline-db-lock-toggle" disabled={state === 'busy'} onClick={() => void toggle()}>
          {state === 'failed' ? '바꾸지 못했습니다' : lock.locked ? '잠금 풀기' : '잠그기'}
        </button>
      )}
    </div>
  )
}
