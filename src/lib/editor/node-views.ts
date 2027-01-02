/**
 * 노드 뷰 — 체크박스 · 토글 화살표 · 이미지 · 하위 페이지 링크
 *
 * ProseMirror 의 `toDOM` 만으로는 **상호작용**을 만들 수 없다. 체크박스를
 * 누르고 토글을 접는 것은 DOM 이벤트를 받아 트랜잭션을 만드는 일이므로
 * 노드 뷰가 필요하다.
 *
 * React 노드 뷰를 쓰지 않는다. 여기서 필요한 것은 요소 하나와 클릭 핸들러이고,
 * React 를 끼우면 리렌더 경계를 관리해야 한다 — F-12-06 이 인용한 Tiptap 성능
 * 가이드가 정확히 그 반대를 권한다("에디터를 별도 컴포넌트로 격리해 리렌더를
 * 막아라"). 평범한 DOM 노드 뷰가 더 빠르고 더 단순하다.
 *
 * ⚠ 이 파일은 브라우저에서만 로드된다(`document` 를 쓴다).
 */

import type { InlinePreview, InlinePreviewSource } from '../database/inline-preview.ts'
import { asRecord, attrString } from './attr-read.ts'
import { dateMentionNodeView, type DateMentionViewDeps } from './date-mention-view.ts'
import type { Node as PmNode } from '@tiptap/pm/model'
import type { Decoration, EditorView, NodeView } from '@tiptap/pm/view'

import { BREADCRUMB_TYPE } from '../block/breadcrumb.ts'
import { CODE_TYPE } from '../block/code.ts'
import { EQUATION_TYPE } from '../block/equation.ts'
import { TOC_TYPE } from '../block/toc.ts'
import { breadcrumbNodeView, type BreadcrumbViewDeps } from './breadcrumb-view.ts'
import { codeNodeView, type CodeViewDeps } from './code-view.ts'
import { equationNodeView, type EquationViewDeps } from './equation-view.ts'
import { buttonNodeView, type ButtonViewDeps } from './button-view.ts'
import { BUTTON_TYPE } from '../block/button.ts'
import { inlineEquationNodeView, type InlineEquationViewDeps } from './inline-equation-view.ts'
import { imageNodeView, type ImageViewDeps } from './image-view.ts'
import { audioNodeView, bookmarkNodeView, fileNodeView, pdfNodeView, videoNodeView } from './lazy-block-views.ts'
import type { AudioViewDeps } from './audio-view.ts'
import { containerIdAt } from './node-view-dom.ts'
import type { PdfViewDeps } from './pdf-view.ts'
import type { BookmarkViewDeps } from './bookmark-view.ts'
import type { FileViewDeps } from './file-view.ts'
import type { VideoViewDeps } from './video-view.ts'
import { embedNodeView, type EmbedViewDeps } from './embed-view.ts'
import { customEmojiIdOf, customEmojiText, mentionDisplay, mentionTargetOf, type EmojiLabel } from './mention-label.ts'
import { pageIconElement } from './page-icon-dom.ts'
import { customEmojiImagePath, DATABASE_GLYPH, type PageIcon } from '../block/page-icon.ts'
import { releaseToTextCommand } from './block-selection.ts'
import { nodeNameOf } from './schema.ts'
import { tableNodeView } from './table-view.ts'
import { tocNodeView, type TocViewDeps } from './toc-view.ts'
import { paintBlockColor } from './paint-block-color.ts'
import { headingLevel, isToggleHeadingNode } from './toggle-heading.ts'
import type { HeadingType } from '../block/types.ts'
import { calloutNodeView, type CalloutViewDeps } from './callout-view.ts'
import { aiBlockNodeView, type AiBlockViewDeps } from './ai-block-view.ts'
import { AI_BLOCK_TYPE } from '../block/ai-block.ts'
import { SYNCED_BLOCK_TYPE } from '../block/synced-block.ts'
import { LINK_TO_PAGE_TYPE, linkedPageIdOf } from '../block/link-to-page-block.ts'
import { selectBlockAt, syncedBlockNodeView, type SyncedBlockViewDeps } from './synced-block-view.ts'
import type { InlineDatabaseHost } from './inline-database-host.ts'
import { atomLinkClick } from '../nav/link-click.ts'

