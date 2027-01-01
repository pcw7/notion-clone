/**
 * 워크스페이스 아이콘의 표시 — 사이드바 머리 · 스위처 · 홈 · 계정 고르는 화면 (WI-1 · F-17-12)
 *
 * 훅이 없어 서버 화면과 클라이언트 화면이 함께 쓴다(올린 그림만 `PageIconImage` 가 클라이언트 경계다). 장식이다(`aria-hidden`) — 이름은
 * 옆의 글이 말한다.
 *
 * `letter` 를 받으면 아이콘이 없을 때 이름의 첫 글자를 네모에 세운다(스위처 · 사이드바). 올린 그림을 못 받으면(그 워크스페이스에 들어갈 수
 * 없는 화면 · 지운 파일) 같은 것으로 바뀐다 — 깨진 그림을 그리지 않는다. 글자는 CSS 의 `content` 로 그린다(옆의 이름 줄의 글에 섞이지 않게).
 */

import { PageIconImage } from '@/app/w/[workspaceId]/page-icon-image'
import { personInitial } from '@/lib/people/avatar'
import { workspaceIconValue, type WorkspaceIcon } from '@/lib/workspace/icon'

export function WorkspaceIconView({
  workspaceId,
  icon,
  name,
  letter = false,
  className = '',
}: {
  workspaceId: string
  icon: WorkspaceIcon | null
  name: string
  letter?: boolean
  /** 크기 — 글자 크기가 그림의 크기다(`1em`). 기본은 줄 속의 작은 네모. */
  className?: string
}) {
  if (icon === null && !letter) return null
  const square = letter ? (
    <span
      data-testid="workspace-letter"
      data-letter={personInitial(name || '워크스페이스')}
      className="inline-flex h-[1.15em] w-[1.15em] items-center justify-center rounded-[0.2em] bg-neutral-200 text-[0.75em] font-semibold leading-none text-neutral-600 before:content-[attr(data-letter)] dark:bg-neutral-700 dark:text-neutral-200"
    />
  ) : null
  return (
    <span
      aria-hidden
      data-testid="workspace-icon"
      data-workspace-icon={workspaceIconValue(icon)}
      className={`inline-flex flex-none select-none items-center justify-center leading-none ${className}`}
    >
      {icon === null ? square : icon.type === 'emoji' ? icon.emoji : <PageIconImage icon={icon} workspaceId={workspaceId} fallback={square} />}
    </span>
  )
}
