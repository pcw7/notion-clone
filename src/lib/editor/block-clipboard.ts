/**
 * 복사 · 붙여넣기 — F-01-10
 *
 * 정본: 01-block-editor.md F-01-10. 우선순위가 **P0(내부 복붙 + 평문) / P1(HTML ·
 * 마크다운 파싱) / P2(URL 붙여넣기 형태 선택)** 이고, 클론 대안이 *"내부
 * 라운드트립만 우선 완벽하게"* 다. P0 가 바탕이고, P1 은 조각마다 더했다 — 표 HTML(1d-3) ·
 * **평문의 마크다운(MK-1 · `markdown-paste.ts`)**. 그 밖의 외부 HTML 은 ProseMirror 기본 파서가 읽는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 클립보드에 세 벌을 싣는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본이 요구한 3종이다.
 *
 *   | MIME | 무엇 | 누가 읽나 |
 *   |---|---|---|
 *   | `application/x-notion-clone-blocks+json` | 블록 트리 JSON | **우리 앱** (무손실) |
 *   | `text/html` | `toDOM` 으로 만든 HTML | 다른 앱 (서식 유지) |
 *   | `text/plain` | 마크다운에 가까운 평문 | 메모장·코드 편집기 |
 *
 * HTML 만으로는 무손실이 안 된다. `toDOM` 은 화면에 필요한 것만 내보내므로
 * `properties`(할 일의 `checked`, 이미지 URL, `unsupported` 의 원본 페이로드)가
 * 빠진다. 그래서 JSON 이 따로 있고, 우리 앱끼리는 그것만 읽는다.
 *
 * ⚠ **이 JSON 포맷은 되돌리기 비싼 결정이다.** 정본의 리스크 표: *"커스텀 클립보드
 * MIME 과 subtree 직렬화 포맷 — 포맷을 바꾸면 이전 버전 클립보드가 깨진다."*
 * 그래서 `version` 을 싣고, 모르는 버전이면 **조용히 평문 경로로 떨어진다**
 * (거부하지 않는다 — 사용자는 붙여넣기가 안 되는 이유를 알 수 없다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 붙여넣을 때 id 는 언제나 새로 발급한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 정본: *"모든 블록에 새 UUID 재발급(원본 ID 재사용 금지 — 중복 ID 사고 방지)."*
 * 같은 문서에 붙이면 중복 id 가 되고(프로젝터가 한 행에 두 번 써서 블록이 사라진다),
 * 다른 문서에 붙이면 **다른 페이지의 블록과 같은 uuid** 가 되어 INSERT 가 PK 에
 * 걸린다. 클립보드 JSON 의 id 는 그래서 참고용이고, 붙는 순간 전부 바뀐다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 하위 페이지는 복사되지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 본문의 `page` 블록은 그 페이지 자체다(C-3). 복사본을 붙이면 **존재하지 않는
 * 페이지를 가리키는 `type='page'` 행**을 만들게 되고, 그 행은 `lifecycle` 이 없어
 * `ck_lifecycle_page` 에 걸려 저장이 통째로 실패한다. 페이지를 복제하는 것은
 * 서버 작업(서브트리 깊은 복사)이라 편집기 클립보드가 할 수 있는 일이 아니다.
 *
 * 그래서 **JSON 에서 빼고 복사한 순간 알려준다.** 삭제(#27)·복제(#30)가 하위
 * 페이지를 거부하는 것과 같은 이유다.
 */

import { DOMParser as PmDOMParser, Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection, type Command, type Selection, type Transaction } from '@tiptap/pm/state'
import { CellSelection } from '@tiptap/pm/tables'
import type { EditorView } from '@tiptap/pm/view'

import { codeCaptionText, codeLanguageOf, fencedCode } from '../block/code.ts'
import { LINK_TO_PAGE_TYPE, linkPageUrl, linkTargetOfBlock } from '../block/link-to-page-block.ts'
import { equationDisplayLines } from '../block/equation.ts'
import { buttonPlainText } from '../block/button.ts'
import { imageAltText, readImageSource } from '../block/image.ts'
import { fileDisplayName, readFileSource } from '../block/file-block.ts'
import { readBookmarkUrl } from '../block/bookmark-block.ts'
import { readEmbedUrl } from '../block/embed-block.ts'
import { cellsOf, TABLE_TYPE } from '../block/table.ts'
import { BUTTON_TYPE, COPIED_FROM_KEY, withCopiedFrom, withoutCopiedFrom } from '../block/button.ts'
import { isKnownBlockType, isRefType, specOf, TOGGLEABLE_KEY, type BlockType } from '../block/types.ts'
import { textRun, toPlainText } from '../contracts/rich-text.ts'
import {
  isBlockSelection,
  replaceBlockSelection,
  deleteBlockSelectionCommand,
} from './block-selection.ts'
import type { CommandDeps } from './commands.ts'
import { validateDoc, type EditorBlock } from './document.ts'
import { blockFromContainer, containerFor, newBlockId } from './pm-adapter.ts'
import { containerAt, findContainerById, inTableCell } from './pm-blocks.ts'
import { listItemsOf } from './list-marker-plugin.ts'
import { autoListFormat, isListFormat, listStartOf, NUMBERED_TYPE, withListKeys, type ListFormat } from '../block/list-marker.ts'
import { isPlainShellHtml, looksLikeMarkdown, tabTableBlocks } from './markdown-paste.ts'
import { canPasteUrl, pastedUrlOf, pasteUrlCommand } from './paste-url.ts'
import { blockSchema, isPlainTextNode } from './schema.ts'
import { excludedAt, planSyncedPaste, SYNCED_PASTE_NOTICE, syncedCopyBlock, syncedOriginalsIn } from './synced-block.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'

/** 정본의 `application/x-{app}-blocks+json`. */
export const BLOCKS_MIME = 'application/x-notion-clone-blocks+json'

/**
 * 포맷 버전. 모르는 버전은 평문으로 떨어진다(머리말).
 *
 * v2(SB-2 · 정본 [보강 SB-0] ⑪ⓒ) — 클립보드가 온 워크스페이스 · 페이지와 잘라냄 표지를 더했다(`{ version, workspaceId, pageId, cut, blocks }` ·
 * 모르면 null). 동기화 블록의 붙여넣기가 읽는다(`planSyncedPaste`). v1 도 읽는다 — 온 곳을 모르는 복사로.
 */
