/**
 * 블록 타입 레지스트리 — F-01-02
 *
 * 정본: docs/research/01-block-editor.md F-01-02
 * 마스터 문서 §5.1: "MVP는 **12종**. 나머지는 `unsupported` 폴백으로 저장만 하고
 * 렌더는 회색 박스. 타입 추가는 레지스트리에 항목만 등록하면 되도록."
 *
 * **`unsupported` 가 이 파일의 핵심이다.**
 * F-01-02 엣지 케이스: "신규 타입을 unsupported 로 보존만 하고 렌더는 회색 박스.
 * **구버전이 저장할 때 원본 페이로드를 통째로 되돌려 써야** 라운드트립 손실이 없다."
 *
 * 모르는 타입을 만나면 버리는 게 아니라 **그대로 보존**해야 한다. 버리면
 * 구버전 클라이언트로 페이지를 한 번 열었다 닫는 것만으로 데이터가 사라진다.
 */

import { isColor, type Color } from '../contracts/rich-text.ts'
import { PAGE_ICON_KEY } from './page-icon.ts'
import { PAGE_COVER_KEY, PAGE_COVER_POSITION_KEY } from './page-cover.ts'
import { PAGE_APPEARANCE_KEYS } from './page-appearance.ts'

/**
 * 최대 트리 깊이.
 *
 * 정본 §"실측 필요" 1번: "100, 초과 시 명시적 에러". 노션의 실제 상한은
 * 측정되지 않았으므로 우리가 정한다. 상한이 없으면 `ancestor_path` 배열이
 * 무한히 길어지고 breadcrumb 렌더가 먼저 무너진다.
 *
 * 페이지 트리(`page.ts`)와 본문 문서(`editor/document.ts`)가 같은 값을 써야
 * 하므로 레지스트리에 둔다. `page.ts` 에 두면 순수 모듈인 `document.ts` 가
 * DB 커넥션 풀까지 끌고 오게 된다.
 */
export const MAX_TREE_DEPTH = 100

/** 한 번에 페이지로 바꿀 수 있는 블록 수(MV-2) — 서버의 명령과 블록 메뉴가 함께 쓴다. */
export const MAX_TURN_INTO_PAGE_BLOCKS = 50

/** MVP 12종. 순서는 `/` 메뉴 노출 순서와 무관하다. */
export const MVP_BLOCK_TYPES = [
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'toggle',
  'quote',
  'callout',
  'divider',
  'image',
] as const
export type MvpBlockType = (typeof MVP_BLOCK_TYPES)[number]

/**
 * 본문 편집기가 만드는 블록 타입 — MVP 12종 + 그 뒤에 더한 것(잔여 묶음 8a-1 의 `code`). 편집기(스키마 · `/` 메뉴 · 입력 규칙 ·
 * 바꾸기)는 이 목록을 읽는다. `MVP_BLOCK_TYPES` 는 §5.1 의 범위 기록으로 남긴다.
 *
 * ⚠ 순서가 뜻을 갖는다 — 첫 항목(`paragraph`)이 새 블록의 기본형이다(`editor/schema.ts`). 더하는 것은 뒤에 붙인다.
 */
export const BODY_BLOCK_TYPES = [...MVP_BLOCK_TYPES, 'code', 'table_of_contents', 'breadcrumb', 'equation', 'button', 'file', 'video', 'bookmark', 'embed', 'audio', 'pdf'] as const
export type BodyBlockType = (typeof BODY_BLOCK_TYPES)[number]

/**
 * 배치 블록 — 컬럼의 틀(Phase 2 1c · F-01-12). `column_list` 의 자식은 `column` 뿐이고, `column` 은 `column_list` 안에만 선다. 글이 없고
 * `/` 메뉴 · 바꾸기 · 입력 규칙에 서지 않는다(본문 타입 목록 밖이다) — `/2열` · `/3열` 이 틀째로 만든다(`editor/columns.ts`).
 */
export const LAYOUT_BLOCK_TYPES = ['column_list', 'column'] as const
export type LayoutBlockType = (typeof LAYOUT_BLOCK_TYPES)[number]