export type NodeViewDeps = ImageViewDeps & FileViewDeps & VideoViewDeps & AudioViewDeps & PdfViewDeps & BookmarkViewDeps & EmbedViewDeps & CodeViewDeps & TocViewDeps & BreadcrumbViewDeps & EquationViewDeps & InlineEquationViewDeps & ButtonViewDeps & CalloutViewDeps & AiBlockViewDeps & SyncedBlockViewDeps & DateMentionViewDeps & {
  isCollapsed: (blockId: string) => boolean
  toggleCollapsed: (blockId: string) => void
  /** 하위 페이지로 이동. */
  openPage: (pageId: string) => void
  /**
   * 인라인 데이터베이스(I-2)를 연다 — 데이터베이스 화면으로. 없으면(읽기 전용 미리보기 · 검사) 단추가 꺼진다.
   */
  openDatabase?: (databaseId: string) => void
  /**
   * 인라인 데이터베이스의 미리보기(I-3) — 그 데이터베이스의 첫 뷰(탭에서 골랐으면 그 뷰)를 읽어 본문 안의 작은 표로(`inline-preview.ts`). 못 읽으면 null.
   * 없으면(읽기 전용 미리보기 · 검사) 표를 그리지 않는다.
   */
  inlineDatabasePreview?: InlinePreviewSource
  /**
   * 본문 안의 표의 자리(IB-1b · `inline-database-host.ts`) — 있으면 미리보기 대신 데이터베이스 화면의 표가 그 상자에 선다. 없으면(읽기 전용
   * 미리보기 · 동기화 블록의 사본 · 검사) 미리보기뿐이다.
   */
  inlineDatabase?: Pick<InlineDatabaseHost, 'attach'>
  /**
   * 인라인 데이터베이스의 구조 잠금을 잠그거나 푼다(LO-1 · 7f-2) — 성공하면 true. 없으면(읽기 전용 미리보기 · 검사) 단추를 세우지 않는다.
   * 판정은 서버가 한다(구조를 고칠 수 있는 사람 — 미리보기가 `lock.canToggle` 로 알려 준다).
   */
  setDatabaseLock?: (databaseId: string, locked: boolean) => Promise<boolean>
  /**
   * 하위 페이지 참조의 제목 — 볼 수 있으면 평문, 볼 수 없으면 `null`, 모르면 `undefined`. 참조 노드는 제목을 싣지 않는다
   * (`schema.ts`) — 서버가 권한으로 거른 맵에서 읽는다(`loadPageBody` 의 `pageRefTitles`).
   */
  pageRefTitle: (pageId: string) => string | null | undefined
  /**
   * 본문 안의 데이터베이스 참조의 모양(TI-1) — `true` 펼친 표 · `false` 링크 한 줄(`database.is_inline`) · `undefined` 모른다. 참조 노드에는 모양이 없다 — 서버가
   * 권한으로 거른 맵에서 읽는다. **모르면 표를 펴지 않고 이름 줄만 그린다**(표가 잠깐 펼쳐졌다 접히지 않게 — 맵이 채워지면 그때 편다). 없으면(미리보기 · 검사) 모르는 것이다.
   */
  databaseInline?: (databaseId: string) => boolean | undefined
  /**
   * 멘션 노드가 그릴 이름 — 사람이면 이름, 페이지면 제목. 볼 수 없거나 없으면 `null`, 모르면 `undefined`. 노드에는 id 뿐이다
   * (정본 §3.9 `link_edge` 절) — 서버가 권한으로 거른 맵에서 읽는다(`block/mention-candidates.ts` `loadMentionLabels`).
   */
  mentionLabel: (kind: 'user' | 'page' | 'group', id: string) => string | null | undefined
  /**
   * 커스텀 이모지 멘션(7c-3a)이 그릴 이름 — 이 워크스페이스의 것이면 `{ name, deleted }`(지운 것도), 아니면 `null`, 모르면 `undefined`.
   * 노드에는 id 뿐이다 — 서버의 이름 맵(`loadMentionLabels` 의 `emoji` · 정본 §3.4 [보강] 커스텀 이모지 ⑦).
   */
  emojiLabel: (id: string) => EmojiLabel | null | undefined
  /**
   * 하위 페이지 참조 · 페이지 멘션이 그릴 아이콘(8c-2) — 없거나 모르면 null(기본 글리프). 노드에는 없다(정본 §3.4 [보강] 페이지 아이콘
   * ③) — 서버가 제목과 같은 권한 필터로 준 맵에서 읽는다(볼 수 있고 아이콘이 있는 것만).
   */
  pageIcon: (pageId: string) => PageIcon | null
  /** 페이지 멘션 칩 뒤의 "✓"(VF-4) — 검증된 페이지만(만료는 조용히). 없으면 그리지 않는다. */
  pageVerified?: (pageId: string) => boolean
  /** 페이지 멘션이 가리키는 id 가 데이터베이스인가(DM-1) — 맞으면 칩이 표 글리프 · `/db/` 주소 · `openDatabase` 로 간다. 없으면 모두 페이지. */
  mentionIsDatabase?: (id: string) => boolean
  /**
   * 페이지 · 데이터베이스의 앱 안 주소(NV-3 · 정본 §3.9 [보강 NV-0] ⑪ [NV-3 고침]) — 있으면 노드 뷰의 링크(멘션 칩 · 하위 페이지 · 인라인
   * 데이터베이스 · 미리보기 표)가 진짜 `<a href>` 다(`Ctrl/Cmd` · 가운데 클릭 = 새 탭 · `Shift` = 새 창 — 브라우저가 한다). 없으면(버전
   * 미리보기 · 오프라인 · 검사) 전처럼 단추 — 옮겨 가지 않는다.
   */
  linkHref?: (kind: 'page' | 'database', id: string) => string
}

/**
 * 원자 링크의 누르기(NV-3) — 그냥 누르면 막고 앱 안(`open`), 보조 키 · 가운데 단추는 브라우저의 것(`atomLinkClick`). 왼쪽 단추의 mousedown 만
 * 막는다 — 누르는 순간 캐럿 · 포커스를 옮기지 않게(다른 노드 뷰와 같은 모양). 가운데 단추는 막지 않는다(브라우저의 새 탭). 끌기는 끈다 —
 * 링크를 끌면 주소가 끌려 나가 편집기의 끌기와 엉킨다. 칩 · 블록의 링크는 스스로 탭 순서를 정한다(부르는 쪽).
 */
function bindAtomLink(link: HTMLAnchorElement, href: string, open: () => void): void {
  link.href = href
  link.draggable = false
  link.addEventListener('mousedown', (event) => {
    if (event.button === 0) event.preventDefault()
  })
  link.addEventListener('click', (event) => {
    if (atomLinkClick(event) !== 'in-app') return
    event.preventDefault()
    open()
  })
}

/** 페이지 · 데이터베이스로 가는 줄 — 주소를 알면 진짜 링크(`bindAtomLink`), 모르면 전처럼 단추(그냥 누르기만). */
function atomLinkElement(href: string | undefined, open: () => void): HTMLAnchorElement | HTMLButtonElement {
  if (href !== undefined) {
    const link = document.createElement('a')
    bindAtomLink(link, href, open)
    return link
  }
  const button = document.createElement('button')
  button.type = 'button'
  button.addEventListener('mousedown', (event) => event.preventDefault())
  button.addEventListener('click', open)
  return button
}