export const CLIPBOARD_VERSION = 2
const READABLE_VERSIONS: ReadonlySet<unknown> = new Set([1, 2])

/** 클립보드가 온 곳 · 붙이는 곳 — 편집기가 든 워크스페이스 · 페이지. */
export type ClipboardPlace = { readonly workspaceId: string; readonly pageId: string }

/** 정본 엣지 케이스: *"1회 블록 수 상한(예: 5000)"*. */
export const MAX_PASTE_BLOCKS = 5000

export const HAS_SUBPAGE_NOTICE =
  '하위 페이지는 복사되지 않았습니다. 페이지는 "이동"으로 옮기거나 새로 만들어야 합니다.'

// ── 내보내기 ──────────────────────────────────────────────────────────

/** 하위 페이지를 걷어낸다. 자손에 섞여 있어도 찾아낸다. */
export function stripPageRefs(blocks: readonly EditorBlock[]): {
  blocks: EditorBlock[]
  dropped: number
} {
  let dropped = 0
  const walk = (list: readonly EditorBlock[]): EditorBlock[] =>
    list.flatMap((block) => {
      // 인라인 데이터베이스 참조(I-1b)도 뺀다 — 붙여넣어 같은 데이터베이스의 참조가 둘이 되면 안 된다
      if (isRefType(block.type)) {
        dropped += 1
        return []
      }
      const children = block.children ?? []
      return [{ ...block, children: children.length > 0 ? walk(children) : [] }]
    })
  return { blocks: walk(blocks), dropped }
}

/** 바깥 링크의 머리 — 브라우저 밖(시험)에서는 빈 글자라 앱 안 경로가 된다. */
const clipboardOrigin = (): string => (typeof location === 'undefined' ? '' : location.origin)

function countBlocks(blocks: readonly EditorBlock[]): number {
  return blocks.reduce((n, b) => n + 1 + countBlocks(b.children ?? []), 0)
}

/**
 * 평문 — 마크다운에 가깝게.
 *
 * 정본은 **Notion-flavored enhanced markdown** 으로 맞추면 *"노션 ↔ 클론 상호
 * 붙여넣기가 상당 부분 무손실"* 이 된다고 한다. 그건 `<details>` · `<callout>` 같은
 * 확장 문법까지 가야 해서 P1 이다. 여기서는 표준 마크다운으로 표현되는 것만 쓰고,
 * 나머지(토글·콜아웃)는 가장 가까운 표준 문법으로 낮춘다.
 */
export function plainTextForBlocks(blocks: readonly EditorBlock[], listNumbers?: ReadonlyMap<string, number>, place: ClipboardPlace | null = null): string {
  const lines: string[] = []
  const walk = (list: readonly EditorBlock[], depth: number): void => {
    for (const block of list) {
      // 컬럼의 틀(Phase 2 1c)은 줄이 아니다 — 그 안의 블록을 같은 깊이로 차례로 편다(내보내기와 같다).
      // AI 블록(AI-5)도 틀이다 — 머리(지시 · 단추)는 글이 아니고 결과(자식)만 같은 깊이로(내보내기와 같다).
      // 동기화 블록(SB-1)의 원본도 — 내용(자식)을 같은 깊이로(내보내기 ⑰ 와 같다 · 사본은 자식이 없어 줄이 없다).
      if (block.type === 'column_list' || block.type === 'column' || block.type === 'ai_block' || block.type === 'synced_block') {
        walk(block.children ?? [], depth)
        continue
      }
      const indent = '  '.repeat(depth)
      // 표(Phase 2 1d) — 행마다 한 줄, 셀은 탭으로(스프레드시트에 붙이면 칸이 된다). 셀 안의 줄바꿈은 공백.
      if (block.type === TABLE_TYPE) {
        for (const row of block.children ?? []) {
          lines.push(indent + cellsOf(row.properties).map((cell) => toPlainText(cell).replace(/\s*\n\s*/g, ' ')).join('\t'))
        }
        continue
      }
      const text = toPlainText(block.title ?? [])
      const checked = (block.properties as { checked?: boolean } | undefined)?.checked === true
      switch (block.type) {
        case 'heading_1':
          lines.push(`${indent}# ${text}`)
          break
        case 'heading_2':
          lines.push(`${indent}## ${text}`)
          break
        case 'heading_3':
          lines.push(`${indent}### ${text}`)
          break
        case 'bulleted_list_item':
        case 'toggle':
          lines.push(`${indent}- ${text}`)
          break
        case 'numbered_list_item':
          lines.push(`${indent}${listNumbers?.get(block.id) ?? 1}. ${text}`)
          break
        case 'to_do':
          lines.push(`${indent}- [${checked ? 'x' : ' '}] ${text}`)
          break
        case 'quote':
        case 'callout':
          lines.push(`${indent}> ${text}`)
          break
        case 'divider':
          lines.push(`${indent}---`)
          break
        case 'table_of_contents':
        case 'breadcrumb':
          // 목차(8b-1) · breadcrumb(8b-2)은 내용을 저장하지 않는다 — 고른 블록만으로는 페이지의 헤딩 · 경로를 모른다. 줄을 남기지 않는다.
          break
        case 'image': {
          // 이미지(10n-65) — 출처는 `properties.source` 다(#36 · 전에는 없는 `properties.url` 을 읽어 늘 `![]()` 였다). 말은 내보내기와 같은
          // `imageAltText`(장식이면 빈 말 · 대체 텍스트 · 없으면 캡션). 올린 파일의 주소는 싣지 않는다 — 앱 안의 주소라 세션 없이는 열리지
          // 않는다(평문은 바깥으로 나가는 모양이다 · 앱 안의 붙여넣기는 블록 MIME 을 쓴다)
          const source = readImageSource(block.properties)
          lines.push(`${indent}![${imageAltText(block.format, block.properties)}](${source?.kind === 'external' ? source.url : ''})`)
          break
        }
        case LINK_TO_PAGE_TYPE: {
          // 페이지 링크(LB-1) — 바깥에는 링크 한 줄. 이름은 싣지 않는다(블록에 없다 · 붙여넣는 사람이 볼 수 있는지 여기서는 모른다).
          const id = linkTargetOfBlock(block)
          if (id !== null) lines.push(`${indent}[페이지 링크](${place === null ? '' : linkPageUrl(clipboardOrigin(), place.workspaceId, id)})`)
          break
        }
        case 'bookmark': {
          // 북마크(F-3) — `[주소](주소)`(평문은 바깥으로 나가는 모양 · 주소가 없으면 줄을 남기지 않는다)
          const url = readBookmarkUrl(block.properties)
          if (url !== null) lines.push(`${indent}[${url}](${url})`)
          break
        }
        case 'embed': {
          // 임베드(EM-1) — 북마크와 같다: `[주소](주소)`
          const url = readEmbedUrl(block.properties)
          if (url !== null) lines.push(`${indent}[${url}](${url})`)
          break
        }
        case 'file':
        case 'video':
        case 'audio':
        case 'pdf': {
          // 파일 블록(F-1a) — `[이름](바깥 주소 또는 빈)`. 올린 파일의 앱 안 주소는 싣지 않는다(이미지와 같은 까닭) · 이름은 블록에 없어 "파일".
          const source = readFileSource(block.properties)
          lines.push(`${indent}[${fileDisplayName(source, null)}](${source?.kind === 'external' ? source.url : ''})`)
          break
        }
        case 'equation':
          // 블록 수식(Phase 2 1a) — 내보내기와 같은 `$$` 울타리.
          lines.push(...equationDisplayLines((block.properties ?? {}) as Record<string, unknown>).map((line) => `${indent}${line}`))
          break
        case 'button':
          // 버튼 블록(자동화 5e-1) — 내보내기와 같은 `[버튼: …]`.
          lines.push(`${indent}${buttonPlainText((block.properties ?? {}) as Record<string, unknown>)}`)
          break
        case 'code':
          // 코드 블록(8a-1) — 울타리 · 언어. 첫 줄만 들여 쓰면 둘째 줄부터 목록 밖으로 나간다.
          lines.push(...fencedCode(text, codeLanguageOf(block.properties), indent))
          // 캡션(8a-2)은 울타리 뒤 한 줄.
          if (codeCaptionText(block.properties) !== '') lines.push(`${indent}${codeCaptionText(block.properties)}`)
          break
        default:
          lines.push(`${indent}${text}`)
      }
      walk(block.children ?? [], depth + 1)
    }
  }
  walk(blocks, 0)
  return lines.join('\n')
}

