'use client'

/**
 * 내보내기 창 — 요약 받기 · 형식 · 하위 페이지 · 행 고르기 (F-09-14 · EX-2)
 *
 * 단추(`export-button.tsx`)는 페이지 화면 묶음에 정적으로 들어가고, 이 창은 **누를 때** 받는다(`next/dynamic`) — 요약 · 고르개 ·
 * 실패 문구가 `[pageId]` 첫 JS 를 키우지 않게. 열 때마다 새로 마운트되므로 고름 · 요약은 열 때마다 처음 상태다.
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
 * - 형식 · 하위 페이지 · 행 범위를 고르면 요약을 다시 받는다(주소가 바뀌어 효과가 다시 돈다)
 */

import { useCallback, useEffect, useRef, useState } from 'react'
// 클라이언트 묶음에 들어가는 모듈이다 — `view-export-types` 는 의존성이 없다(`view-csv-columns` 는 names → zip → node:zlib 을 끌고 온다)
import { isExportableViewType } from '@/lib/export/view-export-types'
import { MENU_PANEL_PLACE, usePageMenu } from './[pageId]/page-menu'

type Counts = { pages: number; databases: number; rows: number; attachments: number }

type PanelState =
  | { kind: 'loading' }
  | { kind: 'ready'; counts: Counts; bytesAtMost: number; viewRows: number | null }
  | { kind: 'error'; message: string }

/** 데이터베이스 행의 범위(VE-2) — 모든 행(백업 · 기본) · 이 데이터베이스의 첫 뷰 · 지금 보는 뷰. */
type RowChoice = 'all' | 'default' | 'current'

/** 내보내기 형식(EX-2) · `print` — 브라우저 인쇄로 PDF(EX-3 · 페이지일 때만 · ZIP 이 아니다). */
type FormatChoice = 'markdown' | 'html' | 'print'

/** 인쇄 문서 대신 거부 JSON 이 온 경우(iframe 에서 읽는다) — 오류 코드에서 상태를 되짚어 같은 실패 문구를 쓴다(`lib/export/http.ts` 의 매핑). */
function statusOfRejection(error: unknown): number {
  switch (error) {
    case 'rate_limited':
      return 429
    case 'not_found':
      return 404
    case 'forbidden':
    case 'policy_disabled':
      return 403
    case 'too_large':
    case 'not_exportable':
    case 'too_many_pages':
      return 422
    default:
      return 400
  }
}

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
  if (error === 'too_many_pages') return '페이지가 모두 100개를 넘어 한 문서로 인쇄할 수 없습니다. HTML 로 내보내세요.'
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

