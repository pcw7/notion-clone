/**
 * 슬래시(`/`) 커맨드 메뉴 — F-01-04
 *
 * 정본: 01-block-editor.md F-01-04
 *
 * ──────────────────────────────────────────────────────────────────────
 * 레지스트리에서 생성한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-01-04 데이터 모델 함의: *"커맨드 레지스트리는
 * `{id, label, aliases[], keywords[], category, group, handler}` 구조로,
 * **F-01-02 의 블록 타입 레지스트리에서 자동 생성**하는 것이 유지보수에 유리."*
 *
 * 라벨과 별칭은 레지스트리에 없으므로 여기 표가 필요하다. 다만 그 표를
 * `Record<BodyBlockType, …>` 로 선언해 **레지스트리에 타입을 추가하면 이 파일이
 * 컴파일되지 않게** 했다. 목록이 조용히 어긋나는 것을 타입 검사가 막는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 여기서 정한 것 (정본이 `[확인필요]` 로 남긴 항목)
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본 "미해결" 16번: *"슬래시 메뉴의 필터 방식(prefix vs fuzzy)과 `/` 트리거
 * 종료 조건"* — 앱 실측 대상이지만 구현하려면 지금 정해야 한다.
 *
 *   ① **필터는 prefix 다.** 라벨과 별칭 각각에 대해 앞부분 일치.
 *      fuzzy 는 `/h1` 을 쳤을 때 예상 밖 항목이 섞여 나오고, "왜 이게 나오지"를
 *      사용자가 예측할 수 없다. 항목이 10여 개인 MVP 에서는 prefix 로 충분하다.
 *   ② **종료 조건은 셋이다.** ⓐ 쿼리에 공백이 들어옴 ⓑ 매칭 0건 ⓒ 캐럿이
 *      트리거 지점 앞으로 가거나 다른 블록으로 이동. ⓐⓑ는 정본이 서술한
 *      동작("`/` 뒤에 공백이 오면 닫힘", "매칭 0건이면 닫히고 평문 유지")이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 트리거 조건
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본 엣지 케이스: *"문장 중간의 `https://` 안 슬래시 → 메뉴가 열리면 안 됨
 * → **트리거 조건: `/` 앞이 줄 시작 또는 공백일 때만**."* 그대로 구현한다.
 */

import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { blockIdOf } from './attr-read.ts'

import { AI_BLOCK_TYPE, type AiBlockKind } from '../block/ai-block.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { LINK_TO_PAGE_TYPE } from '../block/link-to-page-block.ts'
import { BODY_BLOCK_TYPES, HEADING_TYPES, specOf, type BodyBlockType, type HeadingType } from '../block/types.ts'
import { resolveTurnInto, TOGGLE_HEADING_TARGETS, toggleHeadingTarget, type ToggleHeadingTarget } from './toggle-heading.ts'
import { excludedAt } from './synced-block.ts'
import { applyTurnInto, expandNoted, insertParagraphAfter, type CommandDeps } from './commands.ts'
import { containerAt, findContainerById, isBlankLeaf } from './pm-blocks.ts'
import { newBlockId } from './pm-adapter.ts'
import { COLORS, type Color } from '../contracts/rich-text.ts'
import { colorAliases, colorLabel } from './color-names.ts'
import { blockSchema, isPlainTextNode, TABLE_CELL_NODE } from './schema.ts'

type SlashCommandBase = {
  readonly label: string
  /** 검색 대상. 한글·영문을 함께 둔다. */
  readonly aliases: readonly string[]
  readonly group: '기본 블록' | '페이지' | '미디어' | '고급 블록' | '색' | 'AI' | '동작'
}

/** 블록 타입 변환. 트랜잭션 하나로 끝난다. */
export type BlockSlashCommand = SlashCommandBase & {
  readonly kind: 'block'
  readonly id: BodyBlockType
}

/**
 * 토글 제목(TH-1 · F-01-13) — 새 블록 타입이 아니라 제목 1~3 에 `is_toggleable` 을 켠 것이라 블록 타입 목록 밖에 따로 둔다(`/토글` 을 치면
 * 토글 목록 바로 뒤에 선다). 바꾸기와 같은 길(`applyTurnInto` 의 표적 `toggle_heading_N`)이다 — 빈 줄에서 만들면 뒤 형제를 담지 않는다.
 */
export type ToggleHeadingSlashCommand = SlashCommandBase & {
  readonly kind: 'toggle_heading'
  readonly id: ToggleHeadingTarget
}

/**
 * 하위 페이지 만들기 (F-02-13).
 *
 * 다른 커맨드와 달리 **서버 왕복이 필요하다** — 진짜 `block` 행을 만들어야
 * 그 id 로 참조 노드를 넣을 수 있다. 그래서 `runSlashCommand` 가 처리하지 않고
 * 호출자가 비동기로 다룬다(타입이 그걸 강제한다).
 */
export type PageSlashCommand = SlashCommandBase & {
  readonly kind: 'page'
  readonly id: 'page'
}

/**
 * 인라인 데이터베이스 만들기(26번 트랙 I-2 · F-04-14) — 하위 페이지와 같이 **서버 왕복이 필요하다**: 데이터베이스 블록 · 소스 · 기본 뷰를 만들고
 * 참조 노드를 서버가 넣는다(`createInlineDatabase`). 호출자가 비동기로 다룬다.
 */
