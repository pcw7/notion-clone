'use client'

/**
 * 공개 화면의 Mermaid 도표(MM-1) — 편집기와 같은 그림 부품을 늦게 받아 브라우저에서 그린다(서버는 그리지 않는다 — 남의 도표가 서버를
 * 멈출 수 있다). 자식은 서버가 그린 코드다: 스크립트가 없거나 못 그리면 그대로 보이고, 그림이 서면 CSS 가 화면에서만 감춘다(`editor.css`).
 */

import { useEffect, useRef, type ReactNode } from 'react'

export function PublicMermaid({ text, children }: { text: string; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let figure: { destroy(): void } | null = null
    let gone = false
    void import('@/lib/editor/mermaid-figure').then(
      ({ createMermaidFigure }) => {
        if (gone || host.current === null) return
        const made = createMermaidFigure()
        host.current.append(made.element)
        made.update(text)
        figure = made
      },
      () => undefined,
    )
    return () => {
      gone = true
      figure?.destroy()
    }
  }, [text])

  return (
    <div className="pub-mermaid">
      {children}
      <div ref={host} />
    </div>
  )
}