/**
 * 심플 테이블(Phase 2 1d · F-01-18) — `table` 의 자식은 `table_row` 뿐이고 행은 셀(`properties.cells` — RichText[][])만 담는다. 저장 트리는
 * 표 → 행이지만 **편집기 · Y.Doc 에서는 행이 표의 내용 노드 안에 산다**(`childrenInContent` · 정본 §3.4 [보강] 심플 테이블). 본문 타입
 * 목록 밖이다 — `/표` 가 표째로 만들고(`editor/table.ts`) 바꾸기 · 입력 규칙에 서지 않는다.
 */
export const TABLE_BLOCK_TYPES = ['table', 'table_row'] as const
export type TableBlockType = (typeof TABLE_BLOCK_TYPES)[number]

/**
 * AI 블록(AI-5 · F-10-04 · 정본 §3.10 [보강 AI-1] ⑩) — 지시를 든 그릇이고 결과는 자식(보통의 블록)이다. 본문 타입 목록 밖이다 — `/AI 요약` ·
 * `/AI 할 일` · `/AI 블록` 이 지시째로 만들고(`editor/slash-menu.ts`) 바꾸기 · 입력 규칙에 서지 않는다.
 */
export { AI_BLOCK_TYPE } from './ai-block.ts'

/**
 * 동기화 블록(SB-1 · F-01-11 · 정본 §3.4 [보강 SB-0]) — 원본은 글 · 색 없는 원자 머리 + 자식(= 동기화 내용 · 보통의 블록), 사본은 자식 없는
 * 원자다(`block/synced-block.ts`). 본문 타입 목록 밖이다 — 바꾸기는 타입 변환이 아니라 고른 블록을 **감싸기**고(`editor/synced-block.ts`)
 * `/동기화 블록` 은 빈 원본째 넣는다(AI 블록과 같은 사상 · 입력 규칙에 서지 않는다).
 */
export { SYNCED_BLOCK_TYPE } from './synced-block.ts'

/** 페이지도 블록이다(C-3). 레지스트리에는 있지만 `/` 메뉴에는 없다. */
export const PAGE_TYPE = 'page' as const

/**
 * 데이터베이스도 블록이다(X-2). 본문 안에 있으면 인라인 데이터베이스다 — 자리는 부모 본문의 참조 노드(`database_ref`)이고 내용은 그
 * 데이터베이스의 것이다(정본 §3.5 [보강 I-1]).
 */
export const DATABASE_TYPE = 'database' as const

/** 모르는 타입의 보존용 폴백. */
export const UNSUPPORTED_TYPE = 'unsupported' as const

export type BlockType =
  | BodyBlockType
  | LayoutBlockType
  | TableBlockType
  | 'ai_block'
  | 'synced_block'
  | typeof PAGE_TYPE
  | typeof DATABASE_TYPE
  | typeof UNSUPPORTED_TYPE

/**
 * 참조 타입 — 본문에는 자리(참조 노드)만 있고 내용은 그 블록의 것이다: 하위 페이지 · 인라인 데이터베이스(정본 §3.5 [보강 I-1] ②). 투영은
 * 순서와 자리만 쓰고, 문서에 없어도 지우지 않으며(거부하거나 휴지통으로), 자리를 옮기면 서브트리의 경로를 다시 쓴다. 본문 범위를 읽는 재귀도
 * 여기서 멈춘다.
 */
export type RefBlockType = typeof PAGE_TYPE | typeof DATABASE_TYPE

export function isRefType(t: unknown): t is RefBlockType {
  return t === PAGE_TYPE || t === DATABASE_TYPE
}

const MVP_SET: ReadonlySet<string> = new Set(MVP_BLOCK_TYPES)

