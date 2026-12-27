'use client'

/**
 * 버전 하나의 읽기 전용 미리보기 — 기록 화면의 왼쪽 (잔여 묶음 8d-2 · F-11-01)
 *
 * 협업 없는 문서 상태(`createDocumentState`)를 `editable: false` 로 연 편집기다 — 본문과 같은 노드 뷰가 그린다(코드 블록 · 목차 · 이미지 ·
 * 하위 페이지 · 멘션이 지금 본문과 같은 모습). 의존성은 `editor/read-only-deps.ts` — 이름 · 아이콘은 미리보기 API 가 준 맵(지금의 권한으로
 * 거른 것), 바꾸는 일 · 옮겨 가는 일은 아무것도 하지 않는다. 글자를 골라 복사할 수는 있다(F-11-01 *"원하는 블록만 선택 후 복사 → 현재 버전에
 * 붙여넣기"* — 클립보드는 편집 플러그인의 것 그대로다).
 *
 * 편집기는 버전이 바뀔 때마다 새로 만든다 — 문서 하나를 다른 문서로 바꾸는 트랜잭션보다 단순하고, 미리보기는 고칠 상태가 없다.
 */

import { useEffect, useRef } from 'react'

import { createDocumentState, createEditor, type EditorDeps } from '@/lib/editor/create-editor'
import { readOnlyEditorDeps, type PreviewLabels } from '@/lib/editor/read-only-deps'
import type { EditorDoc } from '@/lib/editor/document'
import { setVersionChanges, versionChangesPlugin, type VersionChangeMarks } from '@/lib/editor/version-changes-plugin'
import type { EditorView } from '@tiptap/pm/view'

/** `changes` — 표시할 블록(VH-2 · 바로 앞 버전과 달라진 곳). `null` 이면 표시하지 않는다. */
export function VersionPreview({
  workspaceId,
  doc,
  labels,
  changes = null,
  override,
  ariaLabel = '버전 미리보기',
  testId = 'version-preview',
}: {
  workspaceId: string
  doc: EditorDoc
  labels: PreviewLabels
  changes?: VersionChangeMarks | null
  /** 읽기 전용 의존성 위에 덮을 것(TV-1 — 휴지통 화면은 페이지 참조가 눌린다). **같은 객체를 넘긴다** — 바뀌면 편집기를 새로 만든다. */
  override?: Partial<EditorDeps>
  ariaLabel?: string
  testId?: string
}) {
  const mountRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)

  useEffect(() => {
    const mount = mountRef.current
    if (mount === null) return
    const deps: EditorDeps = { ...readOnlyEditorDeps(workspaceId, labels), ...override }
    const base = createDocumentState(doc, deps)
    const state = base.reconfigure({ plugins: [...base.plugins, versionChangesPlugin()] })
    const view = createEditor({ mount, state, editable: () => false, deps, onTransaction: () => undefined })
    // 본문 편집기와 같은 역할 이름을 쓰면 화면 읽는 이가 둘을 가르지 못한다.
    view.dom.setAttribute('aria-label', ariaLabel)
    view.dom.setAttribute('aria-readonly', 'true')
    viewRef.current = view
    return () => {
      viewRef.current = null
      view.destroy()
    }
  }, [workspaceId, doc, labels, override, ariaLabel])

  // 표시는 문서를 고치지 않는 메타 트랜잭션이다 — 편집기를 다시 만들지 않는다. 편집기를 만드는 효과 뒤에 둔다(마운트 때도 한 번 돈다).
  useEffect(() => {
    const view = viewRef.current
    if (view === null) return
    view.updateState(view.state.apply(setVersionChanges(view.state.tr, changes)))
  }, [changes, doc, labels, workspaceId, override, ariaLabel])

  return <div ref={mountRef} data-testid={testId} />
}
