'use client'

/**
 * 휴지통의 페이지 — 읽기 전용 화면 (TV-1 · F-11-05 · 정본 §3.4 [보강 TV-1])
 *
 * 맨 위 배너(누가 · 언제 · 며칠 뒤 영구 삭제 · `복원` · `영구 삭제`) · 아이콘 · 제목 · 본문. 본문은 버전 미리보기의 편집기다(`VersionPreview` —
 * 협업 없는 문서 · `editable: false` · 협업 서버에 붙지 않는다). 글자 · 블록을 골라 복사할 수 있고, 하위 페이지 참조는 그 휴지통 페이지로 간다.
 * 방문 · 알림 · 댓글 · 공유 · 백링크 · AI · 기록은 세우지 않는다. 서버가 다시 묻는다 — 단추는 할 수 있는 사람에게만 선다.
 */

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'

import Link from '@/app/link'
import type { PageIcon } from '@/lib/block/page-icon'
import type { EditorDeps } from '@/lib/editor/create-editor'
import type { EditorDoc } from '@/lib/editor/document'
import type { PreviewLabels } from '@/lib/editor/read-only-deps'
import { contentTitle, UNTITLED_TITLE } from '@/lib/nav/screen-title'
import { DocumentTitle } from '../document-title'
import { PageIconView } from '../page-icon-view'
import { VersionPreview } from './version-preview'

const BUTTON = 'rounded border px-2.5 py-1 text-xs disabled:opacity-40'

/** "「이름」와/과" — 받침이 있으면 '과' · 없으면 '와' · 한글로 끝나지 않으면 '와(과)'. */
function withParticle(name: string): string {
  const code = name.charCodeAt(name.length - 1)
  const particle = code >= 0xac00 && code <= 0xd7a3 ? ((code - 0xac00) % 28 === 0 ? '와' : '과') : '와(과)'
  return `「${name}」${particle}`
}

export type TrashedPageProps = {
  workspaceId: string
  pageId: string
  title: string
  icon: PageIcon | null
  doc: EditorDoc
  labels: PreviewLabels
  isRow: boolean
  deletedBy: string
  /** 버린 시각의 글(열람자의 시간대). */
  when: string
  daysLeft: number | null
  root: { readonly id: string; readonly title: string | null; readonly linkable: boolean } | null
  canRestore: boolean
  canPurge: boolean
}

export function TrashedPage(props: TrashedPageProps) {
  const { workspaceId, pageId, title, icon, doc, labels, isRow, root, canRestore, canPurge } = props
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const override = useMemo<Partial<EditorDeps>>(
    () => ({
      openPage: (id) => router.push(`/w/${workspaceId}/${id}`),
      navigate: (href) => router.push(href),
      // 데이터베이스는 휴지통에서 열어 보지 않는다 — `openDatabase` 가 없어 본문의 데이터베이스 참조는 이름만 선다(눌리지 않는다)
      linkHref: (kind, id) => (kind === 'database' ? `/w/${workspaceId}/db/${id}` : `/w/${workspaceId}/${id}`),
      pressButtonBlock: async () => ({ text: '휴지통의 페이지에서는 누를 수 없습니다.', tone: 'warn' }),
    }),
    [router, workspaceId],
  )

  const act = async (kind: 'restore' | 'purge') => {
    // 영구 삭제는 되돌릴 수 없다 — 휴지통 창과 같은 말
    if (kind === 'purge' && !window.confirm('영구 삭제하면 목록에서 사라집니다. 계속할까요?')) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(`/api/workspaces/${workspaceId}/pages/${pageId}/trash`, { method: kind === 'restore' ? 'DELETE' : 'PUT' })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { message?: string }
        setError(data.message ?? '처리하지 못했습니다.')
        setBusy(false)
        return
      }
      // 복원하면 같은 주소가 살아 있는 페이지다 — 서버가 다시 그리면 이 화면이 내려간다
      if (kind === 'purge') router.push(`/w/${workspaceId}`)
      router.refresh()
    } catch {
      setError('연결에 실패했습니다.')
      setBusy(false)
    }
  }

  const meta = [
    props.deletedBy,
    props.when,
    props.daysLeft === null ? null : props.daysLeft === 0 ? '곧 영구 삭제' : `${props.daysLeft}일 뒤 영구 삭제`,
  ].filter((part) => part !== null)

  return (
    <main className="flex min-h-screen flex-col" data-testid="trashed-page">
      <DocumentTitle title={`${contentTitle(title)} · 휴지통`} />
      <div
        role="region"
        aria-label="휴지통의 페이지"
        data-testid="trash-banner"
        className="sticky top-0 z-30 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-b border-red-200 bg-red-50 px-4 py-2 text-sm max-md:px-12 break-keep text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-100"
      >
        <div className="flex min-w-0 flex-col items-center gap-0.5 text-center">
          <p>
            이 페이지는 휴지통에 있습니다 · <span data-testid="trash-banner-meta">{meta.join(' · ')}</span>
          </p>
          {root !== null && (
            <p data-testid="trash-banner-root" className="text-xs">
              {root.title === null ? (
                '상위 항목과 함께 휴지통에 있습니다'
              ) : (
                <>
                  {root.linkable ? (
                    <Link href={`/w/${workspaceId}/${root.id}`} data-testid="trash-banner-root-link" className="underline">
                      {withParticle(root.title || UNTITLED_TITLE)}
                    </Link>
                  ) : (
                    withParticle(root.title || UNTITLED_TITLE)
                  )}{' '}
                  함께 휴지통에 있습니다
                </>
              )}
              {' — 복원은 거기서 합니다'}
            </p>
          )}
          {isRow && (
            <p data-testid="trash-banner-row" className="text-xs">
              속성은 복원하면 보입니다
            </p>
          )}
          {error !== null && (
            <p role="alert" className="text-xs font-medium">
              {error}
            </p>
          )}
        </div>
        {(canRestore || canPurge) && (
          <div className="flex flex-none gap-2">
            {canRestore && (
              <button type="button" data-testid="trash-banner-restore" disabled={busy} onClick={() => void act('restore')} className={`${BUTTON} border-red-300 bg-white dark:border-red-700 dark:bg-transparent`}>
                복원
              </button>
            )}
            {canPurge && (
              <button type="button" data-testid="trash-banner-purge" disabled={busy} onClick={() => void act('purge')} className={`${BUTTON} border-red-600 bg-red-600 text-white`}>
                영구 삭제
              </button>
            )}
          </div>
        )}
      </div>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-6 pb-12 pt-12">
        <header className="flex flex-col gap-3">
          {icon !== null && <PageIconView icon={icon} className="self-start text-7xl" />}
          <h1 data-testid="trashed-title" className="text-[40px] font-bold leading-tight break-words">
            {title || UNTITLED_TITLE}
          </h1>
        </header>
        <VersionPreview workspaceId={workspaceId} doc={doc} labels={labels} override={override} ariaLabel="휴지통의 본문" testId="trashed-body" />
      </div>
    </main>
  )
}