export type BlockTypeSpec = {
  /** rich text 를 담는가. divider·image 는 아니다. */
  readonly hasRichText: boolean
  /**
   * 이 **타입**이 자식 블록을 가질 수 있는가. 제목은 거짓이지만 토글 제목(`is_toggleable`)은 자식을 갖는다 — 블록을 두고 묻는 곳은
   * 이 칸이 아니라 `acceptsChildren(type, properties)` 를 부른다(TH-1).
   */
  readonly canHaveChildren: boolean
  /**
   * `format.block_color` 를 지원하는가.
   *
   * F-01-02 GAP 2회차: `code`/`divider`/미디어/`table` 에는 color 필드가 **없다**.
   * 헬프센터는 "파일·북마크에도 Color가 있다"고 서술하는 **UI/API 불일치**가
   * 확인됐으므로, 우리는 API 쪽(= 없음)을 따른다.
   */
  readonly supportsColor: boolean
  /** 마크다운 입력 규칙 접두사. 없으면 `/` 메뉴로만 만든다. */
  readonly markdownPrefix?: readonly string[]
  /**
   * **본문이 평문이다**(F-01-14 코드 블록) — 서식 · 멘션 · 수식이 없고 줄바꿈이 글자다. 이 한 칸이 편집기의 컨텍스트 분기를 모두
   * 켠다: Enter 는 줄바꿈(블록을 쪼개지 않는다), Tab 은 들여쓰기 글자(블록을 중첩하지 않는다), 마크다운 입력 규칙 · `/` · `@` ·
   * 서식 끔, 붙여넣기는 평문, 다른 타입에서 바꾸면 서식을 버린다. **블록 타입 이름으로 분기하지 않는다**(HANDOFF §7 의 옛 지침
   * — "`if (type === 'code')` 를 심지 말고 레지스트리 항목으로 끈다").
   */
  readonly plainText?: boolean
  /**
   * ProseMirror 노드(= Y.Doc 요소) 이름이 타입 이름과 다를 때. `code` 는 인라인 마크 `code` 와 이름이 겹쳐 스키마가 같은 이름의
   * 노드를 받지 않는다 — 노드는 `code_block` 이다(정본 §3.4 [보강] 코드 블록 ②). **저장 포맷이라 바꾸면 마이그레이션이다.**
   * 노드 이름 ↔ 타입은 `editor/schema.ts` 의 `nodeNameOf` · `blockTypeOfNode` 두 곳만 옮긴다.
   */
  readonly nodeName?: string
  /**
   * `properties.caption`(RichText[])을 담는가 — 이미지 · 코드(8a-2). 본문을 읽을 때 이 칸의 모양을 정화한다(`block/props.ts` ·
   * 정본 §3.4 [보강] 코드 블록 ⑧) — 모양이 틀린 캡션 하나가 투영 · 색인 · 복제를 멈췄다.
   */
  readonly hasCaption?: boolean
  /**
   * `properties.expression`(KaTeX 문자열)을 담는가 — 블록 수식(F-01-20 · Phase 2 1a). 본문을 읽을 때 이 칸을 정화한다(`block/props.ts` —
   * 문자열이 아니면 지우고 `MAX_EQUATION_LENGTH` 를 넘으면 자른다). 렌더 결과는 저장하지 않는다(정본 §3.4 [보강] 블록 수식).
   */
  readonly expression?: boolean
  /**
   * `properties.label`(문자열)을 담는가 — 버튼 블록(F-08-06 · 자동화 5e-1). 본문을 읽을 때 이 칸을 정화한다(`block/props.ts` — 문자열이
   * 아니거나 비면 지우고 `MAX_BUTTON_LABEL` 을 넘으면 자른다 · `block/button.ts`). 액션은 본문이 아니라 automation 에 있다.
   */
  readonly label?: boolean
  /**
   * 배치의 틀이다(컬럼 목록 · 컬럼 — Phase 2 1c). 글 · 핸들 · 선택이 없고 화면은 자식만 그린다. 편집기의 이웃 찾기 · 블록 선택은 이
   * 틀을 건너뛰고 그 안의 블록을 본다(`pm-blocks.ts` `visibleBlocks`).
   */
  readonly layout?: boolean
  /** 자식이 될 수 있는 타입 — 없으면 아무 타입(`canHaveChildren` 일 때). 컬럼 목록 → 컬럼뿐. 정규화 · 검증 · 들여쓰기가 지킨다. */
  readonly childTypes?: readonly BlockType[]
  /** 설 수 있는 부모 타입 — 없으면 어디든. 컬럼 → 컬럼 목록 안에만. */
  readonly parentTypes?: readonly BlockType[]
  /** 직속 자식이 될 수 없는 타입 — 컬럼 바로 안의 컬럼 목록(중첩 금지 · F-01-12 권장). */
  readonly excludedChildTypes?: readonly BlockType[]
  /**
   * **깊이에 상관없이** 자손이 될 수 없는 타입 — 동기화 블록 안의 동기화 블록 · 하위 페이지 · 인라인 데이터베이스(SB-1 · 정본 [보강 SB-0]
   * ⑤ · SY5 — 그래서 순환이 생길 수 없다). 정규화(⑥ⓒⓓ — 참조는 가장 바깥 그 블록 뒤로 올리고 나머지는 껍데기를 벗긴다) · 검증 · 편집기
   * (가드 · 끌기 · 붙여넣기 · 바꾸기 · `/`)가 같은 칸을 읽는다 — 타입 이름으로 분기하지 않는다.
   */
  readonly excludedDescendantTypes?: readonly BlockType[]
  /**
   * 자식이 **내용 노드 안에** 산다(심플 테이블 — Phase 2 1d). 저장 트리(`EditorDoc` · `block` 행)에서는 보통의 자식이지만 편집기 · Y.Doc
   * 에서는 컨테이너의 자식 그룹이 아니라 내용 노드의 자식(행 노드)이다 — 그래서 편집기에서 이 블록은 자식 없는 줄 하나다(들여쓰기 ·
   * 끌어 넣기 · 이웃 찾기가 안으로 들어가지 않는다). 어댑터(`pm-adapter.ts`)가 둘을 옮긴다.
   */
  readonly childrenInContent?: boolean
}