export type SerializedSelection = {
  /** `BLOCKS_MIME` 에 실을 JSON. */
  readonly json: string
  readonly text: string
  /** 하위 페이지 때문에 빠진 블록 수. 0 이 아니면 사용자에게 알린다. */
  readonly dropped: number
  /** HTML 을 만들 원본 — 화면 쪽이 `DOMSerializer` 로 옮긴다. */
  readonly blocks: readonly EditorBlock[]
}

/** 클립보드 JSON(v2) — 온 곳을 모르면 null. */
export function clipboardJson(blocks: readonly EditorBlock[], place: ClipboardPlace | null, cut: boolean): string {
  return JSON.stringify({ version: CLIPBOARD_VERSION, workspaceId: place?.workspaceId ?? null, pageId: place?.pageId ?? null, cut, blocks })
}

/** 선택된 최상위 블록들을 클립보드에 실을 형태로. `place` 는 이 편집기가 든 곳(v2 — 동기화 블록의 붙여넣기가 읽는다). */
export function serializeBlocks(doc: PmNode, rootPositions: readonly number[], place: ClipboardPlace | null = null, cut = false): SerializedSelection | null {
  const source: EditorBlock[] = []
  for (const pos of rootPositions) {
    const node = doc.nodeAt(pos)
    if (node) source.push(blockFromContainer(node))
  }
  if (source.length === 0) return null

  const { blocks, dropped } = stripPageRefs(source)
  return {
    json: clipboardJson(blocks, place, cut),
    // 번호 목록은 문서에 보이는 번호(숫자)로(LN-1) — 가운데 항목만 골라도 3. 4. 다
    text: plainTextForBlocks(blocks, new Map([...listItemsOf(doc)].map(([id, item]) => [id, item.marker.number])), place),
    dropped,
    blocks,
  }
}

/**
 * 원본의 "복사" 단추(정본 ⑪ⓑ · 시나리오 2) — X 를 가리키는 사본 하나를 싣는다. 평문에는 실을 글이 없다(사본은 원자다) — 빈 글자 대신
 * 안내 한 줄을 싣지 않는다(다른 앱에 붙이면 아무것도 들어가지 않는다).
 */
export function syncedCopyClipboard(originalId: string, place: ClipboardPlace | null): string {
  return clipboardJson([syncedCopyBlock(originalId)], place, false)
}

// ── 읽기 ──────────────────────────────────────────────────────────────

/** 클립보드가 온 곳(v2) — v1 이면 모른다. */
export type ClipboardOrigin = { readonly workspaceId: string | null; readonly pageId: string | null; readonly cut: boolean }

export type ParsedClipboard =
  /** 동기화 블록은 그대로다 — 붙이는 자리에 따라 붙여넣기가 정한다(`planSyncedPaste`). */
  | { readonly ok: true; readonly blocks: EditorBlock[]; readonly origin: ClipboardOrigin }
  /** 우리 포맷이 아니거나 읽을 수 없다 — 부르는 쪽은 평문 경로로 간다. */
  | { readonly ok: false; readonly reason: 'absent' | 'unreadable' | 'other_version' | 'too_many' }

/**
 * 클립보드 JSON 을 블록 트리로.
 *
 * **검증은 저장할 때 쓰는 것과 같은 함수(`validateDoc`)로 한다.** 클립보드는 다른
 * 창·다른 버전·손으로 만든 값이 들어올 수 있는 입구다. 여기서만 무르게 굴면 그
 * 문서가 저장 단계에서 거부되고, 사용자는 붙여넣은 한참 뒤에 "저장 안 됨"을 본다.
 */
