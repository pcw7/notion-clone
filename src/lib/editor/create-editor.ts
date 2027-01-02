/**
 * ProseMirror 에디터 조립.
 *
 * React 컴포넌트에서 분리해 둔다 — 조립 순서에 규칙이 있고, 그 규칙을
 * JSX 사이에 흩어놓으면 나중에 플러그인 하나를 잘못된 자리에 끼우게 된다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 왜 Tiptap 이 아니라 ProseMirror 를 직접 쓰는가
 * ──────────────────────────────────────────────────────────────────────
 *
 * 마스터 문서 §6·F-12-01 의 권고는 *"에디터를 처음부터 만들지 말 것"* 이고,
 * 우리는 만들지 않았다 — 문서 모델 · 뷰 · 스텝 · 위치 매핑 · 히스토리 ·
 * 입력 규칙 · 키맵이 전부 ProseMirror 것이다. Tiptap 은 그 위의 **확장 레이어**다.
 *
 * 그 레이어를 쓰지 않은 이유는 하나다: **Tiptap 은 스키마를 소유한다.**
 * Tiptap 에서 스키마는 extension 목록에서 생성되는데, 우리 스키마는
 * §5.1 의 요구대로 **블록 타입 레지스트리에서 생성**되어야 한다
 * (`schema.ts`). 두 생성기를 겹치면 "레지스트리에 넣었는데 에디터에는 없는"
 * 상태가 가능해지고, 그게 정확히 레지스트리를 만든 이유를 무너뜨린다.
 *
 * 그래서 의존성은 `@tiptap/pm` **하나**만 남긴다. 이 패키지는 서로 호환되는
 * `prosemirror-*` 묶음을 핀으로 고정해 주므로, `prosemirror-model` 이 두 벌
 * 로드되는 고전적 사고를 막아 준다.
 */

import { baseKeymap } from '@tiptap/pm/commands'
import { dropCursor } from '@tiptap/pm/dropcursor'
import { gapCursor } from '@tiptap/pm/gapcursor'
import { history } from '@tiptap/pm/history'
import { keydownHandler } from '@tiptap/pm/keymap'
import { DOMSerializer, Fragment } from '@tiptap/pm/model'
import { EditorState, Plugin, type Command, type Transaction } from '@tiptap/pm/state'
import { tableEditing } from '@tiptap/pm/tables'
import { EditorView } from '@tiptap/pm/view'

import type { BreadcrumbTrail } from '../block/breadcrumb.ts'
import { atomMarksPlugin } from './atom-marks.ts'
import { breadcrumbPlugin } from './breadcrumb-plugin.ts'
import { blockIdPlugin } from './block-id-plugin.ts'
import { tableCellMemoryPlugin } from './table.ts'
import { tableColorsPlugin } from './table-colors.ts'
import { clipboardPlugin, type ClipboardPlace } from './block-clipboard.ts'
import { linkPageUrl } from '../block/link-to-page-block.ts'
import { imageDropPlugin } from './image-drop.ts'
import { blockSelectionPlugin } from './block-selection-plugin.ts'
import { codeHighlightPlugin } from './code-highlight.ts'
import { columnLayoutPlugin } from './column-layout.ts'
import { collapsePlugin } from './collapse-plugin.ts'
import { emptyTogglePlugin } from './empty-toggle-plugin.ts'
import { findPlugin } from './find-in-page.ts'
import { listMarkerPlugin } from './list-marker-plugin.ts'
import { comboboxPlugin } from './combobox-a11y.ts'
import { createKeydownHandler, type EditorKeymapDeps } from './keymap.ts'
import { inputRulesPlugin } from './input-rules.ts'
import { createNodeViews, type NodeViewDeps } from './node-views.ts'
import { containerFor, docToPm } from './pm-adapter.ts'
import { blockSchema } from './schema.ts'
import type { EditorBlock } from './document.ts'
import { slashMenuPlugin } from './slash-menu.ts'
import { syncedBlockPlugin } from './synced-block.ts'
import { aiHintPlugin } from './ai-trigger.ts'
import { tocPlugin } from './toc-plugin.ts'
import { mentionMenuPlugin } from './mention-menu.ts'
import { emojiMenuPlugin } from './emoji-menu.ts'
import { pasteUrlPlugin } from './paste-url.ts'
import type { EditorDoc } from './document.ts'
import { presencePlugin } from './presence-plugin.ts'
import { textLinkEvents } from './text-link-events.ts'
import { SUGGEST_BLOCK_MESSAGE, suggestionModePlugin, suggestTransaction } from './suggestion-mode.ts'
import type { LocalPresence } from '../collab/presence.ts'

