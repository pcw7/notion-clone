/**
 * 잠긴 행의 자물쇠 표(LO-1 · 정본 [보강 LO-1] ②) — 표 · 목록 · 보드 · 갤러리가 제목 옆에 같은 표를 세운다.
 *
 * 행 페이지가 잠겼다는 것만 알린다(누가 · 언제는 행 페이지를 열어야 — 고칠 수 있는 사람에게만 · ④). 서버의 `locked` 거부가 진실이다 —
 * 이 표는 미리 알리는 것이다.
 */

export const ROW_LOCKED_MESSAGE = '잠겨 있어 고칠 수 없습니다. 행 페이지의 잠금을 풀어야 합니다.'

export function RowLockMark() {
  return (
    <span role="img" aria-label="잠긴 페이지" title="잠긴 페이지" data-testid="db-row-locked" className="flex-none text-xs leading-none text-neutral-400">
      🔒
    </span>
  )
}