export function parseClipboardBlocks(raw: string | null | undefined): ParsedClipboard {
  if (!raw) return { ok: false, reason: 'absent' }

  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'unreadable' }
  }

  const value = payload as { version?: unknown; blocks?: unknown; workspaceId?: unknown; pageId?: unknown; cut?: unknown }
  if (!READABLE_VERSIONS.has(value?.version)) return { ok: false, reason: 'other_version' }
  if (!Array.isArray(value.blocks)) return { ok: false, reason: 'unreadable' }

  const blocks = value.blocks as EditorBlock[]
  if (countBlocks(blocks) > MAX_PASTE_BLOCKS) return { ok: false, reason: 'too_many' }
  if (validateDoc({ blocks }).length > 0) return { ok: false, reason: 'unreadable' }

  // 하위 페이지는 복사될 때 빠지지만, 다른 버전·손으로 만든 클립보드가 들고 올 수 있다.
  const text = (raw: unknown): string | null => (typeof raw === 'string' && raw !== '' ? raw : null)
  const origin: ClipboardOrigin = { workspaceId: text(value.workspaceId), pageId: text(value.pageId), cut: value.cut === true }
  return { ok: true, blocks: stripPageRefs(blocks).blocks, origin }
}

/** 붙는 모든 블록에 새 id 를 준다(머리말) — `keep` 의 id 만 그대로(같은 페이지에 잘라 붙인 동기화 원본 · ⑪ⓒ). */
export function withFreshBlockIds(
  blocks: readonly EditorBlock[],
  newId: () => string = newBlockId,
  keep: ReadonlySet<string> = new Set(),
): EditorBlock[] {
  return blocks.map((block) => ({
    ...block,
    id: keep.has(block.id) ? block.id : newId(),
    // 버튼 블록만 "어디서 왔나"를 남긴다(BB-1) — 서버가 그 표시로 액션을 복사한다. 다른 블록은 표시를 달지 않고 묻어 온 표시도 뺀다.
    ...(block.type === BUTTON_TYPE
      ? { properties: keep.has(block.id) ? block.properties : withCopiedFrom(block.properties ?? {}, block.id) }
      : block.properties !== undefined && Object.hasOwn(block.properties, COPIED_FROM_KEY)
        ? { properties: withoutCopiedFrom(block.properties) }
        : {}),
    children: withFreshBlockIds(block.children ?? [], newId, keep),
  }))
}

/**
 * 평문 → 블록. **한 줄이 한 문단**이다.
 *
 * ProseMirror 기본 파서는 빈 줄로만 문단을 나누고 한 줄바꿈은 블록 안에 남긴다.
 * 노션은 줄마다 블록을 만든다 — 목록을 복사해 붙이는 흔한 경우가 그래야 맞는다.
 * 이 함수는 마크다운 접두사를 해석하지 않는다. 마크다운의 표시가 뚜렷한 글(`looksLikeMarkdown`)은 붙여넣기가 이 함수가 아니라 변환기로 읽는다
 * (MK-1 · `handlePaste`) — 이 함수는 표시가 없는 보통 글 · `Mod+Shift+V` · 변환기를 못 받은 때(오프라인)의 길이다.
 */
export function textToBlocks(text: string, newId: () => string = newBlockId): EditorBlock[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  // 끝의 빈 줄은 버린다 — 줄바꿈으로 끝나는 텍스트가 빈 블록을 만들지 않게.
  while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop()
  return lines.map((line) => ({
    id: newId(),
    type: 'paragraph',
    title: line === '' ? [] : [textRun(line)],
    properties: {},
    format: {},
    children: [],
  }))
}

// ── 붙여넣기 ──────────────────────────────────────────────────────────

/**
 * 블록들을 지금 위치에 넣는다.
 *
 * 세 경우가 다르다.
 *
 *   - **블록 선택** — 고른 블록들을 대체한다(`replaceBlockSelection`). 슬라이스의
 *     양끝이 닫혀 있어(openStart/openEnd 0) 통째로 들어간다
 *   - **캐럿, 그 블록에 자식이 없다** — 정본: *"붙여넣기 대상이 텍스트 중간 | 첫
 *     블록은 인라인 병합, 나머지는 새 블록으로 분리."* 그게 바로 ProseMirror
 *     슬라이스의 **열린 양끝**이 뜻하는 것이라, 양끝을 열어 `replaceSelection` 에
 *     넘기면 우리가 병합·분할을 구현하지 않아도 된다. 텍스트를 담지 않는
 *     블록(구분선·이미지)이 양끝이면 열 수 없으므로 그때만 닫는다
 *   - **캐럿, 그 블록에 자식이 있다** — ⚠ 여기서 `replaceSelection` 에 맡기면
 *     ProseMirror 가 컨테이너를 쪼개면서 **자식을 뒤 블록으로 옮긴다.** 마스터 문서
 *     §7-4 가 "최빈 버그"로 지목하고 Enter 분할이 이미 금지한 그 동작이다
 *     (실제 브라우저 검증에서 이 경로로 자식이 딸려가는 것을 봤다). 그래서 텍스트를
 *     쪼개지 않고 **화면에서 바로 다음 줄**에 넣는다 — 펼쳐진 자식이 있으면 첫 자식,
 *     접혀 있으면 그 블록 뒤. 분할(판결 ④)·`+` 버튼과 같은 자리 규칙이다
 */
/**
 * 바깥 HTML → 블록들(1d-3 · 브라우저에서만). 스크립트가 돌지 않는 문서로 읽어(`DOMParser.parseFromString` — 떼어 놓은 `innerHTML` 은
 * 이미지의 onerror 가 돈다) 스키마의 파싱 규칙으로 옮긴다 — 맨 `<table>` 은 표다(`schema.ts`). `parseSlice` 는 가장자리가 열린
 * 조각이라 맨 위에 컨테이너 · 그룹 · **컨테이너 없는 내용 노드**(표) · 글자가 섞여 온다 — 그룹은 펴고, 내용 노드는 컨테이너로 싸고,
 * 이어진 글자는 문단 하나로 모은다.
 */