export type EditorDeps = EditorKeymapDeps & NodeViewDeps & {
  /**
   * 편집기를 만들 때의 이 페이지 경로(breadcrumb 블록 · 8b-2) — 머리의 breadcrumb 과 같은 줄(`block/breadcrumb.ts`). 바뀌면 화면이
   * 메타 트랜잭션으로 넣는다(`setBreadcrumbTrail`). 없으면 경로 없이 그린다(검사).
   */
  readonly breadcrumbTrail?: () => BreadcrumbTrail | null
  /** 접속자 표시(AW-1) — 내 자리(캐럿의 블록 · 고른 블록 · 모드)가 바뀔 때. 없으면(검사 · 미리보기) 알리지 않는다. */
  readonly onLocalPresence?: (local: LocalPresence) => void
  /** 오류가 아닌 짧은 안내 — 제안 모드(SG-1)가 막은 편집의 까닭. 없으면 조용히 막는다. */
  readonly onNotice?: (message: string) => void
  /** 다른 참여자 · 되돌리기가 Y.Doc 에서 가져온 트랜잭션인가 — 제안 모드가 다시 쓰지 않는다(협업 편집기가 준다). */
  readonly isRemoteChange?: (tr: Transaction) => boolean
  /** 빈 줄에 "스페이스로 AI" 안내를 보일까(AI-2) — AI 를 쓸 수 있고 고칠 수 있을 때만. 없으면 보이지 않는다. */
  readonly aiHint?: () => boolean
}

export type CreateEditorOptions = {
  readonly mount: HTMLElement
  /** 에디터 상태 — Phase 0 편집기는 `createDocumentState`, 협업 편집기는 `collab/collab-editor.ts`. */
  readonly state: EditorState
  /** 물을 때마다 판단한다 — 협업 편집기는 권한 · 연결 상태에 따라 도중에 바뀐다(`view.setProps` 로 다시 묻게 한다). */
  readonly editable: () => boolean
  /** 상태를 만들 때 넘긴 것과 같아야 한다 — 키맵의 되돌리기 명령이 상태의 기록 플러그인과 짝이다. */
  readonly deps: EditorDeps
  readonly onTransaction: (view: EditorView, tr: Transaction) => void
}

/**
 * `baseKeymap` 에서 우리가 다시 정의한 키를 뺀다.
 *
 * `Enter`·`Backspace`·`Delete` 는 우리 규칙이 있고, `baseKeymap` 의
 * `joinBackward` 계열이 뒤에서 돌면 규칙이 거부한 병합을 **구조적으로** 해버린다.
 * 남기는 것은 `Mod-a`(전체 선택)뿐이다 — 나머지 글자 지우기는 브라우저의
 * contenteditable 이 처리하고 ProseMirror 가 DOM 변화를 읽어 반영한다.
 *
 * `Mod-a` 는 이제 우리 3단 확장(F-12-01)이 먼저 받는다. 여기 남은 것은 그 커맨드가
 * `false` 를 돌려줄 때(캐럿이 어느 블록에도 없을 때)의 폴백이다.
 */
function safeBaseKeymap(): Record<string, Command> {
  const kept: Record<string, Command> = {}
  for (const [key, command] of Object.entries(baseKeymap)) {
    if (key === 'Mod-a') kept[key] = command
  }
  return kept
}

/**
 * 클립보드에 실을 HTML. 스키마의 `toDOM` 을 그대로 쓴다.
 *
 * `DOMSerializer` 는 진짜 DOM 이 필요해서(`document`) 브라우저에서만 돈다. 순수
 * 부분(JSON · 평문)은 `block-clipboard.ts` 에 있고 DOM 없이 테스트된다.
 */
