/**
 * 블록 메뉴 — F-01-08 (핸들 메뉴) · F-12-01 (`Mod+/`) · F-12-13 (메뉴 접근성)
 *
 * 정본: 01-block-editor.md F-01-08 시나리오 4 — *"`⋮⋮` 클릭 → 메뉴: Turn into,
 * Color, Copy link to block, Duplicate, Move to, Delete, Comment, Suggest edits,
 * Ask AI, Word and character count."* 12-platform-ux.md F-12-01 — *"우클릭 또는
 * `cmd/ctrl + /` 로 블록 컨텍스트 메뉴."*
 *
 * ──────────────────────────────────────────────────────────────────────
 * 무엇을 넣고 무엇을 뺐나
 * ──────────────────────────────────────────────────────────────────────
 *
 *   넣음: 변환 · 색 · 복제 · 블록 링크 복사 · 삭제
 *   뺌:   Move to(정본 P1) · Comment · Suggest edits(판결 U-2, 이후 단계) ·
 *         Ask AI(F-10, Phase 2 — 토큰 하드 캡 게이트와 동시에만 들어온다) ·
 *         Word count
 *
 * 넣은 항목의 **동작은 새로 만들지 않았다.** 변환·복제·삭제는 블록 선택(#27)의
 * 커맨드이고, 메뉴는 그것을 부를 뿐이다. 새로 생긴 동작은 둘이다 — 블록 색
 * (`setBlockColorCommand`)과 링크로 들어왔을 때 그 블록을 보여주기
 * (`revealBlockCommand`). 링크를 복사만 하고 받는 쪽이 없으면 반쪽이다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 메뉴 모델과 키보드 이동도 여기 있다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 화면(`block-menu.tsx`)은 그리기만 한다. 어떤 항목이 켜져 있는지(`blockMenuItems`),
 * 키 하나가 커서를 어디로 옮기는지(`navigateMenu`)는 순수 함수라 DOM 없이
 * 테스트된다. F-12-13 이 요구한 키보드 조작이 "화면에서 대충 됐다"가 아니라
 * 규칙으로 고정된다.
 */

import type { Command, EditorState } from '@tiptap/pm/state'
import { blockIdOf } from './attr-read.ts'

import { BOOKMARK_TYPE, readBookmarkUrl } from '../block/bookmark-block.ts'
import { CODE_TYPE, codeLanguageOf } from '../block/code.ts'
import type { ListFormat } from '../block/list-marker.ts'
import { EMBED_TYPE } from '../block/embed-block.ts'
import { FILE_TYPE, readFileSource } from '../block/file-block.ts'
import { PDF_TYPE } from '../block/pdf-block.ts'
import { LINK_TO_PAGE_TYPE } from '../block/link-to-page-block.ts'
import { COLUMN_HEADER_KEY, ROW_HEADER_KEY } from '../block/table.ts'
import { isHeadingType, isLargeQuote, MAX_TURN_INTO_PAGE_BLOCKS, normalizeFormat, QUOTE_SIZE_KEY, type BlockFormat, type BodyBlockType } from '../block/types.ts'
import { isToggleHeadingTarget, resolveTurnInto, turnIntoTargetOf, type ToggleHeadingTarget } from './toggle-heading.ts'
import { COLORS, type Color } from '../contracts/rich-text.ts'
import { isUuid } from '../ids.ts'
import { BlockSelection, isBlockSelection, selectionHasPageRef } from './block-selection.ts'
import { separateUndoStep } from './code-block.ts'
import { codeViewOf, CODE_VIEWS, type CodeView } from './mermaid-result.ts'
import { canEmbedProperties } from './file-block-commands.ts'
import { selectedDatabaseRefId } from './inline-database-enter.ts'
import { applyTurnInto, type CommandDeps } from './commands.ts'
import { blockTypeOf, containerAt, findContainerById } from './pm-blocks.ts'
import { colorable, setBlockColorAt } from './block-color.ts'
import { colorLabel } from './color-names.ts'
import { blockTypeLabel, toggleHeadingLabel, TURN_INTO_TYPES } from './slash-menu.ts'
import { canWrapInSyncedBlock } from './synced-block.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { tableShape, type AnyTableEdit } from './table.ts'
import { reducesMotion } from '../settings/device-preferences.ts'
import { shortcutDisplay } from '../shortcuts/registry.ts'

// ── 항목 ──────────────────────────────────────────────────────────────

/** 바꾸기 표적의 화면 이름 — 토글 제목은 `토글 제목 N`, 나머지는 `/` 메뉴와 같은 이름. */
function turnIntoLabel(target: BodyBlockType | ToggleHeadingTarget): string {
  if (!isToggleHeadingTarget(target)) return blockTypeLabel(target)
  const { type } = resolveTurnInto(target)
  return isHeadingType(type) ? toggleHeadingLabel(type) : blockTypeLabel(target as never)
}

/** 색의 화면 이름 — `color-names.ts` 에 산다(`/` 의 색 명령과 함께 쓴다 · Phase 2 1e-1). */
export { colorLabel }

