/**
 * 나만 보는 뷰의 주인 판정 — OV-1 (F-04-01 · F-04-17)
 *
 * 정본: 00-canonical-data-model.md §3.6 `view.owner_user_id` [보강 OV-1]
 *
 * `view.owner_user_id` 가 NULL 이면 공유 뷰, 값이 있으면 **그 사람에게만 있는** 개인 뷰다. 소유자 · 관리자에게도 없는 것이다 — 있다는 것도
 * 알리지 않는다(`not_found`). 뷰를 읽는 질의가 여러 파일에 있어서 판정을 여기 두 조각으로 둔다. 자리마다 둘 중 하나를 고른다:
 *
 *   · **묻는 사람이 있다**(탭 목록 · id 로 열기 · 행 옮기기) → `visibleViewSql` — 공유 뷰와 그 사람의 개인 뷰
 *   · **모두의 것이다**(공개 화면 · 데이터베이스 복제 · 행의 첫 뷰 · AI 가 읽는 구조) → `sharedViewSql` — 내 개인 뷰도 없는 것이다
 *
 * 폼 · 대시보드 · 위젯 · 레이아웃 탭은 개인 뷰가 될 수 없다(0208 `ck_view_personal_kind`) — 그것만 읽는 질의에는 조건이 필요 없다.
 */

import type { Tx } from '../db/tx.ts'

/** 한 사람이 한 데이터베이스에 둘 수 있는 개인 뷰 수. 휴지통에 있는 소스의 뷰도 센다(되살리면 탭에 돌아온다). */
export const MAX_PERSONAL_VIEWS = 20

/** 이 사람에게 있는 뷰인가 — 공유 뷰이거나 자기 개인 뷰. `user` 는 사용자 id 의 자리(`$2` 같은 것). */
export function visibleViewSql(view: string, user: string): string {
  return `(${view}.owner_user_id IS NULL OR ${view}.owner_user_id = ${user}::uuid)`
}

/** 공유 뷰인가 — 모두가 함께 보는 것만. */
export function sharedViewSql(view: string): string {
  return `${view}.owner_user_id IS NULL`
}

/**
 * 한 사람이 한 데이터베이스에서 개인 뷰의 수 · 차례를 바꾸는 명령을 한 줄로 세운다(만들기 · 복제 · 옮기기). 센 다음에 넣으므로 줄을 세우지
 * 않으면 동시 요청이 저마다 "아직 19개"를 보고 상한을 넘는다. 잠근 **다음 문장**이 세고 읽어야 한다(그 문장의 스냅샷이 앞선 쓰기를 본다).
 *
 * 공유 탭의 `lockTabs`(데이터베이스 행의 잠금)를 쓰지 않는다 — 개인 뷰는 보기만 하는 사람도 만드는데, 그 요청이 표를 함께 쓰는 모두의 탭
 * 명령을 세울 까닭이 없다. 이 잠금은 (데이터베이스, 사람)마다 하나라 자기 요청끼리만 기다린다.
 */
export async function lockPersonalTabs(tx: Tx, databaseId: string, userId: string): Promise<void> {
  await tx.query(`SELECT pg_advisory_xact_lock(hashtextextended('personal-views:' || $1 || ':' || $2, 0))`, [databaseId, userId])
}

/**
 * 개인 뷰의 열 · 자리를 고친 명령이 뷰 행도 고쳤다고 적는다 — 0208 의 트리거가 주인에게만 신호를 보내 다른 탭 · 기기가 따라온다(열 ·
 * 자리 표의 쓰기는 개인 뷰에서 신호를 내지 않는다). 공유 뷰면 아무 일 없다.
 */
export async function touchPersonalView(tx: Tx, viewId: string): Promise<void> {
  await tx.query(`UPDATE view SET updated_at = now() WHERE id = $1 AND owner_user_id IS NOT NULL`, [viewId])
}