function clipboardHtml(blocks: readonly EditorBlock[], place: ClipboardPlace | null): string {
  const fragment = Fragment.fromArray(blocks.map(containerFor))
  const serialized = DOMSerializer.fromSchema(blockSchema).serializeFragment(fragment, { document })
  const wrapper = document.createElement('div')
  wrapper.append(serialized)
  // 페이지 링크(LB-1)는 글이 없는 원자라 바깥에 붙일 링크를 여기서 단다
  if (place !== null) {
    for (const el of wrapper.querySelectorAll('[data-page-id]')) {
      const a = document.createElement('a')
      a.href = linkPageUrl(location.origin, place.workspaceId, el.getAttribute('data-page-id') ?? '')
      a.textContent = '페이지 링크'
      el.append(a)
    }
  }
  return wrapper.innerHTML
}

/**
 * 편집 플러그인 — 되돌리기 기록 플러그인과 커서 플러그인은 뺀다. Phase 0 편집기와 협업 편집기가 **같은 목록**을 쓴다
 * (`createDocumentState` · `collab/collab-editor.ts`) — 두 벌이면 한쪽에만 플러그인이 붙는다.
 */
export function editingPlugins(deps: EditorDeps): Plugin[] {
  return [
    // 제안 모드(SG-1) — 입력 규칙보다 앞이다: 켜진 동안 친 글은 `# ` · `**` 까지 글로 제안한다(`suggestion-mode.ts`).
    suggestionModePlugin(),
    // 순서: 입력 규칙이 슬래시 메뉴보다 앞이어야 `# ` 같은 접두사가 먼저 잡힌다.
    inputRulesPlugin(),
    slashMenuPlugin(),
    // `@` 멘션 — 슬래시 메뉴와 같은 뼈대(`mention-menu.ts`). 후보 · 팝업은 화면이 한다.
    mentionMenuPlugin(),
    // `:` 커스텀 이모지(7c-3b) — 같은 뼈대(`emoji-menu.ts`). 후보 · 팝업은 화면이 한다.
    emojiMenuPlugin(),
    // 주소를 붙여넣으면 링크로 넣고 고르는 메뉴(EM-2) — 열린 범위만 쥔다. 판은 화면이 지연 로드한다.
    pasteUrlPlugin(),
    // 블록 선택 하이라이트(F-01-09). 상태는 `state.selection` 이 갖고 있고
    // 이 플러그인은 그리기만 한다.
    blockSelectionPlugin(),
    // 접속자 표시(AW-1) — 다른 사람이 있는 블록에 속성(노드 데코레이션)만 · 내 자리를 알린다
    presencePlugin(deps.onLocalPresence),
    // 이미지 · 파일 드롭·붙여넣기(F-01-15 · 이미지가 아니면 파일 블록 — F-1b)는 **클립보드 플러그인보다 앞**이다. 스크린샷을
    // 붙이면 파일과 HTML 이 같이 실려 오는 경우가 있어서, 뒤에 두면 HTML 경로가
    // 먼저 먹는다.
    imageDropPlugin(deps),
    // 복사·붙여넣기(F-01-10). 클립보드 HTML 은 스키마의 `toDOM` 으로 만든다 —
    // 화면에 그리는 것과 같은 규칙이라 따로 어긋날 자리가 없다.
    clipboardPlugin(deps, clipboardHtml),
    // 심플 테이블(Phase 2 1d) — 셀 사각 선택(끌기 · Shift+방향키) · 고른 셀 지우기 · 셀째 붙여넣기 · 모양이 틀린 표 고치기(`fixTables`).
    // 클립보드 플러그인 뒤다 — 셀 안에 우리 블록 묶음 · 글자를 붙이면 그쪽이 평문으로 먼저 받고, 표 HTML 은 이쪽으로 넘긴다.
    tableEditing(),
    // 캐럿이 있던 셀(TB-1) — 블록 메뉴의 '표'가 옮길 행 · 열을 정한다.
    tableCellMemoryPlugin(),
    tableColorsPlugin(),
    // 접힘(F-01-13). 편집기 DOM 에 속성을 직접 달면 PM 이 다시 그리며 지운다 —
    // 데코레이션으로만 그린다(`collapse-plugin.ts` 머리말).
    collapsePlugin(deps.isCollapsed),
    // 빈 토글 안내(TG-1) — 위젯 데코레이션. 읽기 전용 · 접힌 것은 CSS 가 숨긴다(`empty-toggle-plugin.ts`).
    emptyTogglePlugin(),
    // 코드 블록의 문법 강조(F-01-14 · 8a-3) — 데코레이션이다. 문서에 쓰지 않는다(`code-highlight.ts` 머리말).
    codeHighlightPlugin(),
    // 목차(F-01-16 · 8b-1) — 헤딩을 모아 목차 노드의 데코레이션에 싣는다. 문서에 쓰지 않는다(`toc-plugin.ts` 머리말).
    tocPlugin(),
    // 컬럼의 폭 · 폭 조절 손잡이(Phase 2 1c-2) — 데코레이션이다. 폭은 문서의 `format.column_ratio` 에서(`column-layout.ts`).
    columnLayoutPlugin(),
    // breadcrumb(F-01-16 · 8b-2) — 서버가 준 이 페이지의 경로를 breadcrumb 노드의 데코레이션에 싣는다(`breadcrumb-plugin.ts`).
    breadcrumbPlugin(() => deps.breadcrumbTrail?.() ?? null),
    // 페이지 안 찾기(F-07-05 · 10b) — 매칭을 데코레이션으로 그린다. 문서에 쓰지 않는다(`find-in-page.ts` 머리말).
    findPlugin(),
    // 편집기 위의 목록 메뉴(10d-3 · F-12-13) — 열려 있으면 루트가 그 목록과 지금 항목을 가리킨다(`combobox-a11y.ts` 머리말).
    comboboxPlugin(),
    // 빈 줄의 "스페이스로 AI" 안내(AI-2) — 노드 데코레이션의 속성 하나 · 글자는 CSS(`ai-trigger.ts`)
    aiHintPlugin(() => deps.aiHint?.() ?? false),
    // 멘션 · 수식의 서식을 attr 에 비춘다 — 협업 바인딩이 Y.Doc 에 싣는 것은 attr 뿐이다(`atom-marks.ts`).
    atomMarksPlugin(),
    // 동기화 블록(SB-1) — 안에 동기화 블록 · 하위 페이지 · 데이터베이스를 두는 로컬 편집을 막고, 자식 없는 원본에 빈 문단(`synced-block.ts`)
    syncedBlockPlugin({ isRemoteChange: deps.isRemoteChange, onNotice: deps.onNotice }),
    // id 스탬프는 마지막이다. 다른 플러그인이 만든 노드까지 훑어야 한다.
    blockIdPlugin(),
    // 번호 목록의 번호 · 모양(LN-1) — 데코레이션. 머리 물려받기가 블록 id 를 보므로 id 스탬프 뒤다(`list-marker-plugin.ts`).
    listMarkerPlugin(deps.isRemoteChange),
  ]
}