/** 볼 수 없는 자리 — 링크가 아니다(주소를 싣지 않는다 · 열어도 404 다). */
function deniedLinkElement(className: string): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = className
  button.textContent = '접근 권한 없음'
  button.disabled = true
  button.classList.add('blk-page-link-denied')
  button.addEventListener('mousedown', (event) => event.preventDefault())
  return button
}

/**
 * to_do — 체크박스.
 *
 * 체크박스는 `contentEditable=false` 여야 한다. 그러지 않으면 캐럿이 그 안으로
 * 들어가고 사용자가 체크박스 "안에" 타이핑하려 한다.
 */
function todoNodeView(node: PmNode, view: EditorView, getPos: () => number | undefined): NodeView {
  const dom = document.createElement('li')
  dom.className = 'blk blk-to_do'
  dom.dataset.blockType = 'to_do'
  dom.setAttribute('role', 'listitem')
  // 블록 색(10n-53) — toDOM 이 다는 `data-color` 를 직접 단다. 빠뜨려서 색이 저장만 되고 보이지 않았다
  paintBlockColor(dom, node)

  const box = document.createElement('input')
  box.type = 'checkbox'
  box.className = 'blk-checkbox'
  box.contentEditable = 'false'
  box.checked = Boolean((node.attrs.props as { checked?: boolean })?.checked)

  const content = document.createElement('span')
  content.className = 'blk-text'

  box.addEventListener('mousedown', (event) => {
    // mousedown 을 막지 않으면 클릭이 selection 을 옮겨 체크가 씹힌다.
    event.preventDefault()
  })
  box.addEventListener('click', (event) => {
    // 브라우저가 스스로 체크를 바꾸지 않게 막는다 — 읽기 전용 · 제안 모드처럼 편집이 막히면 화면만 바뀐다. 그런데 막은 클릭은
    // **처리기가 끝난 뒤** 브라우저가 체크를 되돌린다 — 그 사이 dispatch 로 `update` 가 새 값을 걸어도 지워져 저장된 값과 화면이
    // 어긋났다(체크하면 곧바로 풀려 보였다 · 새로 고치면 체크). 그래서 되돌림이 끝난 뒤 문서의 값으로 다시 맞춘다.
    event.preventDefault()
    setTimeout(() => {
      const at = getPos()
      const now = at === undefined ? null : view.state.doc.nodeAt(at)
      if (now?.type.name === 'to_do') box.checked = Boolean((now.attrs.props as { checked?: boolean })?.checked)
    }, 0)
    // 읽기 전용이면 쓰지 않는다 — 읽기 전용 연결의 편집은 서버가 거부하고 편집기가 본문을 버리고 다시 연다(오류 배너). 노드 뷰는
    // 편집 가능 여부가 바뀌어도 다시 만들어지지 않으므로 누르는 순간에 묻는다(8a-2 가 찾은 옛 구멍).
    if (!view.editable) return
    const pos = getPos()
    if (pos === undefined) return
    const current = view.state.doc.nodeAt(pos)
    if (!current) return
    const props = { ...(current.attrs.props as Record<string, unknown>) }
    props.checked = !props.checked
    view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, props }))
  })

  dom.append(box, content)

  return {
    dom,
    contentDOM: content,
    update: (updated) => {
      if (updated.type.name !== 'to_do') return false
      box.checked = Boolean((updated.attrs.props as { checked?: boolean })?.checked)
      paintBlockColor(dom, updated)
      return true
    },
    // 체크박스 클릭은 ProseMirror 가 아니라 우리가 처리한다.
    stopEvent: (event) => event.target === box,
    ignoreMutation: (mutation) => mutation.target === box || box.contains(mutation.target),
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * toggle — 접기 화살표.
 *
 * 접힘 상태는 **문서에 없다**(F-01-13: 뷰어별 상태). 그래서 밖에서 받고,
 * 여기서는 화살표 방향과 `data-collapsed` 만 반영한다. 실제로 자식을 숨기는
 * 것은 CSS 다 — DOM 에서 빼면 ProseMirror 의 위치 계산이 깨진다.
 */
function toggleNodeView(
  node: PmNode,
  view: EditorView,
  getPos: () => number | undefined,
  deps: NodeViewDeps,
): NodeView {
  const dom = document.createElement('div')
  dom.className = 'blk blk-toggle'
  dom.dataset.blockType = 'toggle'
  paintBlockColor(dom, node)

  const { arrow, sync } = toggleArrow(view, getPos, deps)

  const content = document.createElement('div')
  content.className = 'blk-text'

  dom.append(arrow, content)
  sync()

  return {
    dom,
    contentDOM: content,
    update: (updated) => {
      if (updated.type.name !== 'toggle') return false
      sync()
      paintBlockColor(dom, updated)
      return true
    },
    stopEvent: (event) => event.target === arrow,
    ignoreMutation: (mutation) => mutation.target === arrow,
  }
}

/**
 * 토글 제목 · 제목 — TH-1 (F-01-13).
 *
 * 보통 제목은 스키마의 `toDOM` 과 같은 `<hN class="blk blk-heading_N">` 한 겹이다(왼쪽 끝이 움직이지 않는다). 토글 제목은 토글과 같은
 * 화살표 + `<hN class="blk-text">` 이다 — 접힘 · 자식 숨기기는 토글과 같은 길(`collapse-plugin.ts` · CSS). 토글이 되고 풀리는 것은
 * 속성(`is_toggleable`)이 바뀌는 일이라 `update` 가 거절해 새로 그린다.
 */
function headingNodeView(
  node: PmNode,
  view: EditorView,
  getPos: () => number | undefined,
  deps: NodeViewDeps,
): NodeView {
  const type = node.type.name as HeadingType // 등록이 제목 세 노드에만 건다(`createNodeViews`)
  const tag = `h${headingLevel(type)}`
  const toggleable = isToggleHeadingNode(node)

  if (!toggleable) {
    const dom = document.createElement(tag)
    dom.className = `blk blk-${type}`
    dom.dataset.blockType = type
    paintBlockColor(dom, node)
    let current = node
    return {
      dom,
      contentDOM: dom,
      // 스키마가 그리던 때와 같다 — 속성이 바뀌면 다시 그린다(토글 제목이 되면 위의 모양으로)
      update: (updated) => {
        if (!updated.sameMarkup(current)) return false
        current = updated
        return true
      },
    }
  }

  const dom = document.createElement('div')
  dom.className = `blk blk-${type} blk-toggle-heading`
  dom.dataset.blockType = type
  dom.dataset.toggleable = 'true'
  paintBlockColor(dom, node)

  const { arrow, sync } = toggleArrow(view, getPos, deps)
  const content = document.createElement(tag)
  content.className = 'blk-text'

  dom.append(arrow, content)
  sync()

  return {
    dom,
    contentDOM: content,
    update: (updated) => {
      if (updated.type.name !== type || !isToggleHeadingNode(updated)) return false
      sync()
      paintBlockColor(dom, updated)
      return true
    },
    stopEvent: (event) => event.target === arrow,
    ignoreMutation: (mutation) => mutation.target === arrow,
  }
}

/** 토글 · 토글 제목의 접기 화살표 — 상태는 밖(`deps`)에 있고 여기는 방향만 그린다. */
function toggleArrow(
  view: EditorView,
  getPos: () => number | undefined,
  deps: NodeViewDeps,
): { readonly arrow: HTMLButtonElement; readonly sync: () => void } {
  const arrow = document.createElement('button')
  arrow.type = 'button'
  arrow.className = 'blk-toggle-arrow'
  arrow.contentEditable = 'false'
  arrow.setAttribute('aria-label', '접기/펼치기')
  // 채운 삼각형(아래를 가리킨다) — 접힌 방향은 CSS 가 돌린다(`aria-expanded='false'` · 디자인-4a). 노션의 그림이 아니라 단순한 도형이다.
  const caret = document.createElementNS(SVG_NS, 'svg')
  caret.setAttribute('viewBox', '0 0 16 16')
  caret.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(SVG_NS, 'path')
  shape.setAttribute('d', 'M2.5 4.75h11L8 12.25z')
  caret.append(shape)
  arrow.append(caret)

  const sync = (): void => {
    const id = containerIdAt(view, getPos)
    const collapsed = id !== '' && deps.isCollapsed(id)
    arrow.setAttribute('aria-expanded', String(!collapsed))
  }

  arrow.addEventListener('mousedown', (event) => event.preventDefault())
  arrow.addEventListener('click', () => {
    const id = containerIdAt(view, getPos)
    if (id !== '') deps.toggleCollapsed(id)
    sync()
  })

  return { arrow, sync }
}

/** page_ref — 하위 페이지 링크. */
function pageRefNodeView(
  node: PmNode,
  view: EditorView,
  getPos: () => number | undefined,
  deps: NodeViewDeps,
): NodeView {
  const dom = document.createElement('div')
  dom.className = 'blk blk-page-ref'

  // 제목은 노드에 없다 — 권한으로 거른 맵에서 읽는다. 볼 수 없는 페이지는 자리만 보이고 열리지 않는다(열어도 404 다 — 주소도 싣지 않는다).
  const id = containerIdAt(view, getPos)
  const title = deps.pageRefTitle(id)
  if (title === null) {
    // 볼 수 없는 페이지 — 아이콘도 없다(서버가 주지 않는다 · 자리만).
    dom.append(deniedLinkElement('blk-page-link'))
    return { dom, stopEvent: () => true }
  }
  // 진짜 링크(NV-3) — 그냥 누르면 앱 안 · Ctrl/Cmd · 가운데 클릭은 새 탭(브라우저). 누르는 순간의 자리로 다시 묻는다(노드가 옮겨졌을 수 있다).
  const link = atomLinkElement(id === '' ? undefined : deps.linkHref?.('page', id), () => {
    const at = containerIdAt(view, getPos)
    if (at !== '' && deps.pageRefTitle(at) !== null) deps.openPage(at)
  })
  link.className = 'blk-page-link'
  // 아이콘(8c-2) — 없으면 기본 글리프(페이지로 가는 줄). 아직 모르는 참조(`undefined`)도 글리프로 자리를 지킨다.
  const icon = pageIconElement(title === undefined ? null : deps.pageIcon(id), { fallback: true, className: 'blk-page-icon', workspaceId: deps.workspaceId })
  if (icon !== null) link.append(icon)
  link.append(title === undefined ? '하위 페이지' : title || '제목 없음')

  dom.append(link)
  return { dom, stopEvent: () => true }
}

/**
 * link_to_page — 페이지 링크(LB-1 · F-02-13). 하위 페이지 줄과 같은 모양에 아이콘 오른쪽 아래의 `↗`. 이름 · 아이콘은 **멘션의 길**로 푼다
 * (`mentionLabel` — 하위 페이지의 지도는 이 페이지의 자식만 안다). 볼 수 없는 대상(없음 · 휴지통 · 권한 없음 — 가르지 않는다)은 이름 · 아이콘 ·
 * 주소 없이 멘션과 같은 글이고 눌리지 않는다. 대상이 바뀌면 속성이 달라져 노드 뷰가 새로 만들어진다.
 */
function linkToPageNodeView(node: PmNode, deps: NodeViewDeps): NodeView {
  const dom = document.createElement('div')
  dom.className = 'blk blk-link-to-page'
  const id = linkedPageIdOf(asRecord(node.attrs.props))
  const label = id === null ? null : deps.mentionLabel('page', id)
  if (id === null || label === null) {
    const denied = deniedLinkElement('blk-page-link')
    denied.textContent = mentionDisplay('page', null).text
    dom.append(denied)
    return { dom, stopEvent: () => true }
  }
  dom.dataset.pageId = id
  const isDb = deps.mentionIsDatabase?.(id) === true
  const link = atomLinkElement(deps.linkHref?.(isDb ? 'database' : 'page', id), () => {
    if (deps.mentionLabel('page', id) === null) return
    if (isDb && deps.openDatabase !== undefined) deps.openDatabase(id)
    else deps.openPage(id)
  })
  link.className = 'blk-page-link'
  const holder = document.createElement('span')
  holder.className = 'blk-link-icon'
  const icon = pageIconElement(label === undefined ? null : deps.pageIcon(id), {
    fallback: true,
    className: 'blk-page-icon',
    workspaceId: deps.workspaceId,
    ...(isDb ? { glyph: DATABASE_GLYPH } : {}),
  })
  if (icon !== null) holder.append(icon)
  const mark = document.createElement('span')
  mark.className = 'blk-link-mark'
  mark.setAttribute('aria-hidden', 'true')
  mark.textContent = '↗'
  holder.append(mark)
  link.append(holder, mentionDisplay('page', label).text)
  dom.append(link)
  return { dom, stopEvent: () => true }
}

/**
 * database_ref — 인라인 데이터베이스(26번 트랙 I-2 · 정본 §3.5 [보강 I-1]). 하위 페이지 링크와 같은 규칙이다: 이름 · 아이콘은 노드에 없고
 * 권한으로 거른 맵(하위 페이지와 같은 맵 — 서버의 `pageRefLabelsOf` 가 데이터베이스도 싣는다)에서 읽는다. 볼 수 없으면 자리만("접근 권한
 * 없음") · 누르면 데이터베이스 화면으로. 그 아래에 뷰를 바로 쓰는 표로 세우거나(IB-1b — `inline-database-host.ts`), 세울 수 없으면 처음 몇 행을
 * 읽기 전용 표로 그린다(I-3 — 화면에 들 때 읽는다 · `inline-preview.ts`).
 */
function databaseRefNodeView(
  node: PmNode,
  view: EditorView,
  getPos: () => number | undefined,
  deps: NodeViewDeps,
): NodeView {
  const dom = document.createElement('div')
  dom.className = 'blk blk-database-ref'

  const id = containerIdAt(view, getPos)
  const title = deps.pageRefTitle(id)
  // 펼친 표인가(TI-1) — 링크 한 줄이거나 모르면 이름 줄만 그린다(표를 읽지 않는다 · 호스트에 붙지 않는다 · 하위 페이지 참조와 같은 한 줄)
  const expanded = deps.databaseInline?.(id) === true
  dom.dataset.shape = deps.databaseInline?.(id) === undefined ? 'unknown' : expanded ? 'table' : 'line'
  if (title === null) dom.append(deniedLinkElement('blk-database-link'))
  else {
    // 진짜 링크(NV-3) — 열 길(`openDatabase`)과 주소가 함께 있을 때만. 열 길이 없으면(읽기 전용 미리보기 · 검사) 꺼진 단추 그대로
    const opens = deps.openDatabase !== undefined
    const link = atomLinkElement(opens && id !== '' ? deps.linkHref?.('database', id) : undefined, () => {
      const at = containerIdAt(view, getPos)
      if (at !== '' && deps.pageRefTitle(at) !== null) deps.openDatabase?.(at)
    })
    link.className = 'blk-database-link'
    if (!opens && link instanceof HTMLButtonElement) link.disabled = true
    // 아이콘 — 데이터베이스의 것(없으면 표 글리프). 아직 모르는 참조(`undefined`)도 글리프로 자리를 지킨다.
    const icon = title === undefined ? null : pageIconElement(deps.pageIcon(id), { fallback: false, className: 'blk-page-icon', workspaceId: deps.workspaceId })
    if (icon !== null) link.append(icon)
    else {
      const glyph = document.createElement('span')
      glyph.className = 'blk-database-glyph'
      glyph.setAttribute('aria-hidden', 'true')
      glyph.textContent = '▦'
      link.append(glyph)
    }
    link.append(title === undefined ? '데이터베이스' : title || '제목 없는 데이터베이스')
    dom.append(link)
  }

  // 본문 안의 표(I-3) — 볼 수 있을 때만 · 화면에 들 때 한 번 읽는다(04 F-04-14 *"뷰포트 진입 시에만 쿼리"* — 한 페이지에 여럿이면 다 읽지 않는다)
  let observer: IntersectionObserver | null = null
  const source = deps.inlineDatabasePreview
  if (title !== null && expanded && source !== undefined && id !== '') {
    const box = document.createElement('div')
    box.className = 'blk-database-preview'
    dom.append(box)
    // 이미 읽은 것이 있으면 곧바로 — 맵이 바뀌어 노드 뷰가 다시 만들어질 때 표가 비었다 다시 차지 않게
    const showKnown = (into: HTMLElement, viewId: string | null): void => {
      const known = source.peek(id, viewId)
      if (known !== undefined) renderInlinePreview(into, known, id, deps, viewId)
      else {
        into.dataset.state = 'loading'
        into.textContent = '불러오는 중…'
      }
    }
    if (deps.inlineDatabase !== undefined) {
      // 데이터베이스 화면의 표가 선다(IB-1b) — 표는 이 노드 뷰의 것이 아니라 빌려 온 것이다(`inline-database-host.ts`). 미리보기는 떨어지는 길이다.
      const detach = deps.inlineDatabase.attach(id, {
        box,
        preview: (into, viewId, live) => {
          showKnown(into, viewId)
          void source.load(id, viewId).then((preview) => {
            if (live()) renderInlinePreview(into, preview, id, deps, viewId)
          })
        },
        leave: () => {
          if (selectBlockAt(view, getPos)) view.focus()
        },
        release: () => void releaseToTextCommand()(view.state, view.dispatch.bind(view)),
      })
      return {
        dom,
        stopEvent: () => true,
        // React 가 그리는 표의 바뀜 — 편집기가 이 블록을 다시 그릴 까닭이 아니다
        ignoreMutation: () => true,
        // 골라져도 `draggable` 을 달지 않는다(편집기의 기본은 단다) — 달면 입력칸 안에서 글을 끌어 고르는 것이 블록 끌기가 된다(재 봤다).
        // 블록은 왼쪽 핸들로 옮긴다(포인터로 — `block-gutter.tsx`)
        selectNode: () => dom.classList.add('ProseMirror-selectednode'),
        deselectNode: () => dom.classList.remove('ProseMirror-selectednode'),
        destroy: detach,
      }
    }
    showKnown(box, null)
    const start = (): void => {
      void source.load(id).then((preview) => renderInlinePreview(box, preview, id, deps))
    }
    if (typeof IntersectionObserver === 'undefined') start()
    else {
      observer = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          observer?.disconnect()
          start()
        }
      })
      observer.observe(box)
    }
  }
  return { dom, stopEvent: () => true, destroy: () => observer?.disconnect() }
}