export const BLOCK_TYPES: Readonly<Record<BlockType, BlockTypeSpec>> = Object.freeze({
  page: { hasRichText: true, canHaveChildren: true, supportsColor: true },
  // 인라인 데이터베이스의 참조(I-1) — 본문에서는 글도 자식도 색도 없는 자리다. 이름 · 아이콘은 그 데이터베이스의 것이다.
  database: { hasRichText: false, canHaveChildren: false, supportsColor: false },

  paragraph: { hasRichText: true, canHaveChildren: true, supportsColor: true },
  heading_1: { hasRichText: true, canHaveChildren: false, supportsColor: true, markdownPrefix: ['# '] },
  heading_2: { hasRichText: true, canHaveChildren: false, supportsColor: true, markdownPrefix: ['## '] },
  heading_3: { hasRichText: true, canHaveChildren: false, supportsColor: true, markdownPrefix: ['### '] },
  bulleted_list_item: {
    hasRichText: true, canHaveChildren: true, supportsColor: true,
    markdownPrefix: ['- ', '* ', '+ '],
  },
  numbered_list_item: {
    hasRichText: true, canHaveChildren: true, supportsColor: true,
    markdownPrefix: ['1. ', '1) '],
  },
  to_do: {
    hasRichText: true, canHaveChildren: true, supportsColor: true,
    markdownPrefix: ['[] ', '[ ] ', '[x] '],
  },
  toggle: { hasRichText: true, canHaveChildren: true, supportsColor: true, markdownPrefix: ['> '] },
  quote: { hasRichText: true, canHaveChildren: true, supportsColor: true, markdownPrefix: ['" '] },
  callout: { hasRichText: true, canHaveChildren: true, supportsColor: true },
  // divider 와 image 는 텍스트를 담지 않고 색도 없다.
  divider: { hasRichText: false, canHaveChildren: false, supportsColor: false, markdownPrefix: ['---'] },
  image: { hasRichText: false, canHaveChildren: false, supportsColor: false, hasCaption: true },
  // 파일(F-1a · 정본 §3.4 [보강 F-1]) — 이미지와 같은 모양의 원자(글 · 자식 · 색 없음 · 캡션). 이름 · 크기는 `file` 행의 것이다.
  file: { hasRichText: false, canHaveChildren: false, supportsColor: false, hasCaption: true },
  // 비디오(F-2 · 정본 §3.4 [보강 F-2]) — 이미지와 같은 모양의 원자. 폭 · 정렬은 이미지의 format 키를 쓴다.
  video: { hasRichText: false, canHaveChildren: false, supportsColor: false, hasCaption: true },
  // 오디오(AU-1 · 정본 §3.4 [보강 AU-1]) — 파일과 같은 모양의 원자. 폭 · 정렬이 없다(플레이어가 줄 폭을 채운다).
  audio: { hasRichText: false, canHaveChildren: false, supportsColor: false, hasCaption: true },
  // PDF(PD-1 · 정본 §3.4 [보강 PD-1]) — 파일과 같은 모양의 원자. 폭 · 정렬이 없고 높이(`properties.height`)만 있다.
  pdf: { hasRichText: false, canHaveChildren: false, supportsColor: false, hasCaption: true },
  // 북마크(F-3 · 정본 §3.4 [보강 F-3]) — 주소 하나와 캡션의 원자. 메타는 블록에 없다.
  bookmark: { hasRichText: false, canHaveChildren: false, supportsColor: false, hasCaption: true },
  // 임베드(EM-1 · 정본 §3.4 [보강 EM-1]) — 북마크와 같은 모양의 원자. iframe 주소는 블록에 없다.
  embed: { hasRichText: false, canHaveChildren: false, supportsColor: false, hasCaption: true },

  // 코드 블록(F-01-14 · 8a-1) — 본문은 평문 · 색 없음(F-01-02 GAP: `code` 에는 color 필드가 없다) · 자식 없음.
  code: {
    hasRichText: true, canHaveChildren: false, supportsColor: false,
    markdownPrefix: ['```'], plainText: true, nodeName: 'code_block', hasCaption: true,
  },

  // 목차(F-01-16 · 8b-1) — **내용을 저장하지 않는다**(공개 API 의 페이로드가 `color` 뿐이다). 같은 페이지의 헤딩에서 그릴 때
  // 계산한다(`block/toc.ts`). 텍스트가 없어 원자다 · 색은 있다 · 자식 없음.
  table_of_contents: { hasRichText: false, canHaveChildren: false, supportsColor: true },

  // breadcrumb(F-01-16 · 8b-2) — 이 페이지의 조상 경로. 목차처럼 내용을 저장하지 않는다(공개 API 의 페이로드가 `{}` 다 — 색도
  // 없다). 경로는 그릴 때 머리의 breadcrumb 과 같은 데이터로(`block/breadcrumb.ts`).
  breadcrumb: { hasRichText: false, canHaveChildren: false, supportsColor: false },

  // 블록 수식(F-01-20 · Phase 2 1a) — 페이로드는 `expression`(KaTeX 문자열) 하나뿐이다(공개 API — rich text 없음 · 자식 없음 · **색 없음**).
  // 텍스트를 담지 않아 원자다(식은 편집기 밖의 입력창에서 고친다). **노드는 `equation_block`** — 인라인 수식의 노드가 이미 `equation` 이다
  // (코드 ↔ `code_block` 과 같은 사상 · 저장 포맷이라 바꾸면 마이그레이션이다).
  equation: { hasRichText: false, canHaveChildren: false, supportsColor: false, nodeName: 'equation_block', expression: true },

  // 버튼 블록(F-08-06 · 자동화 5e-1) — 누르면 액션을 실행하는 단추. 내용은 라벨 하나(`properties.label`) · 글 · 자식 · 색 없음 · 원자.
  // 액션은 `automation(kind='button_block', host_page_id = 이 블록)` 에 있다(정본 §3.10 [보강] 자동화 엔진 ⑰).
  button: { hasRichText: false, canHaveChildren: false, supportsColor: false, label: true },

  // 컬럼(Phase 2 1c · F-01-12) — 2계층 고정의 배치 틀. 컬럼 목록의 자식은 컬럼뿐(둘 이상 — 하나면 풀린다), 컬럼의 자식은 아무 블록(컬럼
  // 목록은 아니다 — 중첩 금지). 색 · 글이 없다. 폭(`format.column_ratio`)은 1c-2.
  column_list: { hasRichText: false, canHaveChildren: true, supportsColor: false, layout: true, childTypes: ['column'] },
  column: {
    hasRichText: false, canHaveChildren: true, supportsColor: false, layout: true,
    parentTypes: ['column_list'], excludedChildTypes: ['column_list'],
  },

  // 심플 테이블(Phase 2 1d · F-01-18) — 표의 자식은 행뿐(하나 이상) · 행은 셀만(같은 수 · 하나 이상 — 블록을 담지 않는다). 색이 없다
  // (F-01-02 GAP: `table` 에는 color 필드가 없다). 머리 줄 · 머리 열은 표의 `properties`(`has_column_header` · `has_row_header`).
  table: { hasRichText: false, canHaveChildren: true, supportsColor: false, childTypes: ['table_row'], childrenInContent: true },
  table_row: { hasRichText: false, canHaveChildren: false, supportsColor: false, parentTypes: ['table'] },

  // AI 블록(AI-5 · F-10-04) — 글 · 색 없는 원자 머리 + 자식(= 결과 · 보통의 블록). 속성은 `block/ai-block.ts`.
  ai_block: { hasRichText: false, canHaveChildren: true, supportsColor: false },

  // 동기화 블록(SB-1 · F-01-11) — 글 · 색 없는 원자 머리 + 자식(원본의 내용). 사본은 자식이 없다(정규화 ⑥ⓑ · `canNestUnder`).
  synced_block: {
    hasRichText: false, canHaveChildren: true, supportsColor: false,
    excludedDescendantTypes: ['synced_block', 'page', 'database'],
  },

  // 폴백. 렌더는 회색 박스, 저장은 원본 그대로.
  unsupported: { hasRichText: false, canHaveChildren: false, supportsColor: false },
})