function blocksFromHtml(html: string): EditorBlock[] {
  const parsed = new globalThis.DOMParser().parseFromString(html, 'text/html')
  return blocksFromDom(parsed.body)
}

/**
 * 요소 하나의 안 → 블록들. `<details>` 는 토글 · 토글 제목(TH-1 — 요약 칸의 첫 요소가 `<h1~6>` 면 그 수준 · 4 이상은 3)으로 옮긴다 —
 * 스키마의 파싱 규칙에는 `<details>` 가 없어(우리 토글은 `<div>` 로 그린다) 그대로 두면 요약과 내용이 평평한 문단이 된다. `<details>` 를
 * 품은 감싸개는 펴고, 나머지는 이어진 채 스키마의 규칙으로 읽는다.
 */
function blocksFromDom(root: Element, listFormat: ListFormat | null = null): EditorBlock[] {
  const out: EditorBlock[] = []
  let buffer: Node[] = []
  const flush = (): void => {
    if (buffer.length === 0) return
    const holder = root.ownerDocument.createElement('div')
    for (const node of buffer) holder.append(node.cloneNode(true))
    out.push(...blocksFromSchemaRules(holder))
    buffer = []
  }
  for (const node of Array.from(root.childNodes)) {
    const element = node.nodeType === 1 ? (node as Element) : null
    if (element !== null && element.tagName === 'DETAILS') {
      flush()
      out.push(detailsBlock(element))
    } else if (element !== null && (element.tagName === 'OL' || element.tagName === 'UL')) {
      flush()
      out.push(...listBlocks(element, listFormat))
    } else if (element !== null && element.tagName !== 'TABLE' && element.querySelector('details, ol, ul') !== null) {
      flush()
      out.push(...blocksFromDom(element, listFormat))
    } else {
      buffer.push(node)
    }
  }
  flush()
  return out
}

/** `<ol type>` · `list-style-type`(대문자 모양은 소문자로) → 우리 모양. 없으면 null. */
function htmlListFormat(el: Element | null): ListFormat | null {
  const css = (el as HTMLElement | null)?.style?.listStyleType ?? ''
  const value = css.replace(/^(upper|lower)-/, '').replace('latin', 'alpha')
  const named = value === 'alpha' ? 'letters' : value === 'decimal' ? 'numbers' : value
  if (isListFormat(named)) return named
  const type = el?.getAttribute('type') ?? ''
  return type === '1' ? 'numbers' : /^a$/i.test(type) ? 'letters' : /^i$/i.test(type) ? 'roman' : null
}

/**
 * `<ol>` · `<ul>` 하나 → 목록 블록들(LN-1). 항목의 첫 글 블록이 제목이고 나머지(안의 목록 포함)는 자식이다. 목록 바로 밑에 선 목록(구글
 * 문서의 꼴)은 앞 항목의 자식이다. 번호 목록의 모양 · 시작 번호는 머리에 적는다(자동과 같은 모양은 적지 않는다).
 */
function listBlocks(list: Element, parent: ListFormat | null): EditorBlock[] {
  const ordered = list.tagName === 'OL'
  // 구글 문서는 모양을 `li` 에 적는다
  const format = ordered ? (htmlListFormat(list) ?? htmlListFormat(list.querySelector(':scope > li'))) : null
  const shown = ordered ? (format ?? autoListFormat(parent)) : null
  const start = listStartOf({ list_start_index: Number(list.getAttribute('start') ?? 1) })
  const out: EditorBlock[] = []
  for (const item of Array.from(list.children)) {
    if (item.tagName === 'OL' || item.tagName === 'UL') {
      const last = out[out.length - 1]
      const nested = listBlocks(item, shown)
      if (last) out[out.length - 1] = { ...last, children: [...(last.children ?? []), ...nested] }
      else out.push(...nested)
      continue
    }
    const inner = blocksFromDom(item, shown)
    const head = inner[0]?.type === 'paragraph' ? inner.shift() : undefined
    const keys = ordered && out.length === 0 ? withListKeys({}, format !== null && format !== autoListFormat(parent) ? format : null, start) : {}
    out.push({
      id: '',
      type: ordered ? NUMBERED_TYPE : 'bulleted_list_item',
      title: head?.title ?? [],
      properties: keys,
      format: {},
      children: [...(head?.children ?? []), ...inner],
    })
  }
  return out
}

/** `<details>` 하나 → 토글, 요약 칸이 제목이면 토글 제목(TH-1). 요약 밖의 내용은 자식이다. */
function detailsBlock(details: Element): EditorBlock {
  const summary = Array.from(details.children).find((child) => child.tagName === 'SUMMARY') ?? null
  const heading = summary === null ? null : (Array.from(summary.children).find((child) => /^H[1-6]$/.test(child.tagName)) ?? null)
  const source = heading ?? summary
  const read = source === null ? [] : blocksFromSchemaRules(source)
  const text = (source?.textContent ?? '').trim()
  const title = read.length === 1 && specOf(read[0]!.type).hasRichText ? read[0]!.title : text === '' ? [] : [textRun(text)]
  const rest = details.ownerDocument.createElement('div')
  for (const child of Array.from(details.childNodes)) if (child !== summary) rest.append(child.cloneNode(true))
  const children = blocksFromDom(rest)
  if (heading === null) return { id: '', type: 'toggle', title, properties: {}, format: {}, children }
  const level = Math.min(Number(heading.tagName.slice(1)), 3)
  return { id: '', type: `heading_${level}` as BlockType, title, properties: { [TOGGLEABLE_KEY]: true }, format: {}, children }
}

/** 스키마의 파싱 규칙으로 — 아래 머리말의 펴기 · 싸기 · 모으기. */
function blocksFromSchemaRules(root: Element): EditorBlock[] {
  const slice = PmDOMParser.fromSchema(blockSchema).parseSlice(root)
  const { blockContainer: CONTAINER, paragraph: PARAGRAPH } = blockSchema.nodes
  const out: EditorBlock[] = []
  let inline: PmNode[] = []
  const flush = (): void => {
    if (inline.length > 0) out.push(blockFromContainer(CONTAINER!.create({ blockId: '' }, [PARAGRAPH!.create({ props: {}, format: {} }, inline)])))
    inline = []
  }
  const collect = (fragment: Fragment): void =>
    fragment.forEach((node) => {
      if (node.isInline) {
        inline.push(node)
        return
      }
      flush()
      if (node.type.name === 'blockContainer') out.push(blockFromContainer(node))
      else if (node.type.name === 'blockGroup') collect(node.content)
      else if ((node.type.spec.group ?? '').split(' ').includes('blockContent')) out.push(blockFromContainer(CONTAINER!.create({ blockId: '' }, [node])))
    })
  collect(slice.content)
  flush()
  return out
}