export type BlockMenuAction =
  | { readonly kind: 'turn_into'; readonly type: BodyBlockType | ToggleHeadingTarget }
  | { readonly kind: 'color'; readonly color: Color }
  // 인용 크기(BQ-1) — 고른 블록이 모두 인용일 때만 있는 항목이다.
  | { readonly kind: 'quote_size'; readonly large: boolean }
  | { readonly kind: 'duplicate' }
  // 다른 페이지로 옮기기(MV-1 · F-01-08 "Move to") — 서버 명령이다. 부르는 쪽이 받을 페이지를 고르게 하고, 밀린 편집이 쌓인 뒤 요청한다.
  | { readonly kind: 'move_to_page'; readonly blockIds: readonly string[] }
  // 블록을 그 자리의 하위 페이지로(MV-2 · F-01-06 "Turn into Page") — 옮기기와 같이 서버 명령이다.
  | { readonly kind: 'turn_into_page'; readonly blockIds: readonly string[] }
  | { readonly kind: 'copy_link' }
  // 블록 통째에 코멘트(KM-1 · F-05-07) — 쓰는 창은 부르는 쪽이 연다.
  | { readonly kind: 'comment'; readonly blockId: string }
  | { readonly kind: 'delete' }
  // 번호 목록의 모양 · 시작 번호(LN-1 · `list-menu.ts`) — 목록의 머리에 적는다. 시작 번호는 메뉴가 입력을 받아 적는다(`value` 는 지금 값).
  | { readonly kind: 'list_format'; readonly headIds: readonly string[]; readonly format: ListFormat | null }
  | { readonly kind: 'list_start'; readonly headIds: readonly string[]; readonly value: number }
  // 코드 블록(8a-2 · F-01-14) — 크롬 버튼(편집기 안 · 탭 순서 밖)의 키보드 경로다.
  | { readonly kind: 'code_language' }
  | { readonly kind: 'code_wrap'; readonly wrap: boolean }
  | { readonly kind: 'code_view'; readonly view: CodeView }
  | { readonly kind: 'code_caption' }
  | { readonly kind: 'code_copy' }
  // 북마크 ↔ 임베드(EM-3) — 타입만 바뀐다.
  | { readonly kind: 'embed_swap'; readonly blockId: string }
  // 북마크의 미리보기 다시 가져오기(BK-1 · [보강 F-4] ⑥) — 문서는 바뀌지 않는다(서버의 전역 캐시와 화면의 기억만).
  | { readonly kind: 'bookmark_refresh'; readonly url: string }
  // 파일 ↔ PDF(PD-1) — 타입만 바뀐다. 파일 블록이 올린 PDF 를 가리킬 때 "PDF로 펼치기" · PDF 블록이면 "파일 카드로 바꾸기".
  | { readonly kind: 'pdf_swap'; readonly blockId: string }
  /** 페이지 링크 블록의 대상 바꾸기(LB-1). */
  | { readonly kind: 'link_swap'; readonly blockId: string }
  // 심플 테이블(Phase 2 1d-2 · F-01-18) — 머리 줄 · 머리 열 · 행 · 열. 블록 메뉴의 '표' 와 셀 위 손잡이 메뉴가 같은 동작이다.
  | { readonly kind: 'table_edit'; readonly blockId: string; readonly change: AnyTableEdit }
  // 표를 데이터베이스로(TD-1) — 서버 명령이다(편집기 안의 편집이 아니다 · 되돌리기로 돌아가지 않는다). 부르는 쪽이 서버에 쌓인 뒤 요청한다.
  | { readonly kind: 'table_to_database'; readonly blockId: string }
  /** 표를 본문 폭에 맞춘다(TB-1) — 폭은 화면이 잰다. */
  | { readonly kind: 'table_fit_width'; readonly blockId: string }
  // 동기화 블록(SB-1 · SB-4) — 고른 블록들을 새 원본으로 감싼다(변환 목록의 끝) · 동기화 해제(그 블록의 머리 단추가 한다 ⑫).
  | { readonly kind: 'synced_wrap' }
  | { readonly kind: 'synced_unsync'; readonly blockId: string }
  // 본문 안의 데이터베이스를 페이지 폭 전체로(FW-1 · F-04-14) — 서버 설정이다(편집기 안의 편집이 아니다 · 되돌리기로 돌아가지 않는다). `on` 은 바꾼 뒤의 값.
  | { readonly kind: 'database_full_width'; readonly blockId: string; readonly on: boolean }
  // 본문 안의 데이터베이스를 링크 한 줄(`inline: false` — "페이지로 바꾸기")로 · 펼친 표(`inline: true`)로(TI-1 · F-04-14) — 서버 설정이다(편집기 안의 편집이 아니다 · 되돌리기로 돌아가지 않는다).
  | { readonly kind: 'database_inline'; readonly blockId: string; readonly inline: boolean }

/** 블록 메뉴가 "전체 폭" 항목을 세울 때 받는 것 — 고른 블록이 본문 안의 데이터베이스이고 이 사람이 바꿀 수 있을 때만 있다(FW-1). */
export type DatabaseWideMenu = { readonly blockId: string; readonly on: boolean }

/**
 * 블록 메뉴가 "페이지로 바꾸기" · "펼친 표로 바꾸기" 항목을 세울 때 받는 것(TI-1) — 고른 블록이 본문 안의 데이터베이스이고 바꿀 수 있을 때만 있다.
 * `toInline` 은 누르면 되는 값(펼친 표면 false = "페이지로 바꾸기" · 링크 한 줄이면 true = "펼친 표로 바꾸기").
 */
export type DatabaseShapeMenu = { readonly blockId: string; readonly toInline: boolean }

/** 모양 항목을 세울지 묻는 곳(TI-1) — 편집기가 채운다(이름 맵 · 권한). */
export type DatabaseShapeSource = {
  /** 그 데이터베이스 참조의 모양 — true 펼친 표 · false 링크 한 줄 · undefined 모른다(이름 맵에 없다 — 항목이 서지 않는다). */
  readonly shapeOf: (databaseId: string) => boolean | undefined
  /**
   * 지금 모양(`current`)에서 바꿀 수 있는가. 펼친 표는 호스트가 권한 · 잠금 · 연결된 데이터베이스 · 제안 모드를 안다(`InlineWide.page`). 링크 한 줄은 호스트에 붙지 않아 그것들을 모른다 —
   * 본문을 고칠 수 있는가(편집 가능 · 제안 모드가 아님)만 보고, 누르면 서버가 거부하고 까닭을 말한다.
   */
  readonly canChange: (databaseId: string, current: boolean) => boolean
}

