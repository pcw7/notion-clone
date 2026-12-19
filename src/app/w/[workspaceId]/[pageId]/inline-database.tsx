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
 * ── 켜진 표(IB-1c) ──
 * 변경 알림은 **한 페이지에 하나만** 구독한다 — 어느 표인가는 `inline-live.ts` 가 고른다. 켜진 표는 데이터베이스 화면의 표와 똑같이 산다: 묶음의 커서를
 * 들고 구독을 열고, 서 있던 사이의 변경은 서버가 `changed` 로 알려 표가 자기 커서부터 델타로 메운다(너무 낡았으면 표가 처음부터 다시 읽는다).
 * 켜고 꺼도 표는 새로 서지 않는다 — `liveTick` 을 주면 표는 스스로 구독하지 않으므로 꺼졌을 때만 준다.
 *
 * ── 꺼진 표가 다시 읽는 때 ──
 * 다시 화면에 들 때 · 탭이 다시 보일 때, 마지막으로 읽거나 **만진**(켜져 있었던 것도) 지 15초가 넘었고 포커스가 표 밖이면 다시 읽는다. 읽는 사이
 * 만졌으면 그 답은 버린다(고치기 전의 값이 되돌아와 보인다). 달라졌을 때만 새로 세우고, 더 불러 둔 행이 있으면 표가 제자리에서 다시 읽는다
 * (`liveTick` — 새로 세우면 처음 10행으로 줄어든다). 켜진 표와 같은 데이터 소스를 보면 그 신호에도 제자리에서 다시 읽는다.
 */

import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'

import { createGate, WIDGET_READ_CONCURRENCY } from '@/lib/database/dashboard-grid'
import { createLiveChooser } from '@/lib/database/inline-live'
import { INLINE_PREVIEW_FRESH_MS } from '@/lib/database/inline-preview'
import type { ScreenBundle } from '@/lib/database/screen-bundle'

import { containsAcrossLayers } from '../anchored-layer'
import type { DatabaseTable } from '../db/[databaseId]/database-table'
import { ScreenRouterContext } from '../db/[databaseId]/screen-router'
import { RenderedChangeCursor, WithoutTableChanges } from '../db/[databaseId]/use-table-changes'
import type { InlineDatabaseProps } from './inline-databases'

type TableBundle = Extract<ScreenBundle, { state: 'ok' }>
type Ready = { readonly bundle: TableBundle; readonly Table: typeof DatabaseTable; readonly round: number }

/** 한 페이지에 여럿이어도 동시에 셋까지(대시보드의 위젯과 같은 수). */
const gate = createGate(WIDGET_READ_CONCURRENCY)

/** 구독할 표 하나 — 이 탭의 화면 하나에 하나다(옆 창의 본문도 같이 센다). 차례는 문서의 차례(위에서 아래). */
const chooser = createLiveChooser<Element>((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))

/** 그 표 안에서 치고 있다 — 글을 받는 칸이나 표가 띄운 층에 포커스가 있다(고르기만 한 칸은 아니다). */
function typingIn(container: Element): boolean {
  const active = document.activeElement
  if (active === null || !containsAcrossLayers(container, active)) return false
  return !container.contains(active) || active.matches('input:not([type="checkbox"]), textarea, select, [contenteditable="true"]')
}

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
  const live = useSyncExternalStore(chooser.subscribe, () => chooser.live() === container, () => false)

  const touch = useCallback(() => {
    Object.assign(reading.current, { at: Date.now(), text: '' })
  }, [])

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
      const followed = () => chooser.live() === container
      if (automatic && (followed() || state.busy || Date.now() - state.at < INLINE_PREVIEW_FRESH_MS || containsAcrossLayers(container, document.activeElement))) return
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
      // 읽는 사이 켜졌으면 행은 구독이 맞춘다 — 새로 세우지 않는다
      if (automatic && !followed() && shown !== null && shown.bundle.contentKey === bundle.contentKey) {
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
  // 꺼졌다 — 방금까지 맞아 있었다(15초는 여기서부터 잰다)
  useEffect(() => (live ? touch : undefined), [live, touch])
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
  const source = ready?.bundle.table.dataSourceId ?? null
  useEffect(() => {
    if (source === null) return
    const onSignal = () => {
      touch()
      if (visible) setTick((n) => n + 1)
      // 화면 밖이면 다시 들 때 — 15초를 기다리지 않는다
      else reading.current.at = Number.NEGATIVE_INFINITY
    }
    chooser.seat(container, { source, visible, editing: () => typingIn(container), onSignal })
  }, [container, source, touch, visible])
  useEffect(() => (standing ? () => chooser.leave(container) : undefined), [container, standing])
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

  const enter = () => {
    touch()
    chooser.touch(container)
  }
  /** 표가 쓰지 않은 Esc(편집 취소 · 고르기 풀기 다음) — 나가서 이 블록을 고른다. 층(body 로 나간 팝오버)의 것은 아니다. */
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing || !container.contains(event.target as Node)) return
    event.preventDefault()
    event.stopPropagation()
    host.leave(id)
  }
  return (
    <ScreenRouterContext value={screenRouter}>
      <RenderedChangeCursor cursor={bundle.cursor}>
        <WithoutTableChanges off={!live} onSignal={() => chooser.signal(container)}>
          <div data-live={live ? '' : undefined} onKeyDown={onKeyDown} onFocusCapture={enter} onPointerDownCapture={enter} onKeyDownCapture={touch} onBlurCapture={chooser.review}>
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
                renderedAt={bundle.renderedAt}
                liveTick={live ? undefined : tick}
              />
            </TableGuard>
          </div>
        </WithoutTableChanges>
      </RenderedChangeCursor>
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
