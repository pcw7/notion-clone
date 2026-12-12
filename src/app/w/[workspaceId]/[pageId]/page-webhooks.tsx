'use client'

/**
 * 페이지 웹훅 칸 — Updates 패널 아래 (히스토리 · 활동 4e-3 · F-11-19)
 *
 * 정본: 00-canonical-data-model.md §3.8 [보강] 페이지 웹훅 — 화면 ⓗ ~ ⓚ
 *
 * 노션은 Updates 패널의 "Connect Slack channel" 이다. 여기는 그 자리에 임의 URL 의 웹훅을 둔다(Slack 은 incoming webhook URL 을 그대로).
 *
 *   - 판정은 서버에 있다 — 패널이 열릴 때 목록을 읽고, 서버가 거절하면(전체 권한이 없다 · 행이다) **칸을 그리지 않는다**.
 *   - 걸기 전에 무엇이 나가는지 한 줄로 알린다(ⓘ). 거절은 까닭마다 말한다.
 *   - 한 줄 = 힌트 · 건 사람 · 상태 · 마지막 배달(ⓙ). 원문 URL 은 서버가 주지 않는다.
 *   - 멈추기 · 다시 켜기 · 지우기 — 지우기는 한 번 더 묻는다(ⓚ).
 */

import { useEffect, useState } from 'react'

import { formatVersionTime } from '@/lib/history/format'
import {
  deliveryRowLabel,
  lastDeliveryLabel,
  testErrorMessage,
  testResultLabel,
  WEBHOOK_NOTICE,
  WEBHOOKS_OFF_NOTICE,
  webhookErrorMessage,
  webhookStateLabel,
} from './webhook-messages'

type Hook = {
  readonly id: string
  readonly urlHint: string
  /** 서명 키를 만든 날(WH-1) — 키 자체는 서버가 다시 주지 않는다. */
  readonly signedAt: string | null
  readonly createdBy: { readonly id: string; readonly name: string }
  readonly paused: { readonly at: string; readonly reason: string } | null
  readonly lastDelivery: { readonly status: string; readonly at: string; readonly httpStatus: number | null } | null
}

type Delivery = {
  readonly id: string
  readonly status: string
  readonly attempts: number
  readonly httpStatus: number | null
  readonly finishedAt: string | null
  readonly nextAttemptAt: string | null
  readonly eventCount: number
}

type ErrorBody = { error?: string; problem?: string }

