/**
 * 행 질의의 크기 상수 — 서버(`query.ts`)와 화면(표)이 **같은 값**을 본다.
 *
 * `query.ts` 는 DB 커넥션을 끌고 오므로 클라이언트 번들에 들어갈 수 없다. 그런데
 * 화면도 상한을 알아야 한다 — "더 보기"가 언제 멈춰야 하는지가 이 값이다.
 * F-03-17: *"누적 페이지네이션 깊이가 10,000건으로 제한되며 … '전부 훑는'
 * 클라이언트 로직은 반드시 깨진다."* 화면이 같은 숫자를 따로 적어 두면 둘이
 * 갈라지는 날이 온다.
 */

/** 정본 §3.5 DB 상수. 이 깊이를 넘으면 완주를 보장하지 않는다. */
export const MAX_QUERY_PAGINATION = 10_000
/** 마스터 문서 W8-b: "keyset 커서 + '더 보기' 50행". */
export const DEFAULT_QUERY_LIMIT = 50
export const MAX_QUERY_LIMIT = 100

/**
 * 행 페이지의 제목 아래에 고정할 수 있는 속성의 수(16 F-16-02 *"You can pin up to 15 properties"* · 정본 M3) — 적용(`layout.ts`)과
 * 편집 모드(핀이 꺼지는 때)가 같은 값을 본다. 0064 의 트리거가 같은 수를 센다.
 */
export const MAX_PINNED_PROPERTIES = 15

/** 표에서 여러 행을 한꺼번에 다루는 요청 하나의 상한(MR-1 · 정본 [보강 MR-1]) — 서버가 400 으로 막고 화면은 고를 때 말한다. */
export const MAX_BULK_ROWS = 200
/** 복제는 행마다 본문 · 셀 · 연결을 새로 써서 더 무겁다 — 속성 10개짜리 행 200개면 한 트랜잭션이 10초를 넘겨 상한을 낮췄다(잰 값은 정본 [보강 MR-1]). */
export const MAX_BULK_DUPLICATE_ROWS = 100

/** 표에 한 번에 붙여넣는 행(새 행 포함) · 칸의 상한(CB-1) — 긴 트랜잭션은 변경 신호의 기준점을 붙잡는다. 잰 값은 정본 [보강 CB-1]. */
export const MAX_PASTE_ROWS = 200
export const MAX_PASTE_CELLS = 2000
/** 붙여넣기 한 번이 새로 만드는 옵션의 상한 — 넘는 이름은 읽지 못한 값이 된다. */
export const MAX_PASTE_NEW_OPTIONS = 100
