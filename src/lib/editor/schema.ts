/**
 * ProseMirror 스키마 — F-01-01 / F-01-03 / F-01-07
 *
 * 정본: 01-block-editor.md F-01-10 (블록 경계를 넘는 부분 선택)
 *       마스터 문서 §7-4 완화 전략 ⑤
 *
 * ──────────────────────────────────────────────────────────────────────
 * 왜 컨테이너 스키마인가
 * ──────────────────────────────────────────────────────────────────────
 *
 * §7-4: *"**블록별 `contenteditable` 을 쓰지 않는다** — 단일 contenteditable 이
 * a11y · 블록 간 부분 선택 · 복붙을 동시에 해결한다."*
 * F-01-10 이 그 이유를 1차 출처로 확인해 준다(2022-01-19 릴리스): *"블록 경계를
 * 넘는 부분 텍스트 선택"* 이 노션의 명시적 설계 목표이고, 이것은 블록마다
 * `contenteditable` 을 두는 구현과 **정면으로 충돌**한다.
 *
 * 그래서 문서 전체가 하나의 ProseMirror 문서다. 중첩(F-01-07)을 표현하려면
 * 노드 하나가 "내용 + 자식들"을 담아야 하는데, ProseMirror 의 textblock 은
 * 인라인만 담을 수 있다. 그래서 두 겹으로 나눈다:
 *
 *   doc            : blockGroup
 *   blockGroup     : blockContainer+
 *   blockContainer : blockContent blockGroup?     ← 이것이 "블록" 하나다
 *   blockContent   : paragraph | heading_1 | ... | divider | page_ref
 *
 * `blockContainer` 가 `block.id` 를 들고, 안쪽 `blockContent` 의 노드 타입이
 * `block.type` 이다. 자식은 뒤따르는 `blockGroup` 이 된다. 이 모양이 우리
 * `block` 테이블의 트리와 1:1 이라 어댑터에 판단이 들어가지 않는다.
 *
 * Tab / Shift+Tab 은 `blockContainer` 를 이웃의 `blockGroup` 으로 옮기는 것이고,
 * Enter 는 `blockContainer` 를 쪼개는 것이다 — ProseMirror 의 기존 커맨드가
 * 다룰 수 있는 모양이다(F-01-19 "직접 구현하지 않는다").
 *
 * ──────────────────────────────────────────────────────────────────────
 * 노드 목록을 손으로 쓰지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * `blockContent` 의 노드는 **레지스트리(`block/types.ts`)에서 생성**한다.
 * §5.1 의 요구: *"타입 추가는 레지스트리에 항목만 등록하면 되도록."*
 * 여기에 타입 이름을 다시 적으면 레지스트리와 어긋날 수 있고, 어긋나면
 * 그 타입의 블록이 에디터에서 조용히 사라진다.
 */

import { Schema, type MarkSpec, type NodeSpec } from '@tiptap/pm/model'

import {
  AI_BLOCK_TYPE,
  BLOCK_TYPES,
  BODY_BLOCK_TYPES,
  LAYOUT_BLOCK_TYPES,
  DATABASE_TYPE,
  PAGE_TYPE,
  SYNCED_BLOCK_TYPE,
  UNSUPPORTED_TYPE,
  isHeadingType,
  isKnownBlockType,
  isLargeQuote,
  isToggleableHeading,
  TOGGLEABLE_KEY,
  type BlockType,
  type BodyBlockType,
} from '../block/types.ts'
import { COLUMN_WIDTHS_KEY, columnWidthsStyle, fitColumnWidths } from '../block/table.ts'
import { LINK_PAGE_KEY, LINK_TO_PAGE_TYPE, linkedPageIdOf } from '../block/link-to-page-block.ts'
import { asString, attrRecord, attrString, blockIdOf } from './attr-read.ts'
import { isSafeLinkUrl } from '../contracts/link-url.ts'

/** 자식 페이지 참조 노드의 이름. 우리 모델의 `type='page'` 다. */
export const PAGE_REF_NODE = 'page_ref'

/** 인라인 데이터베이스 참조 노드의 이름(I-1). 우리 모델의 `type='database'` 다. */
export const DATABASE_REF_NODE = 'database_ref'

/** 참조 노드인가 — 하위 페이지 · 인라인 데이터베이스(정본 §3.5 [보강 I-1] ②). 내용은 그 블록의 것이고 본문에는 자리만 있다. */
export function isRefNodeName(name: string): boolean {
  return name === PAGE_REF_NODE || name === DATABASE_REF_NODE
}