/**
 * 미리보기 표를 그린다 — 머리 · 행(제목을 누르면 그 행 페이지) · 더 보기(데이터베이스 화면) · 비었으면 그렇다고 · 못 읽으면 그렇다고. 탭에서 고른 뷰의
 * 것(`viewId` · IB-2a)이면 "더 보기" 는 그리지 않는다 — 그 아래에 그 뷰를 여는 링크가 선다(`inline-database.tsx`).
 */
function renderInlinePreview(box: HTMLElement, preview: InlinePreview | null, databaseId: string, deps: NodeViewDeps, viewId: string | null = null): void {
  box.replaceChildren()
  if (preview === null) {
    box.dataset.state = 'error'
    box.textContent = '표를 불러오지 못했습니다'
    return
  }
  box.dataset.state = 'ready'
  // 구조 잠금(LO-1) — 잠겼으면 누구에게나 "잠김" · 구조를 고칠 수 있는 사람에게는 잠그기 · 풀기 단추(+ "OOO 님이 잠금 · …")
  const lock = preview.lock
  if (lock !== undefined && (lock.locked || lock.canToggle)) {
    const bar = document.createElement('div')
    bar.className = 'blk-database-lock'
    bar.dataset.testid = 'inline-db-lock-bar'
    if (lock.locked) {
      const mark = document.createElement('span')
      mark.className = 'blk-database-locked'
      mark.dataset.testid = 'inline-db-locked'
      mark.title = '잠긴 데이터베이스 — 속성 · 뷰 · 템플릿 · 이름을 고칠 수 없습니다(행과 값은 고칩니다)'
      mark.textContent = lock.note === null ? '🔒 잠김' : `🔒 잠김 · ${lock.note}`
      bar.append(mark)
    }
    const set = deps.setDatabaseLock
    if (lock.canToggle && set !== undefined) {
      const toggle = document.createElement('button')
      toggle.type = 'button'
      toggle.className = 'blk-database-lock-toggle'
      toggle.dataset.testid = 'inline-db-lock-toggle'
      toggle.textContent = lock.locked ? '잠금 풀기' : '잠그기'
      toggle.addEventListener('mousedown', (event) => event.preventDefault())
      toggle.addEventListener('click', () => {
        toggle.disabled = true
        void set(databaseId, !lock.locked).then((ok) => {
          const source = deps.inlineDatabasePreview
          if (!ok || source === undefined) {
            toggle.disabled = false
            if (!ok) toggle.textContent = '바꾸지 못했습니다'
            return
          }
          source.invalidate(databaseId)
          void source.load(databaseId).then((next) => renderInlinePreview(box, next, databaseId, deps))
        })
      })
      bar.append(toggle)
    }
    box.append(bar)
  }
  if (preview.rows.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'blk-database-empty'
    empty.textContent = '비어 있습니다'
    box.append(empty)
    return
  }
  const table = document.createElement('table')
  table.className = 'blk-database-table'
  const head = document.createElement('tr')
  for (const name of preview.headers) {
    const th = document.createElement('th')
    th.textContent = name
    head.append(th)
  }
  const thead = document.createElement('thead')
  thead.append(head)
  const tbody = document.createElement('tbody')
  for (const row of preview.rows) {
    const tr = document.createElement('tr')
    tr.dataset.rowId = row.id
    row.cells.forEach((text, i) => {
      const td = document.createElement('td')
      if (i === preview.openAt) {
        // 제목 칸을 누르면 그 행 페이지 — 행도 페이지다. 진짜 링크(NV-3 — Ctrl/Cmd · 가운데 클릭은 새 탭)
        const open = atomLinkElement(deps.linkHref?.('page', row.id), () => deps.openPage(row.id))
        open.className = 'blk-database-row-open'
        open.textContent = text
        td.append(open)
      } else td.textContent = text
      tr.append(td)
    })
    tbody.append(tr)
  }
  table.append(thead, tbody)
  box.append(table)
  if (preview.more && viewId === null) {
    const opens = deps.openDatabase !== undefined
    const more = atomLinkElement(opens ? deps.linkHref?.('database', databaseId) : undefined, () => deps.openDatabase?.(databaseId))
    more.className = 'blk-database-more'
    more.textContent = '더 보기 — 데이터베이스 열기'
    if (more instanceof HTMLButtonElement) more.disabled = !opens
    box.append(more)
  }
}

