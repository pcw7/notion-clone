/**
 * 붙인 뷰의 화면 권한 — 동작마다 (N-2 · F-04-13 · 정본 §3.6 [보강] 다중 data source ⑫ [N-2])
 *
 * 다른 데이터베이스의 소스를 붙인 뷰(2l-3)에서 화면이 여는 동작은 서버가 묻는 쪽을 그대로 따른다:
 *
 *   원본(소스의 주인 데이터베이스)   칸 · 행 만들기 · 속성 · 옵션 · 템플릿            → `access`
 *   그릇(뷰의 데이터베이스)          뷰 안의 차례(`row_position`) · 열 집계 · 그룹 숨기기 · 기본 템플릿 → `viewAccess`
 *   둘 다                            보드의 카드 끌기 · 옮기기 메뉴(칸 + 자리) · 칼럼 메뉴(속성 + 뷰 설정)
 *
 * 전에는 둘의 교집합 하나로 열어서(§3.2-139 ①) 그릇은 볼 수만 있고 원본은 고칠 수 있는 사람에게 칸이 닫혔다 — 서버는 허락하는데
 * 화면이 과소 표시했다(§7). 도구줄 · 탭 · 소스 창 · 이름은 뷰 · 그릇의 것이라 이 모듈을 거치지 않는다(`page.tsx` 의 `access`).
 *
 * 순수 모듈이다 — 화면(클라이언트)이 함께 읽으므로 DB 모듈을 들이지 않는다.
 */

import type { DatabaseAccess } from './database.ts'
import { listColumns } from './list-layout.ts'

/**
 * 뷰 안의 일에 쓰는 권한 — 차례(`canEditContent`) · 이 뷰의 설정(`canEditStructure`).
 *
 * 나만 보는 뷰(OV-2 · 정본 [보강 OV-2] ①)에서는 이 뷰의 설정과 표의 구조가 갈린다: 이 뷰의 설정은 볼 수 있으면 열리고(잠겨 있어도), 표의 구조(속성 · 옵션 ·
 * 소스 · 템플릿 · 자동화 · 하위 항목 · 의존성)는 `DatabaseAccess.canEditStructure` 그대로다. 갈리는 자리는 아래 `splitLinkedAccess` 한 곳이다 — 부품은 이 뷰의
 * 설정을 고칠 수 있나(`canEditStructure`)와 표의 구조를 고칠 수 있나(`access.canEditStructure`)만 받는다. 아래 둘은 공유 뷰에서는 **없고**(없으면 지금
 * 규칙 그대로), 나만 보는 뷰에서만 채워진다.
 */
export type ViewAccess = {
  readonly canEditContent: boolean
  readonly canEditStructure: boolean
  /** 열 폭 · 줄바꿈 · 고정 · 순서의 손잡이와 열 메뉴 — 없으면 `canLayoutOf` 가 지금 규칙(그릇 · 원본 둘 다 구조 권한)으로 읽는다. */
  readonly canEditLayout?: boolean
  /** 값을 쓸 수 없어도(`access.canEditContent` 가 거짓) 같은 그룹 안의 손 순서는 옮길 수 있다 — 보드 카드가 쓴다. 공유 뷰는 두 권한이 둘 다 있어야 한다(없다). */
  readonly canReorderAlone?: boolean
  /** 기본 템플릿 정하기 — 없으면 `canSetDefaultOf` 가 `canEditStructure` 로 읽는다. 나만 보는 뷰에는 설 수 없다(서버가 400 `personal_view`). */
  readonly canSetDefault?: boolean
}

/** 원본을 볼 수 없는 사람 — 모든 것이 닫힌다(그 뷰는 "접근 권한 없음"이다 · 2l-3). */
export const NO_DATABASE_ACCESS: DatabaseAccess = {
  canViewAllRows: false,
  canEditContent: false,
  canCreateRows: false,
  canEditStructure: false,
}

/**
 * 붙인 뷰의 두 권한을 가른다.
 *
 * - `original === null` — 소유한 소스의 뷰. 둘 다 그릇(= 원본)의 것이다.
 * - `original === 'hidden'` — 원본을 볼 수 없다. 내용은 모두 닫히고 뷰 안의 일도 닫는다(열리지 않는 뷰다).
 * - 아니면 내용은 원본의 것, 뷰 안의 일은 그릇의 것이다.
 */
export function splitLinkedAccess(
  container: DatabaseAccess,
  original: DatabaseAccess | 'hidden' | null,
  /** 보는 뷰가 내 나만 보는 뷰인가(OV-2) — 이 뷰 안의 일을 그릇의 구조 권한이 아니라 "볼 수 있다"로 연다. 내용(`access`)은 그대로다. */
  personalView = false,
): { readonly access: DatabaseAccess; readonly viewAccess: ViewAccess } {
  if (original === 'hidden') return { access: NO_DATABASE_ACCESS, viewAccess: viewAccessOf(NO_DATABASE_ACCESS) }
  const access = original ?? container
  return { access, viewAccess: personalView ? PERSONAL_VIEW_ACCESS : viewAccessOf(container) }
}

/**
 * 내 나만 보는 뷰 안의 일(OV-2 · 정본 [보강 OV-2] ①) — 열려 있는 뷰면 볼 수 있으니 이 뷰의 설정 · 손 순서(같은 그룹 안)는 모두 열린다(서버 ②).
 * 기본 템플릿만은 모두의 설정이라 닫는다(③). 다른 그룹으로 옮기는 값 쓰기는 `access.canEditContent` 가 따로 본다 — 여기서 열지 않는다.
 */
const PERSONAL_VIEW_ACCESS: ViewAccess = {
  canEditContent: true,
  canEditStructure: true,
  canEditLayout: true,
  canSetDefault: false,
  canReorderAlone: true,
}

/** 데이터베이스 권한에서 뷰 안의 일에 쓰는 둘만. */
export function viewAccessOf(access: DatabaseAccess): ViewAccess {
  return { canEditContent: access.canEditContent, canEditStructure: access.canEditStructure }
}

/** 열 폭 · 줄바꿈 · 고정 · 순서 · 열 메뉴가 서나 — 공유 뷰는 원본(`access`)과 그릇(`viewAccess`) 둘 다의 구조 권한(전과 같다), 나만 보는 뷰는 이 뷰의 것만. */
export function canLayoutOf(access: Pick<DatabaseAccess, 'canEditStructure'>, viewAccess: ViewAccess): boolean {
  return viewAccess.canEditLayout ?? (access.canEditStructure && viewAccess.canEditStructure)
}

/**
 * 행 페이지의 "레이아웃 편집"이 서나(DH-1) — 행 페이지와 데이터베이스 "···" 의 "행 페이지 레이아웃"이 함께 묻는다. `access` 는 그 행의 표(소스의 원본)의
 * 것이고 잠금은 이미 닫혀 있어야 한다. 행 페이지에 속성 묶음이 없는 표(제목 · rollup 뿐)에는 편집기도 없다.
 */
export function canEditRowLayout(access: Pick<DatabaseAccess, 'canEditStructure'>, columns: readonly { readonly type: string }[]): boolean {
  return access.canEditStructure && listColumns('record', columns).length > 0
}

/** 기본 템플릿을 정할 수 있나 — 공유 뷰는 이 뷰의 설정 권한 그대로, 나만 보는 뷰는 아니다. */
export function canSetDefaultOf(viewAccess: ViewAccess): boolean {
  return viewAccess.canSetDefault ?? viewAccess.canEditStructure
}