/** 고른 블록 하나가 데이터베이스 참조이고 바꿀 수 있으면 그 항목의 재료 — 아니면 null(항목이 서지 않는다). */
export function databaseShapeMenuOf(state: EditorState, source: DatabaseShapeSource | undefined): DatabaseShapeMenu | null {
  if (source === undefined) return null
  const blockId = selectedDatabaseRefId(state)
  if (blockId === null) return null
  const current = source.shapeOf(blockId)
  if (current === undefined || !source.canChange(blockId, current)) return null
  return { blockId, toInline: !current }
}

export type MenuItem = {
  readonly id: string
  readonly label: string
  readonly enabled: boolean
  /** 라디오 항목이면 현재 값인지. 아니면 없다. */
  readonly checked?: boolean
  /** 켜고 끄는 항목인가(`menuitemcheckbox`) — 없으면 고르는 항목(`menuitemradio`)이다. */
  readonly toggle?: boolean
  /** 화면에 보여줄 단축키. */
  readonly shortcut?: string
  /** 항목 아래에 한 줄로 보이는 설명(TD-1 — 되돌리기로 돌아가지 않는 서버 명령을 미리 알린다). */
  readonly description?: string
  /** 하위 메뉴에서 이 항목 앞에 구분선을 긋는다(MV-2). */
  readonly separatorBefore?: boolean
  /** 하위 메뉴가 있으면 이 항목은 동작이 아니라 열기다. */
  readonly children?: readonly MenuItem[]
  readonly action?: BlockMenuAction
}

/** "다른 페이지로 옮기기…"(MV-1)의 재료 — 편집기가 아는 것. */
export type MoveBlocksMenu = { readonly suggesting: boolean; readonly online: boolean }

/** 꺼지면 까닭을 설명으로 적는다. 하위 페이지 · 데이터베이스 · 제안 모드 · 오프라인 — 열린 제안이 든 블록은 서버가 거절한다. */
function moveItem(blockIds: readonly string[], hasPageRef: boolean, move: MoveBlocksMenu): MenuItem {
  const reason = hasPageRef
    ? '하위 페이지 · 데이터베이스는 그 페이지 메뉴에서 옮깁니다'
    : move.suggesting
      ? '제안 모드에서는 옮길 수 없습니다'
      : !move.online
        ? '오프라인에서는 옮길 수 없습니다'
        : null
  return {
    id: 'move_to_page',
    label: '다른 페이지로 옮기기…',
    enabled: blockIds.length > 0 && reason === null,
    ...(reason === null ? {} : { description: reason }),
    action: { kind: 'move_to_page', blockIds },
  }
}

/** 글이 제목이 될 수 있는 타입 — "변환" 목록의 타입(토글 제목은 제목 타입이다). 서버 명령의 판정과 같다(`block/turn-into-page.ts`). */
const PAGE_SOURCE_TYPES: ReadonlySet<string> = new Set(TURN_INTO_TYPES)

/** "변환"의 끝 "페이지"(MV-2). 꺼지면 까닭을 설명으로 — 켜지면 되돌리기로 돌아가지 않는다고 알린다. 열린 제안 · 긴 글은 서버가 거절한다. */
function turnIntoPageItem(state: EditorState, blocks: ReturnType<typeof selectedBlocks>, hasPageRef: boolean, move: MoveBlocksMenu): MenuItem {
  const synced = blocks.some((b) => {
    const $pos = state.doc.resolve(b.pos)
    for (let depth = 1; depth <= $pos.depth; depth += 1) {
      if ($pos.node(depth).firstChild?.type.name === SYNCED_BLOCK_TYPE) return true
    }
    return false
  })
  const reason = hasPageRef
    ? '하위 페이지 · 데이터베이스가 든 블록은 바꿀 수 없습니다'
    : blocks.some((b) => !PAGE_SOURCE_TYPES.has(b.type))
      ? '글이 없는 블록은 페이지로 바꿀 수 없습니다'
      : synced
        ? '동기화 블록 안에서는 바꿀 수 없습니다'
        : blocks.length > MAX_TURN_INTO_PAGE_BLOCKS
          ? `한 번에 ${MAX_TURN_INTO_PAGE_BLOCKS}개까지 바꿀 수 있습니다`
          : move.suggesting
            ? '제안 모드에서는 바꿀 수 없습니다'
            : !move.online
              ? '오프라인에서는 바꿀 수 없습니다'
              : null
  return {
    id: 'turn_into:page',
    label: '페이지',
    separatorBefore: true,
    enabled: blocks.length > 0 && reason === null,
    description: reason ?? '실행 취소로 돌아가지 않습니다',
    action: { kind: 'turn_into_page', blockIds: blocks.map((b) => b.id) },
  }
}

/** 블록 선택의 최상위 블록들 — 내용 노드와 함께. */
function selectedBlocks(state: EditorState) {
  const sel = state.selection
  if (!isBlockSelection(sel)) return []
  return sel.rootPositions.flatMap((pos) => {
    const container = state.doc.nodeAt(pos)
    if (!container) return []
    const content = container.child(0)
    return [{ pos, id: blockIdOf(container), content, type: blockTypeOf(content) }]
  })
}

