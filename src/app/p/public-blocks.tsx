/**
 * 공개 화면의 본문 — 블록 · 글자 (게시 · 공유 6a-2a · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강] 공개 화면 ③④⑤
 *
 * 서버 컴포넌트다 — 편집기(ProseMirror)를 띄우지 않고 브라우저 스크립트도 없다. 글자는 React 가 이스케이프한다. 날 HTML 을 넣는 곳은
 * KaTeX 의 출력 하나다(`trust: false` · 확장 상한 고정 — `editor/equation-render.ts`).
 *
 * 공개 밖을 가리킨 것은 받은 지도(`pages` · `people`)로 가린다 — 지도에 없는 페이지는 링크도 제목도 없다(읽는 쪽이 이미 걸렀다).
 */

import katex from 'katex'
import type { CSSProperties, ReactNode } from 'react'

import { codeCaptionRuns, codeLanguageOf } from '@/lib/block/code'
import { codeViewOf } from '@/lib/editor/mermaid-result'
import { PublicMermaid } from './public-mermaid'
import { imageAltText, readCaption, readImageLayout, readImageSource } from '@/lib/block/image'
import { FILE_TYPE, fileDisplayName, formatFileSize, readFileSource } from '@/lib/block/file-block'
import { VIDEO_TYPE, readVideoSource } from '@/lib/block/video-block'
import { AUDIO_TYPE, readAudioSource } from '@/lib/block/audio-block'
import { PDF_TYPE, readPdfHeight, readPdfSource } from '@/lib/block/pdf-block'
import { PublicPdf } from './public-pdf'
import { BOOKMARK_TYPE, bookmarkCacheUrl, bookmarkHost, bookmarkTitle, readBookmarkUrl } from '@/lib/block/bookmark-block'
import { EMBED_TYPE } from '@/lib/block/embed-block'
import { PublicEmbed } from './public-embed'
import { EQUATION_TYPE, equationExpressionOf } from '@/lib/block/equation'
import { calloutGlyph } from '@/lib/block/callout'
import { DATABASE_GLYPH } from '@/lib/block/page-icon'
import {
  cellColorOf,
  cellsOf,
  COLUMN_COLORS_KEY,
  COLUMN_HEADER_KEY,
  COLUMN_WIDTHS_KEY,
  columnWidthsStyle,
  fitColumnColors,
  fitColumnWidths,
  ROW_COLOR_KEY,
  ROW_HEADER_KEY,
  TABLE_TYPE,
} from '@/lib/block/table'
import { TOC_TYPE, headingsOfBlocks, tocEntries, type TocEntry } from '@/lib/block/toc'
import { OUTLINE_MAX_LINES, OUTLINE_MIN_ENTRIES } from '@/lib/block/toc-outline'
import type { MentionKind } from '@/lib/editor/mention-label'
import { tocEntryText } from '@/lib/editor/toc-plugin'
import { listMarkers, type ListFormat } from '@/lib/block/list-marker'
import { BREADCRUMB_TYPE } from '@/lib/block/breadcrumb'
import { COLUMN_RATIO_KEY, DATABASE_TYPE, isLargeQuote, isToggleableHeading, PAGE_TYPE } from '@/lib/block/types'
import { LINK_TO_PAGE_TYPE, linkedPageIdOf } from '@/lib/block/link-to-page-block'
import { isSafeLinkUrl } from '@/lib/contracts/link-url'
import { customEmojiIdOfRun, mentionTarget, toPlainText, type RichTextRun } from '@/lib/contracts/rich-text'
import { dateMentionLabel, dateMentionTitle, readDateMention } from '@/lib/editor/date-mention'
import type { EditorBlock } from '@/lib/editor/document'
import { codeSegments, grammarOf, loadGrammar } from '@/lib/editor/code-grammars'
import { renderEquation } from '@/lib/editor/equation-render'
import type { PublicPageView } from '@/lib/publish/public-read'
// 표는 이 파일의 부품(RichText · publicHref)을 쓴다 — 서로를 부르는 것은 그릴 때뿐이라 순환해도 된다
import { PublicTableView } from './public-table'

/** 제목 없는 페이지의 이름. */
export const UNTITLED = '제목 없음'

/** 공개 화면이 칠하는 코드의 상한(10n-51 · HANDOFF §3.2-294 ③) — 편집기는 창으로 나눠 칠하지만 여기는 한 번에 그린다. 넘으면 평문. */
export const MAX_PUBLIC_HIGHLIGHT = 100_000

