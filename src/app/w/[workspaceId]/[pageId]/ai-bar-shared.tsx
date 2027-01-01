'use client'

/**
 * AI 창이 함께 쓰는 것 — 단추 · 입력칸의 꼴 · 자리 재기 · 멈추기와 닫기 · 쓸 수 없을 때의 까닭 (AI-2 묻기 · AI-3 고치기)
 *
 * 두 창과 함께 지연 로드된다(`ai-ask-bar.tsx` 가 둘의 입구다 — 지연 로드 모듈은 하나).
 */

import Link from '@/app/link'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { EditorView } from '@tiptap/pm/view'

import { AI_ASK_DISABLED, AI_ASK_FORBIDDEN, AI_ASK_UNAVAILABLE } from '@/lib/ai/ask-client'
import type { AiEntry } from '@/lib/ai/usage'

export type Box = { readonly top: number; readonly left: number; readonly width: number }

export const BUTTON = 'rounded px-2 py-1 text-sm hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800'
export const PRIMARY = 'rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700 disabled:opacity-40'
export const INPUT =
  'min-w-0 flex-1 rounded border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-800 outline-none focus:border-neutral-500 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-200'

export const composing = (e: KeyboardEvent) => e.nativeEvent.isComposing || e.keyCode === 229

/** 그 줄 바로 아래의 자리(프레임 좌표) — 줄이 없으면(지워졌다) null. */
export function boxBelow(view: EditorView, frame: HTMLElement, blockId: string, minWidth = 320): Box | null {
  const line = view.dom.querySelector(`[data-block-id="${CSS.escape(blockId)}"]`)?.firstElementChild ?? null
  if (line === null) return null
  const r = line.getBoundingClientRect()
  const f = frame.getBoundingClientRect()
  return { top: Math.round(r.bottom - f.top + 4), left: Math.round(r.left - f.left), width: Math.round(Math.max(minWidth, r.width)) }
}

/** 창의 자리 — 그 줄 바로 아래(문서가 바뀌면 · 크기가 바뀌면 다시 잰다). `blockId` 가 없으면 자리도 없다. */
export function useBoxBelow(view: EditorView, frame: HTMLElement, blockId: string | null, minWidth?: number): Box | null {
  // 첫 자리는 그리기 전에 잰다 — 숨긴 채 그리면(visibility) 포커스가 들어가지 않아 친 글이 본문으로 간다
  const [box, setBox] = useState<Box | null>(() => (blockId === null ? null : boxBelow(view, frame, blockId, minWidth)))
  const measure = useCallback(() => {
    if (blockId === null) return
    const next = boxBelow(view, frame, blockId, minWidth)
    if (next === null) return
    setBox((prev) => (prev !== null && prev.top === next.top && prev.left === next.left && prev.width === next.width ? prev : next))
  }, [view, frame, blockId, minWidth])

  useLayoutEffect(() => {
    // 줄이 아직 없었으면(드문 경우) 다음 프레임에 다시 잰다 — 효과 안에서 곧바로 상태를 바꾸지 않는다
    const first = requestAnimationFrame(measure)
    const mutations = new MutationObserver(measure)
    mutations.observe(view.dom, { childList: true, subtree: true, characterData: true })
    const sizes = new ResizeObserver(measure)
    sizes.observe(view.dom)
    window.addEventListener('resize', measure)
    return () => {
      cancelAnimationFrame(first)
      mutations.disconnect()
      sizes.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [measure, view])

  return box
}

/** 흐르는 동안의 Esc 는 어디에 포커스가 있든 멈춘다(편집기를 눌렀어도). */
export function useStopOnEscape(streaming: boolean, stop: () => void): void {
  useEffect(() => {
    if (!streaming) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      stop()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [streaming, stop])
}

/** `loose`(잃을 것이 없다)인 창은 바깥을 누르면 닫힌다. */
export function useCloseWhenLoose(rootRef: RefObject<HTMLElement | null>, loose: boolean, onClose: () => void): void {
  const looseRef = useRef(true)
  useEffect(() => {
    looseRef.current = loose
  }, [loose])
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return
      if (looseRef.current) onClose()
    }
    document.addEventListener('mousedown', onDown, true)
    return () => document.removeEventListener('mousedown', onDown, true)
  }, [rootRef, onClose])
}

/** AI 를 쓸 수 없는 까닭(꺼짐 · 공급자 없음 · 게스트) — 꺼져 있으면 소유자에게 설정 → AI 로 가는 링크. */
export function AiBlockedReason({ entry, workspaceId, testId, onClose }: { entry: AiEntry; workspaceId: string; testId: string; onClose: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p data-testid={`${testId}-reason`} role="status" className="flex-1">
        {entry.state === 'disabled' ? AI_ASK_DISABLED : entry.state === 'forbidden' ? AI_ASK_FORBIDDEN : AI_ASK_UNAVAILABLE}
      </p>
      {entry.state === 'disabled' && entry.canManage && (
        <Link data-testid={`${testId}-settings-link`} href={`/w/${workspaceId}/settings?s=workspace.ai`} className="text-blue-600 hover:underline dark:text-blue-400">
          설정 → AI 에서 켜기
        </Link>
      )}
      <button type="button" data-testid={`${testId}-close`} className={BUTTON} onClick={onClose}>
        닫기
      </button>
    </div>
  )
}
