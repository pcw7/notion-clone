'use client'

/**
 * 템플릿 편집 화면의 속성 묶음의 지연 로드(BD-9) — 표의 코드(표 · 칸 · 수식 · 필터)를 이 화면의 첫 JS 에서 뗀다.
 *
 * 서버 렌더는 그대로다(첫 HTML 에 속성이 있다 · 청크는 서버가 미리 받게 알린다 — 행 페이지의 `row-page-lazy.tsx` 와 같다).
 * **경계(`Suspense`)를 둔다** — `next/dynamic` 은 경계를 두지 않아, 없으면 표의 코드가 올 때까지 화면 전체가 살아나지 않는다
 * (`docs/perf/bundle-diet.md` "늦은 조각을 고르는 법"). 경계가 있으면 이름 · 본문이 먼저 살아나고 속성은 받는 대로 살아난다.
 * 이름 칸은 떼지 않는다 — 열자마자 치는 자리다(받는 동안 친 글이 사라지면 안 된다).
 */

import dynamic from 'next/dynamic'
import { Suspense, type ComponentProps } from 'react'

import type { DatabaseTable } from '../../database-table'

const Table = dynamic(() => import('../../database-table').then((m) => m.DatabaseTable))

export function TemplateProperties(props: ComponentProps<typeof DatabaseTable>) {
  return (
    <Suspense fallback={null}>
      <Table {...props} />
    </Suspense>
  )
}