/**
 * 코드 블록의 글자 — 서버가 칠한다(10n-51 · HANDOFF §3.2-294). 편집기와 같은 문법 표 · 토큰 펴기를 쓰고 조각마다 `<span class>` 를 단다(글자는
 * React 가 이스케이프한다). 목록 밖 · 문법이 없는 언어 · 불러오기 실패 · 상한을 넘는 코드는 평문 — 공개 화면을 멈추지 않는다. 문법은 한 번
 * 불리면 이 서버에 남는다(`code-grammars.ts` 의 lowlight 인스턴스는 모듈에 하나).
 */
async function CodeText({ text, language }: { text: string; language: string | null }): Promise<ReactNode> {
  const grammar = grammarOf(language)
  if (grammar === null || text === '' || text.length > MAX_PUBLIC_HIGHLIGHT) return text
  try {
    await loadGrammar(grammar)
  } catch {
    return text
  }
  return codeSegments(grammar, text).map((segment, i) =>
    segment.className === null ? segment.text : <span key={i} className={segment.className}>{segment.text}</span>,
  )
}

/** 공개 화면 안의 주소 — 같은 기준 경로 아래(토큰 주소 · 사이트 주소 — 6c-1). 루트는 기준 경로 그대로다. */
export function publicHref(view: Pick<PublicPageView, 'base' | 'target'>, pageId: string): string {
  return pageId === view.target.rootId ? view.base : `${view.base}/${pageId}`
}

/** 페이지 제목의 글자 — 비었으면 "제목 없음". */
export function titleText(runs: readonly RichTextRun[] | undefined): string {
  const text = toPlainText(runs ?? []).trim()
  return text === '' ? UNTITLED : text
}

/** 공개 파일의 주소 — 블록 id 로 연다(파일 id 로 열지 않는다 · 정본 [보강] 공개 화면 ⑨). */
export function publicFileHref(view: Pick<PublicPageView, 'token'>, blockId: string, kind: 'image' | 'icon' | 'file' | 'video' | 'audio' | 'pdf' | 'cover'): string {
  return `/p/${view.token}/blocks/${blockId}/${kind}`
}

/** 갤러리 카드의 파일 속성 미리보기(GF-1) — 행 id + 속성 id 로 연다(파일 id 는 싣지 않는다). */
export function publicCardHref(view: Pick<PublicPageView, 'token'>, rowId: string, propertyId: string): string {
  return `/p/${view.token}/blocks/${rowId}/card?p=${encodeURIComponent(propertyId)}`
}

/** 블록 제목 안의 커스텀 이모지 그림(7c-3c) — 블록 id 로 연다(정본 §3.4 [보강] 커스텀 이모지 ⑨). */
export function publicEmojiHref(view: Pick<PublicPageView, 'token'>, blockId: string, emojiId: string): string {
  return `/p/${view.token}/blocks/${blockId}/emoji/${emojiId}`
}

/** 헤딩의 앵커 — 목차가 가리킨다. */
const anchorOf = (blockId: string): string => `h-${blockId}`

// ── 글자 ──────────────────────────────────────────────────────────────

function linkOf(run: RichTextRun): string | null {
  const url = run.text?.link?.url ?? run.href
  return typeof url === 'string' && url !== '' && isSafeLinkUrl(url) ? url : null
}

function decorate(run: RichTextRun, content: ReactNode): ReactNode {
  const a = run.annotations
  let node = content
  if (a?.code) node = <code className="pub-code-inline">{node}</code>
  if (a?.bold) node = <strong>{node}</strong>
  if (a?.italic) node = <em>{node}</em>
  if (a?.strikethrough) node = <s>{node}</s>
  if (a?.underline) node = <u>{node}</u>
  if (a?.color && a.color !== 'default') node = <span className="blk-color" data-color={a.color}>{node}</span>
  return node
}