/**
 * 동기화 블록 사본의 그리기 플러그인(SB-3 · 정본 [보강 SB-0] ⑧ⓕ) — 데코레이션뿐이다(읽기 전용 사본도 단다). 토글 접힘 · 코드 강조 · 목차 · 컬럼 폭.
 */
export function copyDrawingPlugins(deps: EditorDeps): Plugin[] {
  return [collapsePlugin(deps.isCollapsed), emptyTogglePlugin(), codeHighlightPlugin(), tocPlugin(), columnLayoutPlugin(), listMarkerPlugin(deps.isRemoteChange)]
}

/**
 * 동기화 블록 사본의 편집 플러그인(SB-3 · ⑧ⓕ) — `editingPlugins` 에서 화면이 없는 것(`/` · `@` · `:` 메뉴 · 주소 붙여넣기 메뉴 · presence ·
 * 이미지 끌어 놓기 · breadcrumb · 찾기 · 목록 메뉴 · AI 안내 · 제안 모드)을 뺀 목록이다. 차례는 같다 — 여기와 위를 함께 고친다.
 */
export function copyEditingPlugins(deps: EditorDeps): Plugin[] {
  return [
    inputRulesPlugin(),
    blockSelectionPlugin(),
    clipboardPlugin(deps, clipboardHtml),
    tableEditing(),
    ...copyDrawingPlugins(deps),
    atomMarksPlugin(),
    syncedBlockPlugin({ isRemoteChange: deps.isRemoteChange, onNotice: deps.onNotice }),
    blockIdPlugin(),
  ]
}

/** 원자 블록(divider·image) 앞뒤에 캐럿을 둘 자리 · 드롭 위치 표시. 기록 플러그인 뒤에 둔다. */
export function cursorPlugins(): Plugin[] {
  return [gapCursor(), fileAwareDropCursor()]
}

