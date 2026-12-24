'use client'

/**
 * 행의 제목 — 템플릿 편집 화면(6c-3 · F-08-02 *"제목(= 템플릿 이름) 입력"*)과 행 페이지(8f-1 · F-16-07)가 함께 쓴다.
 *
 * `database-title.tsx` 와 같은 규칙이다(blur · Enter 에서만 저장 · 고칠 수 없으면 입력칸을 주지 않는다).
 * **다른 것은 쓰는 길 하나**다: 템플릿 · 행은 DB 행이므로 제목의 정본이 `title` 프로퍼티의 **셀**이고,
 * `renamePage` 는 행을 거부한다(`page.ts` 의 가드 — 투영이 한쪽 방향뿐이라서다). 그래서 셀을 쓴다.
 */

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'

import { textRun } from '@/lib/contracts/rich-text'
import { TitleField } from '../../[pageId]/title-field'
import { updateCell } from './table-api'

export function RowTitle({
  workspaceId,
  rowId,
  titlePropertyId,
  initialTitle,
  canEdit,
  label,
  testId,
}: {
  workspaceId: string
  rowId: string
  /** 입력칸의 접근성 이름("템플릿 이름" · "제목"). */
  label: string
  /** 화면 검사가 고르는 이름 — 오류 문구는 `${testId}-error`. */
  testId: string
  /** 이 표의 `title` 프로퍼티. 없으면 이름을 고칠 수 없다(그런 표는 만들어지지 않는다). */
  titlePropertyId: string | null
  initialTitle: string
  canEdit: boolean
}) {
  const router = useRouter()
  const [title, setTitle] = useState(initialTitle)
  const [error, setError] = useState<string | null>(null)
  const saved = useRef(initialTitle)

  useEffect(() => {
    if (initialTitle !== saved.current) {
      saved.current = initialTitle
      setTitle(initialTitle)
    }
  }, [initialTitle])

  if (!canEdit || titlePropertyId === null) {
    return (
      <h1 className="text-3xl font-bold tracking-tight wrap-anywhere" data-testid={testId}>
        {initialTitle || <span className="text-neutral-300 dark:text-neutral-700">제목 없음</span>}
      </h1>
    )
  }

  async function save() {
    const next = title.replace(/\s+/g, ' ').trim()
    if (title === saved.current || next === saved.current) return
    setError(null)
    // 빈 제목은 **빈 rich text** 다(`[textRun('')]` 이 아니다) — 런 하나에 빈 글자를 담으면 계약 검증이 거부한다.
    const result = await updateCell(workspaceId, rowId, titlePropertyId as string, {
      type: 'title',
      title: next === '' ? [] : [textRun(next)],
    })
    if (!result.ok) {
      setError(result.message)
      return
    }
    saved.current = next
    // 템플릿 목록 · 사이드바 · breadcrumb 이 서버 렌더다.
    router.refresh()
  }

  return (
    <div>
      <TitleField
        value={title}
        onChange={setTitle}
        onBlur={() => void save()}
        onEscape={() => setTitle(saved.current)}
        maxLength={200}
        label={label}
        testId={testId}
        typography="text-3xl font-bold tracking-tight"
      />
      {error && (
        <p role="alert" data-testid={`${testId}-error`} className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
    </div>
  )
}