function RunView({ run, view, blockId }: { run: RichTextRun; view: PublicPageView; blockId?: string }): ReactNode {
  if (run.type === 'equation') {
    const expression = run.equation?.expression ?? run.plain_text ?? ''
    const drawn = renderEquation(katex, expression, false)
    return decorate(run, drawn.ok ? <span className="pub-equation" dangerouslySetInnerHTML={{ __html: drawn.html }} /> : <code>{expression}</code>)
  }
  if (run.type === 'mention') {
    // 커스텀 이모지(7c-3c) — 블록을 아는 자리는 그림(공개 경로 · 블록 id 로 연다), 모르는 자리(캡션 · 표 칸)와 지운 것은 `:이름:` 글자,
    // 이 워크스페이스에 없으면 그리지 않는다(정본 ⑨).
    const emojiId = customEmojiIdOfRun(run)?.toLowerCase()
    if (emojiId !== undefined) {
      const label = view.emoji.get(emojiId)
      if (label === undefined) return null
      if (label.deleted || blockId === undefined) return decorate(run, <span className="pub-emoji-text">:{label.name}:</span>)
      return (
        // eslint-disable-next-line @next/next/no-img-element -- 공개 화면은 최적화 경로를 거치지 않는다(토큰 경로)
        <img className="pub-emoji" src={publicEmojiHref(view, blockId, emojiId)} alt={`:${label.name}:`} title={`:${label.name}:`} referrerPolicy="no-referrer" />
      )
    }
    const target = mentionTarget(run)
    if (target?.kind === 'page') {
      const title = view.pages.get(target.id)
      // 열 수 없는 페이지 — 제목을 싣지 않는다(정본 [보강] 공개 화면 ④)
      if (title === undefined) return decorate(run, <span className="pub-mention pub-mention-hidden">비공개 페이지</span>)
      // 데이터베이스(DM-2) — 같은 공개 주소(범위 안이면 표로 열린다) · 표 글리프. 범위 밖이면 위처럼 가린다
      const isDb = view.databaseIds.has(target.id)
      return decorate(
        run,
        <a className="pub-mention" href={publicHref(view, target.id)} {...(isDb ? { 'data-mention-database': 'true' } : {})}>
          {isDb && (
            <svg aria-hidden data-page-icon="" viewBox={DATABASE_GLYPH.viewBox} width="1em" height="1em" style={{ display: 'inline-block', marginRight: '0.2em', verticalAlign: '-0.125em' }}>
              {DATABASE_GLYPH.paths.map((d) => (
                <path key={d} d={d} fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
              ))}
            </svg>
          )}
          {titleText(title)}
        </a>,
      )
    }
    if (target?.kind === 'user') {
      const name = view.people.get(target.id)
      return decorate(run, <span className="pub-mention">@{name ?? '알 수 없는 사람'}</span>)
    }
    if (target?.kind === 'group') {
      const name = view.groups.get(target.id)
      return decorate(run, <span className="pub-mention pub-mention-group" data-mention-kind="group">@{name ?? '알 수 없는 그룹'}</span>)
    }
    // 날짜 멘션(RM-1) — 보는 사람마다 "오늘" 이 다르므로 절대 날짜로(오늘 · 내일을 쓰지 않는다)
    const date = readDateMention(run.mention)
    if (date !== null) return decorate(run, <span className="pub-mention pub-mention-date" title={dateMentionTitle(date)}>{dateMentionLabel(date, null)}</span>)
    return decorate(run, run.plain_text ?? '')
  }
  const text = run.text?.content ?? run.plain_text ?? ''
  const href = linkOf(run)
  const body = decorate(run, text)
  return href === null ? body : <a href={href} rel="noopener noreferrer nofollow" target="_blank">{body}</a>
}

/**
 * 런들을 그린다. `blockId` 는 이 런들이 그 블록의 제목일 때만 준다 — 커스텀 이모지의 그림은 블록 id 로 열기 때문이다(7c-3c). 주지 않으면
 * (캡션 · 표 칸) 이모지는 `:이름:` 글자다.
 */
export function RichText({ runs, view, blockId }: { runs: readonly RichTextRun[]; view: PublicPageView; blockId?: string }): ReactNode {
  return runs.map((run, i) => <RunView key={i} run={run} view={view} blockId={blockId} />)
}

// ── 블록 ──────────────────────────────────────────────────────────────

type ListKind = 'bulleted_list_item' | 'numbered_list_item'
const isListKind = (type: string): type is ListKind => type === 'bulleted_list_item' || type === 'numbered_list_item'

/** 형제 블록 — 이어지는 같은 종류의 목록 항목은 한 목록으로 묶는다. */
export function Blocks({ blocks, view, listFormat = null }: {
  blocks: readonly EditorBlock[]
  view: PublicPageView
  /** 부모가 번호 목록이면 그 모양(LN-1 — 자식 목록의 자동 모양). */
  listFormat?: ListFormat | null
}): ReactNode {
  const out: ReactNode[] = []
  const markers = listMarkers(blocks, (b) => b.type, (b) => b.properties, listFormat)
  for (let i = 0; i < blocks.length; ) {
    const block = blocks[i]!
    if (isListKind(block.type)) {
      const kind = block.type
      const items: EditorBlock[] = []
      const marker = markers[i]
      while (i < blocks.length && blocks[i]!.type === kind) items.push(blocks[i++]!)
      const children = items.map((item) => (
        <li key={item.id} data-color={colorOf(item)}>
          <RichText runs={item.title} view={view} blockId={item.id} />
          {item.children && item.children.length > 0 && <Blocks blocks={item.children} view={view} listFormat={marker?.format ?? null} />}
        </li>
      ))
      out.push(
        marker ? (
          <ol key={items[0]!.id} type={marker.format === 'numbers' ? undefined : marker.format === 'letters' ? 'a' : 'i'} start={marker.number === 1 ? undefined : marker.number}>
            {children}
          </ol>
        ) : (
          <ul key={items[0]!.id}>{children}</ul>
        ),
      )
      continue
    }
    out.push(<Block key={block.id} block={block} view={view} />)
    i += 1
  }
  return out
}