/**
 * 끌어 놓을 자리 표시 — 단, **파일을 끄는 동안은 그리지 않는다**(FD-1 · F-01-15). 파일은 글자 사이가 아니라 블록 사이로 들어가고, 그 자리는
 * 블록 끌기와 같은 파란 가이드(`block-gutter.tsx`)가 보인다 — 얇은 선이 겹쳐 서면 두 곳을 가리킨다. 텍스트 · 블록 끌기에는 그대로다.
 * 기본 플러그인이 `dragover` 를 이름으로 불러 쓰므로(`this[name]`) 그 메서드만 감싼다.
 */
function fileAwareDropCursor(): Plugin {
  const base = dropCursor()
  const makeView = base.spec.view!
  return new Plugin({
    ...base.spec,
    view: (editorView) => {
      const inst = makeView(editorView) as unknown as { dragover: (event: DragEvent) => void }
      const original = inst.dragover.bind(inst)
      inst.dragover = (event) => {
        if (event.dataTransfer && Array.from(event.dataTransfer.types).includes('Files')) return
        original(event)
      }
      return inst as unknown as ReturnType<typeof makeView>
    },
  })
}

/** Phase 0 편집기의 상태 — 받은 문서를 편집 스키마로 열고 ProseMirror history 로 되돌린다. */
export function createDocumentState(doc: EditorDoc, deps: EditorDeps): EditorState {
  return EditorState.create({
    schema: blockSchema,
    doc: docToPm(doc),
    plugins: [...editingPlugins(deps), history(), ...cursorPlugins()],
  })
}

/** 편집기의 키 — 우리 키맵 다음에 `baseKeymap` 의 남은 것(`safeBaseKeymap`). 동기화 블록 사본의 중첩 편집기도 쓴다(SB-3). */
export function editorKeyHandler(deps: EditorKeymapDeps): (view: EditorView, event: KeyboardEvent) => boolean {
  const ourKeys = createKeydownHandler(deps)
  const baseKeys = keydownHandler(safeBaseKeymap())
  return (v, event) => ourKeys(v, event) || baseKeys(v, event)
}

export function createEditor(options: CreateEditorOptions): EditorView {
  const keys = editorKeyHandler(options.deps)
  const state = options.state

  // ⚠ **만들어지는 도중에 트랜잭션이 온다.** 협업 바인딩(`ySyncPlugin`)은 플러그인 뷰를 만들 때 Y.Doc 의 내용을 문서에
  //   넣으려고 곧바로 dispatch 한다 — 그 순간 아래 `view` 는 아직 대입 전이다(Phase 0 편집기는 생성 중 dispatch 가 없어
  //   드러나지 않았고, 협업 편집기를 붙이자 본문이 통째로 비어 보였다). ProseMirror 는 `this` 를 그 뷰로 부르므로
  //   대입 전에는 그것을 쓴다.
  let view: EditorView | null = null
  const created: EditorView = new EditorView(options.mount, {
    state,
    editable: options.editable,
    // ★ IME 게이트가 여기 하나뿐이다 — `createKeydownHandler` 내부.
    handleKeyDown: keys,
    // 글 속 링크의 Ctrl/Cmd + 클릭 · 가운데 클릭 = 새 탭(NV-3) — 브라우저는 편집 가능한 글 속의 링크를 열지 않는다
    handleDOMEvents: textLinkEvents,
    nodeViews: createNodeViews(options.deps),
    dispatchTransaction(tr) {
      const self = view ?? (this as unknown as EditorView)
      // 제안 모드(SG-1) — 켜져 있으면 편집을 제안으로 다시 쓰거나 막는다(입력의 길이 많아 결과를 여기 한 곳에서 본다). 꺼졌으면 그대로.
      const outcome = suggestTransaction(self.state, tr, options.deps.isRemoteChange)
      if ('blocked' in outcome) {
        options.deps.onNotice?.(SUGGEST_BLOCK_MESSAGE[outcome.blocked])
        return
      }
      self.updateState(self.state.apply(outcome.tr))
      options.onTransaction(self, outcome.tr)
    },
    attributes: {
      class: 'blk-editor',
      // 스크린리더가 "편집 가능한 문서 하나"로 읽는다. §7-4 가 단일
      // contenteditable 을 고른 이유 중 하나가 a11y 다.
      role: 'textbox',
      'aria-multiline': 'true',
      'aria-label': '페이지 본문',
    },
  })

  view = created
  return view
}
