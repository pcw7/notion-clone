'use client'

/**
 * 사이드바 오른쪽 경계의 손잡이 — SW-1 · F-02-03.
 *
 * 모든 화면에 실리므로 여기에는 마크업만 둔다. 끌기 · 키보드의 몸(`sidebar-resize.ts`)은 올리거나 누르거나 포커스할 때 받는다 — 받는 동안의
 * 포인터 위치 · 놓음은 적어 두었다가 넘긴다(첫 끌기도 놓치지 않는다).
 *
 * 사이드바는 안에서 구르므로 손잡이는 `<nav>` 밖의 폭 0 짜리 칸에 선다(함께 굴러가지 않는다). 8px 의 자리는 테두리 1px 부터 본문 쪽으로 낸다 —
 * 사이드바의 스크롤 막대를 가리지 않는다.
 */

type Body = typeof import('./sidebar-resize')
/** 받지 못하면(오프라인) 조용히 — 폭을 바꾸지 못할 뿐이다. */
const withBody = (run?: (m: Body) => void) => void import('./sidebar-resize').then(run, () => undefined)

export function SidebarResizeHandle() {
  return (
    // z 31 — 페이지의 붙박이 상단 바(z-30) 위에도 손잡이가 서게(창 · 팝오버 40 · 50 아래)
    <div className="hidden flex-none md:sticky md:top-0 md:z-[31] md:block md:h-screen md:w-0 print:hidden">
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="사이드바 너비"
        aria-valuemin={200}
        aria-valuemax={480}
        tabIndex={0}
        data-testid="sidebar-resize"
        ref={(el) => {
          const root = el?.closest<HTMLElement>('[data-sidebar-root]')
          if (el && root) el.setAttribute('aria-valuenow', String(parseInt(root.style.getPropertyValue('--nc-sbw'), 10) || 256))
        }}
        onPointerEnter={() => withBody()}
        onFocus={() => withBody()}
        // 글자 선택은 `mousedown` 에서 막는다 — `pointerdown` 을 막으면 바깥 누르기로 닫히는 창들이 닫히지 않는다
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const el = e.currentTarget
          const { pointerId, clientX } = e
          el.setPointerCapture(pointerId)
          let x = clientX
          let released = false
          const early = new AbortController()
          const track = (ev: PointerEvent) => {
            if (ev.type !== 'pointercancel') x = ev.clientX
            if (ev.type !== 'pointermove') released = true
          }
          el.addEventListener('pointermove', track, { signal: early.signal })
          el.addEventListener('pointerup', track, { signal: early.signal })
          el.addEventListener('pointercancel', track, { signal: early.signal })
          withBody((m) => {
            early.abort()
            m.startDrag(el, pointerId, clientX, x, released)
          })
        }}
        onDoubleClick={(e) => {
          const el = e.currentTarget
          withBody((m) => m.pressKey(el, 'Enter'))
        }}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey || !/^(ArrowLeft|ArrowRight|Home|End|Enter)$/.test(e.key)) return
          e.preventDefault()
          const el = e.currentTarget
          const { key } = e
          withBody((m) => m.pressKey(el, key))
        }}
        className="absolute inset-y-0 -left-px w-2 cursor-col-resize touch-none select-none after:absolute after:inset-y-0 after:left-0 after:w-0.5 hover:after:bg-blue-400/60 focus-visible:outline-none focus-visible:after:bg-blue-500/60 data-dragging:after:bg-blue-500/60"
      />
    </div>
  )
}
