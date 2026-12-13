'use client'

/**
 * 로그인 · 가입 화면 — F-14-01 / F-14-02
 *
 * **로그인과 가입을 구분하지 않는다.** 문구도 흐름도 같다. 구분하는 순간
 * 계정 존재 여부가 화면에 드러난다(F-14-01 시나리오 2).
 *
 * 코드 입력은 6칸 분할이다:
 *   - 붙여넣기 시 자동 분배
 *   - 6자리가 차면 자동 제출
 *   - autocomplete="one-time-code" 로 iOS/Android 자동 채움
 *
 * **비밀번호로도 들어올 수 있다**(8i-1b · F-14-03) — 이메일 단계의 "비밀번호로 로그인". 비밀번호는 선택이라 기본은 코드다. 실패는 무엇이
 * 틀렸는지 말하지 않는다(서버가 같은 말을 준다 — 이메일이 있는지 · 비밀번호가 있는지를 흘리지 않는다). 잊었으면 로그인 코드로 들어와
 * 10분 안에 설정 → 보안에서 새로 정한다(정본 §3.2 [보강] 비밀번호 ⑥ — 그것이 재설정이다).
 *
 * **2단계 인증이 켜진 계정은 둘째 단계를 거친다**(8i-2b · F-14-05) — 첫 단계(코드 · 비밀번호)의 응답이 `mfaRequired` 이거나, 둘째 단계를
 * 안 거친 세션으로 화면을 열어 `/login?mfa=1` 로 돌아왔으면 인증 앱의 6자리 또는 백업 코드를 묻는다. 그 전까지 세션은 진입 게이트에서
 * 막혀 있다(정본 §3.2 [보강] 2단계 인증 ④). "다른 계정으로"는 그 세션을 로그아웃하고 처음으로 간다.
 *
 * **다른 계정 더하기**(8j-3 · F-14-09) — `/login?add=1` 이면 로그인 요청에 `addAccount: true` 를 싣는다: 지금 계정은 로그아웃되지 않고
 * 함께 로그인한 계정이 된다(정본 §3.2 [보강] 다중 계정 ②). `?email=` 이면 이메일을 채워 둔다(스위처의 "다시 로그인" · 초대 화면).
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'

// `passkey-client` 는 라이브러리를 단추를 눌렀을 때 `import()` 로 부른다 — 첫 JS 에는 이 얇은 층만 든다.
import { safeNextPath } from '@/lib/auth/next-path'
import { getPasskey, passkeySupported } from '@/lib/auth/passkey-client'
import {
  PASSKEY_CANCELLED,
  PASSKEY_LOGIN_FAILED,
  PASSKEY_LOGIN_LOCKED,
  PASSKEY_LOGIN_UNAVAILABLE,
} from '@/app/w/[workspaceId]/settings/passkey-messages'

const CODE_LENGTH = 6
const RESEND_COOLDOWN_SECONDS = 60

type Step = 'email' | 'code' | 'password' | 'mfa'

// 주소의 질의(`?mfa=1` · `?add=1` · `?email=`) — 서버(정적 렌더)에서는 빈 것, 하이드레이션 뒤에 주소를 읽는다. effect 에서 setState 하지
// 않으려고 외부 저장소로 읽는다(문자열이라 스냅숏이 안정하다).
const subscribeNothing = () => () => {}
const urlSearch = () => window.location.search
// 렌더 안에서 가변 객체(URLSearchParams)를 들고 다니지 않는다 — React 컴파일러가 그 뒤의 메모이제이션을 추론하지 못한다.
const paramOf = (search: string, name: string): string | null => new URLSearchParams(search).get(name)

export default function LoginPage() {
  const router = useRouter()
  const search = useSyncExternalStore(subscribeNothing, urlSearch, () => '')
  const mfaFromUrl = paramOf(search, 'mfa') === '1'
  // 브라우저가 패스키를 지원하는가(PK-2) — 서버 렌더는 "아니오"로 그리고 하이드레이션 뒤에 브라우저가 말한다. 없으면 단추를 그리지 않는다.
  const passkeyAvailable = useSyncExternalStore(subscribeNothing, passkeySupported, () => false)
  // 다른 계정 더하기(8j-3) — 지금 계정을 로그아웃하지 않는다.
  const addAccount = paramOf(search, 'add') === '1'
  // 고른 단계가 없으면 주소가 정한다 — 둘째 단계를 안 거친 세션으로 돌아왔으면 그 단계부터.
  const [chosen, setStep] = useState<Step | null>(null)
  const step: Step = chosen ?? (mfaFromUrl ? 'mfa' : 'email')
  // 쓴 이메일이 없으면 주소의 것(`?email=` — 다시 로그인 · 초대).
  const [typedEmail, setEmail] = useState<string | null>(null)
  const email = typedEmail ?? paramOf(search, 'email') ?? ''
  const [password, setPassword] = useState('')
  const [mfaCode, setMfaCode] = useState('')
  const [digits, setDigits] = useState<string[]>(Array(CODE_LENGTH).fill(''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [cooldown, setCooldown] = useState(0)

  const inputsRef = useRef<Array<HTMLInputElement | null>>([])
  const submittedFor = useRef<string>('')

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  async function requestCode(resend = false) {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/auth/request-code', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const data = await res.json()

      if (res.status === 429) {
        setError(`요청이 너무 잦습니다. ${data.retryAfterSeconds}초 후 다시 시도해주세요.`)
        return
      }
      if (!res.ok) {
        setError('이메일 주소를 확인해주세요.')
        return
      }

      setStep('code')
      setCooldown(RESEND_COOLDOWN_SECONDS)
      setDigits(Array(CODE_LENGTH).fill(''))
      submittedFor.current = ''

      // 개발 환경에서만 내려온다. 메일함을 열지 않고 테스트할 수 있게.
      setNotice(
        data.devCode
          ? `개발 모드 — 코드: ${data.devCode}`
          : resend
            ? '코드를 다시 보냈습니다.'
            : null,
      )
      if (data.devCode) {
        setDigits(String(data.devCode).split(''))
      }
      setTimeout(() => inputsRef.current[0]?.focus(), 0)
    } catch {
      setError('연결에 실패했습니다. 잠시 후 다시 시도해주세요.')
    } finally {
      setBusy(false)
    }
  }

  /** 들어온 뒤 — 초대 링크에서 왔으면 그리로(같은 출처의 절대경로만), 아니면 처음으로. */
  const goNext = useCallback(() => {
    // useSearchParams() 대신 window.location 을 읽는다 — 전자는 정적 렌더 시 Suspense 경계를 요구해서 이 화면을 동적으로 만들어버린다.
    // 이 코드는 하이드레이션 이후 클릭 시점에만 돈다.
    const next = new URLSearchParams(window.location.search).get('next')
    // 오픈 리다이렉트 방지 — 서버와 같은 한 함수가 판정한다(`//` · `/\` · 제어 문자 · 로그인 화면 자체 거부 · LR-1).
    router.push(safeNextPath(next) ?? '/')
    router.refresh()
  }, [router])

  /** 첫 단계를 통과했다 — 2단계 인증이 켜진 계정이면 둘째 단계로, 아니면 들어간다. */
  const afterFirstStep = useCallback(
    (data: unknown) => {
      if (typeof data === 'object' && data !== null && (data as { mfaRequired?: unknown }).mfaRequired === true) {
        setStep('mfa')
        setMfaCode('')
        setError(null)
        setNotice(null)
        return
      }
      goNext()
    },
    [goNext],
  )

  async function submitMfa() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/auth/mfa-verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code: mfaCode }),
      })
      await res.json().catch(() => null)
      if (res.ok) {
        goNext()
        return
      }
      if (res.status === 401) {
        setStep('email')
        setError('로그인이 끝났습니다. 처음부터 다시 들어오세요.')
        return
      }
      setError(
        res.status === 429
          ? '여러 번 틀렸습니다. "다른 계정으로"를 눌러 처음부터 다시 들어오세요.'
          : '코드가 맞지 않습니다. 인증 앱의 지금 코드나 백업 코드를 넣어 주세요.',
      )
      setMfaCode('')
    } catch {
      setError('연결에 실패했습니다. 잠시 후 다시 시도해주세요.')
    } finally {
      setBusy(false)
    }
  }

  /** 둘째 단계를 그만둔다 — 첫 단계로 받은 세션을 로그아웃하고 처음으로. */
  async function leaveMfa() {
    setBusy(true)
    try {
      await fetch('/api/auth/logout', { method: 'POST', headers: { accept: 'application/json' } }).then((r) => r.text())
    } catch {
      // 연결이 끊겼어도 처음으로 간다 — 세션은 둘째 단계를 거치기 전에는 아무 데도 못 들어간다.
    } finally {
      setBusy(false)
      setStep('email')
      setMfaCode('')
      setError(null)
      setNotice(null)
    }
  }

  async function submitPassword() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const res = await fetch('/api/auth/password-login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, addAccount }),
      })
      if (res.ok) {
        afterFirstStep(await res.json().catch(() => null))
        return
      }
      setError(
        res.status === 429
          ? '여러 번 틀려 잠시 비밀번호로 들어올 수 없습니다. 로그인 코드로 들어오세요.'
          : '이메일 또는 비밀번호가 맞지 않습니다.',
      )
      setPassword('')
    } catch {
      setError('연결에 실패했습니다. 잠시 후 다시 시도해주세요.')
    } finally {
      setBusy(false)
    }
  }

  /** 패스키로 — 이메일 없이. options → 브라우저의 인증 창 → verify → 다른 로그인과 같은 곳으로([보강 PK-2]). */
  async function submitPasskey() {
    setBusy(true)
    setError(null)
    setNotice(null)
    try {
      const begun = await fetch('/api/auth/passkey/login/options', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
      if (!begun.ok) {
        setError(PASSKEY_LOGIN_UNAVAILABLE)
        return
      }
      const { options } = (await begun.json()) as { options?: unknown }
      const got = await getPasskey(options)
      if (got.kind === 'cancelled') {
        setNotice(PASSKEY_CANCELLED)
        return
      }
      if (got.kind === 'failed') {
        setError(PASSKEY_LOGIN_FAILED)
        return
      }
      const res = await fetch('/api/auth/passkey/login/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ response: got.response, addAccount }),
      })
      if (res.ok) {
        afterFirstStep(await res.json().catch(() => null))
        return
      }
      setError(res.status === 429 ? PASSKEY_LOGIN_LOCKED : PASSKEY_LOGIN_FAILED)
    } catch {
      setError('연결에 실패했습니다. 잠시 후 다시 시도해주세요.')
    } finally {
      setBusy(false)
    }
  }

  const submitCode = useCallback(
    async (code: string) => {
      if (submittedFor.current === code) return
      submittedFor.current = code

      setBusy(true)
      setError(null)
      try {
        const res = await fetch('/api/auth/verify-code', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, code, addAccount }),
        })
        const data = await res.json()

        if (res.ok) {
          // 2단계 인증이 켜졌으면 둘째 단계로, 아니면 초대 링크에서 왔으면 그리로 돌려보낸다(`goNext`).
          afterFirstStep(data)
          return
        }

        // 만료와 오입력에 다른 안내를 준다 — 같으면 무한 재시도하게 된다.
        setError(
          data.error === 'expired'
            ? '코드가 만료되었습니다. 다시 받아주세요.'
            : data.error === 'too_many_attempts'
              ? '시도 횟수를 초과했습니다. 코드를 다시 받아주세요.'
              : '코드가 올바르지 않습니다.',
        )
        setDigits(Array(CODE_LENGTH).fill(''))
        submittedFor.current = ''
        inputsRef.current[0]?.focus()
      } catch {
        setError('연결에 실패했습니다.')
        submittedFor.current = ''
      } finally {
        setBusy(false)
      }
    },
    [email, addAccount, afterFirstStep],
  )

  /**
   * 6자리가 채워지면 자동 제출한다.
   *
   * `useEffect` 로 digits 를 감시하지 않는다 — effect 안에서 setState 를 부르는
   * 패턴이라 `react-hooks/set-state-in-effect` 에 걸리고, 실제로도 렌더 사이클과
   * 얽혀 이중 제출이 나기 쉽다. 입력이 일어난 그 자리에서 판단한다.
   */
  function commit(next: string[]) {
    setDigits(next)
    const code = next.join('')
    if (code.length === CODE_LENGTH && /^\d{6}$/.test(code) && !busy) {
      void submitCode(code)
    }
  }

  function setDigitAt(index: number, value: string) {
    const next = [...digits]
    next[index] = value
    commit(next)
  }

  function handleDigitChange(index: number, raw: string) {
    const only = raw.replace(/\D/g, '')
    if (only.length === 0) {
      setDigitAt(index, '')
      return
    }
    // 여러 자리가 한 번에 들어오면(붙여넣기·자동채움) 뒤 칸으로 분배한다
    if (only.length > 1) {
      const next = [...digits]
      for (let i = 0; i < only.length && index + i < CODE_LENGTH; i++) {
        next[index + i] = only[i]
      }
      commit(next)
      const last = Math.min(index + only.length, CODE_LENGTH - 1)
      inputsRef.current[last]?.focus()
      return
    }
    setDigitAt(index, only)
    if (index < CODE_LENGTH - 1) inputsRef.current[index + 1]?.focus()
  }

  function handleDigitKeyDown(index: number, e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Backspace' && digits[index] === '' && index > 0) {
      inputsRef.current[index - 1]?.focus()
    }
    if (e.key === 'ArrowLeft' && index > 0) inputsRef.current[index - 1]?.focus()
    if (e.key === 'ArrowRight' && index < CODE_LENGTH - 1) inputsRef.current[index + 1]?.focus()
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold tracking-tight">notion-clone</h1>
      <p className="mt-2 text-sm text-neutral-500">
        {step === 'email'
          ? addAccount
            ? '다른 계정 더하기 — 지금 계정은 로그아웃되지 않습니다.'
            : '이메일로 계속하기'
          : step === 'password'
            ? `${email} 의 비밀번호`
            : step === 'mfa'
              ? '2단계 인증 — 인증 앱의 6자리 코드나 백업 코드를 넣으세요.'
              : `${email} 으로 6자리 코드를 보냈습니다.`}
      </p>

      {step === 'mfa' ? (
        <form
          className="mt-8 flex flex-col gap-3"
          data-testid="login-mfa-form"
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy) void submitMfa()
          }}
        >
          <label htmlFor="mfa-code" className="text-sm font-medium">
            인증 코드
          </label>
          <input
            id="mfa-code"
            required
            autoComplete="one-time-code"
            autoFocus
            spellCheck={false}
            data-testid="login-mfa-code"
            value={mfaCode}
            onChange={(e) => setMfaCode(e.target.value)}
            placeholder="123456 또는 abcde-fghij"
            className="rounded-md border border-neutral-300 px-3 py-2 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
          />
          <button
            type="submit"
            data-testid="login-mfa-submit"
            disabled={busy || mfaCode.trim().length === 0}
            className="mt-2 rounded-md bg-neutral-900 px-3 py-2 text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
          >
            {busy ? '확인하는 중…' : '확인'}
          </button>
          <button
            type="button"
            data-testid="login-mfa-leave"
            disabled={busy}
            onClick={() => void leaveMfa()}
            className="text-sm text-neutral-500 underline underline-offset-4 disabled:opacity-40"
          >
            다른 계정으로
          </button>
          <p className="text-xs text-neutral-400">
            인증 앱을 쓸 수 없으면 2단계 인증을 켤 때 받은 백업 코드 하나를 넣으세요. 백업 코드는 한 번씩만 쓸 수 있습니다.
          </p>
        </form>
      ) : step === 'email' ? (
        <form
          className="mt-8 flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            void requestCode()
          }}
        >
          <label htmlFor="email" className="text-sm font-medium">
            이메일
          </label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="rounded-md border border-neutral-300 px-3 py-2 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
          />
          <button
            type="submit"
            disabled={busy || email.trim().length === 0}
            className="mt-2 rounded-md bg-neutral-900 px-3 py-2 text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
          >
            {busy ? '보내는 중…' : '계속하기'}
          </button>
          <button
            type="button"
            data-testid="login-password-open"
            disabled={busy || email.trim().length === 0}
            onClick={() => {
              setStep('password')
              setError(null)
              setNotice(null)
            }}
            className="text-sm text-neutral-500 underline underline-offset-4 disabled:no-underline disabled:opacity-40"
          >
            비밀번호로 로그인
          </button>
          {passkeyAvailable && (
            <button
              type="button"
              data-testid="login-passkey"
              disabled={busy}
              onClick={() => void submitPasskey()}
              className="text-sm text-neutral-500 underline underline-offset-4 disabled:no-underline disabled:opacity-40"
            >
              패스키로 로그인
            </button>
          )}
        </form>
      ) : step === 'password' ? (
        <form
          className="mt-8 flex flex-col gap-3"
          data-testid="login-password-form"
          onSubmit={(e) => {
            e.preventDefault()
            void submitPassword()
          }}
        >
          <label htmlFor="password" className="text-sm font-medium">
            비밀번호
          </label>
          <input
            id="password"
            type="password"
            required
            autoComplete="current-password"
            autoFocus
            data-testid="login-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="rounded-md border border-neutral-300 px-3 py-2 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
          />
          <button
            type="submit"
            data-testid="login-password-submit"
            disabled={busy || password.length === 0}
            className="mt-2 rounded-md bg-neutral-900 px-3 py-2 text-white disabled:opacity-40 dark:bg-neutral-100 dark:text-neutral-900"
          >
            {busy ? '확인하는 중…' : '로그인'}
          </button>
          <div className="flex items-center justify-between text-sm">
            <button
              type="button"
              onClick={() => {
                setStep('email')
                setPassword('')
                setError(null)
              }}
              className="text-neutral-500 underline underline-offset-4"
            >
              이메일 변경
            </button>
            <button
              type="button"
              data-testid="login-code-instead"
              disabled={busy}
              onClick={() => {
                setPassword('')
                void requestCode()
              }}
              className="text-neutral-500 underline underline-offset-4 disabled:opacity-40"
            >
              로그인 코드로 받기
            </button>
          </div>
          <p className="text-xs text-neutral-400">
            비밀번호를 잊었다면 로그인 코드로 들어와 10분 안에 설정 → 내 계정 → 보안에서 새로 정하세요.
          </p>
        </form>
      ) : (
        <div className="mt-8 flex flex-col gap-4">
          <div className="flex justify-between gap-2">
            {digits.map((d, i) => (
              <input
                key={i}
                ref={(el) => {
                  inputsRef.current[i] = el
                }}
                inputMode="numeric"
                // 첫 칸에만 붙이면 iOS/Android 가 6자리를 한 번에 채워준다
                autoComplete={i === 0 ? 'one-time-code' : 'off'}
                maxLength={CODE_LENGTH}
                value={d}
                onChange={(e) => handleDigitChange(i, e.target.value)}
                onKeyDown={(e) => handleDigitKeyDown(i, e)}
                aria-label={`코드 ${i + 1}번째 자리`}
                className="h-14 w-12 rounded-md border border-neutral-300 text-center text-xl outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:focus:border-neutral-300"
              />
            ))}
          </div>

          <div className="flex items-center justify-between text-sm">
            <button
              type="button"
              onClick={() => {
                setStep('email')
                setError(null)
                setNotice(null)
              }}
              className="text-neutral-500 underline underline-offset-4"
            >
              이메일 변경
            </button>
            <button
              type="button"
              disabled={cooldown > 0 || busy}
              onClick={() => void requestCode(true)}
              className="text-neutral-500 underline underline-offset-4 disabled:no-underline disabled:opacity-40"
            >
              {cooldown > 0 ? `재발송 (${cooldown}초)` : '코드 재발송'}
            </button>
          </div>

          <p className="text-xs text-neutral-400">
            메일이 보이지 않으면 스팸함을 확인해주세요.
          </p>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-4 text-sm text-red-600">
          {error}
        </p>
      )}
      {notice && <p className="mt-4 text-sm text-neutral-500">{notice}</p>}
    </main>
  )
}