export function ExportPanel({
  workspaceId,
  rootId,
  views,
  align,
  onClose,
}: {
  workspaceId: string
  rootId: string | null
  views: { readonly current: ExportViewChoice; readonly default: ExportViewChoice } | null
  align: 'left' | 'right'
  onClose: () => void
}) {
  const [panel, setPanel] = useState<PanelState>({ kind: 'loading' })
  const [started, setStarted] = useState(false)
  // 페이지 메뉴("···") 안이면 패널은 카드 자리(디자인-2b · `page-menu.tsx`)
  const menu = usePageMenu()

  // 고르면 서버에 **뷰 id 로** 보낸다(두 선택 모두 — 서버가 "기본 뷰"를 다시 풀지 않는다: 요약과 내려받기 사이에 탭 순서가 바뀌어도 사용자가 본 그 뷰다)
  const [rowChoice, setRowChoice] = useState<RowChoice>('all')
  const [format, setFormat] = useState<FormatChoice>('markdown')
  const [subpages, setSubpages] = useState(true)
  // 인쇄의 하위 페이지(PP-1)는 ZIP 의 값과 따로다 — 기본이 꺼짐(한 장)
  const [printSubpages, setPrintSubpages] = useState(false)
  // 댓글 포함(EX-6) — 기본이 꺼짐(모르고 논의를 밖으로 내보내지 않게)
  const [comments, setComments] = useState(false)
  const chosenView = views === null || rowChoice === 'all' ? null : rowChoice === 'default' ? views.default : views.current
  // 하위 페이지 고르개는 페이지 범위에서만 — 워크스페이스는 늘 포함 · 데이터베이스(`views` 가 있다)는 행이 곧 내용이다
  const showSubpages = rootId !== null && views === null
  // PDF(인쇄)도 페이지일 때만(EX-3) — 고르면 요약은 없다
  const printMode = format === 'print' && showSubpages
  // 댓글은 HTML 의 ZIP 에만 — 뷰를 고른 내보내기에는 넣지 않는다(EX-6)
  const showComments = format === 'html' && chosenView === null
  const params: string[] = []
  if (rootId !== null) params.push(`root=${encodeURIComponent(rootId)}`)
  if (chosenView !== null) params.push(`view=${encodeURIComponent(chosenView.id)}`)
  if (format === 'html') params.push('format=html')
  if (showSubpages && !subpages) params.push('subpages=0')
  if (showComments && comments) params.push('comments=1')
  const query = params.length === 0 ? '' : `?${params.join('&')}`
  const downloadUrl = `/api/workspaces/${workspaceId}/export${query}`
  const summaryUrl = `/api/workspaces/${workspaceId}/export/summary${query}`
  const printUrl = `/api/workspaces/${workspaceId}/export/print?root=${encodeURIComponent(rootId ?? '')}${printSubpages ? '&subpages=1' : ''}`

  // 인쇄(EX-3) — 숨은 iframe 하나. 문서 안에서는 스크립트를 돌리지 않는다: 부모가 load 뒤에 print() 를 부른다
  const [printing, setPrinting] = useState<{ kind: 'idle' } | { kind: 'working' } | { kind: 'error'; message: string }>({ kind: 'idle' })
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const removeFrame = useCallback((): void => {
    frameRef.current?.remove()
    frameRef.current = null
  }, [])
  useEffect(() => removeFrame, [removeFrame])

  const startPrint = (): void => {
    removeFrame()
    setPrinting({ kind: 'working' })
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals')
    frame.setAttribute('aria-hidden', 'true')
    frame.setAttribute('tabindex', '-1')
    frame.setAttribute('data-testid', 'export-print-frame')
    // display:none 이면 일부 브라우저가 빈 쪽을 찍는다 — 화면 밖에 둔다
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;visibility:hidden'
    frame.addEventListener('load', () => {
      const win = frame.contentWindow
      const doc = frame.contentDocument
      // 붙이는 순간의 빈 문서(about:blank)의 load 는 거른다
      if (win === null || doc === null || doc.location.href === 'about:blank') return
      // 거부(정책 · 권한 · 너무 큼 · 속도 제한)는 JSON 이다 — 문서가 아니라 그 문구를 보인다
      if (doc.contentType !== 'text/html') {
        let error: unknown
        let retryAfterSeconds: unknown
        try {
          const body = JSON.parse(doc.body.textContent ?? '') as { error?: unknown; retryAfterSeconds?: unknown }
          error = body.error
          retryAfterSeconds = body.retryAfterSeconds
        } catch {
          // 읽을 수 없는 응답 — 아래 기본 문구
        }
        removeFrame()
        setPrinting({ kind: 'error', message: failureMessage(statusOfRejection(error), error, retryAfterSeconds) })
        return
      }
      win.addEventListener('afterprint', () => {
        removeFrame()
        setPrinting({ kind: 'idle' })
      })
      setPrinting({ kind: 'idle' })
      win.print()
    })
    frameRef.current = frame
    document.body.append(frame)
    frame.src = printUrl
  }

  useEffect(() => {
    // 인쇄는 요약을 받지 않는다 — 한 장이고 하위 페이지 · 첨부 묶음이 없다
    if (printMode) return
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
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      controller.abort()
      window.removeEventListener('keydown', onKey)
    }
  }, [summaryUrl, onClose, printMode])

  // 고르면 요약을 다시 센다(주소가 바뀌어 효과가 다시 돈다)
  const reload = (): void => {
    setPanel({ kind: 'loading' })
    setStarted(false)
  }
  const choose = (choice: RowChoice): void => {
    if (choice === rowChoice) return
    reload()
    setRowChoice(choice)
  }
  const chooseFormat = (next: FormatChoice): void => {
    if (next === format) return
    reload()
    setFormat(next)
  }
  const chooseSubpages = (next: boolean): void => {
    if (printMode) {
      // 준비 중이던 문서 · 지난 거부 문구는 옛 고름의 것이다
      removeFrame()
      setPrinting({ kind: 'idle' })
      setPrintSubpages(next)
      return
    }
    if (next === subpages) return
    reload()
    setSubpages(next)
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
    <div
      role="dialog"
      aria-label="내보내기"
      data-testid="export-panel"
      className={`${menu ? MENU_PANEL_PLACE : `absolute ${align === 'right' ? 'right-0' : 'left-0'} z-10 mt-1`} w-72 rounded-lg border border-neutral-200 bg-white p-3 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900`}
    >
      <p className="font-medium">{printMode ? 'PDF · 인쇄' : format === 'html' ? 'HTML · ZIP' : 'Markdown & CSV · ZIP'}</p>
      {printMode ? (
        <p className="mt-1 text-xs text-neutral-500">
          {printSubpages
            ? '이 페이지와 하위 페이지를 한 문서로 인쇄합니다. 하위 페이지는 새 쪽에서 시작합니다(데이터베이스와 그 행은 넣지 않습니다).'
            : '이 페이지 한 장만 인쇄합니다(하위 페이지는 넣지 않습니다).'}
        </p>
      ) : (
        <p className="mt-1 text-xs text-neutral-500">
          하위 페이지 · 표 · 이미지까지 들어갑니다. 볼 수 없는 페이지는 빠지고, 빠진 것과 옮기지 못한 것은 ZIP 안의
          _export_report.json 에 적힙니다.
        </p>
      )}

      <fieldset data-testid="export-format" className="mt-3 flex flex-col gap-1 border-0 p-0">
        <legend className="mb-1 text-xs font-medium text-neutral-700 dark:text-neutral-300">형식</legend>
        {(
          [
            ['markdown', 'Markdown & CSV'],
            ['html', 'HTML'],
            ...(showSubpages ? ([['print', 'PDF (인쇄)']] as const) : []),
          ] as const
        ).map(([value, label]) => (
          <label key={value} className="flex items-start gap-2 text-xs text-neutral-700 dark:text-neutral-300">
            <input
              type="radio"
              name="export-format"
              value={value}
              checked={format === value}
              onChange={() => chooseFormat(value)}
              data-testid={`export-format-${value}`}
              className="mt-0.5"
            />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>

      {showSubpages && (
        <label className="mt-3 flex items-start gap-2 text-xs text-neutral-700 dark:text-neutral-300">
          <input
            type="checkbox"
            checked={printMode ? printSubpages : subpages}
            onChange={(e) => chooseSubpages(e.target.checked)}
            data-testid={printMode ? 'export-print-subpages' : 'export-subpages'}
            className="mt-0.5"
          />
          <span>하위 페이지 포함</span>
        </label>
      )}

      {showComments && (
        <label className="mt-3 flex items-start gap-2 text-xs text-neutral-700 dark:text-neutral-300">
          <input
            type="checkbox"
            checked={comments}
            onChange={(e) => {
              reload()
              setComments(e.target.checked)
            }}
            data-testid="export-comments"
            className="mt-0.5"
          />
          <span>
            댓글 포함
            <span className="block text-[11px] text-neutral-500">댓글의 글 · 글쓴이 이름 · 시각 · 반응이 파일에 담깁니다(붙은 파일은 이름만).</span>
          </span>
        </label>
      )}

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
              이 데이터베이스의 CSV 와 행 {format === 'html' ? 'HTML' : 'Markdown'} 이 그 뷰의 필터 · 정렬 · 보이는 열대로 나갑니다(내가 보는 대로). 행 안 ·
              페이지 안의 다른 데이터베이스는 모든 행이 들어갑니다.
            </p>
          )}
        </fieldset>
      )}

      {printMode && (
        <>
          <p data-testid="export-print-hint" className="mt-3 text-xs text-neutral-700 dark:text-neutral-300">
            인쇄 창에서 &lsquo;PDF로 저장&rsquo; 을 고르세요.
          </p>
          <button
            type="button"
            onClick={startPrint}
            disabled={printing.kind === 'working'}
            data-testid="export-print"
            className="mt-3 inline-block rounded-md bg-neutral-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-neutral-700 disabled:opacity-50 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
          >
            {printing.kind === 'working' ? '인쇄 문서를 준비하는 중…' : '인쇄'}
          </button>
          {printing.kind === 'error' && (
            <p role="alert" data-testid="export-error" className="mt-3 text-xs text-danger">
              {printing.message}
            </p>
          )}
        </>
      )}

      {!printMode && panel.kind === 'loading' && <p className="mt-3 text-xs text-neutral-500">내보낼 내용을 세는 중…</p>}

      {!printMode && panel.kind === 'error' && (
        <p role="alert" data-testid="export-error" className="mt-3 text-xs text-danger">
          {panel.message}
        </p>
      )}

      {!printMode && panel.kind === 'ready' && (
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
  )
}