/**
 * mention — 사람 · 페이지 칩. 이름은 노드에 없다(`schema.ts` — `plainText` 는 비어 있다). 권한으로 거른 맵에서 읽고,
 * 볼 수 없는 페이지는 자리만 보이고 열리지 않는다(하위 페이지 참조와 같은 규칙 · §3.2-22).
 */
function mentionNodeView(node: PmNode, view: EditorView, getPos: () => number | undefined, deps: NodeViewDeps): NodeView {
  const emojiId = customEmojiIdOf(node.attrs.mention)
  if (emojiId !== null) return customEmojiNodeView(emojiId, deps)
  // 날짜 멘션(RM-1) — 라벨은 그 자리에서 만들고 누르면 고르개(망가진 attr 은 `plainText` 나 "날짜" 로 그린다)
  if (asRecord(node.attrs.mention).type === 'date') return dateMentionNodeView(node, view, getPos, deps)
  const target = mentionTargetOf(node.attrs.mention)
  if (target === null) {
    // 그 밖에 아직 그리지 않는 멘션 — 저장된 평문이 있으면 그것, 없으면 표식만.
    const dom = document.createElement('span')
    dom.className = 'blk-mention'
    dom.contentEditable = 'false'
    dom.textContent = attrString(node, 'plainText') || '@'
    return { dom, stopEvent: () => true }
  }
  // 글자는 목차의 줄과 같은 규칙이다(`mention-label.ts`). 페이지 칩은 그 앞에 아이콘(8c-2 — 볼 수 없으면 없다).
  const label = deps.mentionLabel(target.kind, target.id)
  const shown = mentionDisplay(target.kind, label)
  // 볼 수 있는 페이지 칩은 진짜 링크(NV-3) — 주소를 알 때만. 볼 수 없는 칩 · 사람 칩은 링크가 아니다(주소를 싣지 않는다).
  const isDb = target.kind === 'page' && deps.mentionIsDatabase?.(target.id) === true
  const href = target.kind === 'page' && !shown.denied ? deps.linkHref?.(isDb ? 'database' : 'page', target.id) : undefined
  const dom = document.createElement(href === undefined ? 'span' : 'a')
  dom.className = 'blk-mention'
  dom.contentEditable = 'false'
  dom.dataset.mentionKind = target.kind
  dom.dataset.mentionId = target.id
  if (target.kind === 'page' && !shown.denied) {
    const icon = pageIconElement(label === undefined ? null : deps.pageIcon(target.id), {
      fallback: true,
      className: 'blk-page-icon',
      workspaceId: deps.workspaceId,
      ...(isDb ? { glyph: DATABASE_GLYPH } : {}),
    })
    if (icon !== null) dom.append(icon)
  }
  if (isDb) dom.dataset.mentionDatabase = 'true'
  dom.append(shown.text)
  if (target.kind === 'page' && !shown.denied && deps.pageVerified?.(target.id) === true) {
    const mark = document.createElement('span')
    mark.dataset.testid = 'mention-verified'
    mark.title = '검증됨'
    mark.textContent = ' ✓'
    dom.append(mark)
  }
  if (target.kind === 'user' || target.kind === 'group') {
    // 그룹 멘션(GM-1 · GM-2) — 사람 칩 위에 배경만 더한다(`blk-mention-group` · `data-mention-kind="group"`) · `@그룹이름`(링크가 아니다)
    dom.classList.add('blk-mention-user')
    if (target.kind === 'group') dom.classList.add('blk-mention-group')
    return { dom, stopEvent: () => true }
  }
  dom.classList.add('blk-mention-page')
  if (shown.denied) {
    dom.classList.add('blk-mention-denied')
    return { dom, stopEvent: () => true }
  }
  const open = (): void => {
    if (deps.mentionLabel('page', target.id) === null) return
    if (isDb && deps.openDatabase !== undefined) deps.openDatabase(target.id)
    else deps.openPage(target.id)
  }
  if (dom instanceof HTMLAnchorElement && href !== undefined) {
    // 그냥 누르면 앱 안 · Ctrl/Cmd · 가운데 클릭은 새 탭(브라우저). 탭 순서에는 서지 않는다 — 전의 `span` 과 같다(편집 중 Tab 은 들여쓰기)
    bindAtomLink(dom, href, open)
    dom.tabIndex = -1
    return { dom, stopEvent: () => true }
  }
  dom.setAttribute('role', 'link')
  dom.addEventListener('mousedown', (event) => event.preventDefault())
  dom.addEventListener('click', open)
  return { dom, stopEvent: () => true }
}