export type DatabaseSlashCommand = SlashCommandBase & {
  readonly kind: 'database'
  readonly id: 'database'
}

/**
 * 전체 페이지 데이터베이스 만들기(TI-1 · F-04-14) — 본문에는 이름 줄만 서고(링크 한 줄) 누르면 데이터베이스 화면이 열린다. `/데이터베이스`(펼친 표)와 같은 길(`createInlineDatabase`)에
 * `inline: false` 를 얹는다 — 서버 왕복이 필요하다. 만들면 하위 페이지를 만들 때처럼 그 화면으로 간다. 호출자가 비동기로 다룬다.
 */
export type DatabasePageSlashCommand = SlashCommandBase & {
  readonly kind: 'database_page'
  readonly id: 'database_page'
}

/**
 * 본문 안의 연결된 데이터베이스(27번 트랙 L-2 · F-04-13 — 노션의 `/linked`) — 원본을 고른 뒤 서버가 붙인 소스만 가진 그릇을 만들고 참조를 넣는다
 * (`createInlineDatabase` 의 `linkedDataSourceId`). 호출자가 고르개를 열고 비동기로 다룬다.
 */
export type LinkedDatabaseSlashCommand = SlashCommandBase & {
  readonly kind: 'linked_database'
  readonly id: 'linked_database'
}

/** 위키 템플릿(VF-5) — `/데이터베이스` 와 같은 길(`createInlineDatabase`)에 위키의 모양을 입힌다. 호출자가 비동기로 다룬다. */
export type WikiSlashCommand = SlashCommandBase & {
  readonly kind: 'wiki'
  readonly id: 'wiki'
}

/**
 * 컬럼 만들기(Phase 2 1c · F-01-12) — 블록 타입이 아니다. 컬럼의 틀은 `/` 로 하나씩 만들지 않고 N열째로 만든다(`columns.ts`).
 */
export type ColumnsSlashCommand = SlashCommandBase & {
  readonly kind: 'columns'
  readonly id: 'columns_2' | 'columns_3'
  readonly count: 2 | 3
}

/** 심플 테이블(Phase 2 1d · F-01-18) — 블록 타입 목록 밖이다. 표째로 만든다(`table.ts`). */
export type TableSlashCommand = SlashCommandBase & { readonly kind: 'table'; readonly id: 'table' }

/**
 * 블록 색(Phase 2 1e-1 · F-01-21 시나리오 2 — 노션의 `/red` · `/blue background`) — 그 블록 전체의 색. 블록 타입이 아니다
 * (`block-color.ts`). `default` 는 색을 지운다.
 */
export type ColorSlashCommand = SlashCommandBase & { readonly kind: 'color'; readonly id: `color:${Color}`; readonly color: Color }

/**
 * AI 에게 묻기(AI-2 · F-10-01 — 노션의 `/ai`) — 블록 타입이 아니다. `/쿼리` 를 지우고 그 줄에 입력창을 연다(호출자). AI 가 꺼졌거나 쓸 수
 * 없어도 늘 목록에 있다 — 열면 까닭을 말한다.
 */
export type AiSlashCommand = SlashCommandBase & { readonly kind: 'ai'; readonly id: 'ai' }

/**
 * AI 로 이어 쓰기(KW-1 · F-10-02 — 노션의 Continue writing) — 블록 타입이 아니다. `/쿼리` 를 지우고 캐럿 앞의 글에 이어 쓰는 창을 연다.
 * AI 를 쓸 수 없으면 목록에 서지 않는다(호출자가 `unavailable` 로 뺀다).
 */
export type AiContinueSlashCommand = SlashCommandBase & { readonly kind: 'ai_continue'; readonly id: 'ai_continue' }

/**
 * AI 블록(AI-5 · F-10-04 — 노션의 Summary · Action items · Custom AI block) — 빈 AI 블록을 지시째로 넣는다(`runAiBlockSlashCommand`). 만드는
 * 것은 늘 사람이 블록의 "생성" 을 누를 때다(자동으로 만들지 않는다). 직접 지시는 넣은 뒤 지시 입력칸이 열린다.
 */
export type AiBlockSlashCommand = SlashCommandBase & { readonly kind: 'ai_block'; readonly id: `ai_block:${AiBlockKind}`; readonly aiKind: AiBlockKind }

/**
 * 동기화 블록(SB-1 · F-01-11 — 노션의 `/synced`) — 빈 원본을 넣는다(`runSyncedBlockSlashCommand`). 동기화 블록 안에서는 목록에 서지 않는다
 * (SY5 · `filterSlashCommands` 의 맥락).
 */
export type SyncedBlockSlashCommand = SlashCommandBase & { readonly kind: 'synced_block'; readonly id: 'synced_block' }

/**
 * 블록의 동작(SA-1 — 노션의 Actions) — 블록을 만드는 것이 아니라 캐럿이 든 블록에 한다. 복제 · 삭제 · 옮기기 · 링크 · 코멘트는 블록 메뉴의
 * 동작 그대로이고 날짜 · 리마인더는 `@` 메뉴의 칩이다(`slash-actions.ts` — 할 수 없는 것은 목록에 서지 않는다).
 */
export type SlashActionKind = 'duplicate' | 'delete' | 'move_to_page' | 'copy_link' | 'comment' | 'date' | 'remind'

