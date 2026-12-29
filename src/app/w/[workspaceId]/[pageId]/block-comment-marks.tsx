'use client'

/**
 * 블록 코멘트의 말풍선 층(KM-1 · F-05-07) — 편집기 **밖**에 그린다(문서 안에 위젯을 넣으면 캐럿 · 한글 조합 · 복사를 건드린다).
 *
 * 재는 것은 칠해진 블록(`data-block-comment` — `lib/comment/highlight.ts`)뿐이다. 문서가 바뀌면(`BLOCK_COMMENT_DRAWN_EVENT`) 그리고 프레임의
 * 크기가 바뀌면(그림이 뜸 · 토글 접기 · 창 폭) 한 프레임에 한 번 다시 잰다. 오른쪽 밖에 자리가 없으면 블록 안 오른쪽 위에 선다 — 좁은 화면에서는
 * `editor.css` 가 그 블록에 오른쪽 여백을 줘 글을 가리지 않는다.
 */

import { useEffect, useState, type RefObject } from 'react'
import { MessageSquare } from 'lucide-react'

import { BLOCK_COMMENT_ATTR, BLOCK_COMMENT_DRAWN_EVENT, type BlockCommentMark } from '@/lib/comment/highlight'

/** 말풍선의 폭 — 두 자리 수까지 담는다. */
const MARK_WIDTH_PX = 40
/** 말풍선의 높이(`h-6`). */
const MARK_HEIGHT_PX = 24
const GAP_PX = 4

type Placed = BlockCommentMark & { readonly top: number; readonly left: number }

function measure(frame: HTMLElement, marks: readonly BlockCommentMark[]): Placed[] {
  const box = frame.getBoundingClientRect()
  const byId = new Map(marks.map((m) => [m.blockId, m]))
  const out: Placed[] = []
  for (const el of frame.querySelectorAll<HTMLElement>(`[${BLOCK_COMMENT_ATTR}]`)) {
    const block = el.closest('[data-block-id]')
    const mark = byId.get(block?.getAttribute('data-block-id') ?? '')
    if (block === null || mark === undefined) continue
    const rect = el.getBoundingClientRect()
    // 접힌 토글 안 — 화면에 없다
    if (rect.height === 0) continue
    // 오른쪽 끝은 블록의 상자로 잰다 — 콜아웃은 줄이 상자 안쪽에 있다
    const edge = Math.max(rect.right, block.getBoundingClientRect().right)
    const outside = edge + GAP_PX + MARK_WIDTH_PX <= document.documentElement.clientWidth
    // 구분선처럼 말풍선보다 낮은 블록은 가운데를 맞춘다
    const lift = Math.min(0, (rect.height - MARK_HEIGHT_PX) / 2)
    out.push({ ...mark, top: rect.top - box.top + lift, left: outside ? edge - box.left + GAP_PX : rect.right - box.left - MARK_WIDTH_PX })
  }
  return out
}

export function BlockCommentMarks({
  frameRef,
  marks,
  onOpen,
}: {
  frameRef: RefObject<HTMLDivElement | null>
  marks: readonly BlockCommentMark[]
  onOpen: (discussionId: string) => void
}) {
  const [placed, setPlaced] = useState<readonly Placed[]>([])

  useEffect(() => {
    const frame = frameRef.current
    if (frame === null) return
    let pending = 0
    const schedule = (): void => {
      if (pending !== 0) return
      pending = requestAnimationFrame(() => {
        pending = 0
        const next = measure(frame, marks)
        // 자리가 그대로면 다시 그리지 않는다 — 타자마다 불린다
        setPlaced((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
      })
    }
    const observer = new ResizeObserver(schedule)
    observer.observe(frame)
    frame.addEventListener(BLOCK_COMMENT_DRAWN_EVENT, schedule)
    schedule()
    return () => {
      cancelAnimationFrame(pending)
      observer.disconnect()
      frame.removeEventListener(BLOCK_COMMENT_DRAWN_EVENT, schedule)
    }
  }, [frameRef, marks])

  return placed.map((m) => (
    <button
      key={m.blockId}
      type="button"
      data-testid="block-comment-mark"
      data-block-comment-for={m.blockId}
      aria-label={`이 블록의 코멘트 ${m.count}개 보기`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onOpen(m.discussionId)}
      style={{ top: m.top, left: m.left, width: MARK_WIDTH_PX }}
      className="absolute z-[5] flex h-6 items-center justify-center gap-1 rounded text-xs text-neutral-500 hover:bg-neutral-100 print:hidden dark:text-neutral-400 dark:hover:bg-neutral-800"
    >
      <MessageSquare aria-hidden className="h-3.5 w-3.5" strokeWidth={1.75} />
      {m.count}
    </button>
  ))
}
