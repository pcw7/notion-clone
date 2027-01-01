'use client'

/**
 * 가져오기 — 사이드바의 "가져오기"가 여는 창 (잔여 묶음 8m-1 · F-09-12)
 *
 * 정본: 09-api-integrations.md F-09-12 *"좌측 사이드바 하단의 Import 클릭 … 파일 다중 선택 … 완료 시 임포트된 페이지로 이동하는 링크와, 실패 항목
 *       리포트 제공"*
 *
 * 마크다운 · HTML · 텍스트 · Word 파일을 여럿, 또는 ZIP 하나를 고르면 내 개인 페이지로 가져온다(판정 · 쓰기는 서버 — `importFiles` · `importZip`). 끝나면
 * 가져온 페이지의 링크와 **옮기지 못한 것**(표 · HTML · 로컬 이미지 …), ZIP 이면 **건너뛴 항목과 이유**를 말한다. 낱 파일이 거부되면 무엇이
 * 왜인지 말하고 아무 페이지도 남지 않는다(전부이거나 아무것도).
 *
 * 단추는 `import-button.tsx`(BD-2) — 창은 연 뒤에야 받는다. 열 때마다 새로 마운트되므로 고른 파일 · 오류 · 결과가 비워진 채 시작한다.
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from '@/app/link'
import { useFocusTrap } from '@/app/use-focus-trap'
import { useRouter } from 'next/navigation'

import { databaseSummary, IMPORT_ACCEPT, importFailureMessage, importedNotice, lossesSummary, skipReasonLabel, skippedNotice } from './import-messages'

type Skip = { readonly path: string; readonly reason: string }
type Imported = {
  readonly id: string
  readonly title: string
  readonly database?: { rows: number; columns: number; types: Record<string, number>; bodies?: number; added?: number }
}
type Done = { readonly pages: readonly Imported[]; readonly losses: string; readonly skipped: readonly Skip[] }

/** 건너뛴 항목은 앞의 열까지만 펼친다 — 나머지는 수로. */
const SHOWN_SKIPS = 10

export function ImportDialog({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const router = useRouter()
  const [files, setFiles] = useState<File[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)

  // 포커스 — 열면 창 안으로 · Tab 은 창 안에서만 돈다 · 닫으면 연 단추로 돌아간다(UI-1 · FT-1 훅). 훅이 먼저 — 연 요소를 기억한 뒤에 옮긴다
  useFocusTrap(boxRef)
  useEffect(() => {
    boxRef.current?.focus()
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const submit = async () => {
    if (busy || files.length === 0) return
    setBusy(true)
    setError(null)
    try {
      const form = new FormData()
      for (const f of files) form.append('files', f)
      const res = await fetch(`/api/workspaces/${workspaceId}/import`, { method: 'POST', body: form })
      const data = (await res.json().catch(() => null)) as
        | { pages?: Imported[]; losses?: Record<string, number>; skipped?: Skip[]; error?: unknown; file?: unknown; limit?: unknown }
        | null
      if (!res.ok || !data?.pages) {
        setError(importFailureMessage(data?.error, data?.file, data?.limit))
        return
      }
      setDone({ pages: data.pages, losses: lossesSummary(data.losses), skipped: data.skipped ?? [] })
      setFiles([])
      router.refresh()
    } catch {
      setError('연결에 실패했습니다. 가져오지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  // 문서 맨 위로 띄운다 — 사이드바(쌓임 맥락) 안에 그리면 데이터베이스 화면의 도구줄 아래로 깔리고 사이드바가 접히면 함께 잘린다(AI 만들기 창과 같다)
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 pt-24" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label="가져오기"
        tabIndex={-1}
        data-testid="import-dialog"
        className="flex w-96 max-w-[95vw] flex-col outline-none gap-3 rounded-lg border border-neutral-200 bg-white p-4 shadow-xl dark:border-neutral-800 dark:bg-neutral-950"
      >
        <h2 className="text-sm font-medium">가져오기</h2>
        <p className="text-xs text-neutral-500">
          마크다운(.md) · HTML(.html) · 텍스트(.txt) · Word(.docx) · CSV(.csv · .tsv) 파일, 또는 ZIP 하나를 내 개인 페이지로 가져옵니다. 파일 하나가 페이지
          하나이고, CSV 는 데이터베이스가 됩니다(첫 줄은 열 이름). ZIP 의 폴더는 페이지의 계층이 되고, CSV 와 같은 이름 폴더의 마크다운 · HTML 은
          행의 본문이 됩니다.
        </p>
        <input
          type="file"
          multiple
          accept={IMPORT_ACCEPT}
          data-testid="import-files"
          onChange={(e) => {
            setFiles(Array.from(e.target.files ?? []))
            setError(null)
            setDone(null)
          }}
          className="text-xs"
        />
        <div className="flex gap-2">
          <button
            type="button"
            data-testid="import-submit"
            disabled={busy || files.length === 0}
            onClick={() => void submit()}
            className="rounded-md bg-neutral-900 px-3 py-1 text-sm text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
          >
            {busy ? '가져오는 중…' : files.length > 1 ? `${files.length}개 가져오기` : '가져오기'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-neutral-300 px-3 py-1 text-sm dark:border-neutral-700"
          >
            닫기
          </button>
        </div>
        {error !== null && (
          <p role="alert" data-testid="import-error" className="text-xs text-danger">
            {error}
          </p>
        )}
        {done !== null && (
          <div role="status" data-testid="import-done" className="flex flex-col gap-1 text-xs">
            <p data-testid="import-notice">
              {importedNotice(
                done.pages.filter((p) => !p.database).length,
                done.pages.filter((p) => p.database).length,
                // 행 수는 ZIP 의 결과(`bodies` 가 있다)에서만 말한다
                done.pages.some((p) => p.database?.bodies !== undefined) ? done.pages.reduce((sum, p) => sum + (p.database?.rows ?? 0), 0) : undefined,
              )}
            </p>
            <ul className="flex flex-col gap-0.5">
              {done.pages.map((p) => (
                <li key={p.id}>
                  <Link
                    href={p.database ? `/w/${workspaceId}/db/${p.id}` : `/w/${workspaceId}/${p.id}`}
                    data-testid="import-page-link"
                    data-page-id={p.id}
                    onClick={onClose}
                    className="underline underline-offset-2"
                  >
                    {p.database ? `🗃️ ${p.title}` : p.title}
                  </Link>
                  {p.database && (
                    <span data-testid="import-database-summary" className="ml-1 text-neutral-500">
                      {databaseSummary(p.database)}
                    </span>
                  )}
                </li>
              ))}
            </ul>
            {done.losses !== '' && (
              <p data-testid="import-losses" className="text-warning">
                {done.losses}
              </p>
            )}
            {done.skipped.length > 0 && (
              <div data-testid="import-skipped" className="text-warning">
                <p>{skippedNotice(done.skipped.length)}</p>
                <ul className="ml-3 list-disc">
                  {done.skipped.slice(0, SHOWN_SKIPS).map((s) => (
                    <li key={s.path} data-testid="import-skipped-item" data-reason={s.reason} className="break-all">
                      {s.path} — {skipReasonLabel(s.reason, s.path)}
                    </li>
                  ))}
                </ul>
                {done.skipped.length > SHOWN_SKIPS && <p>… 그 밖에 {done.skipped.length - SHOWN_SKIPS}개</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