export function pasteBlocksCommand(blocks: readonly EditorBlock[], deps: CommandDeps, keepIds: ReadonlySet<string> = new Set()): Command {
  return (state, dispatch) => {
    if (blocks.length === 0) return false

    const fresh = withFreshBlockIds(blocks, deps.newId ?? newBlockId, keepIds)
    const containers = fresh.map(containerFor)
    const sel = state.selection
    const tr = state.tr

    if (isBlockSelection(sel)) {
      const slice = new Slice(Fragment.fromArray(containers), 0, 0)
      if (!replaceBlockSelection(tr, sel, slice, deps.newId)) return false
    } else if (containerAt(sel.$from)?.groupNode?.childCount) {
      const info = containerAt(sel.$from)
      if (!info) return false
      const at =
        info.groupPos !== null && !deps.isCollapsed(info.id)
          ? info.groupPos + 1
          : info.pos + info.node.nodeSize
      tr.insert(at, containers)
    } else {
      // 텍스트를 담고 자식이 없는 블록만 양끝을 열 수 있다. 구분선·이미지나
      // 자식이 딸린 블록은 열면 슬라이스가 성립하지 않는다.
      const openable = (block: EditorBlock): number =>
        isKnownBlockType(block.type) &&
        specOf(block.type).hasRichText &&
        (block.children?.length ?? 0) === 0
          ? 2
          : 0
      const slice = new Slice(
        Fragment.fromArray(containers),
        openable(fresh[0]),
        openable(fresh[fresh.length - 1]),
      )
      tr.replaceSelection(slice)
    }

    if (dispatch) dispatch(tr.scrollIntoView())
    return true
  }
}

// ── 평문의 마크다운(MK-1) ─────────────────────────────────────────────

type MarkdownPaste = typeof import('./markdown-paste-convert.ts')
let converter: Promise<MarkdownPaste> | null = null
let converterReady: MarkdownPaste | null = null

/**
 * 변환기(`marked`)를 받는다 — 지연 로드(페이지가 처음 받는 JS 에 들지 않는다). 편집기에 초점이 들 때 조용히 미리 부른다. 받지 못하면(오프라인)
 * 거절하고 **다음에 다시 시도한다**(실패를 붙들어 두지 않는다).
 */
export function loadMarkdownPaste(): Promise<MarkdownPaste> {
  converter ??= import('./markdown-paste-convert.ts').then(
    (module) => (converterReady = module),
    (error: unknown) => {
      converter = null
      throw error
    },
  )
  return converter
}

/** 평문 → 붙일 블록들. 변환기가 없거나 못 읽으면 지금처럼 줄마다 문단(글은 사라지지 않는다). */
export function markdownPasteResult(converterModule: MarkdownPaste | null, text: string): EditorBlock[] {
  try {
    return converterModule?.markdownPasteBlocks(text) ?? textToBlocks(text)
  } catch {
    return textToBlocks(text)
  }
}

/** `Mod+Shift+V`(서식 없이 붙여넣기) — ProseMirror 가 셋 때 쓰는 그 표지(Shift+Insert 는 일반 붙여넣기다). */
function plainPasteRequested(view: EditorView): boolean {
  const input = (view as unknown as { input?: { shiftKey?: boolean; lastKeyCode?: number } }).input
  return input?.shiftKey === true && input.lastKeyCode !== 45
}

const TOO_MANY_NOTICE = `한 번에 붙여넣을 수 있는 블록은 ${MAX_PASTE_BLOCKS}개까지입니다.`

/** 변환기를 기다리는 붙여넣기의 자리 — 그 사이의 편집을 따라 움직인다(플러그인 상태). */
type PendingPaste = { readonly id: number; readonly from: number; readonly to: number }
type PendingMeta = { readonly add?: PendingPaste; readonly drop?: number }
let pendingSeq = 0
/** 붙인 순간의 문서 · 선택 — 그 뒤 달라졌으면(사용자가 쳤다 · 옮겼다) 캐럿을 지킨다. */
type PasteAnchor = { readonly id: number; readonly selection: Selection; readonly doc: PmNode }

/**
 * 읽은 블록을 붙인다(`pasteBlocksCommand` — 자리 · 블록 선택 대체 · 상한 · 동기화 블록 안의 규칙이 그대로 걸린다).
 *
 * `anchor` 가 있으면(변환기를 기다린 붙여넣기) 붙인 순간의 글자 선택을 그 사이의 편집에 맞춰 옮긴 자리에 넣는다 — 그 사이에 친 글자는 붙인 글 **뒤**에
 * 남고 캐럿은 그 글자 뒤에 있다(자리가 엇갈리지 않는다). 트랜잭션 하나라 되돌리기 한 번에 다 빠진다.
 */