/**
 * 주소가 든 북마크 하나를 골랐으면 "미리보기 다시 가져오기"(BK-1)를 "임베드로 바꾸기" 다음에 세운다 — 아니면 그대로(빈 북마크에는 없다).
 * 블록 메뉴만 부른다(고칠 수 있는 편집기에서만 — 읽기 전용 · 잠긴 페이지에는 서지 않는다).
 */
export function withBookmarkRefreshItem(state: EditorState, items: MenuItem[]): MenuItem[] {
  const [only, ...rest] = selectedBlocks(state)
  const url = only !== undefined && rest.length === 0 && only.type === BOOKMARK_TYPE ? readBookmarkUrl(only.content.attrs.props) : null
  if (url === null) return items
  const item: MenuItem = { id: 'bookmark_refresh', label: '미리보기 다시 가져오기', enabled: true, action: { kind: 'bookmark_refresh', url } }
  return items.flatMap((each) => (each.id === 'embed_swap' ? [each, item] : [each]))
}

/** 색 19값의 항목 — 블록의 '색' 과 표의 행 · 열 색(TB-2)이 같은 목록 · 이름 · 차례를 쓴다. */
export function colorMenuItems(prefix: string, enabled: boolean, checked: (c: Color) => boolean, action: (c: Color) => BlockMenuAction): MenuItem[] {
  return COLORS.map((c) => ({ id: `${prefix}:${c}`, label: colorLabel(c), enabled, checked: checked(c), action: action(c) }))
}

/**
 * 지금 선택에 대한 메뉴. 켜짐/꺼짐과 현재 값을 **문서에서** 계산한다.
 *
 * 꺼진 항목은 숨기지 않고 `enabled: false` 로 둔다. 메뉴 모양이 선택에 따라
 * 바뀌면 손이 기억한 위치가 틀어진다(`aria-disabled` 로 읽힌다).
 */
