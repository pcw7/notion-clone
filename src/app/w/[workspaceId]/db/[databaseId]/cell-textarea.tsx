'use client'

/**
 * 글 칸의 여러 줄 입력칸 (ML-1 · 03 F-03-16 · 정본 §3.4 [보강 ML-1])
 *
 * 칸(레코드에서는 값 자리 — 부모 요소)을 덮고 글이 크면 아래로 자란다. 줄 높이는 바뀌지 않는다. 표의 가로 굴림 틀은 세로로도 자르므로
 * `position: fixed` 로 세운다 — 몸으로 내보내지 않아 칸의 자손으로 남고(포커스 · 키 · 바깥 누르기 규칙이 그대로다) 잘리지 않는다. 자리와
 * 높이는 그릴 때마다 · 굴릴 때 · 창과 문서 크기가 바뀔 때 다시 잰다.
 */

import { useCallback, useLayoutEffect, useRef, type Ref } from 'react'

// 날짜 고르개(DE-1)도 같은 조각으로 받는다(`cell-text-load.ts`)
export { DatePicker } from './date-picker'

const MARGIN = 8

function place(area: HTMLTextAreaElement): void {
  const anchor = area.parentElement
  if (anchor === null) return
  const box = anchor.getBoundingClientRect()
  const { clientWidth, clientHeight } = document.documentElement
  const width = Math.min(Math.max(box.width, 192), clientWidth - MARGIN * 2)
  const scrolled = area.scrollTop
  // 값의 글이 서 있던 자리에 글이 선다 — 좌우 여백은 칸의 것(레코드의 값 자리는 0), 위아래는 한 줄 칸이면 가운데 · 여러 줄이면 값 자리의 여백
  const { paddingLeft, paddingRight } = getComputedStyle(anchor)
  area.style.padding = `${box.height <= 40 ? 8 : 4}px ${paddingRight} ${box.height <= 40 ? 8 : 4}px ${paddingLeft}`
  // 좌우 여백이 없는 자리(레코드)는 바깥에 바탕색 테를 둘러 글이 테두리에 붙어 보이지 않게 — 줄이 접히는 폭은 그대로
  area.toggleAttribute('data-bare', parseFloat(paddingLeft) === 0)
  area.style.width = `${width}px`
  area.style.minHeight = `${box.height}px`
  area.style.maxHeight = `min(max(15rem, ${box.height}px), calc(100vh - ${MARGIN * 2}px))`
  area.style.height = 'auto'
  area.style.height = `${area.scrollHeight}px`
  area.scrollTop = scrolled
  // 칸보다 자란 몫이 화면 밖이면 안으로 민다(화면에 보이는 칸만 — 굴려서 나간 칸은 따라 나간다)
  const inside = (start: number, size: number, covered: number, limit: number): number =>
    size > covered + 1 && start < limit && start + size > limit - MARGIN
      ? Math.max(Math.min(start, MARGIN), limit - MARGIN - size)
      : start
  const top = inside(box.top, area.offsetHeight, box.height, clientHeight)
  const left = inside(box.left, width, box.width, clientWidth)
  area.style.top = `${top}px`
  area.style.left = `${left}px`
  // 조상에 transform 이 있으면 fixed 의 기준이 화면이 아니다 — 어긋난 만큼 되민다
  const got = area.getBoundingClientRect()
  if (Math.abs(got.top - top) > 0.5) area.style.top = `${top * 2 - got.top}px`
  if (Math.abs(got.left - left) > 0.5) area.style.left = `${left * 2 - got.left}px`
}

export function CellTextarea({
  ref,
  value,
  label,
  onChange,
}: {
  readonly ref: Ref<HTMLTextAreaElement>
  readonly value: string
  readonly label: string
  readonly onChange: (value: string) => void
}) {
  const areaRef = useRef<HTMLTextAreaElement | null>(null)
  const attach = useCallback(
    (area: HTMLTextAreaElement | null) => {
      areaRef.current = area
      if (typeof ref === 'function') ref(area)
      else if (ref !== null) ref.current = area
    },
    [ref],
  )

  useLayoutEffect(() => {
    if (areaRef.current !== null) place(areaRef.current)
  })

  useLayoutEffect(() => {
    const update = () => {
      if (areaRef.current !== null) place(areaRef.current)
    }
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    // 위쪽의 그림이 늦게 뜨거나 남의 행이 끼어들면 칸이 옮겨 간다
    const observer = new ResizeObserver(update)
    observer.observe(document.body)
    return () => {
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
      observer.disconnect()
    }
  }, [])

  return (
    <textarea
      ref={attach}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      aria-label={label}
      data-testid="db-cell-input"
      autoComplete="off"
      className="fixed z-50 resize-none overflow-y-auto rounded-sm bg-white text-left text-sm leading-5 shadow-lg outline-none ring-1 ring-neutral-300 data-[bare]:shadow-[0_0_0_6px_#fff,0_0_0_7px_#d4d4d4] data-[bare]:ring-0 dark:bg-neutral-950 dark:ring-neutral-700 dark:data-[bare]:shadow-[0_0_0_6px_#0a0a0a,0_0_0_7px_#404040]"
    />
  )
}