function placePasted(view: EditorView, deps: CommandDeps, blocks: EditorBlock[], anchor: PasteAnchor | null): void {
  if (view.isDestroyed || !view.editable) return
  if (countBlocks(blocks) > MAX_PASTE_BLOCKS) {
    deps.onRefused?.(TOO_MANY_NOTICE)
    if (anchor !== null) view.dispatch(view.state.tr.setMeta(clipboardPluginKey, { drop: anchor.id } satisfies PendingMeta))
    return
  }
  const state = view.state
  const pending = anchor === null ? undefined : (clipboardPluginKey.getState(state) as readonly PendingPaste[] | undefined)?.find((p) => p.id === anchor.id)
  let run = state
  if (pending !== undefined && !isBlockSelection(state.selection)) {
    const size = state.doc.content.size
    const from = Math.min(pending.from, size)
    const to = Math.min(pending.to, size)
    run = state.apply(state.tr.setSelection(TextSelection.between(state.doc.resolve(from), state.doc.resolve(to))))
  }
  let out: Transaction | null = null
  const ok = pasteBlocksCommand(blocks, deps)(run, (tr) => {
    out = tr
  })
  if (!ok || out === null) {
    if (anchor !== null) view.dispatch(state.tr.setMeta(clipboardPluginKey, { drop: anchor.id } satisfies PendingMeta))
    return
  }
  const tr: Transaction = out
  // 기다리는 동안 사용자가 친 글자 · 옮긴 캐럿은 그대로 둔다(붙인 글만큼 밀린 자리에)
  if (anchor !== null && pending !== undefined && (state.doc !== anchor.doc || !state.selection.eq(anchor.selection))) {
    tr.setSelection(state.selection.map(tr.doc, tr.mapping))
  }
  if (anchor !== null) tr.setMeta(clipboardPluginKey, { drop: anchor.id } satisfies PendingMeta)
  view.dispatch(tr)
}

/**
 * 마크다운으로 읽어 붙인다. 변환기가 이미 있으면 바로, 없으면 **받는 동안 붙일 자리를 기억해 두고** 받은 뒤에 붙인다 — 받지 못하면(오프라인)
 * 지금처럼 줄마다 문단으로. 어느 길이든 트랜잭션 하나다(정본 [보강 MK-1] ③).
 */
function pasteMarkdown(view: EditorView, deps: CommandDeps, text: string): void {
  if (converterReady !== null) {
    placePasted(view, deps, markdownPasteResult(converterReady, text), null)
    return
  }
  const selection = view.state.selection
  const id = (pendingSeq += 1)
  const doc = view.state.doc
  if (!isBlockSelection(selection)) {
    view.dispatch(view.state.tr.setMeta(clipboardPluginKey, { add: { id, from: selection.from, to: selection.to } } satisfies PendingMeta))
  }
  const finish = (module: MarkdownPaste | null): void => {
    if (view.isDestroyed) return
    placePasted(view, deps, markdownPasteResult(module, text), { id, selection, doc })
  }
  loadMarkdownPaste().then(finish, () => finish(null))
}

// ── 플러그인 ──────────────────────────────────────────────────────────

export const clipboardPluginKey = new PluginKey('blockClipboard')

/** 화면에서 HTML 을 만들 때 쓴다. 브라우저에서만 불린다. `place` 는 바깥 링크를 만들 자리다(LB-1). */
export type ClipboardHtml = (blocks: readonly EditorBlock[], place: ClipboardPlace | null) => string

/**
 * 복사·잘라내기·붙여넣기.
 *
 * **블록 선택일 때만 복사를 가로챈다.** 텍스트 선택(블록 경계를 넘는 부분 선택
 * 포함)은 ProseMirror 의 기본 경로가 이미 맞게 처리한다 — 정본이 1급 요구사항으로
 * 꼽은 그 동작은 단일 contenteditable 을 고른 시점에 이미 얻었다(§7-4).
 */
