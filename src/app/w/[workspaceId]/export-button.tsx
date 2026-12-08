'use client'

/**
 * 내보내기 버튼 — F-09-14 (Markdown & CSV ZIP)
 *
 * 페이지 · 데이터베이스 화면과 워크스페이스 홈이 같은 버튼을 쓴다. `rootId` 가 없으면 워크스페이스 전체다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 누르면 요약부터 받고, 내려받기는 평범한 링크다
 * ──────────────────────────────────────────────────────────────────────
 *
 * - **링크인 이유**: `fetch` 로 받아 Blob 으로 저장하면 ZIP 전체가 브라우저 메모리에 오른다. 링크면
 *   브라우저가 받는 대로 디스크에 쓴다 — 서버도 흘려보낸다(`lib/export/download.ts`)
 * - **요약을 먼저 받는 이유**: 링크만 두면 거부(너무 큼 · 권한)가 다운로드 목록의 "실패"로만 보이고
 *   이유를 말할 자리가 없다. 요약 라우트는 내려받기와 **같은 준비**(`prepareExport`)를 돌리므로 여기서
 *   통과하면 링크도 통과한다 — 그 사이에 내용이 늘어 상한을 넘는 경우만 예외다
 * - 대가로 준비(스냅샷 읽기 · 조립)를 두 번 한다. 무엇이 몇 개 들어가는지 보고 누르게 하는 값이다
 */

import { TOPBAR_BUTTON } from './topbar-style'

/** 설정 화면의 테두리 단추(디자인-2a 전의 모양). */
const BORDERED_BUTTON =
  'rounded-md border border-neutral-300 px-2 py-1 text-xs text-neutral-600 hover:bg-neutral-100 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800'
import { useEffect, useState } from 'react'
// 클라이언트 묶음에 들어가는 모듈이다 — `view-export-types` 는 의존성이 없다(`view-csv-columns` 는 names → zip → node:zlib 을 끌고 온다)
import { isExportableViewType } from '@/lib/export/view-export-types'
import { MENU_PANEL_PLACE, MENU_ROW, usePageMenu } from './[pageId]/page-menu'

type Counts = { pages: number; databases: number; rows: number; attachments: number }

type PanelState =
  | { kind: 'loading' }
  | { kind: 'ready'; counts: Counts; bytesAtMost: number; viewRows: number | null }
  | { kind: 'error'; message: string }

/** 데이터베이스 행의 범위(VE-2) — 모든 행(백업 · 기본) · 이 데이터베이스의 첫 뷰 · 지금 보는 뷰. */
type RowChoice = 'all' | 'default' | 'current'

/** 표 화면이 아는 뷰 — 이름 · 종류. 폼 · 차트 · 대시보드는 행을 내보낼 수 없다. */
export type ExportViewChoice = { readonly id: string; readonly name: string; readonly type: string }

/** 실패 문구는 여기 한 곳. 상태 코드는 `lib/export/http.ts` 가 정한다. 같은 403 이라도 정책(6e-1)은 코드로 가른다. */
function failureMessage(status: number, error?: unknown, retryAfterSeconds?: unknown): string {
  if (status === 429) {
    // 속도 제한(EX-1) — 요약이 내려받기 몫까지 읽어 내려받기 단추 앞에서 여기로 막는다(내려받기 링크의 429 는 다운로드 목록에 "실패"로만 보인다)
    const seconds = typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0 ? Math.ceil(retryAfterSeconds) : null
    return seconds === null ? '요청이 너무 잦습니다. 잠시 뒤 다시 시도하세요.' : `요청이 너무 잦습니다. 잠시 뒤 다시 시도하세요(${seconds}초 뒤).`
  }
  if (error === 'policy_disabled') return '워크스페이스 정책이 멤버의 내보내기를 막았습니다 — 소유자만 내보낼 수 있습니다.'
  if (error === 'not_exportable') return '이 뷰는 내보낼 수 없습니다 — 폼 · 차트 · 대시보드 뷰이거나 다른 데이터베이스에서 붙인 표를 보는 뷰입니다.'
  switch (status) {
    case 401:
      return '로그인이 만료됐습니다. 다시 로그인해 주세요.'
    case 403:
      return '워크스페이스 전체 내보내기는 소유자만 할 수 있습니다.'
    case 404:
      return '내보낼 페이지를 찾지 못했습니다.'
    case 422:
      return '한 번에 내려받기에는 너무 큽니다. 하위 페이지를 나눠서 내보내 주세요.'
    default:
      return '내보낼 내용을 준비하지 못했습니다.'
  }
}