export type ActionSlashCommand = SlashCommandBase & { readonly kind: 'action'; readonly id: `action:${SlashActionKind}`; readonly action: SlashActionKind }

export type SlashCommand =
  | ActionSlashCommand
  | BlockSlashCommand
  | ToggleHeadingSlashCommand
  | SyncedBlockSlashCommand
  | PageSlashCommand
  | DatabaseSlashCommand
  | DatabasePageSlashCommand
  | LinkedDatabaseSlashCommand
  | WikiSlashCommand
  | ColumnsSlashCommand
  | TableSlashCommand
  | ColorSlashCommand
  | AiSlashCommand
  | AiContinueSlashCommand
  | AiBlockSlashCommand

/**
 * 타입별 라벨·별칭.
 *
 * `Record<BodyBlockType, …>` 이므로 레지스트리에 타입을 추가하면 **여기가
 * 컴파일 에러**가 된다. "슬래시 메뉴에만 없는 타입"이 생기지 않는다.
 */
const CATALOG: Readonly<Record<BodyBlockType, SlashCommandBase>> = {
  paragraph: { label: '텍스트', aliases: ['텍스트', 'text', 'p', '문단'], group: '기본 블록' },
  heading_1: { label: '제목 1', aliases: ['제목1', 'h1', 'heading1', '헤딩1'], group: '기본 블록' },
  heading_2: { label: '제목 2', aliases: ['제목2', 'h2', 'heading2', '헤딩2'], group: '기본 블록' },
  heading_3: { label: '제목 3', aliases: ['제목3', 'h3', 'heading3', '헤딩3'], group: '기본 블록' },
  bulleted_list_item: {
    label: '글머리 기호 목록',
    aliases: ['글머리', '목록', 'bullet', 'ul', 'list'],
    group: '기본 블록',
  },
  numbered_list_item: {
    label: '번호 매기기 목록',
    aliases: ['번호', 'number', 'ol', 'numbered'],
    group: '기본 블록',
  },
  to_do: { label: '할 일 목록', aliases: ['할일', 'todo', 'checkbox', '체크'], group: '기본 블록' },
  toggle: { label: '토글 목록', aliases: ['토글', 'toggle'], group: '기본 블록' },
  quote: { label: '인용', aliases: ['인용', 'quote'], group: '기본 블록' },
  callout: { label: '콜아웃', aliases: ['콜아웃', 'callout'], group: '기본 블록' },
  divider: { label: '구분선', aliases: ['구분선', 'divider', 'div', 'hr'], group: '기본 블록' },
  image: { label: '이미지', aliases: ['이미지', 'image', 'img', '사진'], group: '미디어' },
  file: { label: '파일', aliases: ['파일', 'file', '첨부', 'attachment'], group: '미디어' },
  video: { label: '비디오', aliases: ['비디오', 'video', '동영상', '영상'], group: '미디어' },
  audio: { label: '오디오', aliases: ['오디오', 'audio', '음악', '소리'], group: '미디어' },
  pdf: { label: 'PDF', aliases: ['PDF', 'pdf', '피디에프', '문서'], group: '미디어' },
  bookmark: { label: '웹 북마크', aliases: ['북마크', 'bookmark', '웹', 'web', '링크 카드'], group: '미디어' },
  // 임베드(EM-1) — 서비스 이름은 별칭일 뿐 모두 같은 블록이다
  embed: { label: '임베드', aliases: ['임베드', 'embed', '유튜브', 'youtube', '지도', 'maps', 'figma'], group: '미디어' },
  code: { label: '코드', aliases: ['코드', 'code', 'codeblock', '```'], group: '기본 블록' },
  // 목차(8b-1) — 노션의 'Advanced blocks' 자리.
  table_of_contents: { label: '목차', aliases: ['목차', '차례', 'toc', 'table of contents', 'contents'], group: '고급 블록' },
  breadcrumb: { label: '이동 경로', aliases: ['이동 경로', '경로', '이동경로', 'breadcrumb', 'bread'], group: '고급 블록' },
  // 블록 수식(Phase 2 1a · F-01-20 — 노션의 `/math` · `/latex`).
  equation: { label: '블록 수식', aliases: ['수식', '블록 수식', '방정식', 'math', 'latex', 'tex', 'equation', 'katex'], group: '고급 블록' },
  // 버튼 블록(자동화 5e-1 · F-08-06 — 노션의 `/button`). 구 `/template` 도 받는다(08 *"구 template button 의 후신"*).
  button: { label: '버튼', aliases: ['버튼', 'button', 'template', '템플릿 버튼'], group: '고급 블록' },
  // 페이지 링크(LB-1 · F-02-13 — 노션의 "Link to page"). 고르면 블록을 곧바로 만들지 않고 페이지를 고르는 창을 연다(편집기).
  // 메뉴는 공백에서 닫힌다 — `/페이지링크`(라벨의 공백을 뺀 꼴) · `/linktopage` 로 찾는다.
  link_to_page: { label: '페이지 링크', aliases: ['페이지', 'link', '링크', 'linktopage'], group: '페이지' },
}

/**
 * 블록 타입의 화면 이름. 블록 메뉴의 "변환" 목록(`block-menu.ts`)이 같은 이름을
 * 쓴다 — 두 벌로 두면 슬래시 메뉴에서는 "할 일 목록"인데 핸들 메뉴에서는
 * "체크리스트"가 되는 식으로 어긋난다.
 */