export function clipboardPlugin(deps: CommandDeps, toHtml: ClipboardHtml): Plugin {
  const write = (view: EditorView, event: ClipboardEvent, cut: boolean): boolean => {
    const sel = view.state.selection
    if (!isBlockSelection(sel)) return false
    const data = event.clipboardData
    if (!data) return false

    const place = deps.clipboardPlace?.() ?? null
    const out = serializeBlocks(view.state.doc, sel.rootPositions, place, cut)
    if (!out) return false

    event.preventDefault()
    data.setData(BLOCKS_MIME, out.json)
    data.setData('text/plain', out.text)
    data.setData('text/html', toHtml(out.blocks, place))
    if (out.dropped > 0) deps.onRefused?.(HAS_SUBPAGE_NOTICE)

    // 잘라내기는 복사한 뒤 지운다. 하위 페이지가 섞여 있으면 삭제 쪽이 거부하고
    // 이유를 알린다(#27) — 복사는 이미 끝났으므로 내용이 사라지지는 않는다.
    if (!cut) return true
    const before = view.state.doc
    const originals = syncedOriginalsIn(before, sel.rootPositions)
    deleteBlockSelectionCommand(deps)(view.state, view.dispatch.bind(view))
    // 원본을 잘라냈다(지우기가 거부되지 않았다) — 다른 페이지의 사본이 끊기면 알린다(⑪ⓒ · SB-4 · 사건은 기다릴 수 없어 막지 않는다)
    if (originals.length > 0 && place !== null && view.state.doc !== before) {
      void import('./synced-copy-view-impl.ts').then((m) => m.warnCutOriginals(place.workspaceId, originals, deps))
    }
    return true
  }

  return new Plugin({
    key: clipboardPluginKey,
    // 변환기를 기다리는 붙여넣기의 자리(MK-1) — 문서가 바뀔 때마다 따라 움직인다. 앞에서 친 글자는 그 자리 앞으로 밀리지 않는다(assoc -1)
    state: {
      init: (): readonly PendingPaste[] => [],
      apply: (tr, value: readonly PendingPaste[]): readonly PendingPaste[] => {
        let next = value
        if (tr.docChanged && next.length > 0) next = next.map((p) => ({ id: p.id, from: tr.mapping.map(p.from, -1), to: tr.mapping.map(p.to, -1) }))
        const meta = tr.getMeta(clipboardPluginKey) as PendingMeta | undefined
        if (meta?.drop !== undefined) next = next.filter((p) => p.id !== meta.drop)
        if (meta?.add !== undefined) next = [...next, meta.add]
        return next
      },
    },
    props: {
      handleDOMEvents: {
        copy: (view, event) => write(view, event as ClipboardEvent, false),
        cut: (view, event) => write(view, event as ClipboardEvent, true),
        // 변환기를 미리 받아 둔다(MK-1) — 붙이는 순간에는 대개 이미 있다. 실패는 조용히(붙일 때 다시 시도한다)
        focus: () => {
          if (converterReady === null) loadMarkdownPaste().catch(() => undefined)
          return false
        },
      },

      handlePaste: (view, event) => {
        // 코드 블록(평문 본문) 안에 붙여넣기는 늘 평문이다(F-01-14 · F-01-10) — 블록 묶음을 풀어 넣지 않는다. ProseMirror 가
        // `spec.code` 노드 안의 붙여넣기를 글자 하나로 읽는다(블록 묶음의 `text/plain` 은 `plainTextForBlocks` 다).
        if (isPlainTextNode(view.state.selection.$from.parent)) return false
        // 표의 셀 안(Phase 2 1d) — 셀은 글자만 담는다. 우리 블록 묶음 · 글자는 평문으로 그 셀에 넣고(블록을 풀어 넣으면 표가 쪼개진다),
        // 표 HTML 과 셀 사각 선택은 prosemirror-tables 가 셀째 받는다.
        if (inTableCell(view.state.selection.$from) && !(view.state.selection instanceof CellSelection)) {
          const blocksData = event.clipboardData?.getData(BLOCKS_MIME) ?? ''
          if (blocksData === '' && /<table[\s>]/i.test(event.clipboardData?.getData('text/html') ?? '')) return false
          const parsedHere = parseClipboardBlocks(blocksData)
          const text = parsedHere.ok ? plainTextForBlocks(parsedHere.blocks) : (event.clipboardData?.getData('text/plain') ?? '')
          const clean = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
          if (clean !== '') view.dispatch(view.state.tr.insertText(clean).scrollIntoView())
          return true
        }
        // 바깥 HTML 의 표(Phase 2 1d-3) — ProseMirror 의 기본 붙여넣기는 글자 블록이 아닌 블록을 지금 블록의 **자식**으로 끼운다(빈
        // 문단 밑에 표가 섰다 — e2e 가 찾았다). HTML 을 블록으로 읽어 우리 블록 붙여넣기(자리 잡기가 검사된 길)로 넘긴다.
        // 바깥 HTML 의 `<details>`(TH-1) — 토글 · 토글 제목도 같은 길로 읽는다(`blocksFromDom`).
        const pastedHtml = event.clipboardData?.getData('text/html') ?? ''
        if ((event.clipboardData?.getData(BLOCKS_MIME) ?? '') === '' && /<(?:table|details|ol|ul)[\s>]/i.test(pastedHtml)) {
          const blocks = blocksFromHtml(pastedHtml)
          if (blocks.length > 0) return pasteBlocksCommand(blocks, deps)(view.state, view.dispatch.bind(view))
        }
        // 평문이 주소 하나(우리 블록 묶음이 아닐 때)면 링크로 넣고 고르는 메뉴를 연다(EM-2) — 글자 선택이 있으면 그 선택에 링크만 건다.
        const pastedUrl = (event.clipboardData?.getData(BLOCKS_MIME) ?? '') === '' ? pastedUrlOf(event.clipboardData?.getData('text/plain')) : null
        if (pastedUrl !== null && view.editable && canPasteUrl(view.state)) {
          // 링크는 지금 넣는다(늦게 넣으면 그 사이 친 글자와 자리가 엇갈린다) — 메뉴의 화면만 지연 로드다(범위가 열리면 화면이 읽는다).
          pasteUrlCommand(pastedUrl)(view.state, view.dispatch.bind(view))
          return true
        }
        // 바깥에서 온 평문(MK-1) — 같이 온 HTML 이 없거나 코드 편집기의 색칠뿐이면 평문을 본다. 탭으로 나뉜 줄은 표, 마크다운의 표시가 뚜렷하면 블록으로.
        // `Mod+Shift+V` 는 어느 쪽도 읽지 않는다(글자 그대로 — 아래 `clipboardTextParser`). 뜻 있는 HTML 이 같이 오면 지금처럼 HTML 로 읽는다.
        if ((event.clipboardData?.getData(BLOCKS_MIME) ?? '') === '' && !plainPasteRequested(view) && isPlainShellHtml(pastedHtml)) {
          const plain = event.clipboardData?.getData('text/plain') ?? ''
          const table = plain === '' ? null : tabTableBlocks(plain, deps.newId ?? newBlockId)
          if (table !== null) return pasteBlocksCommand(table, deps)(view.state, view.dispatch.bind(view))
          if (plain !== '' && looksLikeMarkdown(plain)) {
            pasteMarkdown(view, deps, plain)
            return true
          }
        }
        const parsed = parseClipboardBlocks(event.clipboardData?.getData(BLOCKS_MIME))
        if (!parsed.ok) {
          if (parsed.reason === 'too_many') {
            deps.onRefused?.(`한 번에 붙여넣을 수 있는 블록은 ${MAX_PASTE_BLOCKS}개까지입니다.`)
            return true
          }
          // 우리 포맷이 아니다 — HTML·평문 기본 경로로 넘긴다.
          return false
        }
        // 동기화 블록(⑪ⓑ~ⓔ · SB-2) — 붙이는 자리 · 클립보드가 온 곳에 따라 새 사본 · 되살리기 · 새 원본 · 내용으로 편다
        const state = view.state
        const plan = planSyncedPaste(parsed.blocks, {
          from: parsed.origin,
          to: deps.clipboardPlace?.() ?? null,
          cut: parsed.origin.cut,
          insideSynced: excludedAt(state.selection.$from).has(SYNCED_BLOCK_TYPE),
          hasBlock: (id) => findContainerById(state.doc, id) !== null,
        })
        if (plan.unwrapped + plan.dropped > 0) deps.onRefused?.(SYNCED_PASTE_NOTICE)
        return pasteBlocksCommand(plan.blocks, deps, plan.keepIds)(state, view.dispatch.bind(view))
      },

      /**
       * 평문 붙여넣기. 한 줄이 한 문단이다(`textToBlocks` 머리말).
       *
       * `Mod+Shift+V`(서식 없이 붙여넣기)도 이 경로로 온다 — ProseMirror 가
       * `plain` 일 때 HTML 을 무시하고 이 파서를 부른다.
       */
      clipboardTextParser: (text) => {
        const blocks = withFreshBlockIds(textToBlocks(text), deps.newId ?? newBlockId)
        const containers = blocks.map(containerFor)
        const open = blocks.length > 0 ? 2 : 0
        return new Slice(Fragment.fromArray(containers), open, open)
      },
    },
  })
}