function colorOf(block: EditorBlock): string | undefined {
  const color = block.format?.block_color
  return typeof color === 'string' && color !== 'default' ? color : undefined
}

function Children({ block, view }: { block: EditorBlock; view: PublicPageView }): ReactNode {
  return block.children && block.children.length > 0 ? <div className="pub-children"><Blocks blocks={block.children} view={view} /></div> : null
}

function Block({ block, view }: { block: EditorBlock; view: PublicPageView }): ReactNode {
  const color = colorOf(block)
  const props = (block.properties ?? {}) as Record<string, unknown>
  switch (block.type) {
    case 'paragraph':
      return (
        <div className="pub-block" data-color={color}>
          <p><RichText runs={block.title} view={view} blockId={block.id} /></p>
          <Children block={block} view={view} />
        </div>
      )
    case 'heading_1':
    case 'heading_2':
    case 'heading_3': {
      const Tag = (`h${Number(block.type.slice(-1)) + 1}`) as 'h2' | 'h3' | 'h4'
      // 토글 제목(TH-1) — 토글과 같은 `<details>` · 요약 칸에 제목 그대로(앵커도 그대로 — 목차 · 해시가 닿는다)
      if (isToggleableHeading(block.type, props)) {
        return (
          <details className="pub-block pub-toggle pub-toggle-heading" data-level={block.type.slice(-1)} data-color={color}>
            <summary>
              <Tag id={anchorOf(block.id)} className={`pub-${block.type}`}><RichText runs={block.title} view={view} blockId={block.id} /></Tag>
            </summary>
            <Children block={block} view={view} />
          </details>
        )
      }
      return (
        <div className="pub-block" data-color={color}>
          <Tag id={anchorOf(block.id)} className={`pub-${block.type}`}><RichText runs={block.title} view={view} blockId={block.id} /></Tag>
          <Children block={block} view={view} />
        </div>
      )
    }
    case 'to_do': {
      const checked = props.checked === true
      return (
        <div className="pub-block pub-todo" data-color={color} data-checked={checked}>
          {/* 상자는 CSS 가 그린다(디자인-7b — 편집기와 같은 체크박스) · 뜻은 이름으로 */}
          <span className="pub-todo-box" role="img" aria-label={checked ? '완료' : '할 일'} />
          <span className="pub-todo-text"><RichText runs={block.title} view={view} blockId={block.id} /></span>
          <Children block={block} view={view} />
        </div>
      )
    }
    case 'toggle':
      return (
        <details className="pub-block pub-toggle" data-color={color}>
          <summary><RichText runs={block.title} view={view} blockId={block.id} /></summary>
          <Children block={block} view={view} />
        </details>
      )
    case 'quote': {
      // 큰 인용(BQ-1) — 글만 감싸 키운다(자식은 그대로)
      const large = isLargeQuote(block.format)
      const text = <RichText runs={block.title} view={view} blockId={block.id} />
      return (
        <blockquote className={large ? 'pub-block pub-quote large' : 'pub-block pub-quote'} data-color={color}>
          {large ? <span className="pub-quote-text">{text}</span> : text}
          <Children block={block} view={view} />
        </blockquote>
      )
    }
    case 'callout':
      return (
        <aside className="pub-block pub-callout" data-color={color}>
          <span className="pub-callout-icon" aria-hidden>
            {calloutGlyph(props)}
          </span>
          <div className="pub-callout-body">
            <RichText runs={block.title} view={view} blockId={block.id} />
            <Children block={block} view={view} />
          </div>
        </aside>
      )
    case 'divider':
      return <hr className="pub-divider" />
    case 'code': {
      const caption = codeCaptionRuns(props)
      const language = codeLanguageOf(props)
      const text = toPlainText(block.title)
      const code = <pre data-language={language ?? undefined}><code><CodeText text={text} language={language} /></code></pre>
      // Mermaid(MM-1) — 코드 보기가 아니면 그림만(읽는 사람에게 코드는 필요 없다) · 빈 코드는 그대로
      const drawn = language?.toLowerCase() === 'mermaid' && codeViewOf(block.format) !== 'code' && text.trim() !== ''
      return (
        <figure className="pub-block pub-code">
          {drawn ? <PublicMermaid text={text}>{code}</PublicMermaid> : code}
          {caption.length > 0 && <figcaption><RichText runs={caption} view={view} /></figcaption>}
        </figure>
      )
    }
    case EQUATION_TYPE: {
      const expression = equationExpressionOf(props)
      if (expression.trim() === '') return null
      const drawn = renderEquation(katex, expression, true)
      return drawn.ok
        ? <div className="pub-block pub-equation-block" dangerouslySetInnerHTML={{ __html: drawn.html }} />
        : <pre className="pub-block pub-equation-invalid">{expression}</pre>
    }
    case TABLE_TYPE: {
      const columnHeader = props[COLUMN_HEADER_KEY] === true
      const rowHeader = props[ROW_HEADER_KEY] === true
      const rows = (block.children ?? []).map((row) => ({ id: row.id, cells: cellsOf(row.properties), color: row.properties?.[ROW_COLOR_KEY] }))
      // 열 폭(TW-1) — 읽을 때 열 수(가장 긴 행)에 맞춘다. 있으면 고정 배치 + colgroup(편집기와 같은 모양 — `columnWidthsStyle`).
      const columns = Math.max(0, ...rows.map((row) => row.cells.length))
      const widths = columnWidthsStyle(fitColumnWidths(props[COLUMN_WIDTHS_KEY], columns))
      const columnColors = fitColumnColors(props[COLUMN_COLORS_KEY], columns)
      return (
        <div className="pub-block pub-table-wrap">
          <table className="pub-table" style={widths === null ? undefined : { tableLayout: 'fixed', width: widths.total }} data-column-widths={widths === null ? undefined : 'true'}>
            {widths !== null && (
              <colgroup>
                {widths.px.map((w, i) => <col key={i} style={{ width: w }} />)}
              </colgroup>
            )}
            <tbody>
              {rows.map((row, r) => (
                <tr key={row.id}>
                  {row.cells.map((cell, c) => {
                    const head = (columnHeader && r === 0) || (rowHeader && c === 0)
                    const content = <RichText runs={cell} view={view} />
                    // 행 · 열 색(TB-2) — 편집기의 장식과 같은 규칙 · 같은 속성 이름
                    const color = cellColorOf(row.color, columnColors?.[c])
                    const Cell = head ? 'th' : 'td'
                    return (
                      <Cell key={c} data-cell-text={color.text ?? undefined} data-cell-bg={color.background ?? undefined}>
                        {content}
                      </Cell>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    }
    case 'column_list':
      return (
        <div className="pub-block pub-columns">
          {(block.children ?? []).map((column) => {
            const ratio = (column.format as Record<string, unknown> | undefined)?.[COLUMN_RATIO_KEY]
            return (
              <div key={column.id} className="pub-column" style={{ flexGrow: typeof ratio === 'number' && ratio > 0 ? ratio : 1 }}>
                <Blocks blocks={column.children ?? []} view={view} />
              </div>
            )
          })}
        </div>
      )
    case 'column':
    // AI 블록(AI-5) — 결과(자식)만. 머리(종류 · 지시 · 단추)는 편집기의 것이다
    case 'ai_block':
      return <Blocks blocks={block.children ?? []} view={view} />
    // 동기화 블록(SB-1 · SB-5) — 원본도 사본도 내용(자식)만 · 틀과 표지는 편집기의 것이다. 사본의 자식은 공개 읽기가 단 원본의 내용이다(원본
    // 페이지가 웹에 열려 있을 때만 — 아니면 읽기가 사본을 뺐다 · 정본 [보강 SB-0] ⑱)
    case 'synced_block':
      return <Blocks blocks={block.children ?? []} view={view} />
    case TOC_TYPE:
      return <TableOfContents view={view} color={color} />
    case BREADCRUMB_TYPE:
      return (
        <nav className="pub-block pub-breadcrumb-block" aria-label="이동 경로" data-color={color}>
          <Trail view={view} />
        </nav>
      )
    case 'image': {
      const source = readImageSource(props)
      if (source === null) return null
      const caption = readCaption(props).trim()
      const src = source.kind === 'file' ? publicFileHref(view, block.id, 'image') : source.url
      // 폭 · 정렬(10n-63) — 편집기와 같은 규칙(`readImageLayout` · `public.css`)
      const layout = readImageLayout(block.format)
      return (
        <figure
          className="pub-block pub-image"
          data-width={layout.width ?? undefined}
          data-align={layout.align === 'left' ? undefined : layout.align}
          style={layout.width === null ? undefined : ({ '--pub-image-width': `${layout.width * 100}%` } as CSSProperties)}
        >
          {/* `tabIndex` — 키보드로도 크게 본다(IZ-1 · `public-image-viewer.tsx`) */}
          {/* eslint-disable-next-line @next/next/no-img-element -- 공개 화면은 최적화 경로를 거치지 않는다(바깥 주소 · 토큰 경로) */}
          <img src={src} alt={imageAltText(block.format, props)} loading="lazy" referrerPolicy="no-referrer" tabIndex={0} />
          {caption !== '' && <figcaption>{caption}</figcaption>}
        </figure>
      )
    }
    case EMBED_TYPE:
      // 임베드(EM-1 · 정본 §3.4 [보강 EM-1] ⑤) — 편집기와 같은 규칙 · 같은 격리 · 일반은 눌러야 · 자기 출처는 그리지 않는다
      return <PublicEmbed properties={props} />
    case BOOKMARK_TYPE: {
      // 북마크(F-3 · 정본 §3.4 [보강 F-3] ④) — 카드: 제목(메타가 없으면 주소) · 호스트 · 주소 · 새 탭 · 남의 사이트라 nofollow ugc
      const url = readBookmarkUrl(props)
      if (url === null) return null
      const caption = readCaption(props).trim()
      // 메타(F-4b) — 캐시에 있으면(편집기가 읽을 때 적었다) 제목 · 설명 · 사이트 · 그림 · 없으면 주소가 제목
      const cacheKey = bookmarkCacheUrl(url)
      const meta = cacheKey === null ? undefined : view.bookmarks.get(cacheKey)
      return (
        <figure className="pub-block pub-bookmark" data-testid="public-bookmark">
          <a className="pub-bookmark-card" href={url} target="_blank" rel="noopener noreferrer nofollow ugc">
            <span className="pub-bookmark-text">
              <span className="pub-bookmark-title">{bookmarkTitle(url, meta?.title)}</span>
              {meta?.description && <span className="pub-bookmark-description">{meta.description}</span>}
              <span className="pub-bookmark-host">{meta?.siteName ?? bookmarkHost(url)}</span>
              <span className="pub-bookmark-link">{url}</span>
            </span>
            {meta?.imageUrl && (
              // eslint-disable-next-line @next/next/no-img-element -- 바깥 주소 그대로(핫링크 · 보내는 쪽 주소를 싣지 않는다)
              <img className="pub-bookmark-image" src={meta.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
            )}
          </a>
          {caption !== '' && <figcaption>{caption}</figcaption>}
        </figure>
      )
    }
    case VIDEO_TYPE: {
      // 비디오(F-2 · 정본 §3.4 [보강 F-2] ⑤) — 토큰 경로(inline — 가린 바이트만 그렇게 준다) 또는 바깥 직접 주소 · 폭 · 정렬은 이미지와 같은 규칙
      const source = readVideoSource(props)
      if (source === null) return null
      const caption = readCaption(props).trim()
      const src = source.kind === 'file' ? publicFileHref(view, block.id, 'video') : source.url
      const layout = readImageLayout(block.format)
      return (
        <figure
          className="pub-block pub-video"
          data-testid="public-video"
          data-width={layout.width ?? undefined}
          data-align={layout.align === 'left' ? undefined : layout.align}
          style={layout.width === null ? undefined : ({ '--pub-video-width': `${layout.width * 100}%` } as CSSProperties)}
        >
          <video src={src} controls preload="metadata" />
          {caption !== '' && <figcaption>{caption}</figcaption>}
        </figure>
      )
    }
    case AUDIO_TYPE: {
      // 오디오(AU-1 · 정본 §3.4 [보강 AU-1] ⑥) — 이름 · 플레이어 · 캡션. 올린 파일의 메타가 없으면 이 워크스페이스의 파일이 아니다(파일 블록과 같다)
      const source = readAudioSource(props)
      if (source === null) return null
      const meta = source.kind === 'file' ? view.files.get(source.fileId) : undefined
      if (source.kind === 'file' && meta === undefined) return null
      const name = meta?.name ?? fileDisplayName(source, null)
      const caption = readCaption(props).trim()
      return (
        <figure className="pub-block pub-audio" data-testid="public-audio">
          <span className="pub-audio-name" title={name}>{name}</span>
          <audio src={source.kind === 'file' ? publicFileHref(view, block.id, 'audio') : source.url} controls preload="metadata" aria-label={`오디오 ${name}`} />
          {caption !== '' && <figcaption>{caption}</figcaption>}
        </figure>
      )
    }
    case PDF_TYPE: {
      // PDF(PD-1 · 정본 §3.4 [보강 PD-1] ①) — 올린 파일(이 워크스페이스의 것 — 메타가 없으면 그리지 않는다)만 틀로 펼치고, 바깥 주소는 카드(주소 · 새 탭에서 열기)다.
      const source = readPdfSource(props)
      if (source === null) return null
      const meta = source.kind === 'file' ? view.files.get(source.fileId) : undefined
      if (source.kind === 'file' && meta === undefined) return null
      const name = meta?.name ?? fileDisplayName(source, null)
      const caption = readCaption(props).trim()
      const base = source.kind === 'file' ? publicFileHref(view, block.id, 'pdf') : source.url
      return (
        <figure className="pub-block pub-pdf" data-testid="public-pdf" data-source={source.kind}>
          <PublicPdf
            name={name}
            size={meta === undefined ? '' : formatFileSize(meta.sizeBytes)}
            frameSrc={source.kind === 'file' ? `${base}?view=pdf` : null}
            openHref={source.kind === 'file' ? `${base}?view=pdf` : base}
            downloadHref={source.kind === 'file' ? base : null}
            height={readPdfHeight(props)}
          />
          {caption !== '' && <figcaption>{caption}</figcaption>}
        </figure>
      )
    }
    case FILE_TYPE: {
      // 파일 블록(F-1a · 정본 §3.4 [보강 F-1] ⑤) — 카드: 이름 · 크기 · 내려받기. 올린 파일은 토큰 경로(내려받기로만 열린다 · 메타가 없으면
      // 이 워크스페이스의 파일이 아니다 — 그리지 않는다) · 바깥 주소는 그 주소로(새 탭 · noreferrer).
      const source = readFileSource(props)
      if (source === null) return null
      const meta = source.kind === 'file' ? view.files.get(source.fileId) : undefined
      if (source.kind === 'file' && meta === undefined) return null
      const name = meta?.name ?? fileDisplayName(source, null)
      const href = source.kind === 'file' ? publicFileHref(view, block.id, 'file') : source.url
      const caption = readCaption(props).trim()
      return (
        <figure className="pub-block pub-file" data-testid="public-file">
          <a
            className="pub-file-card"
            href={href}
            {...(source.kind === 'file' ? { download: name } : { target: '_blank', rel: 'noopener noreferrer' })}
          >
            <span aria-hidden="true">📎</span>
            <span className="pub-file-name">{name}</span>
            {meta !== undefined && <span className="pub-file-size">{formatFileSize(meta.sizeBytes)}</span>}
          </a>
          {caption !== '' && <figcaption>{caption}</figcaption>}
        </figure>
      )
    }
    case LINK_TO_PAGE_TYPE: {
      // 페이지 링크(LB-1) — 멘션의 규칙: 이 토큰으로 열 수 있는 대상만 이름 · 링크, 아니면 "비공개 페이지"(가리키는 것이 무엇인지 싣지 않는다)
      const id = linkedPageIdOf(block.properties)
      const title = id === null ? undefined : view.pages.get(id)
      if (id === null || title === undefined) {
        return (
          <p className="pub-block">
            <span className="pub-mention pub-mention-hidden">비공개 페이지</span>
          </p>
        )
      }
      return (
        <a className="pub-block pub-page-ref" data-testid="public-page-link" href={publicHref(view, id)}>
          <span aria-hidden="true">
            {view.databaseIds.has(id) ? '▦' : '📄'}
            <span className="pub-link-mark">↗</span>
          </span>{' '}
          {titleText(title)}
        </a>
      )
    }
    case PAGE_TYPE: {
      // 읽는 쪽이 열 수 없는 참조를 이미 뺐다 — 그래도 지도에 없으면 그리지 않는다
      const title = view.pages.get(block.id)
      if (title === undefined) return null
      return (
        <a className="pub-block pub-page-ref" href={publicHref(view, block.id)}>
          <span aria-hidden="true">📄</span> {titleText(title)}
        </a>
      )
    }
    case DATABASE_TYPE: {
      // 인라인 데이터베이스(I-4b) — 이름 줄(누르면 그 데이터베이스의 공개 화면) + 읽기 전용 표. 열 수 없는 것은 읽는 쪽이 이미 뺐다
      const title = view.pages.get(block.id)
      const table = view.databases.get(block.id)
      // 링크 한 줄(TI-1) — 이름 줄만(누르면 그 데이터베이스의 공개 화면). 표를 읽지 않았다
      if (title !== undefined && view.lineDatabases.has(block.id)) {
        return (
          <a className="pub-block pub-page-ref" data-testid="public-database-link" data-database-id={block.id} href={publicHref(view, block.id)}>
            <span aria-hidden="true">▦</span> {titleText(title)}
          </a>
        )
      }
      if (title === undefined || table === undefined) return null
      return (
        <div
          className="pub-block pub-inline-db"
          data-testid="public-inline-database"
          data-database-id={block.id}
          // "전체 폭"(FW-1) — 맨 위 줄에서만 편다(`public.css`)
          data-wide={view.wideDatabases.has(block.id) ? '' : undefined}
        >
          <a className="pub-page-ref" href={publicHref(view, block.id)}>
            <span aria-hidden="true">▦</span> {titleText(title)}
          </a>
          {view.databaseDescriptions.has(block.id) && (
            <p className="pub-db-description" data-testid="public-db-description">
              {view.databaseDescriptions.get(block.id)}
            </p>
          )}
          <PublicTableView table={table} view={view} />
        </div>
      )
    }
    default:
      // 버튼 블록 · 모르는 블록은 그리지 않는다(정본 [보강] 공개 화면 ③)
      return null
  }
}

function TableOfContents({ view, color }: { view: PublicPageView; color: string | undefined }): ReactNode {
  const entries = tocEntries(headingsOfBlocks(view.doc.blocks))
  return (
    <nav className="pub-block pub-toc" aria-label="목차" data-color={color}>
      {entries.map((entry) => (
        <a key={entry.id} href={`#${anchorOf(entry.id)}`} style={{ paddingLeft: `${entry.depth * 1.25}rem` }}>
          <RichText runs={entry.title} view={view} />
        </a>
      ))}
    </nav>
  )
}

/**
 * 떠 있는 목차(TOC-1 · 정본 §3.4 [보강 TOC-1]) — 앱과 같은 자리 · 같은 모양(`editor.css` 의 `.toc-*`). 브라우저 스크립트가 없으므로 펼침은
 * `:hover` · `:focus-within` 이고 지금 위치의 표시는 없다(가로줄은 앞의 40개). 이름은 글자만이다(링크 안에 링크를 넣지 않는다) — 멘션의 이름은
 * 공개 읽기가 실은 것만 쓴다. 제목이 둘보다 적으면 서지 않는다.
 */
export function publicOutlineEntries(view: PublicPageView): TocEntry[] {
  if (view.appearance.hideToc || view.table !== null) return []
  const entries = tocEntries(headingsOfBlocks(view.doc.blocks))
  return entries.length >= OUTLINE_MIN_ENTRIES ? entries : []
}

export function PublicOutline({ view, entries }: { view: PublicPageView; entries: readonly TocEntry[] }): ReactNode {
  const mentionLabel = (kind: MentionKind, id: string): string | null => {
    if (kind === 'user') return view.people.get(id) ?? null
    if (kind === 'group') return view.groups.get(id) ?? null
    const title = view.pages.get(id)
    return title === undefined ? null : titleText(title)
  }
  return (
    <div className="toc-rail">
      <nav className="toc-float" aria-label="페이지 목차" data-css="" data-testid="public-outline">
        <div className="toc-float-lines" aria-hidden="true">
          {entries.slice(0, OUTLINE_MAX_LINES).map((entry) => (
            <span key={entry.id} data-depth={entry.depth} />
          ))}
        </div>
        <ul className="toc-float-card">
          {entries.map((entry) => {
            const label = tocEntryText(entry.title, mentionLabel)
            return (
              <li key={entry.id}>
                <a href={`#${anchorOf(entry.id)}`} title={label} data-depth={entry.depth}>
                  {label}
                </a>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}

/** 이동 경로 — 루트에서 이 페이지까지만(정본 ④ — 루트 위의 조상은 그리지 않는다). */
export function Trail({ view }: { view: PublicPageView }): ReactNode {
  return view.target.chain.map((id, i) => {
    const last = i === view.target.chain.length - 1
    const label = titleText(view.pages.get(id))
    return (
      <span key={id} className="pub-trail-item">
        {i > 0 && <span className="pub-trail-sep" aria-hidden="true">/</span>}
        {last ? <span aria-current="page">{label}</span> : <a href={publicHref(view, id)}>{label}</a>}
      </span>
    )
  })
}