export function blockTypeLabel(type: BodyBlockType): string {
  return CATALOG[type].label
}

/** 하위 페이지. 레지스트리의 블록 타입이 아니므로 여기 따로 둔다. */
const PAGE_COMMAND: PageSlashCommand = {
  kind: 'page',
  id: 'page',
  label: '페이지',
  aliases: ['페이지', 'page', '하위페이지', 'subpage'],
  group: '페이지',
}

/** 인라인 데이터베이스(I-2) — 본문 안의 표. `/표` 는 심플 테이블이 먼저 쓴다 — "데이터베이스" · "db" 로 찾는다. */
const DATABASE_COMMAND: DatabaseSlashCommand = {
  kind: 'database',
  id: 'database',
  label: '데이터베이스',
  aliases: ['데이터베이스', 'database', 'db', '인라인 데이터베이스', 'inline database'],
  group: '페이지',
}

/**
 * 전체 페이지 데이터베이스(TI-1) — 펼친 표 옆에 선다. 메뉴는 공백에서 닫히므로 `/전체페이지` · `/데이터베이스페이지` · `/dbpage` 처럼 붙여 찾는다
 * (라벨의 공백을 뺀 꼴도 본다). `/페이지` 는 하위 페이지만 찾는다 — 그 앞부분으로 시작하는 별칭을 두지 않는다.
 */
const DATABASE_PAGE_COMMAND: DatabasePageSlashCommand = {
  kind: 'database_page',
  id: 'database_page',
  label: '데이터베이스 — 전체 페이지',
  aliases: ['데이터베이스전체페이지', '데이터베이스페이지', '전체페이지', 'database page', 'databasepage', 'dbpage', 'full page database', 'fullpage', 'fullpagedatabase'],
  group: '페이지',
}

/** 연결된 데이터베이스(L-2) — 다른 데이터베이스를 본문에서 본다. "연결" · "linked" 로 찾는다. */
const LINKED_DATABASE_COMMAND: LinkedDatabaseSlashCommand = {
  kind: 'linked_database',
  id: 'linked_database',
  label: '연결된 데이터베이스',
  aliases: ['연결된 데이터베이스', '연결된 뷰', '연결', 'linked', 'linked database', 'linked view'],
  group: '페이지',
}

/** 위키(VF-5) — 소유자 · 태그 · 검증 속성과 뷰 셋을 갖춘 인라인 데이터베이스. */
const WIKI_COMMAND: WikiSlashCommand = {
  kind: 'wiki',
  id: 'wiki',
  label: '위키',
  aliases: ['위키', 'wiki'],
  group: '페이지',
}

/** 동기화 블록(SB-1) — 고급 블록 끝(표 · 컬럼 앞). 공백은 메뉴를 닫으므로 `/동기화블록` · `/동기화` · `/synced` 로 찾는다. */
const SYNCED_BLOCK_COMMAND: SyncedBlockSlashCommand = {
  kind: 'synced_block', id: 'synced_block', label: '동기화 블록', aliases: ['동기화', '싱크', 'synced', 'synced block', 'sync'], group: '고급 블록',
}

/** 컬럼(Phase 2 1c) — 노션의 Layout 자리. "열" · "컬럼"으로 둘 다 찾는다. */
const COLUMN_COMMANDS: readonly ColumnsSlashCommand[] = [
  { kind: 'columns', id: 'columns_2', count: 2, label: '2열', aliases: ['2열', '2단', '2 columns', '2columns', '컬럼', 'columns', '열'], group: '고급 블록' },
  { kind: 'columns', id: 'columns_3', count: 3, label: '3열', aliases: ['3열', '3단', '3 columns', '3columns', '컬럼', 'columns', '열'], group: '고급 블록' },
]

/** 심플 테이블(Phase 2 1d) — 노션의 `/table` 첫 항목. "표" · "테이블"로 찾는다. */
const TABLE_COMMAND: TableSlashCommand = {
  kind: 'table', id: 'table', label: '표', aliases: ['표', '테이블', 'table', '심플 테이블', 'simple table'], group: '고급 블록',
}

/** 색(1e-1) — 기본 · 글자색 9 · 배경색 9. 메뉴의 맨 끝(노션과 같다). "색" · "color" 로 모두 찾는다. */
const COLOR_COMMANDS: readonly ColorSlashCommand[] = COLORS.map((color) => ({
  kind: 'color', id: `color:${color}`, color, label: colorLabel(color), aliases: colorAliases(color), group: '색',
}))

/** AI 에게 묻기(AI-2) — 고급 블록 뒤 · 색 앞(첫 항목 · Enter 의 기본값을 바꾸지 않고 색은 맨 끝 그대로). "ai" · "ask" · "묻기" 로 찾는다. */
const AI_COMMAND: AiSlashCommand = {
  kind: 'ai', id: 'ai', label: 'AI 에게 묻기', aliases: ['ai', 'ask', 'ask ai', '묻기', '에이아이', '인공지능'], group: 'AI',
}

