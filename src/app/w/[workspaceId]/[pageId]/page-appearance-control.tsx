'use client'

/**
 * 페이지의 모습 — 서체 셋 · 작은 글씨 · 전체 폭 (36번 트랙 PL-1 · F-02-07 · 정본 §3.4 [보강 PL-1] ⑤)
 *
 * 노션의 "···" 메뉴 맨 위와 같은 자리다(02 *"상단 폰트 3종 중 하나 클릭 → Small text 토글 → Full width 토글 → 메뉴 닫으면 즉시 반영"*).
 * 고를 때마다 곧바로 저장한다(`PATCH` 의 `appearance` — 준 칸만) — 화면은 먼저 바꾸고 거부되면 되돌린다. 그리는 것(본문 칸의 서체 · 글씨 ·
 * 폭)은 서버 렌더라 저장 뒤 다시 그린다(`router.refresh`). 고칠 수 있는 사람에게만 서고, 데이터베이스 행에는 없다(레이아웃이 정한다).
 */

import { useState } from 'react'
import { useRouter } from 'next/navigation'

import { DEFAULT_PAGE_APPEARANCE, type PageAppearance, type PageFont } from '@/lib/block/page-appearance'
import { MENU_ROW } from './page-menu'
import { usePageCommand } from '../page-commands'

/** 커맨드 팔레트에서 찾는 낱말(PL-2). */
const FONT_WORDS = ['서체', '글꼴', 'font'] as const
const SMALL_WORDS = ['작은 글씨', '글자 크기', 'small text'] as const
const WIDE_WORDS = ['전체 폭', '넓게', 'full width'] as const
const TOC_WORDS = ['목차', '제목', 'table of contents'] as const

/** 떠 있는 목차(TOC-1)의 자리를 누르는 즉시 가리거나 보인다 — 서버 렌더가 다시 오면 같은 값이 된다. */
function markOutlineHidden(pageId: string, hidden: boolean): void {
  document.querySelector(`[data-outline-slot="${CSS.escape(pageId)}"]`)?.toggleAttribute('data-hidden', hidden)
}

const FONTS: readonly { readonly font: PageFont; readonly label: string; readonly sample: string }[] = [
  { font: 'default', label: '기본', sample: 'font-sans' },
  { font: 'serif', label: '세리프', sample: 'font-serif' },
  { font: 'mono', label: '고정폭', sample: 'font-mono' },
]

export function PageAppearanceControl({ workspaceId, pageId, initial }: { workspaceId: string; pageId: string; initial: PageAppearance }) {
  const router = useRouter()
  const [look, setLook] = useState<PageAppearance>(initial ?? DEFAULT_PAGE_APPEARANCE)
  const [error, setError] = useState<string | null>(null)

  const save = async (patch: Partial<PageAppearance>): Promise<void> => {
    const before = look
    setLook({ ...look, ...patch })
    setError(null)
    if (patch.hideToc !== undefined) markOutlineHidden(pageId, patch.hideToc)
    const revert = (): void => {
      setLook(before)
      if (patch.hideToc !== undefined) markOutlineHidden(pageId, before.hideToc)
    }
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ appearance: patch }),
      })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: unknown }
        setError(data.error === 'locked' ? '잠긴 페이지입니다 — 잠금을 풀어야 모습을 바꿀 수 있습니다.' : '모습을 저장하지 못했습니다.')
        revert()
        return
      }
      router.refresh()
    } catch {
      setError('연결에 실패했습니다.')
      revert()
    }
  }

  // 커맨드 팔레트의 작업(PL-2) — 이 고르개가 등록한다(고칠 수 있는 사람에게만 그려진다). 서체는 다음 서체로 돌린다 · 토글은 지금 상태대로 이름이 바뀐다
  const nextFont = FONTS[(FONTS.findIndex((f) => f.font === look.font) + 1) % FONTS.length]!
  usePageCommand('cycle-font', pageId, `서체 바꾸기 — ${nextFont.label}`, FONT_WORDS, () => void save({ font: nextFont.font }))
  usePageCommand('toggle-small-text', pageId, look.smallText ? '작은 글씨 끄기' : '작은 글씨 켜기', SMALL_WORDS, () => void save({ smallText: !look.smallText }))
  usePageCommand('toggle-full-width', pageId, look.fullWidth ? '전체 폭 끄기' : '전체 폭 켜기', WIDE_WORDS, () => void save({ fullWidth: !look.fullWidth }))
  usePageCommand('toggle-toc', pageId, look.hideToc ? '목차 보이기' : '목차 숨기기', TOC_WORDS, () => void save({ hideToc: !look.hideToc }))

  return (
    <div className="flex flex-col" data-testid="page-appearance">
      <div role="group" aria-label="서체" className="grid grid-cols-3 gap-1 px-1 pb-1">
        {FONTS.map(({ font, label, sample }) => (
          <button
            key={font}
            type="button"
            data-testid="page-font"
            data-font={font}
            aria-pressed={look.font === font}
            onClick={() => void save({ font })}
            className={`flex flex-col items-center rounded-md py-1.5 text-xs hover:bg-[rgba(33,27,23,0.05)] dark:hover:bg-white/5 ${look.font === font ? 'text-blue-600 dark:text-blue-400' : 'text-neutral-500'}`}
          >
            <span className={`${sample} text-xl leading-tight`}>Ag</span>
            {label}
          </button>
        ))}
      </div>
      {(
        [
          ['smallText', '작은 글씨', 'page-small-text'],
          ['fullWidth', '전체 폭', 'page-full-width'],
          // 저장하는 칸은 "가리기"이고 토글은 "표시"다(기본이 켜짐)
          ['hideToc', '목차 표시', 'page-show-toc'],
        ] as const
      ).map(([key, label, testid]) => {
        const on = key === 'hideToc' ? !look[key] : look[key]
        return (
          <button
            key={key}
            type="button"
            role="switch"
            aria-checked={on}
            data-testid={testid}
            onClick={() => void save({ [key]: !look[key] })}
            className={`${MENU_ROW} justify-between`}
          >
            {label}
            <span aria-hidden className={`relative h-3.5 w-6 rounded-full transition-colors ${on ? 'bg-blue-500' : 'bg-neutral-300 dark:bg-neutral-600'}`}>
              <span className={`absolute top-0.5 h-2.5 w-2.5 rounded-full bg-white transition-all ${on ? 'left-3' : 'left-0.5'}`} />
            </span>
          </button>
        )
      })}
      {error !== null && (
        <p role="alert" className="px-2 py-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
