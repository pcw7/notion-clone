'use client'

/**
 * 웹훅 보내기 액션의 편집 칸 — 자동화 5c-3 (F-08-09) · AN-2 에서 `action-editor.tsx` 에서 떼어 지연 로드한다
 *
 * 정본: 00-canonical-data-model.md §3.10 [보강] 버튼 속성 ⑭ · [보강 AN-2] ③ — 데이터베이스 화면의 번들 예산 때문에 이 액션을 그릴 때만 받는다.
 */

import { useState } from 'react'

import { formatVersionTime } from '@/lib/history/format'
import type { ActionDraft, Field, HeaderDraft } from './action-editor'
import type { ApiResult } from './table-api'

/** 웹훅의 헤더 상한(서버 `MAX_WEBHOOK_HEADERS` 와 같다). */
const MAX_HEADERS = 10

/** 웹훅 칸 — 받는 주소 · 헤더 · 보낼 속성(⑭). 저장된 주소 · 헤더 값은 보이지 않는다 — 비워 두면 그대로. */
export default function Webhook({
  p,
  fields,
  draft,
  onChange,
  makeKey,
}: {
  p: string
  fields: readonly Field[]
  draft: Extract<ActionDraft, { kind: 'webhook' }>
  onChange: (next: Extract<ActionDraft, { kind: 'webhook' }>) => void
  /** 서명 키 만들기(WH-1) — 주지 않으면(버튼) 칸이 서지 않는다. */
  makeKey?: (ref: string) => Promise<ApiResult<{ readonly key: string; readonly signedAt: string }>>
}) {
  /** 방금 만든 키 — 이 한 번만 보인다. 닫으면 다시 볼 수 없다. */
  const [shown, setShown] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const box = 'min-w-0 flex-1 rounded border border-neutral-300 px-1 py-0.5 dark:border-neutral-700 dark:bg-neutral-900'
  const setHeader = (i: number, next: HeaderDraft | null) =>
    onChange({ ...draft, headers: next === null ? draft.headers.filter((_, j) => j !== i) : draft.headers.map((h, j) => (j === i ? next : h)) })
  return (
    <div className="flex flex-col gap-1">
      <label className="flex items-center gap-1">
        <span className="w-10 shrink-0 text-neutral-500">주소</span>
        <input
          type="url"
          aria-label="받는 주소"
          data-testid={`${p}-webhook-url`}
          value={draft.url}
          placeholder={draft.urlHint === null ? 'https://…' : `지금: ${draft.urlHint} — 비우면 그대로`}
          autoComplete="off"
          onChange={(e) => onChange({ ...draft, url: e.target.value })}
          className={box}
        />
      </label>
      {draft.headers.map((h, i) => (
        <div key={i} className="flex items-center gap-1" data-testid={`${p}-webhook-header`}>
          <input
            type="text"
            aria-label="헤더 이름"
            data-testid={`${p}-webhook-header-name`}
            value={h.name}
            disabled={h.saved}
            onChange={(e) => setHeader(i, { ...h, name: e.target.value })}
            className={`${box} max-w-[8rem]`}
          />
          <input
            type="text"
            aria-label={`${h.name || '헤더'} 값`}
            data-testid={`${p}-webhook-header-value`}
            value={h.value}
            placeholder={h.saved ? '저장된 값 — 비우면 그대로' : '값'}
            autoComplete="off"
            onChange={(e) => setHeader(i, { ...h, value: e.target.value })}
            className={box}
          />
          <button type="button" aria-label="이 헤더 빼기" onClick={() => setHeader(i, null)} className="px-1 text-neutral-400 hover:text-red-600">
            ×
          </button>
        </div>
      ))}
      {draft.headers.length < MAX_HEADERS && (
        <button
          type="button"
          data-testid={`${p}-webhook-add-header`}
          onClick={() => onChange({ ...draft, headers: [...draft.headers, { name: '', value: '', saved: false }] })}
          className="self-start text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
        >
          + 헤더
        </button>
      )}
      {fields.length === 0 ? (
        <p className="text-neutral-500">보낼 속성이 없습니다 — 페이지의 id 와 주소만 갑니다.</p>
      ) : (
      <fieldset className="flex flex-col gap-0.5">
        <legend className="text-neutral-500">보낼 속성 — 고르지 않으면 행의 id 와 주소만</legend>
        {fields.map((f) => (
          <label key={f.id} className="flex items-center gap-1">
            <input
              type="checkbox"
              data-testid={`${p}-webhook-property`}
              data-property-id={f.id}
              checked={draft.properties.includes(f.id)}
              onChange={(e) =>
                onChange({ ...draft, properties: e.target.checked ? [...draft.properties, f.id] : draft.properties.filter((x) => x !== f.id) })
              }
            />
            {f.name}
          </label>
        ))}
      </fieldset>
      )}
      {makeKey !== undefined && (
        <div data-testid={`${p}-webhook-sign`} className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-1">
            <span className="w-10 shrink-0 text-neutral-500">서명</span>
            {draft.ref === null ? (
              <span className="text-neutral-500">저장한 뒤에 서명 키를 만들 수 있습니다.</span>
            ) : (
              <>
                <span data-testid={`${p}-webhook-sign-state`} className="text-neutral-500">
                  {draft.signedAt === null ? '서명 키 없음' : `서명 키 설정됨 (${formatVersionTime(draft.signedAt)})`}
                </span>
                <button
                  type="button"
                  data-testid={`${p}-webhook-sign-make`}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    setProblem(null)
                    setCopied(false)
                    const made = await makeKey(draft.ref as string)
                    setBusy(false)
                    if (!made.ok) return setProblem(made.message)
                    setShown(made.value.key)
                    onChange({ ...draft, signedAt: made.value.signedAt })
                  }}
                  className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  {draft.signedAt === null ? '서명 키 만들기' : '다시 만들기'}
                </button>
              </>
            )}
          </div>
          {problem !== null && (
            <p role="alert" className="text-red-600 dark:text-red-400">
              {problem}
            </p>
          )}
          {shown !== null && (
            <div data-testid={`${p}-webhook-key-box`} role="status" className="rounded bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <code data-testid={`${p}-webhook-key`} className="block break-all select-all">
                {shown}
              </code>
              <p className="mt-1">이 창을 닫으면 다시 볼 수 없습니다. 다시 만들면 이전 키는 바로 쓸 수 없게 됩니다.</p>
              <p className="mt-1">
                검증: 받은 몸 그대로에 키로 HMAC-SHA256 을 계산해 헤더 <code>X-Notion-Signature</code>(<code>sha256=…</code>)와 비교하세요.
              </p>
              <div className="mt-1 flex gap-1">
                <button
                  type="button"
                  data-testid={`${p}-webhook-key-copy`}
                  onClick={() => void navigator.clipboard?.writeText(shown).then(() => setCopied(true), () => setCopied(false))}
                  className="rounded border border-amber-400 px-2 py-0.5"
                >
                  {copied ? '복사됨' : '복사'}
                </button>
                <button
                  type="button"
                  data-testid={`${p}-webhook-key-close`}
                  onClick={() => {
                    setShown(null)
                    setCopied(false)
                  }}
                  className="rounded border border-amber-400 px-2 py-0.5"
                >
                  닫기
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      <p className="text-neutral-500">
        몸은 <code>{'{ run_id, page, properties }'}</code> — 받는 쪽은 <code>run_id</code> 로 겹친 것을 거르세요. 네 번 실패하면 멈춥니다.
      </p>
    </div>
  )
}
