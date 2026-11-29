/**
 * "내가 아니에요" 화면 — 새 기기 알림 메일의 링크로 연다 (AC-3 · AC-5 · F-14-08)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑭ [AC-3] [AC-5 고침] · 14-auth-accounts.md F-14-08 *"본인이 아니면 This was not me"*
 *
 * 로그인하지 않아도 된다 — 증명은 링크의 서명 토큰이다. **이 화면은 아무것도 바꾸지 않는다**(메일의 링크 미리보기 · 검사기가 열어도
 * 그대로) — 단추가 폼으로 `POST /api/auth/not-me` 를 보내 **그 로그인의 기기만** 로그아웃시키고(노션과 같다 — 다른 기기는 그대로),
 * 이 화면으로 돌아온다(`done=1`). 돌아온 화면은 토큰이 정말 쓰였는지 다시 보고 "로그아웃했다"고 말한다(주소의 `done` 만으로 말하지 않는다).
 * JS 없이 돈다.
 *
 * 끝나면 비밀번호를 바꾸고 2단계 인증을 켜라고 말한다. 이 브라우저가 **그 사람으로** 로그인해 있으면 보안 설정으로 곧바로 가는 링크를,
 * 아니면 로그인 링크를 준다(다른 계정의 설정으로 보내지 않는다). 비밀번호를 쓰지 않으면 로그인 코드가 오는 메일함을 지키라고.
 */

import type { Metadata } from 'next'

import Link from '@/app/link'
import { getCurrentUser } from '@/lib/auth/current-user'
import { deviceReportOwner, previewDeviceReport } from '@/lib/auth/devices'
import { SCREEN_TITLES } from '@/lib/nav/screen-title'
import { listWorkspacesForUser } from '@/lib/workspace/list'

// 화면 제목(10d-7a · F-12-13) — 루트의 틀이 `… · notion-clone` 을 붙인다
export const metadata: Metadata = { title: SCREEN_TITLES.notMe }

const MAIN = 'mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 px-6'
const NOTE = 'text-sm text-neutral-600 dark:text-neutral-400'
const LINK = 'text-sm underline underline-offset-4'

/** 이 브라우저가 그 사람으로 로그인해 있으면 그 사람의 보안 설정 주소 — 아니면 null(로그인 링크를 준다). */
async function securityHrefFor(owner: string | null): Promise<string | null> {
  if (owner === null) return null
  const me = await getCurrentUser()
  if (me === null || me.userId !== owner) return null
  const first = (await listWorkspacesForUser(me.userId))[0]
  return first === undefined ? null : `/w/${first.workspaceId}/settings?s=account.security`
}

function After({ securityHref }: { securityHref: string | null }) {
  return (
    <>
      <p className={NOTE}>
        비밀번호를 바꾸세요. 그리고 <b>2단계 인증</b>을 켜 두면 비밀번호가 새어도 다른 사람이 들어오지 못합니다 — 둘 다 <b>설정 → 내 계정 →
        보안</b>에 있습니다. 비밀번호를 쓰지 않는다면 로그인 코드가 오는 메일 계정의 보안을 확인하세요(그 메일함을 가진 사람은 누구나 로그인
        코드를 받을 수 있습니다).
      </p>
      {securityHref !== null ? (
        <Link href={securityHref} data-testid="not-me-security" className={LINK}>
          보안 설정 열기 — 비밀번호 바꾸기 · 2단계 인증 켜기
        </Link>
      ) : (
        <Link href="/login" data-testid="not-me-login" className={LINK}>
          로그인해서 비밀번호 바꾸기
        </Link>
      )}
    </>
  )
}

export default async function NotMePage({ searchParams }: { searchParams: Promise<{ t?: string | string[]; done?: string | string[] }> }) {
  const { t, done } = await searchParams
  const token = typeof t === 'string' ? t : null
  const preview = await previewDeviceReport(token)

  if (!preview.ok && preview.reason === 'already_used') {
    const securityHref = await securityHrefFor(await deviceReportOwner(token))
    return (
      <main data-testid="not-me" data-state={done === '1' ? 'done' : 'used'} className={MAIN}>
        <h1 className="text-xl font-semibold">{done === '1' ? '그 기기에서 로그아웃했습니다' : '이미 처리한 링크입니다'}</h1>
        <p className={NOTE}>
          {done === '1'
            ? '알림의 로그인에 쓴 기기가 로그아웃되었습니다. 다른 기기의 로그인과 API 토큰은 그대로입니다 — 모르는 기기 · 토큰이 더 있으면 설정의 "로그인한 기기" · "API 토큰"에서 끊으세요.'
            : '이 링크로 이미 그 기기를 로그아웃시켰습니다. 링크는 한 번만 쓸 수 있습니다.'}
        </p>
        <After securityHref={securityHref} />
      </main>
    )
  }

  if (!preview.ok) {
    return (
      <main data-testid="not-me" data-state={preview.reason} className={MAIN}>
        <h1 className="text-xl font-semibold">{preview.reason === 'expired' ? '링크가 만료되었습니다' : '유효하지 않은 링크입니다'}</h1>
        <p className={NOTE}>
          알림의 링크는 7일 동안만 쓸 수 있습니다. 모르는 로그인이 걱정되면 로그인한 뒤 설정 → 내 계정 → 보안의 &ldquo;로그인한 기기&rdquo;에서
          모르는 기기를 로그아웃시키고 비밀번호를 바꾸세요.
        </p>
        <Link href="/login" className={LINK}>
          로그인
        </Link>
      </main>
    )
  }

  return (
    <main data-testid="not-me" data-state="ready" className={MAIN}>
      <h1 className="text-xl font-semibold">이 로그인이 본인이 아니었나요?</h1>
      <p className={NOTE} data-testid="not-me-device">
        {preview.value.device} · {preview.value.signedInAt.slice(0, 16).replace('T', ' ')} UTC 에 로그인했습니다.
      </p>
      <p className={NOTE}>
        아래 단추를 누르면 <b>그 로그인에 쓴 기기</b>가 로그아웃됩니다. 지금 쓰는 다른 기기는 그대로입니다. 그 뒤 비밀번호를 바꾸고 2단계 인증을
        켜세요.
      </p>
      <form method="post" action="/api/auth/not-me">
        <input type="hidden" name="t" value={token ?? ''} />
        <button
          type="submit"
          data-testid="not-me-submit"
          className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700 dark:bg-red-500 dark:hover:bg-red-600"
        >
          그 기기에서 로그아웃
        </button>
      </form>
      <p className="text-xs text-neutral-500">본인이 로그인한 것이라면 이 화면을 닫으면 됩니다.</p>
    </main>
  )
}