/** AI 로 이어 쓰기(KW-1) — 묻기 바로 뒤. "이어쓰기" · "continue" 로 찾는다. */
const AI_CONTINUE_COMMAND: AiContinueSlashCommand = {
  kind: 'ai_continue', id: 'ai_continue', label: '이어 쓰기', aliases: ['이어쓰기', 'continue', 'continue writing', 'ai continue', 'ai 이어 쓰기'], group: 'AI',
}

/** AI 블록(AI-5) — 묻기 뒤. 공백은 메뉴를 닫으므로 `/AI요약` · `/요약` · `/ai할일` 처럼 붙여 찾는다(라벨의 공백을 뺀 꼴도 본다). */
const AI_BLOCK_COMMANDS: readonly AiBlockSlashCommand[] = [
  { kind: 'ai_block', id: 'ai_block:summary', aiKind: 'summary', label: 'AI 요약', aliases: ['요약', 'summary', 'ai summary'], group: 'AI' },
  {
    kind: 'ai_block', id: 'ai_block:action_items', aiKind: 'action_items', label: 'AI 할 일',
    // `/할일` 은 할 일 목록만 찾는다(그 앞부분으로 시작하는 별칭을 두지 않는다)
    aliases: ['액션아이템', 'action items', 'actionitems'], group: 'AI',
  },
  { kind: 'ai_block', id: 'ai_block:custom', aiKind: 'custom', label: 'AI 블록', aliases: ['직접지시', 'ai block', 'aiblock', 'custom ai'], group: 'AI' },
]

const BLOCK_COMMANDS: readonly BlockSlashCommand[] = BODY_BLOCK_TYPES.map((id) => ({
  kind: 'block',
  id,
  ...CATALOG[id],
}))

/**
 * 토글 제목 셋(TH-1) — 메뉴는 공백에서 닫히므로 `/토글제목1` · `/togglehead` 처럼 붙여 찾는다(라벨의 공백을 뺀 꼴도 본다). `/제목1` · `/h1` 은
 * 보통 제목만 찾는다(그 앞부분으로 시작하는 별칭을 두지 않는다).
 */
const TOGGLE_HEADING_COMMANDS: readonly ToggleHeadingSlashCommand[] = HEADING_TYPES.map((type, i) => ({
  kind: 'toggle_heading',
  id: toggleHeadingTarget(type),
  label: toggleHeadingLabel(type),
  // 공백이 든 별칭은 칠 수 없다(공백이 메뉴를 닫는다) — 붙인 꼴만 둔다
  aliases: [`토글제목${i + 1}`, `토글헤딩${i + 1}`, `toggleh${i + 1}`, `toggleheading${i + 1}`],
  group: '기본 블록',
}))

/** 토글 제목의 화면 이름 — 바꾸기 목록(`block-menu.ts`)이 같은 이름을 쓴다. */
export function toggleHeadingLabel(type: HeadingType): string {
  return `토글 ${CATALOG[type].label}`
}

/** 기본 블록 — 레지스트리 차례에 토글 제목 셋을 토글 목록 바로 뒤에 끼운다. */
const BASIC_COMMANDS: readonly (BlockSlashCommand | ToggleHeadingSlashCommand)[] = BLOCK_COMMANDS.filter((c) => c.group === '기본 블록').flatMap(
  (c): (BlockSlashCommand | ToggleHeadingSlashCommand)[] => (c.id === 'toggle' ? [c, ...TOGGLE_HEADING_COMMANDS] : [c]),
)

/**
 * 동작(SA-1) — 메뉴의 맨 끝(있던 명령의 차례 · 첫 후보를 바꾸지 않는다). `/copy` 는 복제에 두지 않는다 — 링크 복사와 헷갈린다.
 */
const ACTION_COMMANDS: readonly ActionSlashCommand[] = (
  [
    ['duplicate', '복제', ['복제', 'duplicate']],
    ['delete', '삭제', ['삭제', '지우기', 'delete']],
    ['move_to_page', '다른 페이지로 옮기기', ['이동', '옮기기', 'move', 'moveto']],
    ['copy_link', '블록 링크 복사', ['링크', '링크복사', 'link', 'copylink']],
    ['comment', '코멘트', ['코멘트', '댓글', 'comment']],
    ['date', '날짜', ['날짜', '오늘', 'date', 'today']],
    ['remind', '리마인더', ['리마인더', '알림', 'remind', 'reminder']],
  ] as const
).map(([action, label, aliases]) => ({ kind: 'action', id: `action:${action}`, action, label, aliases, group: '동작' }))

/**
 * 바꾸기로 갈 수 있는 타입 — 블록 메뉴의 "변환" 목록이자 `/turn…` 이 거르는 것이다(SA-1). 텍스트를 담는 타입만이다 — 노션의 Turn into 도
 * 구분선·이미지를 두지 않는다. 텍스트가 있는 블록을 구분선으로 바꾸면 텍스트가 사라지고, `applyTurnInto` 는 그것을 거부한다(빈 블록만 허용).
 */
export const TURN_INTO_TYPES: readonly (BodyBlockType | ToggleHeadingTarget)[] = [
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'bulleted_list_item',
  'numbered_list_item',
  'to_do',
  'toggle',
  // 토글 제목(TH-1) — 토글 바로 뒤(`/` 메뉴와 같은 차례). 타입이 아니라 제목 + `is_toggleable` 이다(`toggle-heading.ts`).
  ...TOGGLE_HEADING_TARGETS,
  'quote',
  'callout',
  'code',
]