export function blockMenuItems(
  state: EditorState,
  deps: CommandDeps,
  ownHosts: readonly string[] = [],
  wide: DatabaseWideMenu | null = null,
  dbShape: DatabaseShapeMenu | null = null,
  /** 이 파일 id 가 올린 PDF 인가(PD-1) — 메뉴를 여는 쪽이 파일의 MIME 을 읽어 답한다. 모르면 false(항목이 서지 않는다). */
  isPdfFile: (fileId: string) => boolean = () => false,
  /** "목록 모양"(LN-1 · `list-menu.ts` 의 `listMenuItem`) — 번호 목록을 골랐을 때만 있다. 메뉴와 함께 지연 로드되게 받아서 세운다. */
  list: MenuItem | null = null,
  /** "다른 페이지로 옮기기…"(MV-1)를 세울 때 받는 것 — 없으면(읽기 전용 미리보기 따위) 항목이 서지 않는다. */
  move: MoveBlocksMenu | null = null,
  /** 이 사람이 코멘트를 쓸 수 있다(KM-1) — 편집 권한과 다르다. */
  canComment = false,
): MenuItem[] {
  const blocks = selectedBlocks(state)
  const sel = state.selection
  const hasPageRef = isBlockSelection(sel) && selectionHasPageRef(state.doc, sel.rootPositions)

  const turnInto: MenuItem[] = TURN_INTO_TYPES.map((type) => ({
    id: `turn_into:${type}`,
    label: turnIntoLabel(type),
    // 하나라도 바뀌면 켠다. 변환은 블록마다 따로 적용된다(F-01-09: "각 블록 개별 변환").
    // 판정은 실제 변환 함수에 버리는 트랜잭션을 줘서 묻는다 — 규칙을 두 벌로 두지 않는다.
    enabled: blocks.some((b) => applyTurnInto(state.tr, b.id, type, deps, 0)),
    // 지금 값 — 토글 제목은 `제목 N` 이 아니라 `토글 제목 N` 에 선다(TH-1)
    checked: blocks.length > 0 && blocks.every((b) => turnIntoTargetOf(b.type, b.content.attrs.props) === type),
    action: { kind: 'turn_into', type },
  }))
  // 동기화 블록(SB-1 · 정본 ⑪ⓐ) — 타입 변환이 아니라 감싸기다. 목록 끝에 둔다(`Mod-Alt-숫자` 의 자리를 밀지 않는다).
  turnInto.push({ id: `turn_into:${SYNCED_BLOCK_TYPE}`, label: '동기화 블록', enabled: canWrapInSyncedBlock(state), action: { kind: 'synced_wrap' } })
  // 페이지(MV-2) — 옮기기처럼 서버 명령이라 그 재료가 있는 화면에서만 선다
  if (move !== null) turnInto.push(turnIntoPageItem(state, blocks, hasPageRef, move))

  const paintable = blocks.filter((b) => colorable(b.type))
  const currentColor = (b: (typeof blocks)[number]): Color =>
    ((b.content.attrs.format as BlockFormat | undefined)?.block_color ?? 'default') as Color
  const color = colorMenuItems('color', paintable.length > 0, (c) => paintable.length > 0 && paintable.every((b) => currentColor(b) === c), (c) => ({ kind: 'color', color: c }))

  // 인용 크기(BQ-1) — 고른 블록이 모두 인용일 때만 선다
  const allQuote = blocks.length > 0 && blocks.every((b) => b.type === 'quote')
  const quoteSize: MenuItem[] = allQuote
    ? [false, true].map((large) => ({
        id: large ? 'quote_size:large' : 'quote_size:default',
        label: large ? '크게' : '기본',
        enabled: true,
        checked: blocks.every((b) => isLargeQuote(b.content.attrs.format) === large),
        action: { kind: 'quote_size', large },
      }))
    : []

  // 코드 블록(8a-2) — 고른 블록이 모두 코드일 때 켠다. 항목은 늘 둔다(메뉴 모양이 선택에 따라 바뀌지 않게 — 머리말).
  const codeBlocks = blocks.filter((b) => b.type === CODE_TYPE)
  const allCode = blocks.length > 0 && codeBlocks.length === blocks.length
  const single = allCode && blocks.length === 1
  const wrapped = allCode && codeBlocks.every((b) => (b.content.attrs.format as BlockFormat | undefined)?.code_wrap === true)
  const code: MenuItem[] = [
    { id: 'code:language', label: '언어 바꾸기…', enabled: single, action: { kind: 'code_language' } },
    { id: 'code:wrap', label: '줄바꿈', enabled: allCode, toggle: true, checked: wrapped, action: { kind: 'code_wrap', wrap: !wrapped } },
    { id: 'code:caption', label: '캡션…', enabled: single, action: { kind: 'code_caption' } },
    { id: 'code:copy', label: '코드 복사', enabled: single, action: { kind: 'code_copy' } },
  ]

  // 도표 보기(MM-1) — 고른 블록이 모두 Mermaid 코드일 때만 선다. 버튼 줄의 고르기는 편집 중 탭으로 닿지 않는다 — 키보드의 길은 여기다
  const allMermaid = allCode && blocks.every((b) => codeLanguageOf(b.content.attrs.props)?.toLowerCase() === 'mermaid')
  const codeView: MenuItem[] = CODE_VIEWS.map(([name, label]) => ({
    id: `code_view:${name}`, label, enabled: true, checked: blocks.every((b) => codeViewOf(b.content.attrs.format) === name), action: { kind: 'code_view', view: name },
  }))

  // 표(1d-2) — 표 하나를 골랐을 때 켠다. 머리 플래그는 켜고 끄는 항목, 행 · 열은 끝에 더한다(자리를 고르는 넣기 · 지우기는 셀 위
  // 손잡이의 메뉴 — `table-structure.ts` 의 `tableAxisMenuItems`). 키보드만으로 닿는 길이다(F-12-13 — 손잡이는 마우스 · 터치용 보조 UI).
  const shape = blocks.length === 1 ? tableShape(state.doc, blocks[0]!.id) : null
  const tableId = shape !== null ? blocks[0]!.id : ''
  // 옮기기 · 폭 맞춤(TB-1)은 메뉴를 그릴 때 `table-structure.ts` 의 `withTableStructureItems` 가 더한다(첫 JS 에 싣지 않는다).
  const table: MenuItem[] = [
    {
      id: 'table:column_header', label: '머리 줄', enabled: shape !== null, toggle: true, checked: shape?.columnHeader ?? false,
      action: { kind: 'table_edit', blockId: tableId, change: { kind: 'header', key: COLUMN_HEADER_KEY, on: !(shape?.columnHeader ?? false) } },
    },
    {
      id: 'table:row_header', label: '머리 열', enabled: shape !== null, toggle: true, checked: shape?.rowHeader ?? false,
      action: { kind: 'table_edit', blockId: tableId, change: { kind: 'header', key: ROW_HEADER_KEY, on: !(shape?.rowHeader ?? false) } },
    },
    {
      id: 'table:add_row', label: '맨 아래에 행 더하기', enabled: shape !== null,
      action: { kind: 'table_edit', blockId: tableId, change: { kind: 'add_row', at: shape?.rows ?? 0 } },
    },
    {
      id: 'table:add_column', label: '맨 오른쪽에 열 더하기', enabled: shape !== null,
      action: { kind: 'table_edit', blockId: tableId, change: { kind: 'add_column', at: shape?.columns ?? 0 } },
    },
    {
      id: 'table:to_database', label: '데이터베이스로 바꾸기', description: '표 내용으로 새 데이터베이스를 만듭니다', enabled: shape !== null,
      action: { kind: 'table_to_database', blockId: tableId },
    },
  ]

  // 북마크 ↔ 임베드(EM-3) — 하나를 골랐을 때만 켠다. 자리는 늘 있다(항목이 사라지지 않는다). 임베드로 그릴 수 없는 주소면 꺼진다.
  const only = blocks.length === 1 ? blocks[0]! : null
  const swapToBookmark = only !== null && only.type === EMBED_TYPE
  const swapToEmbed = only !== null && only.type === BOOKMARK_TYPE
  const embedSwap: MenuItem = {
    id: 'embed_swap',
    label: swapToBookmark ? '북마크로 바꾸기' : '임베드로 바꾸기',
    enabled: swapToBookmark || (swapToEmbed && canEmbedProperties(only.content.attrs.props, ownHosts)),
    action: { kind: 'embed_swap', blockId: only?.id ?? '' },
  }

  // 파일 ↔ PDF(PD-1) — **서지 않을 때가 있다**: 올린 PDF 를 가리키는 파일 블록 하나 · 또는 PDF 블록 하나를 골랐을 때만(다른 형식의 파일에 "PDF로 펼치기" 를 꺼진 채로 두면 못 하는 것을 약속한다)
  const pdfSwap: MenuItem[] = []
  if (only !== null && only.type === PDF_TYPE) {
    pdfSwap.push({ id: 'pdf_swap', label: '파일 카드로 바꾸기', enabled: true, action: { kind: 'pdf_swap', blockId: only.id } })
  } else if (only !== null && only.type === FILE_TYPE) {
    const source = readFileSource(only.content.attrs.props)
    if (source?.kind === 'file' && isPdfFile(source.fileId)) {
      pdfSwap.push({ id: 'pdf_swap', label: 'PDF로 펼치기', enabled: true, action: { kind: 'pdf_swap', blockId: only.id } })
    }
  }

  // 동기화 해제(SB-1 · SB-4 · ⑫) — 동기화 블록 하나를 골랐을 때(원본은 모두 해제 · 사본은 그 사본만 — 머리의 단추가 정한다). 자리는 늘 있다.
  const synced = only !== null && only.type === SYNCED_BLOCK_TYPE ? only : null
  const unsync: MenuItem = { id: 'synced_unsync', label: '동기화 해제', enabled: synced !== null, action: { kind: 'synced_unsync', blockId: synced?.id ?? '' } }

  return [
    {
      id: 'turn_into',
      label: '변환',
      shortcut: shortcutDisplay('turn-into'),
      enabled: turnInto.some((i) => i.enabled),
      children: turnInto,
    },
    { id: 'color', label: '색', enabled: paintable.length > 0, children: color },
    ...(allQuote ? [{ id: 'quote_size', label: '인용 크기', enabled: true, children: quoteSize }] : []),
    ...(allMermaid ? [{ id: 'code_view', label: '도표 보기', enabled: true, children: codeView }] : []),
    { id: 'code', label: '코드', enabled: allCode, children: code },
    { id: 'table', label: '표', enabled: shape !== null, children: table },
    embedSwap,
    ...pdfSwap,
    // 페이지 바꾸기(LB-1) — 페이지 링크 블록 하나를 골랐을 때만 선다
    ...(only?.type === LINK_TO_PAGE_TYPE ? [{ id: 'link_swap', label: '페이지 바꾸기', enabled: true, action: { kind: 'link_swap' as const, blockId: only.id } }] : []),
    unsync,
    // 전체 폭(FW-1) — 다른 자리 항목과 달리 **서지 않을 때가 있다**: 본문 안의 데이터베이스 하나를 골랐고 이 사람이 바꿀 수 있을 때(권한 · 잠금 · 제안 모드를 지나)만.
    // 바꿀 수 없는 사람에게 꺼진 항목을 보이는 것은 "있는데 못 쓴다"는 거짓 약속이다(페이지 메뉴의 "전체 폭"도 고칠 수 있는 사람에게만 선다).
    ...(wide === null
      ? []
      : [{ id: 'database_full_width', label: '전체 폭', enabled: true, toggle: true, checked: wide.on, action: { kind: 'database_full_width', blockId: wide.blockId, on: !wide.on } } as const]),
    // 페이지로 바꾸기 · 펼친 표로 바꾸기(TI-1) — "전체 폭"과 같이 **서지 않을 때가 있다**: 본문 안의 데이터베이스 하나를 골랐고 바꿀 수 있을 때(권한 · 잠금 · 연결된 데이터베이스 · 제안 모드를
    // 지나)만. 서버 명령이다(편집기 안의 편집이 아니다 — 되돌리기로 돌아가지 않는다)
    ...(dbShape === null
      ? []
      : [
          {
            id: 'database_inline',
            label: dbShape.toInline ? '펼친 표로 바꾸기' : '페이지로 바꾸기',
            enabled: true,
            action: { kind: 'database_inline', blockId: dbShape.blockId, inline: dbShape.toInline },
          } as const,
        ]),
    ...(list === null ? [] : [list]),
    {
      id: 'duplicate',
      label: '복제',
      shortcut: shortcutDisplay('duplicate'),
      // 하위 페이지는 삭제·복제를 거부한다(#27). 커맨드도 거부하지만 메뉴에서
      // 먼저 꺼 두면 눌러보고 나서야 안 되는 줄 아는 일이 없다.
      enabled: blocks.length > 0 && !hasPageRef,
      action: { kind: 'duplicate' },
    },
    ...(move === null ? [] : [moveItem(blocks.map((b) => b.id), hasPageRef, move)]),
    {
      id: 'copy_link',
      label: '블록 링크 복사',
      enabled: blocks.length > 0,
      action: { kind: 'copy_link' },
    },
    // 블록 하나를 골랐을 때만 선다(KM-1) — 하위 페이지 줄 · 본문 안의 데이터베이스도 된다
    ...(canComment && blocks.length === 1
      ? [{ id: 'comment', label: '코멘트', shortcut: shortcutDisplay('comment'), enabled: true, action: { kind: 'comment', blockId: blocks[0]!.id } } as const]
      : []),
    {
      id: 'delete',
      label: '삭제',
      shortcut: shortcutDisplay('selection-delete'),
      enabled: blocks.length > 0 && !hasPageRef,
      action: { kind: 'delete' },
    },
  ]
}

