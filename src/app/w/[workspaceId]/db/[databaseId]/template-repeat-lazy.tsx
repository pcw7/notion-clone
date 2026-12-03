'use client'

/**
 * 반복 정하기 화면의 지연 로드 (RP-2) — `New ▾` 의 `•••` → 반복… 을 누를 때만 받는다. 표 · 보드 · 갤러리와 템플릿 편집 페이지의 첫 JS
 * 예산을 쓰지 않는다(규칙 계산 · 서머타임 벽시계가 함께 실린다).
 */

import dynamic from 'next/dynamic'

export const TemplateRepeatEditorLazy = dynamic(() => import('./template-repeat-editor').then((m) => m.TemplateRepeatEditor), {
  ssr: false,
  loading: () => (
    <p className="px-2 py-1.5 text-sm text-neutral-400" data-testid="db-template-repeat-loading">
      불러오는 중…
    </p>
  ),
})