/**
 * 심플 테이블(Phase 2 1d)의 노드 — 표의 내용 노드(`table`)가 행(`table_row`)을 담고 행이 셀(`table_cell`)을 담는다. 행은 컨테이너가
 * 아니다(정본 §3.4 [보강] 심플 테이블 ②). **이름이 저장 포맷이다** — 바꾸면 마이그레이션이다.
 */
export const TABLE_NODE = 'table'
export const TABLE_ROW_NODE = 'table_row'
export const TABLE_CELL_NODE = 'table_cell'

/** 인라인 원자 — rich text 의 `mention` / `equation` 런에 대응한다. */
export const MENTION_NODE = 'mention'
export const EQUATION_NODE = 'equation'

/**
 * 블록의 properties·format 을 담는 attr.
 *
 * 타입마다 attr 을 따로 선언하지 않는다. `to_do.checked`, `image.url`,
 * `unsupported.original_*` 는 전부 `props` 안에 그대로 들어간다 —
 * **모르는 키를 보존하는 것이 목적**이기 때문이다(F-01-02). 타입마다 attr 을
 * 열거하면 열거하지 않은 키가 라운드트립에서 사라진다.
 */
type BlockAttrs = { props: Record<string, unknown>; format: Record<string, unknown> }

const blockAttrSpec = {
  props: { default: {} as Record<string, unknown> },
  format: { default: {} as Record<string, unknown> },
}

/**
 * 타입별 렌더 태그.
 *
 * `toDOM` 은 실제 DOM 이 아니라 **DOMOutputSpec(배열)** 을 돌려주므로 Node 에서도
 * 안전하다 — 스키마 모듈은 서버·테스트에서도 로드된다.
 *
 * 의미가 있는 태그를 고른다(a11y). 리스트는 `<ul>/<ol>` 로 감쌀 수 없다 —
 * 우리 트리는 리스트 항목이 임의 블록의 자식이 될 수 있어서 래퍼가 성립하지
 * 않는다. 대신 `role="listitem"` 과 CSS 카운터로 표현한다.
 */
const RENDER_TAG: Readonly<Record<BodyBlockType, string>> = {
  paragraph: 'p',
  heading_1: 'h1',
  heading_2: 'h2',
  heading_3: 'h3',
  bulleted_list_item: 'li',
  numbered_list_item: 'li',
  to_do: 'li',
  toggle: 'div',
  quote: 'blockquote',
  callout: 'aside',
  divider: 'hr',
  image: 'figure',
  // 파일(F-1a) — 노드 뷰는 F-1b 가 연다. 여기 toDOM 은 클립보드용 빈 껍데기다.
  file: 'figure',
  // 비디오(F-2) — 노드 뷰가 그린다(`video-view.ts`).
  video: 'figure',
  // 오디오(AU-1) — 노드 뷰가 그린다(`audio-view.ts`).
  audio: 'figure',
  // PDF(PD-1) — 틀(iframe)은 노드 뷰가 그린다(`pdf-view.ts`).
  pdf: 'figure',
  // 북마크(F-3) — 카드는 노드 뷰가 그린다(`bookmark-view.ts`).
  bookmark: 'figure',
  // 임베드(EM-1) — iframe 은 노드 뷰가 그린다(`embed-view.ts`).
  embed: 'figure',
  // 코드 블록은 `<pre><code>` — 공백을 그대로 보인다(`code: true` 가 `whitespace: 'pre'` 를 뜻한다).
  code: 'pre',
  // 목차(8b-1) — 페이지 안의 길잡이. 항목은 노드 뷰가 그린다(`toc-view.ts`) — 여기 toDOM 은 클립보드용 빈 껍데기다.
  table_of_contents: 'nav',
  // breadcrumb(8b-2) — 경로는 노드 뷰가 그린다(`breadcrumb-view.ts`).
  breadcrumb: 'nav',
  // 블록 수식(Phase 2 1a) — 식은 노드 뷰가 KaTeX 로 그린다(`equation-view.ts`).
  equation: 'div',
  // 버튼 블록(자동화 5e-1) — 단추는 노드 뷰가 그린다(`button-view.ts`).
  button: 'div',
  // 페이지 링크(LB-1) — 줄은 노드 뷰가 그린다. 여기 toDOM 은 클립보드용이고 대상 id 를 싣는다(바깥의 링크는 `clipboardHtml` 이 단다).
  link_to_page: 'div',
}