/**
 * 커스텀 이모지 멘션(7c-3a · 정본 §3.4 [보강] 커스텀 이모지 ⑦) — 살아 있으면 그림(글자 한 칸 높이 · `alt`/`title` 은 `:이름:`), 지웠으면
 * `:이름:` 글자(흐리게 · "지운 이모지"), 이 워크스페이스에 없으면 "이모지" 자리 표시. 그림을 못 불러오면 글자로 바꾼다(깨진 그림을
 * 그리지 않는다 — 아이콘과 같은 태도). 주소는 아이콘과 같은 이모지의 그림 경로(세션으로 인증된다).
 */
function customEmojiNodeView(id: string, deps: NodeViewDeps): NodeView {
  const dom = document.createElement('span')
  dom.className = 'blk-mention blk-mention-emoji'
  dom.contentEditable = 'false'
  dom.dataset.mentionKind = 'custom_emoji'
  dom.dataset.mentionId = id
  const label = deps.emojiLabel(id)
  const asText = (): void => {
    dom.classList.add('blk-mention-emoji-text')
    if (label?.deleted === true) {
      dom.classList.add('blk-mention-emoji-deleted')
      dom.title = '지운 이모지'
    }
    dom.replaceChildren(customEmojiText(label))
  }
  if (label === null || label?.deleted === true) {
    asText()
    return { dom, stopEvent: () => true }
  }
  const img = document.createElement('img')
  img.className = 'blk-emoji-image'
  img.alt = label === undefined ? '' : `:${label.name}:`
  if (label !== undefined) img.title = img.alt
  img.draggable = false
  img.addEventListener('error', asText)
  img.src = customEmojiImagePath(deps.workspaceId, id)
  dom.append(img)
  return { dom, stopEvent: () => true }
}

