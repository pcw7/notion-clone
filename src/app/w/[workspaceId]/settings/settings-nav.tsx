'use client'

/**
 * 설정 내비 — 좁은 화면에서 접히는 목록 (SV-1 · F-17-12 · F-12-12)
 *
 * 넓은 화면(lg 이상)은 전과 같다 — 왼쪽에 선 목록(176px). 그보다 좁으면(md 부터는 사이드바 256px 도 함께 서서 본문이 248px 만 남는다) 본문 위에 접힌 단추 하나(지금 절의 이름 + 꺾쇠)가 서고, 누르면
 * 같은 목록이 그 아래 흐름 안에 펼쳐진다. 절을 고르면 접히고 · Esc 로도 접히며 포커스는 단추로 온다.
 *
 * 목록의 DOM 은 **하나**다 — 두 벌로 그리면 `settings-nav-link` 를 세는 시험과 화면 읽기가 두 번 읽는다. 접힘은 CSS(`max-lg:hidden`)다.
 * 이 조각은 열림 상태만 쥔다 — 보이는 묶음 · 절은 서버가 정해 넘긴다(레지스트리 · 역할 판정은 서버에 둔다).
 */

import { useId, useRef, useState } from 'react'

import Link from '@/app/link'

export type SettingsNavGroup = {
  readonly scope: string
  readonly label: string
  readonly sections: readonly { readonly id: string; readonly label: string }[]
}

export function SettingsNav(props: { workspaceId: string; groups: readonly SettingsNavGroup[]; currentId: string; currentLabel: string }) {
  const { workspaceId, groups, currentId, currentLabel } = props
  const [open, setOpen] = useState(false)
  const listId = useId()
  const toggleRef = useRef<HTMLButtonElement>(null)

  return (
    <nav
      aria-label="설정"
      data-testid="settings-nav"
      className="flex w-full flex-none flex-col gap-2 lg:w-44 lg:gap-5"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          setOpen(false)
          toggleRef.current?.focus()
        }
      }}
    >
      <button
        ref={toggleRef}
        type="button"
        data-testid="settings-nav-toggle"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((v) => !v)}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-md border border-[rgb(233,233,231)] px-3 text-sm font-medium hover:bg-[rgba(33,27,23,0.05)] lg:hidden dark:border-[#2c2c2b] dark:hover:bg-white/5"
      >
        <span className="min-w-0 truncate">{currentLabel}</span>
        <span aria-hidden className={`flex-none text-xs transition-transform ${open ? 'rotate-180' : ''}`}>
          ▾
        </span>
      </button>
      <div id={listId} className={`flex flex-col gap-5 ${open ? '' : 'max-lg:hidden'}`}>
        {groups.map((group) => (
          <section key={group.scope} aria-label={group.label} className="flex flex-col gap-1">
            {/* 섹션 머리 · 줄은 사이드바와 같은 모양(디자인-7c — 사이드바 실측: 30px · 14px · 흐린 글자 · 마우스를 올리면 따뜻한 회색 5%) */}
            <h2 className="px-2 text-xs font-medium text-[rgb(161,158,153)] dark:text-[#7d7a75]">{group.label}</h2>
            <ul className="flex flex-col gap-0.5">
              {group.sections.map((section) => (
                <li key={section.id}>
                  <Link
                    href={`/w/${workspaceId}/settings?s=${section.id}`}
                    data-testid="settings-nav-link"
                    data-section={section.id}
                    aria-current={section.id === currentId ? 'page' : undefined}
                    onClick={() => setOpen(false)}
                    className={`flex h-10 items-center rounded-md px-2 text-sm lg:h-[30px] hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5 ${
                      section.id === currentId
                        ? 'bg-[rgba(33,27,23,0.05)] font-medium text-[rgb(44,44,43)] dark:bg-white/5 dark:text-[#f0efed]'
                        : 'text-[rgb(95,94,89)] dark:text-[rgb(188,186,182)]'
                    }`}
                  >
                    {section.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  )
}