/**
 * 블록 타입 → ProseMirror 노드(= Y.Doc 요소) 이름. `page` 는 참조 노드, 레지스트리가 `nodeName` 을 준 타입(`code` →
 * `code_block`)은 그 이름, 나머지는 타입 이름 그대로. **노드 이름을 타입으로 쓰는 곳은 이것과 `blockTypeOfNode` 를 거친다** —
 * `content.type.name` 을 그대로 `specOf` 에 넣으면 `code_block` 에서 undefined 가 되어 읽기 · 저장이 통째로 깨진다(8a-1).
 */
export function nodeNameOf(type: BlockType): string {
  if (type === PAGE_TYPE) return PAGE_REF_NODE
  if (type === DATABASE_TYPE) return DATABASE_REF_NODE
  return BLOCK_TYPES[type].nodeName ?? type
}

/** 노드 이름(`nodeName` 으로 바꾼 것) → 블록 타입. */
const TYPE_OF_RENAMED_NODE: ReadonlyMap<string, BlockType> = new Map(
  (Object.keys(BLOCK_TYPES) as BlockType[])
    .filter((t) => BLOCK_TYPES[t].nodeName !== undefined)
    .map((t) => [BLOCK_TYPES[t].nodeName as string, t]),
)

/** ProseMirror 노드(= Y.Doc 요소) 이름 → 블록 타입. 모르는 이름은 `unsupported`. `nodeNameOf` 의 역이다. */
export function blockTypeOfNode(name: string): BlockType {
  if (name === PAGE_REF_NODE) return PAGE_TYPE
  if (name === DATABASE_REF_NODE) return DATABASE_TYPE
  const renamed = TYPE_OF_RENAMED_NODE.get(name)
  if (renamed !== undefined) return renamed
  // 이름을 바꾼 타입의 원래 이름(`code`)은 노드가 아니다 — 그 이름의 노드는 없으므로 여기 오지 않지만, 오면 모르는 것이다.
  return isKnownBlockType(name) && BLOCK_TYPES[name].nodeName === undefined ? name : UNSUPPORTED_TYPE
}

/** 레지스트리 한 항목을 노드 스펙으로. */
function blockContentSpec(type: BodyBlockType): NodeSpec {
  const spec = BLOCK_TYPES[type]
  const tag = RENDER_TAG[type]

  if (spec.plainText) {
    // 평문 본문(F-01-14 코드 블록) — 글자만 · 서식 없음 · `code: true`. ProseMirror 가 이 칸 하나로 입력 규칙을 건너뛰고
    // (prosemirror-inputrules) 붙여넣기를 평문으로 받는다(prosemirror-view) — 우리 쪽 분기도 같은 칸을 본다(`isPlainTextNode`).
    return {
      group: 'blockContent',
      attrs: blockAttrSpec,
      content: 'text*',
      marks: '',
      code: true,
      defining: true,
      parseDOM: [{ tag: `${tag}[data-block-type="${type}"]`, preserveWhitespace: 'full' }],
      toDOM: () => [tag, { 'data-block-type': type, class: `blk blk-${type}`, spellcheck: 'false' }, ['code', 0]],
    } as NodeSpec
  }

  return {
    group: 'blockContent',
    attrs: blockAttrSpec,
    // 텍스트를 담지 않는 타입(divider·image)은 원자다. 캐럿이 안으로 들어가면
    // 사용자는 "내용이 있는 줄"이라고 착각하고 타이핑하지만 저장될 곳이 없다.
    ...(spec.hasRichText
      ? { content: 'inline*' }
      : { atom: true, selectable: true, draggable: true }),
    parseDOM: [
      {
        tag: `${tag}[data-block-type="${type}"]`,
        // 토글 제목(TH-1) — 우리 HTML 을 다시 읽을 때 토글이 살아남게(편집기 화면은 노드 뷰가 그린다 · 여기는 클립보드 모양)
        ...(isHeadingType(type)
          ? { getAttrs: (dom: HTMLElement) => (dom.dataset.toggleable === 'true' ? { props: { [TOGGLEABLE_KEY]: true }, format: {} } : {}) }
          : {}),
        // 페이지 링크(LB-1) — 우리 HTML 만 붙여 넣어도 대상이 남는다(uuid 가 아니면 규칙에 걸리지 않는다)
        ...(type === LINK_TO_PAGE_TYPE
          ? {
              getAttrs: (dom: HTMLElement) => {
                const id = linkedPageIdOf({ [LINK_PAGE_KEY]: dom.dataset.pageId })
                return id === null ? false : { props: { [LINK_PAGE_KEY]: id }, format: {} }
              },
            }
          : {}),
      },
    ],
    toDOM: (node) => {
      // 남이 보낸 attr 이다(AT-1) — 글이 아니면 색을 달지 않는다(DOM 속성에 객체를 넣으면 글로 바꾸다 던진다)
      const color = asString(attrRecord(node, 'format').block_color)
      const attrs: Record<string, string> = {
        'data-block-type': type,
        // 큰 인용(BQ-1) — 글자 크기는 CSS(`.blk-quote.large`). 자식은 형제 `blockGroup` 이라 커지지 않는다.
        class: type === 'quote' && isLargeQuote(attrRecord(node, 'format')) ? `blk blk-${type} large` : `blk blk-${type}`,
      }
      if (color !== '') attrs['data-color'] = color
      if (isToggleableHeading(type, attrRecord(node, 'props'))) attrs['data-toggleable'] = 'true'
      if (tag === 'li') attrs.role = 'listitem'
      const linked = type === LINK_TO_PAGE_TYPE ? linkedPageIdOf(attrRecord(node, 'props')) : null
      if (linked !== null) attrs['data-page-id'] = linked
      return spec.hasRichText ? [tag, attrs, 0] : [tag, attrs]
    },
  } as NodeSpec
}