/** 이 뒤에 이어 친 글자로 바꾸기 명령만 거른다(SA-1 — `/turnh1` · `/바꾸기할일`). */
const TURN_WORDS = ['turn', '바꾸기'] as const

/**
 * 메뉴에 나오는 커맨드 전부. 순서가 곧 노출 순서다.
 *
 * 기본 블록 → 페이지 → 미디어 → 고급 블록. 그룹으로 갈라 조립하므로 레지스트리에 타입이
 * 늘어나도 자기 그룹 안에 알아서 들어간다.
 */
export const SLASH_COMMANDS: readonly SlashCommand[] = [
  ...BASIC_COMMANDS,
  PAGE_COMMAND,
  // 페이지 링크(LB-1) — "페이지" 바로 뒤
  ...BLOCK_COMMANDS.filter((c) => c.group === '페이지'),
  DATABASE_COMMAND,
  DATABASE_PAGE_COMMAND,
  LINKED_DATABASE_COMMAND,
  WIKI_COMMAND,
  ...BLOCK_COMMANDS.filter((c) => c.group === '미디어'),
  ...BLOCK_COMMANDS.filter((c) => c.group === '고급 블록'),
  SYNCED_BLOCK_COMMAND,
  TABLE_COMMAND,
  ...COLUMN_COMMANDS,
  AI_COMMAND,
  AI_CONTINUE_COMMAND,
  ...AI_BLOCK_COMMANDS,
  ...COLOR_COMMANDS,
  ...ACTION_COMMANDS,
]

/** 바꾸기 명령 — `/` 목록의 그 명령 그대로다(고르면 같은 길로 바꾼다). */
const TURN_COMMANDS: readonly SlashCommand[] = SLASH_COMMANDS.filter(
  (c) => (c.kind === 'block' || c.kind === 'toggle_heading') && TURN_INTO_TYPES.includes(c.id),
)

/**
 * prefix 필터.
 *
 * 라벨과 별칭 **각각**에 대해 앞부분 일치를 본다. 라벨의 공백을 지운 형태도
 * 함께 본다 — "제목 1"을 찾으려고 `/제목1` 을 치는 것이 자연스럽다.
 * `unavailable` 은 지금 할 수 없는 명령의 id(SA-1 의 동작 — `slash-actions.ts`)다.
 */
export function filterSlashCommands(
  query: string,
  excluded: ReadonlySet<string> = NOTHING_EXCLUDED,
  unavailable: ReadonlySet<string> = NOTHING_EXCLUDED,
): SlashCommand[] {
  const q = query.trim().toLowerCase()
  // `/turn…` · `/바꾸기…` — 뒤의 글자로 바꾸기 명령만
  const turn = TURN_WORDS.find((word) => q.startsWith(word))
  if (turn !== undefined) return matching(TURN_COMMANDS, q.slice(turn.length))
  // 그 자리에 둘 수 없는 블록을 만드는 명령은 서지 않는다(SB-1 · 동기화 블록 안의 동기화 블록 · 하위 페이지 · 데이터베이스 — `excludedAt`)
  const allowed = SLASH_COMMANDS.filter((command) => !excluded.has(createdTypeOf(command) ?? '') && !unavailable.has(command.id))
  const found = linkSecond(matching(allowed, q), q)
  // `/tu` · `/바` 처럼 맞는 것이 없어도 바꾸기 낱말을 치는 중이면 메뉴를 닫지 않는다
  if (found.length === 0 && TURN_WORDS.some((word) => word.startsWith(q))) return [...TURN_COMMANDS]
  return found
}

/**
 * `/link` · `/링크` 의 첫 후보는 전부터 있던 것(연결된 데이터베이스 · 웹 북마크)이다 — 페이지 링크(LB-1)는 그 바로 뒤에 선다(있던 첫 결과를
 * 바꾸지 않는다). 다른 글자(`/페이지링크` · `/linktopage`)에서는 차례 그대로다.
 */
function linkSecond(found: SlashCommand[], q: string): SlashCommand[] {
  if (q === '' || !(('link'.startsWith(q) || '링크'.startsWith(q)) && found.length > 1 && found[0]!.id === LINK_TO_PAGE_TYPE)) return found
  const [link, first, ...rest] = found
  return [first!, link!, ...rest]
}

function matching(commands: readonly SlashCommand[], q: string): SlashCommand[] {
  if (q === '') return [...commands]
  return commands.filter((command) => {
    const targets = [command.label, command.label.replace(/\s+/g, ''), ...command.aliases]
    return targets.some((t) => t.toLowerCase().startsWith(q))
  })
}

const NOTHING_EXCLUDED: ReadonlySet<string> = new Set()

/**
 * 명령이 만드는 블록 중 배제 규칙(레지스트리 `excludedDescendantTypes`)이 보는 타입 — 하위 페이지는 `page`, 인라인 · 연결된 데이터베이스 ·
 * 위키는 `database`, 동기화 블록은 `synced_block`. 그 밖은 null(보통의 블록 — 본문 타입의 변환은 그 자리의 블록을 바꿀 뿐이다).
 */
export function createdTypeOf(command: SlashCommand): string | null {
  switch (command.kind) {
    case 'page':
      return 'page'
    case 'database':
    case 'database_page':
    case 'linked_database':
    case 'wiki':
      return 'database'
    case 'synced_block':
      return 'synced_block'
    default:
      return null
  }
}