// ── 키보드 이동 (F-12-13) ─────────────────────────────────────────────

/** 커서. `sub` 가 null 이 아니면 `index` 항목의 하위 메뉴 안 `sub` 번째에, `leaf` 까지 있으면 그 항목의 하위 메뉴(표 → 행 색) 안에 있다. */
export type MenuCursor = { readonly index: number; readonly sub: number | null; readonly leaf?: number | null }

export type MenuNav =
  | { readonly kind: 'move'; readonly cursor: MenuCursor }
  | { readonly kind: 'activate'; readonly item: MenuItem }
  | { readonly kind: 'close' }
  | { readonly kind: 'none' }

/** `from` 에서 `step` 방향으로 가며 처음 만나는 켜진 항목. 한 바퀴 돌면 제자리. */
function nextEnabled(items: readonly MenuItem[], from: number, step: 1 | -1): number {
  const n = items.length
  for (let i = 1; i <= n; i += 1) {
    const at = (((from + step * i) % n) + n) % n
    if (items[at].enabled) return at
  }
  return from
}

export function firstEnabled(items: readonly MenuItem[]): number {
  const i = items.findIndex((item) => item.enabled)
  return i < 0 ? 0 : i
}

function lastEnabled(items: readonly MenuItem[]): number {
  for (let i = items.length - 1; i >= 0; i -= 1) if (items[i].enabled) return i
  return 0
}

