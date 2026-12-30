/**
 * 멘션 목록의 "새 페이지 「친 글」"(WL-1) — 이 페이지의 하위 페이지를 만들고 친 `트리거 + 글` 을 그 멘션으로 바꾼다.
 *
 * 사이드바의 "하위 페이지" 와 같은 명령이다(`at` 없이 — 참조 줄은 부모 본문의 끝에 선다). 만들기 전에는 친 글을 지우지 않는다 —
 * 실패하면 그대로 남는다. 답이 오기 전에 참조 줄이 동기화로 먼저 올 수 있어(문서가 통째로 바뀐다) 자리는 블록 id 로 든다.
 */

import type { EditorView } from '@tiptap/pm/view'
import type { RefObject } from 'react'

import { closeMentionMenu, findTypedMention, mentionChipTransaction, typedMentionAt } from '@/lib/editor/mention-menu'
import type { Status } from './body-editor-measure'

export async function createMentionPage({
  workspaceId,
  pageId,
  title,
  viewRef,
  setStatus,
  onCreated,
}: {
  workspaceId: string
  pageId: string
  title: string
  viewRef: RefObject<EditorView | null>
  setStatus: (status: Status) => void
  /** 만들었다 — 칩이 곧바로 제목을 그리게 이름 맵을 채우고 사이드바를 다시 읽는다. */
  onCreated: (id: string, title: string) => void
}): Promise<void> {
  const view = viewRef.current
  if (!view) return
  const typed = typedMentionAt(view.state)
  if (typed === null) return
  view.dispatch(closeMentionMenu(view.state.tr))

  let id: string
  let made: string
  try {
    const res = await fetch(`/api/workspaces/${workspaceId}/pages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ parentPageId: pageId, title }),
    })
    const data = (await res.json()) as { page?: { id: string; title?: string }; message?: string }
    if (!res.ok || data.page === undefined) {
      setStatus({ kind: 'error', message: `하위 페이지를 만들지 못했습니다.${data.message ? ` ${data.message}` : ''}` })
      return
    }
    id = String(data.page.id)
    made = String(data.page.title ?? title)
  } catch {
    setStatus({ kind: 'error', message: '연결에 실패해 하위 페이지를 만들지 못했습니다.' })
    return
  }
  onCreated(id, made)

  // 그 사이에 화면을 떠났거나 친 글을 지웠으면 링크는 넣지 않는다 — 페이지는 만들어졌다
  if (viewRef.current !== view) return
  const range = findTypedMention(view.state.doc, typed)
  const tr = range === null ? null : mentionChipTransaction(view.state, range.from, range.to, { kind: 'page', id })
  if (tr === null) {
    setStatus({ kind: 'notice', message: `「${made}」 페이지는 만들었지만 친 글이 바뀌어 링크는 넣지 않았습니다.` })
    return
  }
  view.dispatch(tr)
}
