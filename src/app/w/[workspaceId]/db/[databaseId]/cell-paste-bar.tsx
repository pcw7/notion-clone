'use client'

/**
 * 붙여넣기 · 비우기의 결과 한 줄과 되돌리기 (CB-1) — 처음 설 때 받는다
 *
 * 화면 아래에 떠 있다(`fixed`) — 서고 사라져도 표가 밀리지 않는다. 고른 행의 막대(MR-1)가 서 있으면 그 위에. 글은 표의 `role="status"` 가
 * 읽는다(`use-cell-range.tsx`) — 여기는 눈에 보이는 것만.
 */

export function CellPasteBar({
  text,
  busy,
  raised,
  onUndo,
  onClose,
}: {
  readonly text: string
  readonly busy: boolean
  readonly raised: boolean
  readonly onUndo: (() => void) | null
  readonly onClose: () => void
}) {
  return (
    <div className={`pointer-events-none fixed inset-x-0 ${raised ? 'bottom-20' : 'bottom-4'} z-40 flex justify-center px-2 print:hidden`}>
      <div
        data-testid="db-paste-bar"
        // 누르기가 표의 칸에서 포커스를 가져가지 않게 — 되돌린 뒤에도 `Mod+Z` · 복사가 그 칸에서 이어진다
        onMouseDown={(e) => e.preventDefault()}
        className="pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-1.5 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900"
      >
        <span data-testid="db-paste-text">{busy ? '붙이는 중…' : text}</span>
        {onUndo !== null && (
          <button
            type="button"
            data-testid="db-paste-undo"
            disabled={busy}
            onClick={onUndo}
            className="rounded-md px-2 py-0.5 font-medium text-blue-700 hover:bg-neutral-100 disabled:opacity-40 dark:text-blue-300 dark:hover:bg-neutral-800"
          >
            되돌리기
          </button>
        )}
        <button type="button" aria-label="닫기" onClick={onClose} className="rounded-md px-1.5 py-0.5 text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800">
          ✕
        </button>
      </div>
    </div>
  )
}