// ── 토글 제목(TH-1 · F-01-13 · 정본 §3.4 [보강 TH-1]) ─────────────────
//
// 제목(1~3)은 타입만으로는 자식을 갖지 못한다(`canHaveChildren: false`). **토글 제목**은 새 타입이 아니라 `properties.is_toggleable = true`
// 인 제목이고(공개 API 와 같은 이름), 그때만 자식을 갖는다 — 그래서 "이 블록 밑에 자식을 둘 수 있는가"는 타입만으로 답할 수 없다.
// 묻는 곳은 모두 `acceptsChildren(type, properties)` 하나를 부른다. `specOf(t).canHaveChildren` 을 직접 읽는 곳은 **타입의 성질**을
// 묻는 곳뿐이다(레지스트리 자신 · 시험) — 블록을 두고 묻지 않는다.

/** 제목 세 단계(F-01-02) — 목차(`block/toc.ts`) · 바꾸기 · 토글 제목이 같은 목록을 쓴다. */
export const HEADING_TYPES = ['heading_1', 'heading_2', 'heading_3'] as const
export type HeadingType = (typeof HEADING_TYPES)[number]

const HEADING_SET: ReadonlySet<string> = new Set(HEADING_TYPES)

export function isHeadingType(t: unknown): t is HeadingType {
  return typeof t === 'string' && HEADING_SET.has(t)
}