function countsText(counts: Counts): string {
  const parts: readonly (readonly [string, number])[] = [
    ['페이지', counts.pages],
    ['데이터베이스', counts.databases],
    ['행', counts.rows],
    ['첨부', counts.attachments],
  ]
  return parts
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${label} ${n}`)
    .join(' · ')
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.ceil(bytes / 1024))}KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)}GB`
}

export function ExportButton({
  workspaceId,
  rootId = null,
  label = '내보내기',
  align = 'right',
  variant = 'topbar',
  views = null,
}: {
  workspaceId: string
  /** 페이지 · 데이터베이스 id. 없으면 워크스페이스 전체(소유자만 — 서버가 다시 판정한다). */
  rootId?: string | null
  /**
   * 루트가 데이터베이스일 때(표 화면)만 — "데이터베이스 행" 고르기(VE-2). 기본은 모든 행(백업)이다. 이 값이 없으면 고르기도 없다(워크스페이스 ·
   * 일반 페이지). 서버는 뷰 id 가 이 데이터베이스의 열 수 있는 뷰인지 다시 판정한다.
   */
  views?: { readonly current: ExportViewChoice; readonly default: ExportViewChoice } | null
  label?: string
  /** 패널을 버튼의 어느 끝에 맞출지. 화면 오른쪽 끝의 버튼이면 `right`. */
  align?: 'left' | 'right'
  /** 단추 모양 — 머리의 상단 바(기본 · 디자인-2a) · 설정 화면의 테두리 단추. */
  variant?: 'topbar' | 'bordered'
}) {
  const [open, setOpen] = useState(false)
  const [panel, setPanel] = useState<PanelState>({ kind: 'loading' })
  const [started, setStarted] = useState(false)
  // 페이지 메뉴("···") 안이면 줄 모양 · 패널은 카드 자리(디자인-2b · `page-menu.tsx`)
  const menu = usePageMenu()
  useEffect(() => menu?.register('export', () => {
    setOpen(false)
  }), [menu])
  useEffect(() => {
    menu?.hold('export', open)
  }, [menu, open])
  useEffect(() => () => menu?.hold('export', false), [menu])

  // 고르면 서버에 **뷰 id 로** 보낸다(두 선택 모두 — 서버가 "기본 뷰"를 다시 풀지 않는다: 요약과 내려받기 사이에 탭 순서가 바뀌어도 사용자가 본 그 뷰다)
  const [rowChoice, setRowChoice] = useState<RowChoice>('all')
  const chosenView = views === null || rowChoice === 'all' ? null : rowChoice === 'default' ? views.default : views.current
  const query =
    rootId === null ? '' : `?root=${encodeURIComponent(rootId)}${chosenView === null ? '' : `&view=${encodeURIComponent(chosenView.id)}`}`
  const downloadUrl = `/api/workspaces/${workspaceId}/export${query}`
  const summaryUrl = `/api/workspaces/${workspaceId}/export/summary${query}`

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const load = async (): Promise<void> => {
      try {
        const res = await fetch(summaryUrl, { signal: controller.signal, cache: 'no-store' })
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: unknown; retryAfterSeconds?: unknown } | null
          setPanel({ kind: 'error', message: failureMessage(res.status, body?.error, body?.retryAfterSeconds) })
          return
        }
        const data = (await res.json()) as { counts: Counts; bytesAtMost: number; view?: { rows: number } }
        setPanel({ kind: 'ready', counts: data.counts, bytesAtMost: data.bytesAtMost, viewRows: data.view?.rows ?? null })
      } catch {
        // 닫아서 끊은 요청은 알릴 것이 없다.
        if (!controller.signal.aborted) setPanel({ kind: 'error', message: '연결에 실패했습니다.' })
      }
    }
    void load()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      controller.abort()
      window.removeEventListener('keydown', onKey)
    }
  }, [open, summaryUrl])

  const toggle = (): void => {
    if (!open) {
      // 열 때마다 새로 센다 — 닫아 둔 사이에 페이지가 늘었을 수 있다.
      setPanel({ kind: 'loading' })
      setStarted(false)
      setRowChoice('all')
    }
    setOpen(!open)
  }

  // 범위를 바꾸면 요약을 다시 센다(주소가 바뀌어 효과가 다시 돈다)
  const choose = (choice: RowChoice): void => {
    if (choice === rowChoice) return
    setPanel({ kind: 'loading' })
    setStarted(false)
    setRowChoice(choice)
  }

  const choices: readonly { readonly choice: RowChoice; readonly label: string; readonly view: ExportViewChoice | null }[] =
    views === null
      ? []
      : [
          { choice: 'all', label: '모든 행 (백업)', view: null },
          { choice: 'default', label: `기본 뷰 — ${views.default.name}`, view: views.default },
          { choice: 'current', label: `지금 보는 뷰 — ${views.current.name}`, view: views.current },
        ]

  return (
    <div className={menu ? '' : 'relative'}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="export-button"
        className={menu ? MENU_ROW : variant === 'bordered' ? BORDERED_BUTTON : TOPBAR_BUTTON}
      >
        {label}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="내보내기"
          data-testid="export-panel"
          className={`${menu ? MENU_PANEL_PLACE : `absolute ${align === 'right' ? 'right-0' : 'left-0'} z-10 mt-1`} w-72 rounded-lg border border-neutral-200 bg-white p-3 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900`}
        >
          <p className="font-medium">Markdown &amp; CSV · ZIP</p>
          <p className="mt-1 text-xs text-neutral-500">
            하위 페이지 · 표 · 이미지까지 들어갑니다. 볼 수 없는 페이지는 빠지고, 빠진 것과 옮기지 못한 것은 ZIP
            안의 _export_report.json 에 적힙니다.
          </p>

          {views !== null && (
            <fieldset data-testid="export-rows" className="mt-3 flex flex-col gap-1 border-0 p-0">
              <legend className="mb-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">데이터베이스 행</legend>
              {choices.map(({ choice, label, view }) => {
                const disabled = view !== null && !isExportableViewType(view.type)
                return (
                  <label
                    key={choice}
                    className={`flex items-start gap-2 text-xs ${disabled ? 'text-neutral-400' : 'text-neutral-700 dark:text-neutral-300'}`}
                  >
                    <input
                      type="radio"
                      name="export-rows"
                      value={choice}
                      checked={rowChoice === choice}
                      disabled={disabled}
                      onChange={() => choose(choice)}
                      data-testid={`export-rows-${choice}`}
                      className="mt-0.5"
                    />
                    <span>
                      {label}
                      {disabled && <span className="block text-[11px]">폼 · 차트 · 대시보드 뷰는 행을 내보낼 수 없습니다.</span>}
                    </span>
                  </label>
                )
              })}
              {rowChoice !== 'all' && (
                <p className="mt-1 text-[11px] text-neutral-500">
                  이 데이터베이스의 CSV 와 행 Markdown 이 그 뷰의 필터 · 정렬 · 보이는 열대로 나갑니다(내가 보는 대로). 행 안 · 페이지 안의 다른
                  데이터베이스는 모든 행이 들어갑니다.
                </p>
              )}
            </fieldset>
          )}

          {panel.kind === 'loading' && <p className="mt-3 text-xs text-neutral-500">내보낼 내용을 세는 중…</p>}

          {panel.kind === 'error' && (
            <p role="alert" data-testid="export-error" className="mt-3 text-xs text-red-600">
              {panel.message}
            </p>
          )}

          {panel.kind === 'ready' && (
            <>
              <p data-testid="export-summary" className="mt-3 text-xs text-neutral-700 dark:text-neutral-300">
                {countsText(panel.counts)} · 최대 {formatBytes(panel.bytesAtMost)}
              </p>
              {panel.viewRows !== null && (
                <p data-testid="export-view-rows" className="mt-1 text-xs text-neutral-700 dark:text-neutral-300">
                  선택한 뷰의 행 {panel.viewRows}개
                </p>
              )}
              <a
                href={downloadUrl}
                download
                onClick={() => setStarted(true)}
                data-testid="export-download"
                className="mt-3 inline-block rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-700 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
              >
                내려받기
              </a>
              {started && (
                <p className="mt-2 text-xs text-neutral-500">
                  내려받기를 시작했습니다. 서버가 그 시점의 내용을 다시 읽어 보내므로 큰 범위는 시작까지 몇 초
                  걸립니다.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
