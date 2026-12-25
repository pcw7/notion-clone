'use client'

/**
 * CSV 합치기 창 — 파일 → 맞춰 보기 → 넣기 → 결과와 되돌리기 (CV-2 · F-09-12 · 정본 §3.4 [보강 CV-2])
 *
 * 뷰 메뉴의 "CSV 합치기" 를 처음 누를 때 받는다. 파일을 고르거나 짝을 바꿀 때마다 서버가 다시 맞춰 보고(읽지 못하는 값의 수는 짝에 달렸다), 넣을
 * 때는 같은 파일과 짝을 보낸다 — 서버가 처음부터 다시 판독한다. 되돌리기는 붙여넣기의 것(`/cells` 의 `undo` — 그 뒤에 고치지 않은 행만 휴지통으로).
 */

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import type { MergeChoice, MergePreview, MergeResult } from '@/lib/import/csv-merge'
import { useFocusTrap } from '@/app/use-focus-trap'

import { importFailureMessage } from '../../import-messages'

type Added = Extract<MergeResult, { ok: true }>

const TYPE_LABEL = { number: '숫자', checkbox: '체크박스', date: '날짜', url: 'URL', email: '이메일', rich_text: '텍스트' } as const

const BLOCKED_NOTE = {
  computed: '자동으로 정해지는 속성이라 넣을 수 없습니다',
  relation: '관계형은 글로 연결을 찾지 않아 넣을 수 없습니다',
  files: '파일 속성에는 넣을 수 없습니다',
  place: '장소 속성에는 글로 넣을 수 없습니다',
} as const

const count = (n: number) => n.toLocaleString('ko-KR')

function failureMessage(reason: unknown, file: string, limit: unknown): string {
  switch (reason) {
    case 'forbidden':
      return '이 데이터베이스에 행을 더하거나 속성을 만들 권한이 없습니다.'
    case 'locked':
      return '데이터베이스가 잠겨 있어 속성 · 옵션을 만들 수 없습니다.'
    case 'not_found':
      return '데이터베이스를 찾을 수 없습니다.'
    case 'schema_changed':
      return '그 사이 속성이 바뀌어 아무것도 넣지 않았습니다. 다시 맞춰 주세요.'
    case 'too_many_properties':
      return '속성이 너무 많아 새 속성을 만들 수 없습니다.'
    case 'invalid_value':
      return '짝을 다시 골라 주세요.'
    case 'unsupported_type':
      return 'CSV(.csv · .tsv) 파일만 합칠 수 있습니다.'
    default:
      return importFailureMessage(reason, file, limit)
  }
}

const valueOf = (choice: MergeChoice): string => (choice.kind === 'property' ? `p:${choice.propertyId}` : choice.kind)