/** 토글 제목의 키 — **참일 때만 있다**(거짓 · 없음은 같은 뜻이라 거짓을 저장하지 않는다 · 다른 값은 정화가 지운다 — `block/props.ts`). */
export const TOGGLEABLE_KEY = 'is_toggleable'

/** 토글 제목인가 — 제목 1~3 이고 `is_toggleable` 이 `true`. 다른 타입의 같은 키는 뜻이 없다. */
export function isToggleableHeading(type: unknown, properties: unknown): boolean {
  return isHeadingType(type) && typeof properties === 'object' && properties !== null && (properties as Record<string, unknown>)[TOGGLEABLE_KEY] === true
}

/**
 * 이 블록이 자식을 가질 수 있는가 — 타입의 성질(`canHaveChildren`) 또는 토글 제목. 블록을 두고 묻는 곳은 모두 이것을 부른다(정규화 ·
 * 검증 · 들여쓰기 · 끌어 넣기 · 분할 · 병합 · 공개 API · 페이지 옮기기). 참조(하위 페이지 · 데이터베이스) · 표 · 배치 틀 · 동기화 사본의
 * 추가 규칙은 부르는 쪽이 더한다(`editor/pm-blocks.ts` `canNestUnder` · `collab/normalize.ts`).
 */
export function acceptsChildren(type: BlockType, properties?: unknown): boolean {
  return specOf(type).canHaveChildren || isToggleableHeading(type, properties)
}

