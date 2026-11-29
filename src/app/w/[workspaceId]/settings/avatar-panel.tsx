'use client'

/**
 * 프로필 사진 — 올리기 · 바꾸기 · 지우기 (AC-5 · F-14-15)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5] · 14-auth-accounts.md F-14-15 *"아바타 클릭 업로드"*
 *
 * 사진을 고르면 이 브라우저에서 **가운데를 정사각으로 잘라 512px 로 줄여** 보낸다(캔버스 — 새 의존성 없음 · 움직이는 GIF 는 첫 장면이 된다).
 * 줄이지 못하면(그림이 아니다 · 브라우저가 못 푼다) 고른 파일을 그대로 보내고 서버가 바이트로 가린다(`auth/profile.ts`). 끝나면 서버가
 * 화면을 다시 그린다(`router.refresh` — 사이드바 · 목록의 아바타도 함께 바뀐다).
 */

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import { PersonAvatar } from '@/app/person-avatar'
import { AVATAR_OFFLINE, AVATAR_REMOVED, AVATAR_UPLOADED, avatarFailureMessage } from './avatar-messages'

// 줄어들 수 있게 둔다(`shrink-0` 이 아니다) — 설정의 본문 칸은 아주 좁은 폰(280)에서 거의 0 이 된다(내비가 옆에 선다). 그때도 칸 밖으로
// 넘쳐 가로 스크롤을 만들지 않는다(10j-2 — 다른 줄처럼 접힌다)
const BUTTON =
  'min-w-0 max-w-full rounded-md border border-neutral-300 px-2.5 py-1 text-xs hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900'

/** 보낼 한 변(px). */
const SIDE = 512

/** 가운데를 정사각으로 잘라 줄인다 — 못 하면 null(부르는 쪽이 원본을 보낸다). */
async function squareShrink(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file)
    const crop = Math.min(bitmap.width, bitmap.height)
    if (crop <= 0) return null
    const side = Math.min(SIDE, crop)
    const canvas = document.createElement('canvas')
    canvas.width = side
    canvas.height = side
    const g = canvas.getContext('2d')
    if (g === null) return null
    g.drawImage(bitmap, (bitmap.width - crop) / 2, (bitmap.height - crop) / 2, crop, crop, 0, 0, side, side)
    bitmap.close()
    // WEBP 를 못 쓰는 브라우저는 PNG 를 준다(`blob.type`) — 서버는 어느 쪽이든 바이트로 가린다
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.9))
  } catch {
    return null
  }
}

type Status = { readonly kind: 'done' | 'error'; readonly text: string }

export function AvatarPanel({ workspaceId, userId, name, avatarUrl }: { workspaceId: string; userId: string; name: string; avatarUrl: string | null }) {
  const router = useRouter()
  const input = useRef<HTMLInputElement | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState<Status | null>(null)
  const url = `/api/workspaces/${workspaceId}/account/avatar`

  const send = async (init: RequestInit, done: string) => {
    setBusy(true)
    setStatus(null)
    let res: Response | null = null
    let data: { error?: unknown } | null = null
    try {
      res = await fetch(url, init)
      data = await res.json().catch(() => null)
    } catch {
      res = null
    }
    setBusy(false)
    if (res === null) return setStatus({ kind: 'error', text: AVATAR_OFFLINE })
    if (!res.ok) return setStatus({ kind: 'error', text: avatarFailureMessage(res.status === 401 ? 'unauthenticated' : data?.error) })
    setStatus({ kind: 'done', text: done })
    router.refresh()
  }

  const chosen = async (file: File | undefined) => {
    if (input.current !== null) input.current.value = ''
    if (file === undefined) return
    const shrunk = await squareShrink(file)
    const form = new FormData()
    form.set('file', shrunk ?? file, shrunk === null ? file.name : 'avatar')
    await send({ method: 'POST', body: form }, AVATAR_UPLOADED)
  }

  return (
    // 가로로 넘친 것은 자른다(`overflow-x-clip`) — 아주 좁은 폰(280)에서 본문 칸이 거의 0 이면 단추의 안쪽 여백만으로도 칸을 넘는다
    <section
      data-testid="avatar-panel"
      data-has-photo={avatarUrl !== null ? 'true' : 'false'}
      className="mt-6 flex min-w-0 flex-col gap-3 overflow-x-clip"
    >
      <h2 className="text-sm font-medium">프로필 사진</h2>
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <button
          type="button"
          data-testid="avatar-pick"
          title={avatarUrl === null ? '사진 올리기' : '사진 바꾸기'}
          aria-label={avatarUrl === null ? '사진 올리기' : '사진 바꾸기'}
          disabled={busy}
          onClick={() => input.current?.click()}
          className="min-w-0 max-w-full rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500 disabled:opacity-60"
        >
          <PersonAvatar userId={userId} name={name} avatarUrl={avatarUrl} size={56} className="max-w-full" />
        </button>
        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          <button type="button" data-testid="avatar-upload" disabled={busy} onClick={() => input.current?.click()} className={BUTTON}>
            {avatarUrl === null ? '사진 올리기' : '사진 바꾸기'}
          </button>
          {avatarUrl !== null && (
            <button type="button" data-testid="avatar-remove" disabled={busy} onClick={() => void send({ method: 'DELETE' }, AVATAR_REMOVED)} className={BUTTON}>
              사진 지우기
            </button>
          )}
        </div>
        <input
          ref={input}
          type="file"
          data-testid="avatar-input"
          accept="image/png,image/jpeg,image/gif,image/webp"
          className="hidden"
          onChange={(e) => void chosen(e.target.files?.[0])}
        />
      </div>
      <p className="text-xs text-neutral-500">
        멤버 목록 · 코멘트 · 멘션 · 공유 목록 · 지금 보는 사람에 이름과 함께 보입니다. 가운데를 정사각으로 잘라 줄여 올립니다(PNG · JPEG · GIF ·
        WEBP). 사진이 없으면 이름의 첫 글자가 보입니다.
      </p>
      {status !== null && (
        <p
          data-testid="avatar-status"
          data-kind={status.kind}
          role={status.kind === 'error' ? 'alert' : 'status'}
          className={`text-xs ${status.kind === 'error' ? 'text-red-600 dark:text-red-400' : 'text-neutral-600 dark:text-neutral-400'}`}
        >
          {status.text}
        </p>
      )}
    </section>
  )
}