export function createNodeViews(deps: NodeViewDeps): Record<
  string,
  (node: PmNode, view: EditorView, getPos: () => number | undefined, decorations: readonly Decoration[]) => NodeView
> {
  return {
    to_do: (node, view, getPos) => todoNodeView(node, view, getPos),
    toggle: (node, view, getPos) => toggleNodeView(node, view, getPos, deps),
    // 제목 · 토글 제목(TH-1) — 보통 제목은 스키마가 그리던 그대로, 토글 제목은 토글과 같은 화살표
    heading_1: (node, view, getPos) => headingNodeView(node, view, getPos, deps),
    heading_2: (node, view, getPos) => headingNodeView(node, view, getPos, deps),
    heading_3: (node, view, getPos) => headingNodeView(node, view, getPos, deps),
    // 콜아웃(디자인-4c) — 아이콘 칸 · 고르개는 편집기 밖의 오버레이.
    callout: (node, view, getPos) => calloutNodeView(node, view, getPos, deps),
    image: (node, view, getPos) => imageNodeView(node, view, getPos, deps),
    // 파일 블록(F-1b) — 카드 · 올리기 · 캡션
    file: (node, view, getPos) => fileNodeView(node, view, getPos, deps),
    // 비디오(F-2) — 틀 · 폭 손잡이 · 정렬 · 캡션
    video: (node, view, getPos) => videoNodeView(node, view, getPos, deps),
    // 오디오(AU-1) — 이름 · 플레이어 · 교체 · 캡션
    audio: (node, view, getPos) => audioNodeView(node, view, getPos, deps),
    pdf: (node, view, getPos) => pdfNodeView(node, view, getPos, deps),
    // 북마크(F-3) — 주소 입력 · 카드 · 캡션
    bookmark: (node, view, getPos) => bookmarkNodeView(node, view, getPos, deps),
    // 임베드(EM-1) — 주소 입력 · iframe · 캡션
    embed: (node, view, getPos) => embedNodeView(node, view, getPos, deps),
    // 키는 노드 이름이다 — 코드 블록의 노드는 `code_block`(8a-1).
    [nodeNameOf(CODE_TYPE)]: (node, view, getPos) => codeNodeView(node, view, getPos, deps),
    page_ref: (node, view, getPos) => pageRefNodeView(node, view, getPos, deps),
    // 페이지 링크(LB-1)
    [LINK_TO_PAGE_TYPE]: (node) => linkToPageNodeView(node, deps),
    // 인라인 데이터베이스 참조(I-2)
    database_ref: (node, view, getPos) => databaseRefNodeView(node, view, getPos, deps),
    // 목차(8b-1) — 목록은 `toc-plugin.ts` 가 단 노드 데코레이션에서 읽는다.
    [nodeNameOf(TOC_TYPE)]: (node, view, _getPos, decorations) => tocNodeView(node, view, decorations, deps),
    // breadcrumb(8b-2) — 경로는 `breadcrumb-plugin.ts` 가 단 노드 데코레이션에서 읽는다.
    [nodeNameOf(BREADCRUMB_TYPE)]: (node, view, _getPos, decorations) => breadcrumbNodeView(node, view, decorations, deps),
    // 블록 수식(Phase 2 1a) — 노드는 `equation_block`(인라인 수식이 `equation` 이다).
    [nodeNameOf(EQUATION_TYPE)]: (node, view, getPos) => equationNodeView(node, view, getPos, deps),
    // 버튼 블록(자동화 5e-1) — 라벨의 단추 · 설정은 편집기 밖의 오버레이.
    [nodeNameOf(BUTTON_TYPE)]: (node, view, getPos) => buttonNodeView(node, view, getPos, deps),
    // AI 블록(AI-5) — 머리 줄은 지연 로드 · 결과는 자식 그룹(보통의 블록)
    [AI_BLOCK_TYPE]: (node, view, getPos) => aiBlockNodeView(node, view, getPos, deps),
    // 동기화 블록(SB-1) — 머리 줄(`원본` 표지 · 해제) · 내용은 자식 그룹(보통의 블록) · 틀은 CSS 가 컨테이너에
    [SYNCED_BLOCK_TYPE]: (node, view, getPos) => syncedBlockNodeView(node, view, getPos, deps, createNodeViews),
    mention: (node, view, getPos) => mentionNodeView(node, view, getPos, deps),
    // 심플 테이블(TW-1) — 열 폭 그리기 · 열 경계 끌기. 행 · 셀은 내용(tbody)이고 PM 이 그린다.
    table: (node, view, getPos) => tableNodeView(node, view, getPos),
    // 인라인 수식(Phase 2 1b) — rich text 의 원자. 그리기는 블록 수식과 같은 한 곳(`equation-render.ts`).
    equation: (node, view, getPos) => inlineEquationNodeView(node, view, getPos, deps),
  }
}

/**
 * 읽기 전용에서만 탭 순서에 서는 것(코드 블록의 복사 버튼 · 목차 · breadcrumb 의 링크 — `data-readonly-tab`)의 탭 정지를 편집 가능 여부에 맞춘다 —
 * 편집기가 편집 가능 여부를 바꾼 뒤 부른다. 노드 뷰는 그때 다시 만들어지지 않는다(8a-2). 편집 중에는 Tab 이 들여쓰기라, 들여쓸 수
 * 없는 자리의 Tab 이 멀리 있는 그것으로 포커스를 옮겨 그리로 굴렀다. 크롬의 속성 변화는 노드 뷰의 `ignoreMutation` 이 거른다.
 *
 * ⚠ **증명하지 못한 방어** — e2e 의 잠금 장면은 연결을 다시 열며 편집기를 새로 만들어 이 길을 지나지 않는다(빼는 반사실에서 통과했다 ·
 * 8a-2). 다시 여는 중에 편집기가 만들어지는 장면을 e2e 로 세우지 못했다.
 */
export function syncReadOnlyTabStops(view: EditorView): void {
  for (const el of view.dom.querySelectorAll<HTMLElement>('[data-readonly-tab]')) el.tabIndex = view.editable ? -1 : 0
}