export function isMvpBlockType(t: unknown): t is MvpBlockType {
  return typeof t === 'string' && MVP_SET.has(t)
}

const BODY_SET: ReadonlySet<string> = new Set(BODY_BLOCK_TYPES)

/** 본문 편집기가 만드는 타입인가(`BODY_BLOCK_TYPES`). `page` · `unsupported` 는 아니다. */
export function isBodyBlockType(t: unknown): t is BodyBlockType {
  return typeof t === 'string' && BODY_SET.has(t)
}

export function isKnownBlockType(t: unknown): t is BlockType {
  return typeof t === 'string' && t in BLOCK_TYPES
}

export function specOf(t: BlockType): BlockTypeSpec {
  return BLOCK_TYPES[t]
}

/** 최소 컬럼 수 — 하나 남은 컬럼 목록은 풀린다(F-01-12 *"컬럼이 1개만 남음 → column_list 를 해제하고 자식을 부모로 승격"*). */
export const MIN_COLUMNS = 2

/** 컬럼 폭의 키 — 컬럼의 `format`(Phase 2 1c-2 · 공개 API 의 `width_ratio`). 0 초과 1 이하의 수 · 한 컬럼 목록의 합이 1 이 되게 쓴다. */
export const COLUMN_RATIO_KEY = 'column_ratio'

/** 컬럼 폭이 올바른 값인가 — 0 초과 1 이하의 유한수. */
export const isColumnRatio = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1

// ── unsupported 폴백 ──────────────────────────────────────────────────

/**
 * `unsupported` 블록의 properties.
 *
 * 원본 타입과 페이로드를 **통째로** 보관한다. 이게 없으면 구버전 클라이언트가
 * 페이지를 열었다 저장하는 것만으로 신규 타입 블록이 소멸한다.
 */
export type UnsupportedPayload = {
  /** 우리가 모르는 원래 타입 이름. */
  readonly original_type: string
  /** 원래 properties 전체. 손대지 않는다. */
  readonly original_properties: unknown
  /** 원래 format 전체. 손대지 않는다. */
  readonly original_format: unknown
}

/**
 * 모르는 타입을 보존 가능한 형태로 감싼다.
 *
 * @returns 알려진 타입이면 `null`(감쌀 필요 없음).
 */
export function wrapUnsupported(
  type: string,
  properties: unknown,
  format: unknown,
): { type: typeof UNSUPPORTED_TYPE; properties: UnsupportedPayload } | null {
  if (isKnownBlockType(type)) return null
  return {
    type: UNSUPPORTED_TYPE,
    properties: {
      original_type: type,
      original_properties: properties ?? {},
      original_format: format ?? {},
    },
  }
}

/**
 * 감싼 것을 원본으로 되돌린다 — 감싸기가 잃는 것이 없음을 시험이 이것으로 본다. 제품은 아직 부르지 않는다: 모르는 타입은 **감싼 채로 저장되고**
 * 원본은 payload 에 통째로 남는다. 그 타입을 나중에 알게 되면 이것으로 푼다.
 *
 * @returns unsupported 가 아니면 `null`.
 */
export function unwrapUnsupported(
  type: string,
  properties: unknown,
): { type: string; properties: unknown; format: unknown } | null {
  if (type !== UNSUPPORTED_TYPE) return null
  const p = properties as Partial<UnsupportedPayload> | null | undefined
  if (typeof p?.original_type !== 'string') return null
  return {
    type: p.original_type,
    properties: p.original_properties ?? {},
    format: p.original_format ?? {},
  }
}

// ── format ────────────────────────────────────────────────────────────

export type BlockFormat = {
  /** 19색 중 하나. 이 타입이 색을 지원하지 않으면 무시된다. */
  block_color?: Color
  [k: string]: unknown
}

/** 인용 크기(BQ-1 · 정본 §3.4 [보강 BQ-1]) — 큰 인용일 때만 이 키가 `'large'` 로 있다(기본은 키가 없다). */
export const QUOTE_SIZE_KEY = 'quote_size'