// ── 플러그인 상태 ─────────────────────────────────────────────────────

export type SlashMenuState = {
  readonly active: boolean
  /** `/` 문자의 위치. 실행 시 여기부터 캐럿까지를 지운다. */
  readonly from: number
  /** `/` 뒤에 입력된 문자열. */
  readonly query: string
}

const INACTIVE: SlashMenuState = { active: false, from: -1, query: '' }

export const slashMenuKey = new PluginKey<SlashMenuState>('slashMenu')

/** 명시적으로 닫는다(Esc, 실행 후). */
export function closeSlashMenu(tr: Transaction): Transaction {
  return tr.setMeta(slashMenuKey, { close: true })
}

/**
 * `/` 앞이 줄 시작 또는 공백인가.
 *
 * 이 한 줄이 `https://` 문제를 막는다(정본 엣지 케이스).
 */
function isTriggerPosition(state: EditorState, slashPos: number): boolean {
  const $slash = state.doc.resolve(slashPos)
  // 텍스트블록 안이 아니면 트리거하지 않는다. 코드 블록(평문 본문) 안의 `/` 는 글자다(F-01-14 · F-01-04). 표의 셀 안도 글자다
  // (Phase 2 1d — 셀은 블록을 담지 않는다 · 블록 명령이 표를 통째로 바꾼다).
  if (!$slash.parent.isTextblock || isPlainTextNode($slash.parent) || $slash.parent.type.name === TABLE_CELL_NODE) return false
  if ($slash.parentOffset === 0) return true
  const before = $slash.parent.textBetween($slash.parentOffset - 1, $slash.parentOffset)
  return /\s/.test(before)
}

function computeState(prev: SlashMenuState, tr: Transaction, next: EditorState): SlashMenuState {
  const meta = tr.getMeta(slashMenuKey) as { close?: boolean } | undefined
  if (meta?.close) return INACTIVE

  const { $from, empty } = next.selection
  if (!empty || !$from.parent.isTextblock || isPlainTextNode($from.parent)) return INACTIVE

  if (prev.active) {
    const from = tr.mapping.map(prev.from)
    const head = next.selection.head

    // 캐럿이 트리거 앞으로 갔거나 다른 블록으로 넘어갔다.
    if (head <= from) return INACTIVE
    const $slash = next.doc.resolve(from)
    if ($slash.parent !== $from.parent) return INACTIVE
    // `/` 가 지워졌다.
    if (next.doc.textBetween(from, from + 1) !== '/') return INACTIVE

    const query = next.doc.textBetween(from + 1, head)
    // 종료 조건 ⓐ 공백 ⓑ 매칭 0건(그 자리에 설 수 있는 명령 중 — 화면의 목록과 같은 맥락)
    if (/\s/.test(query)) return INACTIVE
    if (filterSlashCommands(query, excludedAt($from)).length === 0) return INACTIVE

    return { active: true, from, query }
  }

  // 새로 열리는가 — 방금 입력된 글자가 `/` 인가.
  if (!tr.docChanged) return INACTIVE
  const head = next.selection.head
  if (head < 1) return INACTIVE
  if (next.doc.textBetween(head - 1, head) !== '/') return INACTIVE
  if (!isTriggerPosition(next, head - 1)) return INACTIVE

  return { active: true, from: head - 1, query: '' }
}

export function slashMenuPlugin(): Plugin<SlashMenuState> {
  return new Plugin<SlashMenuState>({
    key: slashMenuKey,
    state: {
      init: () => INACTIVE,
      apply: (tr, value, _old, next) => computeState(value, tr, next),
    },
  })
}

export function slashMenuState(state: EditorState): SlashMenuState {
  return slashMenuKey.getState(state) ?? INACTIVE
}

// ── 실행 ──────────────────────────────────────────────────────────────

/**
 * 커맨드 실행 — `/` 와 쿼리를 지우고 나서 타입을 바꾼다.
 *
 * 정본 시나리오 3: *"`/` 와 뒤에 입력한 쿼리 문자열은 **삭제되고** 블록이
 * 해당 타입으로 생성/변환됨."*
 *
 * 지우기와 변환이 **한 트랜잭션**이어야 한다. 두 개로 나누면 Cmd+Z 를 두 번
 * 눌러야 원상복구된다 — F-01-19 가 분할에 대해 요구한 것과 같은 이유다.
 * 그래서 `commands.ts` 가 변환을 커맨드가 아니라 **트랜잭션 변형**
 * (`applyTurnInto`)으로도 내보낸다.
 */
