/**
 * 행 메뉴 — 어떤 항목이 서는가 (RW-1 · F-04 · F-12 · 순수)
 *
 * 정본: 00-canonical-data-model.md [보강 RW-1] ①
 *
 * 표 · 목록 · 보드 · 갤러리가 같은 메뉴를 쓴다 — 항목의 순서와 서는 조건이 한 곳에 있다. 화면은 이 목록만 그린다.
 *
 *   열기          누구나(행을 볼 수 있으면 메뉴가 선다) — 전체 페이지
 *   피크로 열기   뷰가 피크 방식(사이드 · 가운데)일 때 — 전체 페이지 뷰는 "열기" 가 그 길이다(`rowOpenHref` 의 `peekBase` 가 null)
 *   위 · 아래에 행 추가  표 · 목록에서 정렬이 없고 행을 만들 수 있을 때(IR-1)
 *   복제          그 데이터베이스에 행을 만들 수 있는 사람(`create_child` — 서버의 `duplicateRow` 와 같은 문 · DR-1 ③)
 *   링크 복사     누구나
 *   휴지통으로    그 표의 행을 고칠 수 있는 사람(`edit_content` — 서버의 `trashRow` 와 같은 문)
 *
 * **잠금은 항목을 바꾸지 않는다**(7f-2 ⑨ ⑩ · DR-1 ③) — 데이터베이스 잠금은 구조만 막고, 행 잠금은 그 행의 셀 · 본문 쓰기만 막는다. 복제는
 * 원본을 고치지 않고 새 행을 더하고, 행 휴지통은 트리 연산이라 둘 다 잠긴 행에서도 된다. 그래서 이 함수는 잠금을 입력으로 받지 않는다 —
 * 받으면 "잠겼으면 뺀다" 는 판결에 없는 규칙이 생기기 쉽다.
 */

/** 메뉴 항목의 이름 — 화면이 이 이름으로 줄을 고른다. */
export type RowMenuItem = 'open' | 'peek' | 'insert-above' | 'insert-below' | 'duplicate' | 'copy-link' | 'trash'

export type RowMenuInput = {
  /** 이 데이터베이스에 행을 만들 수 있는가(`create_child`). */
  readonly canCreateRows: boolean
  /** 이 표의 행을 고칠 수 있는가(`edit_content`) — 휴지통의 문. */
  readonly canEditContent: boolean
  /** 뷰가 피크 방식인가 — 행 링크가 `?peek=` 인 뷰(`peekBase` 가 있다). */
  readonly peekAvailable: boolean
  /** 행 사이에 새 행을 넣을 수 있는가(IR-1) — 손으로 둔 차례가 뜻이 있고(표 · 목록 · 정렬 없음) 행을 만들 수 있다. 다른 화면은 주지 않는다. */
  readonly canInsert?: boolean
}

/** 서는 항목, 화면에 선 차례대로. */
export function rowMenuItems(input: RowMenuInput): readonly RowMenuItem[] {
  const items: RowMenuItem[] = ['open']
  if (input.peekAvailable) items.push('peek')
  if (input.canInsert === true) items.push('insert-above', 'insert-below')
  if (input.canCreateRows) items.push('duplicate')
  items.push('copy-link')
  if (input.canEditContent) items.push('trash')
  return items
}

/** 항목의 글자 — 메뉴와 시험이 같은 말을 쓴다. */
export const ROW_MENU_LABEL: Readonly<Record<RowMenuItem, string>> = {
  open: '열기',
  peek: '사이드 피크로 열기',
  'insert-above': '위에 행 추가',
  'insert-below': '아래에 행 추가',
  duplicate: '복제',
  'copy-link': '링크 복사',
  trash: '휴지통으로',
}

/** 휴지통으로 보낸 뒤의 안내 — 되돌리기 단추가 곁에 선다. */
export function trashedRowNote(title: string): string {
  const name = title.trim() === '' ? '제목 없음' : title
  return `“${name}” 행을 휴지통으로 보냈습니다.`
}

export const COPY_LINK_DONE = '행 링크를 복사했습니다.'
export const COPY_LINK_FAILED = '링크를 복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았습니다 — 행을 열어 주소창의 주소를 복사하세요.'