const nodes: Record<string, NodeSpec> = {
  // 루트 그룹은 편집으로는 늘 하나다. `+` 인 이유는 협업 바인딩이다(`collab/collab-schema.ts` 머리말) —
  // y-prosemirror 는 루트를 `tr.replace(0, size, …)` 로 채우는데, 정확히 하나를 요구하면 합친 Y.Doc 의
  // 둘째 루트 그룹을 Fitter 가 버리고 다음 로컬 편집이 그것을 Y.Doc 에서 지운다. 합치는 것은 `repair.ts` 다.
  doc: { content: 'blockGroup+' },

  blockGroup: {
    content: 'blockContainer+',
    // 붙여넣기용 파싱 규칙(F-01-10). 우리가 내보낸 HTML 을 다시 읽을 때 **중첩이
    // 살아남게** 한다. 없으면 자식 그룹이 통째로 풀려 평평해진다.
    parseDOM: [{ tag: 'div.blk-group' }],
    toDOM: () => ['div', { class: 'blk-group' }, 0],
  },

  blockContainer: {
    content: 'blockContent blockGroup?',
    attrs: {
      // `block.id`. 정본 §3.4 가 "클라이언트 생성"이라고 정한 그 uuid 다.
      //
      // default 는 **빈 문자열 센티널**이다. uuid 를 넣을 수도, default 를
      // 없앨 수도 없다:
      //   - ProseMirror 는 `blockContainer+` 처럼 **필수 위치**에 오는 노드가
      //     인자 없이 생성 가능(generatable)해야 한다고 요구한다. default 가
      //     없으면 스키마 생성 자체가 실패하고, `splitBlock` 도 새 컨테이너를
      //     만들 수 없다.
      //   - `default` 는 고정값이라 uuid 팩토리를 넣을 수 없다(넣으면 모든
      //     블록이 **같은 id** 를 갖는다 — 프로젝터가 한 행에 전부 덮어쓴다).
      //
      // 그래서 센티널을 두고 **id 를 나중에 찍는다.** 찍는 자리는 두 곳이다:
      //   ① 에디터의 id 스탬프 플러그인(노드가 생기는 즉시)
      //   ② `pmToDoc()` (저장 직전, 방어)
      // 빈 id 가 서버까지 새 나가도 `validateDoc` 이 uuid 가 아니라고 거부하므로
      // 조용히 망가지지는 않는다.
      blockId: { default: '' },
    },
    defining: true,
    // ⚠ `blockId` 를 **읽지 않는다.** 붙여넣는 블록은 언제나 새 id 를 받아야 한다
    // (F-01-10: "원본 ID 재사용 금지"). 규칙이 id 를 그대로 가져오면 같은 문서에서는
    // 중복 id 가, 다른 문서에서는 다른 페이지 블록과 같은 uuid 가 된다.
    // 빈 센티널로 들어와 `blockIdPlugin` 이 새로 찍는다.
    parseDOM: [{ tag: 'div[data-block-id]' }],
    toDOM: (node) => [
      'div',
      { 'data-block-id': blockIdOf(node), class: 'blk-container' },
      0,
    ],
  },

  text: { group: 'inline', inline: true },

  [MENTION_NODE]: {
    group: 'inline',
    inline: true,
    atom: true,
    // F-01-19: mention 은 원자다. `rich-text-ops.ts` 가 오프셋 단위를 1로
    // 정한 것과 짝을 이룬다 — ProseMirror 의 inline atom 도 nodeSize 1 이다.
    // `marks` — 이 노드에 건 서식의 거울. 협업 바인딩이 Y.Doc 에 싣는 것은 attr 뿐이다(`atom-marks.ts`).
    // `reminder` — 날짜 멘션 칩의 리마인더(RM-2): `{ lead_minutes, time_zone } | null`. 별도 attr 이다(`mention.date` 는 API 모양 그대로).
    attrs: { mention: { default: {} }, plainText: { default: '' }, reminder: { default: null }, marks: { default: null } },
    toDOM: (node) => ['span', { class: 'blk-mention' }, attrString(node, 'plainText')],
  },

  [EQUATION_NODE]: {
    group: 'inline',
    inline: true,
    atom: true,
    attrs: { expression: { default: '' }, marks: { default: null } },
    toDOM: (node) => ['span', { class: 'blk-equation' }, attrString(node, 'expression')],
  },

}