/**
 * 키 하나에 대한 메뉴의 반응.
 *
 * WAI-ARIA 메뉴 패턴을 따른다: ↑↓ 이동(꺼진 항목은 건너뛰고 끝에서 돈다), Home/End,
 * → · Enter · Space 로 하위 메뉴 열기, ← 로 하위 메뉴 닫기, Esc 는 하위 메뉴에서
 * 한 단계 · 최상위에서 메뉴 닫기, Tab 은 메뉴 닫기.
 */
export function navigateMenu(items: readonly MenuItem[], cursor: MenuCursor, key: string): MenuNav {
  const top = items[cursor.index]
  if (!top) return { kind: 'close' }

  if (cursor.sub === null) {
    switch (key) {
      case 'ArrowDown':
        return { kind: 'move', cursor: { index: nextEnabled(items, cursor.index, 1), sub: null } }
      case 'ArrowUp':
        return { kind: 'move', cursor: { index: nextEnabled(items, cursor.index, -1), sub: null } }
      case 'Home':
        return { kind: 'move', cursor: { index: firstEnabled(items), sub: null } }
      case 'End':
        return { kind: 'move', cursor: { index: lastEnabled(items), sub: null } }
      case 'ArrowRight':
      case 'Enter':
      case ' ':
        if (!top.enabled) return { kind: 'none' }
        if (top.children) return { kind: 'move', cursor: { index: cursor.index, sub: firstEnabled(top.children) } }
        return key === 'ArrowRight' ? { kind: 'none' } : { kind: 'activate', item: top }
      case 'Escape':
      case 'Tab':
        return { kind: 'close' }
      default:
        return { kind: 'none' }
    }
  }

  const children = top.children ?? []
  const child = children[cursor.sub]
  const leaf = cursor.leaf ?? null
  if (leaf !== null) {
    // 둘째 하위 메뉴 — ← · Esc 는 한 단계, 나머지는 하위 메뉴와 같은 규칙.
    const nav = navigateMenu(children, { index: cursor.sub, sub: leaf }, key)
    if (nav.kind !== 'move') return nav
    return { kind: 'move', cursor: nav.cursor.sub === null ? { index: cursor.index, sub: cursor.sub } : { index: cursor.index, sub: cursor.sub, leaf: nav.cursor.sub } }
  }
  if (child?.children && child.enabled && (key === 'ArrowRight' || key === 'Enter' || key === ' ')) {
    return { kind: 'move', cursor: { index: cursor.index, sub: cursor.sub, leaf: firstEnabled(child.children) } }
  }
  switch (key) {
    case 'ArrowDown':
      return { kind: 'move', cursor: { index: cursor.index, sub: nextEnabled(children, cursor.sub, 1) } }
    case 'ArrowUp':
      return { kind: 'move', cursor: { index: cursor.index, sub: nextEnabled(children, cursor.sub, -1) } }
    case 'Home':
      return { kind: 'move', cursor: { index: cursor.index, sub: firstEnabled(children) } }
    case 'End':
      return { kind: 'move', cursor: { index: cursor.index, sub: lastEnabled(children) } }
    case 'ArrowLeft':
    case 'Escape':
      return { kind: 'move', cursor: { index: cursor.index, sub: null } }
    case 'Enter':
    case ' ':
      return child?.enabled ? { kind: 'activate', item: child } : { kind: 'none' }
    case 'Tab':
      return { kind: 'close' }
    default:
      return { kind: 'none' }
  }
}

// ── 새 동작 ① 블록 색 (F-01-21) ───────────────────────────────────────

/**
 * 선택된 블록 전부의 블록 색을 바꾼다. `default` 는 색을 **지운다.**
 *
 * 인라인 글자색(`setTextColor`, 문자 범위)과는 **다른 계층**이다 — F-01-21:
 * *"문자 범위 단위인 rich text `annotations.color` 와는 별개의 두 번째 색상 계층."*
 * 블록 색은 `format.block_color` 에 들어가고 블록 전체(배경 포함)에 걸린다.
 *
 * 한 트랜잭션이다(undo 1회). 속성만 바꾸므로 위치가 밀리지 않고, 블록 선택이
 * 그대로 남는다.
 */
export function setBlockColorCommand(color: Color): Command {
  return (state, dispatch) => {
    if (!isBlockSelection(state.selection)) return false

    const tr = state.tr
    // 칠할 수 없는 타입 · 같은 값은 건너뛴다(`setBlockColorAt` — `/` 의 색 명령 · Ctrl/Cmd+Shift+H 와 같은 쓰기).
    for (const b of selectedBlocks(state)) setBlockColorAt(tr, b.id, color)
    // 바뀐 것이 없어도 true — 메뉴에서 불렀으면 닫히기만 하면 된다.
    if (dispatch && tr.docChanged) dispatch(tr)
    return true
  }
}

/**
 * 고른 코드 블록들의 줄바꿈을 켜거나 끈다(블록 메뉴 · 8a-2). 한 트랜잭션이다(되돌리기 1회 · 타이핑과 따로). 코드가 아닌 블록은
 * 건너뛴다. 바뀐 것이 없어도 true — 메뉴에서 불렀으면 닫히기만 하면 된다.
 */
export function setCodeWrapSelectionCommand(wrap: boolean): Command {
  return setSelectionFormatCommand(CODE_TYPE, 'code_wrap', wrap ? true : undefined)
}

