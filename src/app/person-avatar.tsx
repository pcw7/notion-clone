/**
 * 사람의 아바타 — 프로필 사진, 없으면 이름의 첫 글자 (AC-5 · F-14-15)
 *
 * 정본: 00-canonical-data-model.md §3.2 [보강 AC-0] ⑬ [AC-5] — 사진은 정사각으로 잘라 보인다(`object-cover` · 원).
 *
 * 훅이 없다 — 서버 컴포넌트와 클라이언트 컴포넌트가 함께 쓴다. 사진은 글자 위에 덮는다: 받지 못하면(지운 사진 · 네트워크) `alt=""` 라
 * 깨진 그림이 보이지 않고 아래의 글자가 그대로 보인다(스크립트 없이 되돌아간다). 색은 그 사람의 것(`personColor` — 접속자 표시와 같다).
 * 장식이다(`aria-hidden`) — 이름은 옆의 글이 말한다.
 */

import { avatarUrlOf, personColor, personInitial } from '@/lib/people/avatar'

export function PersonAvatar({
  userId,
  name,
  avatarUrl = null,
  size = 20,
  className = '',
}: {
  userId: string
  name: string
  /** `"user".avatar_url` 그대로 — 우리 사진 경로의 모양이 아니면 글자로 그린다. */
  avatarUrl?: string | null
  /** 지름(px). */
  size?: number
  className?: string
}) {
  const photo = avatarUrlOf(avatarUrl)
  // 글자는 CSS 의 `content` 로 그린다 — 옆의 이름 줄의 글(textContent · 복사 · 찾기)에 섞이지 않게(장식이다)
  return (
    <span
      aria-hidden
      data-testid="person-avatar"
      data-user-id={userId}
      data-initial={personInitial(name)}
      data-has-photo={photo !== null ? 'true' : 'false'}
      className={`relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-semibold leading-none text-white before:content-[attr(data-initial)] ${className}`}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.46)), backgroundColor: personColor(userId) }}
    >
      {photo !== null && (
        // eslint-disable-next-line @next/next/no-img-element -- 우리 사진 경로(올릴 때 줄였다) · 최적화 경로를 거치지 않는다
        <img src={photo} alt="" loading="lazy" decoding="async" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      )}
    </span>
  )
}