export function PageWebhooks({ workspaceId, pageId }: { workspaceId: string; pageId: string }) {
  // null — 아직 읽는 중이거나 서버가 거절했다(칸을 그리지 않는다)
  const [hooks, setHooks] = useState<readonly Hook[] | null>(null)
  /** 소유자가 워크스페이스의 웹훅을 껐다(10n-70) — 안내를 띄우고 "연결" 을 거둔다(서버가 다시 묻는다). */
  const [off, setOff] = useState(false)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState<string | null>(null)
  /** 방금 만든 서명 키 — 이 한 번만 보인다(WH-1). 닫으면 다시 볼 수 없다. */
  const [shownKey, setShownKey] = useState<{ readonly id: string; readonly key: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const base = `/api/workspaces/${workspaceId}/pages/${pageId}/webhooks`

  // 바꾸고 나면 다시 읽는다 — 번호를 올리면 아래 이펙트가 돈다
  const [reloads, setReloads] = useState(0)

  useEffect(() => {
    let alive = true
    fetch(base)
      .then(async (res) => {
        const body = res.ok ? ((await res.json().catch(() => ({}))) as { webhooks?: Hook[]; disabled?: boolean }) : {}
        if (!alive) return
        setHooks(Array.isArray(body.webhooks) ? body.webhooks : null)
        setOff(body.disabled === true)
      })
      .catch(() => {
        if (alive) setHooks(null)
      })
    return () => {
      alive = false
    }
  }, [base, reloads])

  const act = async (request: () => Promise<Response>, after?: () => void) => {
    setBusy(true)
    setError(null)
    try {
      const res = await request()
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as ErrorBody
        setError(webhookErrorMessage(body.error, body.problem))
        return
      }
      after?.()
      setReloads((n) => n + 1)
    } catch {
      setError('웹훅을 바꾸지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  // 시험 보내기(WH-2) — 누르는 동안 그 줄만 비활성 · 결과는 한 줄. 같은 웹훅을 다시 누르면 지난 결과를 치우고 새로 낸다.
  const [testing, setTesting] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<{ readonly id: string; readonly text: string; readonly ok: boolean } | null>(null)
  // 배달 기록(WH-2) — 한 번에 하나만 펼친다 · 펼칠 때(그리고 목록을 다시 읽을 때) 읽는다
  const [openLog, setOpenLog] = useState<string | null>(null)
  const [log, setLog] = useState<{ readonly id: string; readonly rows: readonly Delivery[] | null } | null>(null)

  useEffect(() => {
    if (openLog === null) return
    let alive = true
    fetch(`${base}/${openLog}/deliveries?limit=20`)
      .then(async (res) => {
        const body = res.ok ? ((await res.json().catch(() => ({}))) as { deliveries?: Delivery[] }) : {}
        if (alive) setLog({ id: openLog, rows: Array.isArray(body.deliveries) ? body.deliveries : null })
      })
      .catch(() => {
        if (alive) setLog({ id: openLog, rows: null })
      })
    return () => {
      alive = false
    }
  }, [base, openLog, reloads])

  if (hooks === null) return null

  /** 시험 보내기 — 진짜 배달과 같은 길로 바로 보내고 결과를 한 줄로 보인다. */
  const sendTest = async (hook: Hook) => {
    setTesting(hook.id)
    setTestResult(null)
    try {
      const res = await fetch(`${base}/${hook.id}/test`, { method: 'POST' })
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; outcome?: string; httpStatus?: number | null; error?: string; retryAfterSeconds?: number }
      if (!res.ok) setTestResult({ id: hook.id, text: testErrorMessage(body.error, body.retryAfterSeconds), ok: false })
      else setTestResult({ id: hook.id, text: testResultLabel(body.outcome, body.httpStatus), ok: body.ok === true })
    } catch {
      setTestResult({ id: hook.id, text: '시험을 보내지 못했습니다.', ok: false })
    } finally {
      setTesting(null)
    }
  }

  /** 서명 키를 만든다(있으면 다시 만든다) — 응답의 키를 한 번만 보여 준다. */
  const makeKey = async (hook: Hook) => {
    setBusy(true)
    setError(null)
    setCopied(false)
    try {
      const res = await fetch(`${base}/${hook.id}/signing-key`, { method: 'POST' })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as ErrorBody
        setError(webhookErrorMessage(body.error, body.problem))
        return
      }
      const body = (await res.json().catch(() => ({}))) as { key?: unknown }
      if (typeof body.key === 'string') setShownKey({ id: hook.id, key: body.key })
      setReloads((n) => n + 1)
    } catch {
      setError('서명 키를 만들지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section data-testid="page-webhooks" aria-label="웹훅" className="mt-2 flex flex-col gap-2 border-t border-neutral-200 pt-3 dark:border-neutral-700">
      <h3 className="text-xs font-semibold">웹훅</h3>
      {off ? (
        <p role="status" data-testid="page-webhooks-off" className="rounded bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {WEBHOOKS_OFF_NOTICE}
        </p>
      ) : (
        <p className="text-xs text-neutral-500">{WEBHOOK_NOTICE}</p>
      )}
      {hooks.length > 0 && (
        <ul className="flex flex-col gap-2">
          {hooks.map((hook) => (
            <li
              key={hook.id}
              data-testid="page-webhook"
              data-state={hook.paused === null ? 'on' : hook.paused.reason}
              className="rounded border border-neutral-200 p-2 text-xs dark:border-neutral-700"
            >
              <div className="font-medium break-all">{hook.urlHint}</div>
              <div className="text-neutral-500">
                {hook.createdBy.name || '이름 없음'} · <span data-testid="page-webhook-state">{webhookStateLabel(hook.paused)}</span>
              </div>
              <div data-testid="page-webhook-last" className="text-neutral-500">
                {lastDeliveryLabel(hook.lastDelivery, (iso) => formatVersionTime(iso))}
              </div>
              <div data-testid="page-webhook-sign" data-signed={hook.signedAt === null ? 'no' : 'yes'} className="mt-1 flex flex-wrap items-center gap-1 text-neutral-500">
                <span data-testid="page-webhook-sign-state">
                  {hook.signedAt === null ? '서명 키 없음' : `서명 키 설정됨 (${formatVersionTime(hook.signedAt)})`}
                </span>
                <button
                  type="button"
                  data-testid="page-webhook-sign-make"
                  disabled={busy}
                  onClick={() => void makeKey(hook)}
                  className="rounded border border-neutral-300 px-2 py-0.5 text-neutral-900 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-100 dark:hover:bg-neutral-800"
                >
                  {hook.signedAt === null ? '서명 키 만들기' : '다시 만들기'}
                </button>
              </div>
              {shownKey?.id === hook.id && (
                <div data-testid="page-webhook-key-box" role="status" className="mt-1 rounded bg-amber-50 p-2 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
                  <code data-testid="page-webhook-key" className="block break-all select-all">
                    {shownKey.key}
                  </code>
                  <p className="mt-1">이 창을 닫으면 다시 볼 수 없습니다. 다시 만들면 이전 키는 바로 쓸 수 없게 됩니다.</p>
                  <p className="mt-1">
                    검증: 받은 몸 그대로에 키로 HMAC-SHA256 을 계산해 헤더 <code>X-Notion-Signature</code>(<code>sha256=…</code>)와 비교하세요.
                  </p>
                  <div className="mt-1 flex gap-1">
                    <button
                      type="button"
                      data-testid="page-webhook-key-copy"
                      onClick={() => void navigator.clipboard?.writeText(shownKey.key).then(() => setCopied(true), () => setCopied(false))}
                      className="rounded border border-amber-400 px-2 py-0.5"
                    >
                      {copied ? '복사됨' : '복사'}
                    </button>
                    <button
                      type="button"
                      data-testid="page-webhook-key-close"
                      onClick={() => {
                        setShownKey(null)
                        setCopied(false)
                      }}
                      className="rounded border border-amber-400 px-2 py-0.5"
                    >
                      닫기
                    </button>
                  </div>
                </div>
              )}
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  data-testid="webhook-test"
                  disabled={testing === hook.id}
                  onClick={() => void sendTest(hook)}
                  className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  시험 보내기
                </button>
                <button
                  type="button"
                  data-testid="webhook-deliveries-toggle"
                  aria-expanded={openLog === hook.id}
                  onClick={() => setOpenLog(openLog === hook.id ? null : hook.id)}
                  className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  배달 기록
                </button>
                {testResult?.id === hook.id && (
                  <span
                    role="status"
                    data-testid="webhook-test-result"
                    data-ok={testResult.ok ? 'yes' : 'no'}
                    className={testResult.ok ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}
                  >
                    {testResult.text}
                  </span>
                )}
              </div>
              {openLog === hook.id && (
                <ul data-testid="webhook-deliveries" className="mt-1 flex flex-col gap-0.5 text-neutral-500">
                  {log?.id !== hook.id ? (
                    <li>불러오는 중…</li>
                  ) : log.rows === null ? (
                    <li>배달 기록을 읽지 못했습니다.</li>
                  ) : log.rows.length === 0 ? (
                    <li data-testid="webhook-deliveries-empty">아직 배달 기록이 없습니다.</li>
                  ) : (
                    log.rows.map((row) => (
                      <li key={row.id} data-testid="webhook-delivery-row" data-status={row.status}>
                        {deliveryRowLabel(row, (iso) => formatVersionTime(iso))}
                      </li>
                    ))
                  )}
                </ul>
              )}
              <div className="mt-1 flex gap-1">
                <button
                  type="button"
                  data-testid="page-webhook-toggle"
                  disabled={busy}
                  onClick={() =>
                    void act(() =>
                      fetch(`${base}/${hook.id}`, {
                        method: 'PATCH',
                        headers: { 'content-type': 'application/json' },
                        body: JSON.stringify({ paused: hook.paused === null }),
                      }),
                    )
                  }
                  className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                >
                  {hook.paused === null ? '멈추기' : '다시 켜기'}
                </button>
                {confirming === hook.id ? (
                  <>
                    <button
                      type="button"
                      data-testid="page-webhook-remove-confirm"
                      disabled={busy}
                      onClick={() => void act(() => fetch(`${base}/${hook.id}`, { method: 'DELETE' }), () => setConfirming(null))}
                      className="rounded bg-red-600 px-2 py-0.5 text-white hover:bg-red-700"
                    >
                      지우기
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirming(null)}
                      className="rounded border border-neutral-300 px-2 py-0.5 dark:border-neutral-700"
                    >
                      취소
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    data-testid="page-webhook-remove"
                    disabled={busy}
                    onClick={() => setConfirming(hook.id)}
                    className="rounded border border-neutral-300 px-2 py-0.5 hover:bg-neutral-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
                  >
                    지우기
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!off && (
      <form
        className="flex gap-1"
        onSubmit={(e) => {
          e.preventDefault()
          void act(
            () => fetch(base, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url }) }),
            () => setUrl(''),
          )
        }}
      >
        <input
          data-testid="page-webhook-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://hooks.slack.com/services/…"
          aria-label="웹훅 주소"
          className="min-w-0 flex-1 rounded border border-neutral-300 px-2 py-1 text-xs dark:border-neutral-700 dark:bg-neutral-900"
        />
        <button
          type="submit"
          data-testid="page-webhook-add"
          disabled={busy || url.trim() === ''}
          className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-50 disabled:opacity-50 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          연결
        </button>
      </form>
      )}
      {error !== null && (
        <p role="alert" data-testid="page-webhook-error" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </p>
      )}
    </section>
  )
}