export function CsvMergeDialog({
  workspaceId,
  dataSourceId,
  onClose,
  onChanged,
}: {
  readonly workspaceId: string
  readonly dataSourceId: string
  readonly onClose: () => void
  /** 행이 더해지거나 되돌려졌다 — 화면을 다시 읽는다. */
  readonly onChanged: () => void
}) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<MergePreview | null>(null)
  const [busy, setBusy] = useState<'preview' | 'apply' | 'undo' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [added, setAdded] = useState<Added | null>(null)
  const [undone, setUndone] = useState<string | null>(null)
  const boxRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  /** 늦게 온 맞춰 보기의 답은 버린다. */
  const asked = useRef(0)

  useFocusTrap(boxRef)
  useEffect(() => {
    boxRef.current?.focus()
  }, [])
  // 넣거나 되돌리는 동안에는 닫히지 않는다
  const writing = busy === 'apply' || busy === 'undo'
  const close = () => {
    if (!writing) onClose()
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (!writing) onClose()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [writing, onClose])
  // 누른 단추가 사라지면 포커스가 창 밖으로 떨어진다
  useEffect(() => {
    if (added !== null) closeRef.current?.focus()
  }, [added, undone])

  const send = async (op: 'preview' | 'apply', target: File, choices: readonly MergeChoice[] | null) => {
    const form = new FormData()
    form.append('op', op)
    form.append('file', target)
    if (choices !== null) form.append('choices', JSON.stringify(choices))
    const res = await fetch(`/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/merge-csv`, { method: 'POST', body: form })
    return { res, body: (await res.json().catch(() => null)) as { ok?: boolean; error?: unknown; limit?: unknown } | null }
  }

  const look = async (target: File, choices: readonly MergeChoice[] | null) => {
    const mine = ++asked.current
    setBusy('preview')
    setError(null)
    try {
      const { res, body } = await send('preview', target, choices)
      if (mine !== asked.current) return
      if (res.ok && body?.ok === true) setPreview(body as unknown as MergePreview)
      else if (body?.error === 'schema_changed' && choices !== null) {
        await look(target, null)
        setError(failureMessage('schema_changed', target.name, undefined))
        return
      } else {
        setPreview(null)
        setError(failureMessage(body?.error, target.name, body?.limit))
      }
    } catch {
      if (mine !== asked.current) return
      setError('연결에 실패했습니다.')
    }
    setBusy(null)
  }

  const apply = async () => {
    if (file === null || preview === null || busy !== null) return
    setBusy('apply')
    setError(null)
    try {
      const { res, body } = await send(
        'apply',
        file,
        preview.columns.map((c) => c.choice),
      )
      if (res.ok && body?.ok === true) {
        setAdded(body as unknown as Added)
        setPreview(null)
        onChanged()
      } else if (body?.error === 'schema_changed') {
        await look(file, null)
        setError(failureMessage('schema_changed', file.name, undefined))
        return
      } else setError(failureMessage(body?.error, file.name, body?.limit))
    } catch {
      setError('연결에 실패했습니다. 들어갔는지 표에서 확인해 주세요.')
    }
    setBusy(null)
  }

  const undo = async () => {
    if (added?.created == null || busy !== null) return
    setBusy('undo')
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/data-sources/${dataSourceId}/cells`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op: 'undo', rows: [], created: added.created }),
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; trashed?: string[]; keptRows?: number } | null
      if (res.ok && body?.ok === true) {
        const kept = body.keptRows ?? 0
        setUndone(`${count(body.trashed?.length ?? 0)}개를 휴지통으로 보냈습니다.${kept > 0 ? ` 그 뒤에 고친 ${count(kept)}개는 두었습니다.` : ''}`)
        onChanged()
      } else setError('되돌리지 못했습니다.')
    } catch {
      setError('연결에 실패했습니다. 되돌려졌는지 표에서 확인해 주세요.')
    }
    setBusy(null)
  }

  const choose = (column: number, value: string) => {
    if (file === null || preview === null) return
    const choice: MergeChoice = value.startsWith('p:')
      ? { kind: 'property', propertyId: value.slice(2), type: preview.properties.find((p) => p.id === value.slice(2))!.type }
      : { kind: value === 'new' ? 'new' : 'skip' }
    const columns = preview.columns.map((c, i) => (i === column ? { ...c, choice, blocked: null } : c))
    setPreview({ ...preview, columns })
    void look(
      file,
      columns.map((c) => c.choice),
    )
  }

  const chosen = new Set(preview?.columns.map((c) => valueOf(c.choice)))
  const tooMany = preview !== null && preview.cells > preview.maxCells

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-black/30 px-2 pt-16" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-label="CSV 합치기"
        tabIndex={-1}
        data-testid="csv-merge-dialog"
        className="flex max-h-[80vh] w-[36rem] max-w-full flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4 text-neutral-800 shadow-xl outline-none dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
      >
        <h2 className="text-sm font-medium">CSV 합치기</h2>
        {added === null && (
          <>
            <p className="text-xs text-neutral-500">CSV(.csv · .tsv) 파일의 행을 이 데이터베이스의 맨 뒤에 더합니다. 첫 줄은 열 이름입니다. 있는 행은 고치지 않습니다.</p>
            <input
              type="file"
              accept=".csv,.tsv"
              aria-label="합칠 파일"
              data-testid="csv-merge-file"
              disabled={writing}
              onChange={(e) => {
                const next = e.target.files?.[0] ?? null
                setFile(next)
                setPreview(null)
                setError(null)
                if (next !== null) void look(next, null)
              }}
              className="text-xs"
            />
          </>
        )}
        {preview !== null && (
          <>
            <p className="text-xs" data-testid="csv-merge-rows">
              행 {count(preview.rows)}개
            </p>
            <div className="min-h-0 overflow-y-auto rounded border border-neutral-200 dark:border-neutral-800">
              <table className="w-full table-fixed text-left text-xs">
                <thead className="sticky top-0 bg-neutral-50 text-neutral-500 dark:bg-neutral-900">
                  <tr>
                    <th scope="col" className="w-[28%] px-2 py-1 font-medium">
                      파일의 열
                    </th>
                    <th scope="col" className="w-[32%] px-2 py-1 font-medium">
                      앞의 값
                    </th>
                    <th scope="col" className="px-2 py-1 font-medium">
                      넣을 곳
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {preview.columns.map((column, i) => (
                    <tr key={i} data-testid="csv-merge-column" data-column={column.name} className="border-t border-neutral-100 align-top dark:border-neutral-800">
                      <th scope="row" className="break-words px-2 py-1.5 font-medium">
                        {column.name}
                      </th>
                      <td className="break-words px-2 py-1.5 text-neutral-500">{column.samples.join(' · ')}</td>
                      <td className="px-2 py-1.5">
                        <select
                          aria-label={`${column.name} 열을 넣을 곳`}
                          data-testid="csv-merge-choice"
                          value={valueOf(column.choice)}
                          disabled={writing}
                          onChange={(e) => choose(i, e.target.value)}
                          className="w-full rounded border border-neutral-200 bg-white px-1 py-1 dark:border-neutral-700 dark:bg-neutral-900"
                        >
                          {preview.properties
                            .filter((p) => p.blocked === null)
                            .map((p) => (
                              <option key={p.id} value={`p:${p.id}`} disabled={chosen.has(`p:${p.id}`) && valueOf(column.choice) !== `p:${p.id}`}>
                                {p.name}
                              </option>
                            ))}
                          {preview.canAddProperty && <option value="new">새 속성으로 ({TYPE_LABEL[column.newType]})</option>}
                          <option value="skip">건너뛰기</option>
                        </select>
                        {column.blocked !== null && (
                          <p data-testid="csv-merge-blocked" className="mt-0.5 text-neutral-500">
                            {BLOCKED_NOTE[column.blocked]}
                          </p>
                        )}
                        {column.unreadable > 0 && (
                          <p data-testid="csv-merge-unreadable" className="mt-0.5 text-amber-700 dark:text-amber-400">
                            읽을 수 없는 값 {count(column.unreadable)}개 — 비웁니다
                          </p>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {tooMany && (
              <p data-testid="csv-merge-too-many" className="text-xs text-red-600 dark:text-red-400">
                값이 든 칸이 {count(preview.cells)}개입니다. 한 번에 {count(preview.maxCells)}칸까지입니다.
              </p>
            )}
          </>
        )}
        {added !== null && (
          <div role="status" data-testid="csv-merge-done" className="flex flex-col gap-1 text-xs">
            <p>CSV 에서 {count(added.added)}개를 추가했습니다.</p>
            {added.unreadable > 0 && (
              <p data-testid="csv-merge-done-unreadable" className="text-amber-700 dark:text-amber-400">
                읽을 수 없는 값 {count(added.unreadable)}개는 비웠습니다({added.unreadableColumns.map((c) => `${c.name} ${count(c.count)}개`).join(' · ')}).
              </p>
            )}
            {(added.newProperties > 0 || added.newOptions > 0) && (
              <p className="text-neutral-500">
                새 속성 {count(added.newProperties)}개 · 새 옵션 {count(added.newOptions)}개
              </p>
            )}
            {undone !== null ? (
              <p data-testid="csv-merge-undone">{undone}</p>
            ) : added.created !== null ? (
              <p>
                <button type="button" data-testid="csv-merge-undo" disabled={busy !== null} onClick={() => void undo()} className="underline underline-offset-2 disabled:opacity-40">
                  되돌리기
                </button>
              </p>
            ) : null}
          </div>
        )}
        {error !== null && (
          <p role="alert" data-testid="csv-merge-error" className="text-xs text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <div className="flex items-center gap-2">
          {added === null && (
            <button
              type="button"
              data-testid="csv-merge-submit"
              disabled={busy !== null || preview === null || preview.rows === 0 || tooMany}
              onClick={() => void apply()}
              className="rounded-md bg-neutral-900 px-3 py-1 text-sm text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
            >
              {busy === 'apply' ? '넣는 중…' : preview === null ? '넣기' : `${count(preview.rows)}개 넣기`}
            </button>
          )}
          <button
            ref={closeRef}
            type="button"
            data-testid="csv-merge-close"
            disabled={writing}
            onClick={onClose}
            className="rounded-md border border-neutral-300 px-3 py-1 text-sm disabled:opacity-40 dark:border-neutral-700"
          >
            닫기
          </button>
          {busy === 'preview' && (
            <span role="status" className="text-xs text-neutral-500">
              맞춰 보는 중…
            </span>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