// ⚠ 순서가 의미를 갖는다.
//
// ProseMirror 는 `blockContent` 처럼 **그룹**이 필수 위치에 올 때 그 그룹의
// **첫 번째 생성 가능한 타입**으로 자리를 채운다. `paragraph` 가 먼저 와야
// 새 블록의 기본형이 문단이 된다 — `page_ref` 나 `unsupported` 를 먼저 등록하면
// Enter 를 누를 때마다 자식 페이지 참조 노드가 생긴다.
//
// 그래서 레지스트리(`BODY_BLOCK_TYPES`, 첫 항목이 `paragraph`)를 먼저 넣고
// 특수 노드를 뒤에 붙인다.
for (const type of BODY_BLOCK_TYPES) {
  nodes[nodeNameOf(type)] = blockContentSpec(type)
}

// 배치 틀(Phase 2 1c · 컬럼 목록 · 컬럼) — 내용 노드는 **보이지 않는 껍데기**다. 원자이고 고를 수도 끌 수도 없다 — 화살표 · 클릭이 이
// 노드에 멈추면 사용자는 보이지 않는 것을 고른다. 화면은 컨테이너의 자식 그룹을 나란히 그린다(`editor.css` 의 `:has()`).
for (const type of LAYOUT_BLOCK_TYPES) {
  nodes[type] = {
    group: 'blockContent',
    attrs: blockAttrSpec,
    atom: true,
    selectable: false,
    draggable: false,
    parseDOM: [{ tag: `div[data-block-type="${type}"]` }],
    toDOM: () => ['div', { 'data-block-type': type, class: `blk blk-${type}`, contenteditable: 'false' }],
  } as NodeSpec
}

// 심플 테이블(Phase 2 1d · F-01-18) — 표의 내용 노드가 행을 담고 행이 셀을 담는다. 행 · 셀은 블록 내용이 아니다(그룹에 들지 않는다 —
// 정규화가 그룹 자리에서 블록 내용만 감싼다). `tableRole` 은 prosemirror-tables 가 읽는다(셀 선택 · 행 · 열 명령 · `fixTables`).
// 셀의 colspan · rowspan · colwidth 도 그 라이브러리가 요구하는 칸이다 — 병합은 저장 모양에 자리가 없어(P2) 늘 1 · null 이다(정규화 ⑤).
// 행의 `rowId` 는 그 행 블록의 id(`blockContainer.blockId` 와 같은 센티널 · 같은 id 찍기 — `block-id-plugin.ts`), `props` 는 셀 밖의
// 행 속성(모르는 키를 보존한다).
nodes[TABLE_NODE] = {
  group: 'blockContent',
  content: `${TABLE_ROW_NODE}+`,
  tableRole: 'table',
  isolating: true,
  attrs: blockAttrSpec,
  parseDOM: [
    { tag: `div[data-block-type="${TABLE_NODE}"]`, contentElement: 'tbody' },
    // 바깥(스프레드시트 · 웹 페이지)의 맨 `<table>` 도 표다(1d-3) — 첫 행이 `<th>` 이거나 `<thead>` 가 있으면 머리 줄을 켠다. 행 id 는
    // 빈 센티널로 들어와 찍기가 준다 · 칸 수가 다른 행은 `fixTables` · 정규화가 채운다.
    {
      tag: 'table',
      getAttrs: (dom: HTMLElement) => ({
        props: dom.querySelector('thead') !== null || dom.querySelector('tr')?.firstElementChild?.tagName === 'TH' ? { has_column_header: true } : {},
        format: {},
      }),
    },
  ],
  toDOM: (node) => {
    const props = attrRecord(node, 'props')
    const attrs: Record<string, string> = { 'data-block-type': TABLE_NODE, class: 'blk blk-table' }
    if (props.has_column_header === true) attrs['data-column-header'] = 'true'
    if (props.has_row_header === true) attrs['data-row-header'] = 'true'
    // 열 폭(TW-1) — 폭이 있으면 고정 배치 + `<colgroup>`. 화면은 노드 뷰(`table-view.ts`)가 같은 모양으로 그린다(클립보드 · 직렬화는 이쪽).
    const style = columnWidthsStyle(fitColumnWidths(props[COLUMN_WIDTHS_KEY], node.firstChild?.childCount ?? 0))
    if (style === null) return ['div', attrs, ['table', ['tbody', 0]]]
    attrs['data-column-widths'] = 'true'
    return ['div', attrs, ['table', { style: style.table }, ['colgroup', ...style.cols.map((col) => ['col', { style: col }])], ['tbody', 0]]]
  },
} as NodeSpec
nodes[TABLE_ROW_NODE] = {
  content: `${TABLE_CELL_NODE}+`,
  tableRole: 'row',
  attrs: { rowId: { default: '' }, props: { default: {} as Record<string, unknown> } },
  parseDOM: [{ tag: 'tr' }],
  toDOM: () => ['tr', 0],
} as NodeSpec
nodes[TABLE_CELL_NODE] = {
  content: 'inline*',
  tableRole: 'cell',
  isolating: true,
  attrs: { colspan: { default: 1 }, rowspan: { default: 1 }, colwidth: { default: null } },
  parseDOM: [{ tag: 'td' }, { tag: 'th' }],
  toDOM: () => ['td', 0],
} as NodeSpec