export function runSlashCommand(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  command: BlockSlashCommand | ToggleHeadingSlashCommand,
  deps: CommandDeps,
): boolean {
  const menu = slashMenuState(state)
  if (!menu.active) return false

  const info = containerAt(state.selection.$from)
  if (!info) return false

  // 텍스트를 담지 않는 타입(divider·image)으로 바꾸려는데 `/쿼리` 말고 다른
  // 텍스트가 남아 있으면 그 텍스트가 사라진다. 그 경우는 변환하지 않는다.
  const head = state.selection.head
  const typedLength = head - menu.from
  const { type } = resolveTurnInto(command.id)
  if (!specOf(type).hasRichText && info.contentNode.content.size > typedLength) {
    return false
  }

  if (!dispatch) return true

  const tr = state.tr.delete(menu.from, head)
  closeSlashMenu(tr)
  // 이미 그 타입이면 applyTurnInto 가 false 를 돌려준다 — 지우기만으로 충분하다. 토글 제목(TH-1)은 바꾸기와 같은 길이다 — 지운 뒤 글이
  // 남은 제목이면 뒤 형제를 담고(①), 빈 줄이면 담지 않는다(`applyTurnInto` 가 글을 본다).
  const turned = applyTurnInto(tr, info.id, command.id, deps, 0)
  // 텍스트를 담지 않는 타입(구분선 · 이미지 · 목차)으로 바꾸면 캐럿을 둘 자리가 없다 — 뒤에 빈 문단을 만들고 캐럿을 그리로(입력 규칙
  // `---` 와 같은 모양 · 8b-1). 전에는 그 블록이 노드 선택으로 남아 Enter 도 글자도 받지 않았다 — 페이지의 마지막 줄이면 이어 쓸 길이 없었다.
  if (turned && !specOf(type).hasRichText) insertParagraphAfter(tr, info.id, deps.newId?.())

  expandNoted(tr, deps)
  dispatch(tr.scrollIntoView())
  return true
}

/**
 * AI 블록 넣기(AI-5) — `/쿼리` 를 지우고, 그 줄이 빈 문단이면 그 자리를(같은 id), 아니면 그 뒤에 빈 AI 블록(`{ kind }`)을 넣고 뒤에 빈 문단 ·
 * 캐럿(텍스트를 담지 않는 블록과 같은 모양). 한 트랜잭션. 넣은 블록의 id — 메뉴가 닫혀 있거나 자리가 없으면 null.
 */
export function runAiBlockSlashCommand(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  kind: AiBlockKind,
  newId: () => string = newBlockId,
): string | null {
  const menu = slashMenuState(state)
  if (!menu.active) return null
  const info = containerAt(state.selection.$from)
  if (!info) return null
  const tr = state.tr.delete(menu.from, state.selection.head)
  closeSlashMenu(tr)
  const at = findContainerById(tr.doc, info.id)
  if (at === null) return null
  const blank = isBlankLeaf(at) && at.contentNode.type.name === 'paragraph'
  const id = blank ? info.id : newId()
  const container = blockSchema.nodes.blockContainer!.create({ blockId: id }, [blockSchema.nodes[AI_BLOCK_TYPE]!.create({ props: { kind }, format: {} })])
  if (blank) tr.replaceWith(at.pos, at.pos + at.node.nodeSize, container)
  else tr.insert(at.pos + at.node.nodeSize, container)
  insertParagraphAfter(tr, id, newId())
  dispatch?.(tr.scrollIntoView())
  return id
}

/**
 * 동기화 블록 넣기(SB-1 · 정본 ⑪ⓐ *"`/동기화 블록` 은 빈 원본이다"*) — `/쿼리` 를 지우고, 그 줄이 빈 문단이면 그 문단을 새 원본의 첫 자식으로
 * (id 그대로), 아니면 그 뒤에 빈 문단 하나를 든 새 원본을 넣고 캐럿을 그 문단에. 한 트랜잭션. 동기화 블록 안이면 하지 않는다(SY5).
 * 넣은 원본의 id — 메뉴가 닫혀 있거나 자리가 없으면 null.
 */
export function runSyncedBlockSlashCommand(
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  newId: () => string = newBlockId,
): string | null {
  const menu = slashMenuState(state)
  if (!menu.active) return null
  const info = containerAt(state.selection.$from)
  if (!info || excludedAt(state.selection.$from).has(SYNCED_BLOCK_TYPE)) return null
  const tr = state.tr.delete(menu.from, state.selection.head)
  closeSlashMenu(tr)
  const at = findContainerById(tr.doc, info.id)
  if (at === null) return null
  const { blockContainer: CONTAINER, blockGroup: GROUP, paragraph: PARAGRAPH } = blockSchema.nodes
  const blank = isBlankLeaf(at) && at.contentNode.type.name === 'paragraph'
  const id = newId()
  const child = blank ? at.node : CONTAINER!.create({ blockId: newId() }, [PARAGRAPH!.create({ props: {}, format: {} })])
  const synced = CONTAINER!.create({ blockId: id }, [blockSchema.nodes[SYNCED_BLOCK_TYPE]!.create({ props: {}, format: {} }), GROUP!.create(null, [child])])
  if (blank) tr.replaceWith(at.pos, at.pos + at.node.nodeSize, synced)
  else tr.insert(at.pos + at.node.nodeSize, synced)
  const inner = findContainerById(tr.doc, blockIdOf(child))
  if (inner !== null) tr.setSelection(TextSelection.create(tr.doc, inner.contentPos + 1))
  dispatch?.(tr.scrollIntoView())
  return id
}

// ── 하위 페이지 (F-02-13) ─────────────────────────────────────────────
//
// 참조 노드를 여기서 넣지 않는다. 서버(`block/page.ts` `createPage` 의 `at`)가 캐럿이 있던 블록 자리에 넣고, 참여자에게는
// 동기화로 온다 — 로컬에도 넣으면 같은 참조가 둘이 되어 문서 순서의 첫째만 남는다(HANDOFF §3.2-24 · 3.3-119).