/** 고른 인용들의 크기를 바꾼다(블록 메뉴 · BQ-1) — 기본은 키를 지운다. 트랜잭션 · 반환의 규칙은 줄바꿈과 같다. */
export function setQuoteSizeSelectionCommand(large: boolean): Command {
  return setSelectionFormatCommand('quote', QUOTE_SIZE_KEY, large ? 'large' : undefined)
}

/** 고른 코드 블록들의 도표 보기를 바꾼다(블록 메뉴 · MM-1) — 나눠 보기는 키를 지운다. */
export function setCodeViewSelectionCommand(view: CodeView): Command {
  return setSelectionFormatCommand(CODE_TYPE, 'code_view', view === 'split' ? undefined : view)
}

/** 고른 블록 가운데 `type` 인 것의 `format[key]` 를 `value` 로 한다(`undefined` 면 키를 지운다). */
function setSelectionFormatCommand(type: BodyBlockType, key: string, value: true | string | undefined): Command {
  return (state, dispatch) => {
    if (!isBlockSelection(state.selection)) return false
    const tr = state.tr
    for (const b of selectedBlocks(state)) {
      if (b.type !== type) continue
      const format = { ...((b.content.attrs.format ?? {}) as BlockFormat) }
      if (format[key] === value) continue
      if (value === undefined) delete format[key]
      else format[key] = value
      tr.setNodeMarkup(b.pos + 1, undefined, { ...b.content.attrs, format: normalizeFormat(b.type, format) })
    }
    if (dispatch && tr.docChanged) {
      separateUndoStep(state)
      dispatch(tr)
      separateUndoStep(state)
    }
    return true
  }
}

// ── 새 동작 ② 블록 링크 (F-01-08 "Copy link to block") ────────────────

/** 정본: *"`Copy link to block` 은 `/{pageId}#{blockId}` 형태 URL."* */
export function blockLinkPath(workspaceId: string, pageId: string, blockId: string): string {
  return `/w/${workspaceId}/${pageId}#${blockId}`
}

/** `#…` 에서 블록 id. uuid 가 아니면 null — 해시는 사용자가 아무거나 넣을 수 있다. */
export function blockIdFromHash(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash
  return isUuid(raw) ? raw : null
}

/**
 * 링크로 들어왔을 때 그 블록을 **블록 선택으로** 보여준다.
 *
 * 접힌 조상 안에 있으면 조상을 펼친다 — 펼치지 않으면 선택은 됐는데 화면에 없다.
 * 펼침은 dispatch **뒤에**(`dropBlocksCommand` 와 같은 이유: 펼침이 빈 트랜잭션으로
 * 다시 그리게 하므로, 앞에서 부르면 우리 트랜잭션이 낡은 state 위에 얹힌다).
 */
export function revealBlockCommand(blockId: string, deps: CommandDeps, options: { readonly align?: 'nearest' | 'start' | 'center'; /** 거짓이면 고르지 않고 보이기만 한다(댓글 링크 · CL-1). */ readonly select?: boolean } = {}): Command {
  return (state, dispatch, view) => {
    const info = findContainerById(state.doc, blockId)
    if (!info) return false

    const collapsedAncestors: string[] = []
    const $pos = state.doc.resolve(info.pos)
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const node = $pos.node(depth)
      if (node.type.name !== 'blockContainer') continue
      const id = blockIdOf(node)
      if (deps.isCollapsed(id)) collapsedAncestors.push(id)
    }

    if (dispatch) {
      const tr = state.tr.setSelection(BlockSelection.create(state.doc, info.pos))
      // 'start' — 목차의 항목(8b-1): 그 블록을 화면 위쪽으로 부드럽게 굴린다. PM 의 scrollIntoView 는 겨우 보이게만 굴려 헤딩이
      // 화면 아래 끝에 걸린다. 펼친 **뒤에** 잰다 — 접힌 토글 안의 블록은 펼치기 전에는 그려지지 않았다.
      // 'center' — 댓글 링크(CL-1): 위쪽에 두면 붙박이 상단 바에 가린다
      const smooth = options.align === 'start' || options.align === 'center' ? options.align : null
      if (options.select !== false) dispatch(smooth === null ? tr.scrollIntoView() : tr)
      for (const id of collapsedAncestors) deps.expand?.(id)
      if (smooth !== null && view) {
        const at = findContainerById(view.state.doc, blockId)
        const el = at === null ? null : view.nodeDOM(at.pos)
        // 움직임 줄이기(10d-2) — 이 기기의 값이 OS 를 이긴다(`reducesMotion`)
        const reduced = reducesMotion(document.documentElement.dataset.motion, window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
        if (el instanceof HTMLElement) el.scrollIntoView({ block: smooth, behavior: reduced ? 'auto' : 'smooth' })
      }
    }
    return true
  }
}

// ── 열기 (`Mod+/`) ────────────────────────────────────────────────────

/**
 * `Mod+/` — 블록 메뉴를 연다 (F-12-01 · F-01-06 "블록 선택 후 Cmd/Ctrl+/").
 *
 * 편집 모드면 캐럿이 있는 블록을 먼저 블록 선택으로 만든다. 메뉴의 모든 동작이
 * 블록 선택에 대해 정의되어 있어서, 선택 없이 열면 무엇에 대한 메뉴인지가 없다.
 *
 * 메뉴 UI 는 화면의 것이라 여는 함수를 밖에서 받는다(`promptLink` 와 같은 방식).
 */
export function openBlockMenuCommand(open: () => void): Command {
  return (state, dispatch) => {
    if (!isBlockSelection(state.selection)) {
      const info = containerAt(state.selection.$from)
      if (!info) return false
      if (dispatch) dispatch(state.tr.setSelection(BlockSelection.create(state.doc, info.pos)))
    }
    if (dispatch) open()
    return true
  }
}