// AI 블록(AI-5 · F-10-04) — 글이 없는 머리(원자)이고 결과는 컨테이너의 자식 그룹이다(보통의 블록 — 고칠 수 있다). 머리 줄 · 단추는 노드
// 뷰가 그린다(`ai-block-view.ts`). toDOM 은 클립보드용 껍데기 — 종류만 싣는다(붙여넣기로 다시 읽으면 지시 · 해시는 없다).
nodes[AI_BLOCK_TYPE] = {
  group: 'blockContent',
  attrs: blockAttrSpec,
  atom: true,
  selectable: true,
  draggable: true,
  parseDOM: [
    {
      tag: `div[data-block-type="${AI_BLOCK_TYPE}"]`,
      getAttrs: (dom: HTMLElement) => ({ props: { kind: dom.getAttribute('data-ai-kind') ?? 'custom' }, format: {} }),
    },
  ],
  toDOM: (node) => [
    'div',
    { 'data-block-type': AI_BLOCK_TYPE, 'data-ai-kind': asString(attrRecord(node, 'props').kind, 'custom'), class: `blk blk-${AI_BLOCK_TYPE}` },
  ],
} as NodeSpec

// 동기화 블록(SB-1 · F-01-11 · 정본 [보강 SB-0]) — 글이 없는 머리(원자 — `원본` 표지 · 해제 단추)이고 원본의 내용은 컨테이너의 자식
// 그룹이다(보통의 블록 — 원본 페이지에서 그대로 고친다). 사본은 자식 없는 원자다(SB-2 가 그 자리에 원본을 그린다). 머리는 노드 뷰가
// 그린다(`synced-block-view.ts`). 끌 수 없다 — PM 의 노드 끌기는 머리만 떼어 자식과 갈라 놓는다(옮기기는 핸들이 컨테이너째).
// parseDOM 이 없다 — 붙여넣은 HTML 이 동기화 블록을 만들 수 없다(만드는 길은 바꾸기 · `/` 뿐이다).
nodes[SYNCED_BLOCK_TYPE] = {
  group: 'blockContent',
  attrs: blockAttrSpec,
  atom: true,
  selectable: true,
  draggable: false,
  toDOM: () => ['div', { 'data-block-type': SYNCED_BLOCK_TYPE, class: `blk blk-${SYNCED_BLOCK_TYPE}` }],
} as NodeSpec