/** 큰 인용의 `format` 인가. 타입은 부르는 쪽이 안다(`normalizeFormat` 이 인용이 아닌 타입의 키를 지운다). */
export function isLargeQuote(format: unknown): boolean {
  return typeof format === 'object' && format !== null && (format as Record<string, unknown>)[QUOTE_SIZE_KEY] === 'large'
}

/**
 * format 을 타입에 맞게 정리한다.
 *
 * 색을 지원하지 않는 타입(divider·image)에 block_color 가 들어오면 **버린다** —
 * 저장해두면 나중에 그 타입이 색을 지원하게 됐을 때 사용자가 지정한 적 없는
 * 색이 갑자기 나타난다.
 */
export function normalizeFormat(type: BlockType, format: unknown): BlockFormat {
  const src = (typeof format === 'object' && format !== null ? format : {}) as BlockFormat
  const out: BlockFormat = { ...src }

  if (!specOf(type).supportsColor || !isColor(out.block_color)) {
    delete out.block_color
  }
  // 줄바꿈(8a-2) — 평문 본문 타입(코드)의 `true` 만 남는다. 끈 상태는 키가 없다 · 코드를 문단으로 바꾸면 사라진다(정본 §3.4
  // [보강] 코드 블록 ⑥ — 전에는 모든 타입에 남아 바꾸기가 문단에 `code_wrap` 을 남겼다).
  if ('code_wrap' in out && !(specOf(type).plainText && out.code_wrap === true)) {
    delete out.code_wrap
  }
  // 코드 보기(MM-1) — 코드의 `'preview'` · `'code'` 만 남는다. 언어가 Mermaid 가 아닌 것은 속성도 아는 `sanitizeBlockAttrs` 가 지운다.
  if ('code_view' in out && !(specOf(type).plainText && (out.code_view === 'preview' || out.code_view === 'code'))) {
    delete out.code_view
  }
  // 인용 크기(BQ-1) — 인용의 `'large'` 만 남는다. 인용이 아닌 타입으로 바뀌면 사라진다.
  if (QUOTE_SIZE_KEY in out && !(type === 'quote' && isLargeQuote(out))) delete out[QUOTE_SIZE_KEY]
  // 컬럼 폭(1c-2) — 컬럼의 올바른 수만 남는다. 다른 타입으로 바뀌면(정규화가 푼 컬럼) 사라진다.
  if (COLUMN_RATIO_KEY in out && !(type === 'column' && isColumnRatio(out[COLUMN_RATIO_KEY]))) {
    delete out[COLUMN_RATIO_KEY]
  }
  // 대체 텍스트(10d-1b)는 이미지의 것이다 — 다른 타입으로 바뀌면 사라진다(정본 §3.4 [보강] 이미지의 대체 텍스트 ⑤).
  if (type !== 'image') {
    delete out.alt_text
    delete out.alt_decorative
  }
  // 폭 · 정렬(10n-63)은 이미지와 비디오의 것이다(정본 §3.4 [보강 10n-63] ③ · [보강 F-2] ①)
  if (type !== 'image' && type !== 'video') {
    delete out.block_width
    delete out.block_align
  }
  // 페이지 아이콘(8c-1)은 **페이지 행의 것**이다 — 본문(Y.Doc · 편집기 · 투영)의 format 에는 없다. 하위 페이지 참조도 타입이 `page` 라
  // 타입으로 가르지 않고 늘 버린다: 행에서 본문을 지을 때(`rowsToDoc` → `docToPm`) 참조 노드가 자식 행의 format 을 받아 와, 볼 수
  // 없는 하위 페이지의 아이콘이 부모 본문을 타고 퍼졌을 것이다(제목이 그랬다 — §3.2-22 · 정본 §3.4 [보강] 페이지 아이콘 ③).
  delete out[PAGE_ICON_KEY]
  // 페이지 커버(PC-1)도 페이지 행의 것이다 — 아이콘과 같은 까닭으로 늘 버린다(정본 §3.4 [보강 PC-1] ③).
  delete out[PAGE_COVER_KEY]
  delete out[PAGE_COVER_POSITION_KEY]
  // 페이지의 모습(PL-1)도 페이지 행의 것이다(정본 §3.4 [보강 PL-1] ③)
  for (const key of PAGE_APPEARANCE_KEYS) delete out[key]
  return out
}
