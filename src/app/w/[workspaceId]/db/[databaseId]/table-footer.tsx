/**
 * 표의 꼬리줄(HC-11 — `database-table.tsx` 에서 옮겼다) — "+ 새로 만들기" · "더 보기" · 개수. `record` 모양에는 부르는 쪽이 그리지 않는다.
 */

import type { DatabaseAccess } from '@/lib/database/database'
import { MAX_QUERY_PAGINATION } from '@/lib/database/limits'
import { canSetDefaultOf, type ViewAccess } from '@/lib/database/linked-access'
import { newRowLabel, type DefaultTemplate } from '@/lib/database/new-row'
import type { NewRowMenu } from './new-row-menu'

export function TableFooter({
  access,
  viewAccess,
  chrome,
  workspaceId,
  viewId,
  dataSourceId,
  defaultTemplate,
  addingRow,
  addRow,
  setDefaultTemplate,
  hasMore,
  reachedCap,
  loadingMore,
  loadMore,
  rowCount,
}: {
  access: DatabaseAccess
  viewAccess: ViewAccess
  chrome: { readonly NewRowMenu: typeof NewRowMenu } | null
  workspaceId: string
  viewId: string
  dataSourceId: string
  defaultTemplate: DefaultTemplate | null
  addingRow: boolean
  addRow: (templateId: string | null) => Promise<void>
  setDefaultTemplate: (template: DefaultTemplate | null) => void
  hasMore: boolean
  reachedCap: boolean
  loadingMore: boolean
  loadMore: () => Promise<void>
  rowCount: number
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      {access.canCreateRows && chrome !== null && (
        <chrome.NewRowMenu
          workspaceId={workspaceId}
          viewId={viewId}
          dataSourceId={dataSourceId}
          defaultTemplate={defaultTemplate}
          // 기본 템플릿은 뷰의 것이다(`view.default_template_page_id`) — 그릇의 권한(N-2) · 고르는 것은 원본의 목록을 읽는 일
          canSetDefault={canSetDefaultOf(viewAccess)}
          canPickTemplate={access.canViewAllRows}
          // 반복(RP-2)은 원본 표의 일이다 — 템플릿을 고치고(구조) 회차가 행을 만든다. 서버가 다시 묻는다
          canSetRepeat={access.canEditStructure && access.canCreateRows}
          busy={addingRow}
          onCreate={(templateId) => void addRow(templateId)}
          onDefaultChange={setDefaultTemplate}
          label={addingRow ? '만드는 중…' : newRowLabel(defaultTemplate)}
          testId="db-add-row"
        />
      )}

      {hasMore && !reachedCap && (
        <button
          type="button"
          data-testid="db-load-more"
          disabled={loadingMore}
          onClick={() => void loadMore()}
          className="rounded-md border border-neutral-300 px-3 py-1 hover:bg-neutral-50 disabled:opacity-40 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          {loadingMore ? '불러오는 중…' : '더 보기'}
        </button>
      )}

      {hasMore && reachedCap && (
        <p className="text-neutral-500">
          한 번에 볼 수 있는 행은 {MAX_QUERY_PAGINATION.toLocaleString('ko-KR')}개까지입니다. 필터로 좁혀 보세요.
        </p>
      )}

      <span className="ml-auto text-xs text-neutral-400" data-testid="db-row-count">
        {hasMore ? `${rowCount}개 불러옴 · 더 있음` : `${rowCount}개`}
      </span>
    </div>
  )
}