// 자식 페이지 참조. 본문에 보이지만 내용은 그 페이지의 것이다.
//
// **제목을 싣지 않는다.** 제목은 그 페이지의 것이고 보려면 그 페이지를 볼 권한이 있어야 한다 — 부모를 볼 수 있다고 하위
// 페이지를 볼 수 있는 것이 아니다. 한때 `title` attr 이 있어 명령 · 본문 저장이 그것을 Y.Doc 에 써 넣었고, 부모를 볼 수 있는
// 사람(편집기 · 협업 참여자)에게 비공개 하위 페이지의 제목이 갔다(HANDOFF §3.2-22). 화면은 권한으로 거른 제목 맵을 따로 받는다
// (`loadPageBody` 의 `pageRefTitles` · `node-views.ts`). attr 자체를 없앴으므로 어느 경로도 제목을 쓸 수 없다 — 옛 Y.Doc 에 남은
// `title` attr 은 `NodeType.create` 가 무시하고, 다음 쓰기(`updateYFragment`)가 지운다.
nodes[PAGE_REF_NODE] = {
  group: 'blockContent',
  atom: true,
  selectable: true,
  attrs: { props: blockAttrSpec.props, format: blockAttrSpec.format },
  toDOM: () => ['div', { class: 'blk blk-page-ref' }, '하위 페이지'],
}

// 인라인 데이터베이스 참조(I-1 · 정본 §3.5 [보강 I-1]). 하위 페이지 참조와 같은 모양이다 — 본문에 보이지만 내용은 그 데이터베이스의
// 것이고, **이름을 싣지 않는다**(부모를 볼 수 있다고 그 데이터베이스를 볼 수 있는 것이 아니다 · 위와 같은 까닭). parseDOM 이 없다 —
// 붙여넣기로 만들 수 없다(만드는 길은 서버 명령뿐이다).
nodes[DATABASE_REF_NODE] = {
  group: 'blockContent',
  atom: true,
  selectable: true,
  attrs: { props: blockAttrSpec.props, format: blockAttrSpec.format },
  toDOM: () => ['div', { class: 'blk blk-database-ref' }, '데이터베이스'],
}

// 모르는 타입의 보존 노드. 렌더는 회색 박스(F-01-02).
nodes[UNSUPPORTED_TYPE] = {
  group: 'blockContent',
  atom: true,
  selectable: true,
  attrs: blockAttrSpec,
  toDOM: (node) => [
    'div',
    { class: 'blk blk-unsupported' },
    `지원하지 않는 블록: ${asString(attrRecord(node, 'props').original_type, '알 수 없음')}`,
  ],
}

// ── 마크 ──────────────────────────────────────────────────────────────
//
// F-01-03 의 annotation 5개 + 링크 + 색 + 제안 셋(SG-1 · 맨 아래).
//
// `color` 를 마크 **하나**로 둔 것이 계약이다. RichText 의 `annotations.color` 는
// 필드 하나이고 텍스트색·배경색을 동시에 가질 수 없다 — 두 마크로 쪼개면
// 표현할 수 없는 상태(둘 다 지정)가 만들어지고 노션 API 호환이 깨진다.

const BOOLEAN_MARKS = ['bold', 'italic', 'strikethrough', 'underline', 'code'] as const
export type BooleanMark = (typeof BOOLEAN_MARKS)[number]

const marks: Record<string, MarkSpec> = {
  link: {
    attrs: { href: {} },
    inclusive: false, // 링크 끝에서 타이핑하면 링크가 아니어야 한다
    // 누를 수 없는 주소(`javascript:` · `data:` …)에는 `href` 를 달지 않는다(`contracts/link-url.ts`). 저장 계약은 길이만 보고 협업
    // 참여자는 Y.Doc 에 무엇이든 쓸 수 있어, 그대로 그리면 읽기 전용 · 공유 화면에서 누른 사람의 세션으로 스크립트가 돈다(저장형 XSS).
    // 글자와 마크는 남긴다 — 주소를 고치면 다시 링크가 된다. 클립보드 HTML 도 이 `toDOM` 을 거친다.
    toDOM: (mark) => {
      const href: unknown = mark.attrs.href
      return typeof href === 'string' && isSafeLinkUrl(href)
        ? ['a', { href }, 0]
        : ['a', { 'data-unsafe-href': 'true', title: '열 수 없는 주소' }, 0]
    },
  },
  color: {
    attrs: { color: {} },
    toDOM: (mark) => ['span', { class: 'blk-color', 'data-color': attrString(mark, 'color') }, 0],
  },
}

const MARK_TAG: Readonly<Record<BooleanMark, string>> = {
  bold: 'strong',
  italic: 'em',
  strikethrough: 's',
  underline: 'u',
  code: 'code',
}

for (const name of BOOLEAN_MARKS) {
  marks[name] = {
    parseDOM: [{ tag: MARK_TAG[name] }],
    toDOM: () => [MARK_TAG[name], 0],
  }
}

// ── 제안 마크(판결 U-2 · 정본 [보강 SG-1]) ─────────────────────────────
//
// 제안의 진실은 본문 안의 이 마크다(서버 `suggestion` 표는 메타데이터 — SG-2). Y.XmlText 의 attr 키가 마크 이름이고 값이 attr 이다
// (`collab/ydoc.ts` 머리말) — **이름 · attr 이 저장 포맷이다.** 셋 다 자기만 배제한다(같은 글자에 insert 와 delete 가 함께 설 수 있다
// — 남이 넣자고 한 글을 지우자고 한다). `inclusive: false` — 끝에 붙여 친 글이 마크를 물려받지 않는다(모드가 꺼진 편집은 그냥 글).
// parseDOM 이 없다 — 붙여넣은 HTML 이 남의 이름으로 제안을 만들 수 없다(글자만 들어온다). 맨 뒤에 둔다 — 마크 순서(겹칠 때의 안팎)는
// 앞의 마크들 그대로다. 그리기는 `editor.css` 의 `.blk-suggest-*`. format 만 attr 이 둘 더 있다(SG-5a — 거절 · 원문이 되돌릴 서식).

export const SUGGESTION_INSERT_MARK = 'suggestion_insert'
export const SUGGESTION_DELETE_MARK = 'suggestion_delete'
/** 서식 제안(SG-5a) — `{sid, author_id, added, removed}`. added · removed 는 그 범위에 더한 · 뺀 서식(`FormatEntry` 의 배열). */
export const SUGGESTION_FORMAT_MARK = 'suggestion_format'

/** 서식 제안이 다루는 마크(SG-5a) — 글자 서식 다섯과 색(글자색 · 배경색). 링크는 v1 밖이다. */
export const FORMAT_SUGGESTION_MARKS: readonly string[] = [...BOOLEAN_MARKS, 'color']

/** 서식 제안의 added · removed 한 칸 — 마크 이름과 attr. */
export type FormatEntry = { readonly type: string; readonly attrs: Readonly<Record<string, unknown>> }

export function isFormatEntry(value: unknown): value is FormatEntry {
  if (typeof value !== 'object' || value === null) return false
  const { type, attrs } = value as { type?: unknown; attrs?: unknown }
  return typeof type === 'string' && FORMAT_SUGGESTION_MARKS.includes(type) && typeof attrs === 'object' && attrs !== null && !Array.isArray(attrs)
}

/** 협업 참여자가 쓴 값이다 — `FormatEntry` 의 배열이 아니면 JSON 읽기 · `Node.check` 가 거부한다. */
const formatList = {
  default: [] as FormatEntry[],
  validate: (value: unknown): void => {
    if (!Array.isArray(value) || !value.every(isFormatEntry)) throw new RangeError('서식 제안의 added · removed 는 {type, attrs} 의 배열이다')
  },
}

const SUGGESTION_KINDS = [
  [SUGGESTION_INSERT_MARK, 'insert'],
  [SUGGESTION_DELETE_MARK, 'delete'],
  [SUGGESTION_FORMAT_MARK, 'format'],
] as const

for (const [name, kind] of SUGGESTION_KINDS) {
  marks[name] = {
    // 협업 참여자는 Y.Doc 에 무엇이든 쓸 수 있다 — 문자열이 아니면 마크를 만들지 않는다(읽기는 서식만 뺀다 · `ydoc.ts`)
    attrs: {
      sid: { validate: 'string' },
      author_id: { validate: 'string' },
      ...(kind === 'format' ? { added: formatList, removed: formatList } : {}),
    },
    inclusive: false,
    toDOM: (mark) => [
      'span',
      {
        class: `blk-suggest blk-suggest-${kind}`,
        'data-suggestion': kind,
        'data-sid': attrString(mark, 'sid'),
        'data-author': attrString(mark, 'author_id'),
      },
      0,
    ],
  }
}

export const blockSchema = new Schema({ nodes, marks })

/** 평문 본문 노드인가(코드 블록) — 편집기의 컨텍스트 분기(메뉴 · 키 · 붙여넣기)가 묻는 한 곳. 레지스트리의 `plainText` 가 만든 칸이다. */
export function isPlainTextNode(node: { readonly type: { readonly spec: { readonly code?: boolean } } }): boolean {
  return node.type.spec.code === true
}

export const BOOLEAN_MARK_NAMES: readonly BooleanMark[] = BOOLEAN_MARKS

export type { BlockAttrs }
