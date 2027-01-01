/**
 * 익스포트 조립 — 스냅샷 → ZIP 항목 · 보고서 (F-09-14)
 *
 * 정본: 09-api-integrations.md F-09-14 (산출 구조 · 엣지 케이스) · 02-page-workspace.md F-02-22
 *
 * DB 를 모른다. 읽는 단계(3조각)가 **한 스냅샷**으로 읽어 `ExportSnapshot` 을 만들고, 이 파일은
 * 그것을 파일 목록으로 바꾼다. 바이트는 아직 없다 — 첨부는 id 만 들고 있다가 `archive.ts` 가
 * 흘려보내면서 읽는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 배치 — 노션 Markdown & CSV 익스포트와 같은 모양 (F-09-14)
 * ──────────────────────────────────────────────────────────────────────
 *
 *     페이지.md
 *     페이지/                 ← 하위 페이지 · 첨부가 있을 때만 생긴다
 *       하위 페이지.md
 *       사진.png
 *     데이터베이스.csv
 *     데이터베이스/
 *       행.md                 ← 첫 줄 제목, 그 아래 속성 줄, 그다음 본문
 *     _export_report.json
 *
 * 이름은 `names.ts` 가 폴더마다 정한다. 본문의 하위 페이지 참조 · 이미지는 그 이름으로 **상대 링크**가
 * 된다 — ZIP 을 풀면 링크가 그대로 열린다(F-09-14: *"내부 링크는 상대 경로로 재작성"*). 본문 글자에 건 앱 링크도 그 페이지 ·
 * 데이터베이스가 이 ZIP 안에 있으면 상대 링크가 된다(10n-66 · `internal-links.ts`) — 그래서 페이지의 Markdown 은 모든 경로가 정해진
 * 뒤에 짓는다(다른 폴더의 페이지 이름은 그 폴더를 걸어야 정해진다).
 *
 * ──────────────────────────────────────────────────────────────────────
 * 백업이다 — 빠진 것을 조용히 두지 않는다
 * ──────────────────────────────────────────────────────────────────────
 *
 *   - CSV 에는 **뷰 필터를 걸지 않는다.** 스냅샷이 준 행 · 프로퍼티 전부다(`csv.ts` 머리말)
 *   - 옮기지 못한 것은 전부 센다: Markdown 손실 · CSV 수식 막기 · 제목과 달라진 파일 이름 ·
 *     읽는 단계가 뺀 것 · 흘려보내며 못 읽은 첨부. `reportNotes` 가 사람이 읽을 문장으로 푼다
 *   - 외부 이미지는 **내려받지 않고** 주소로 둔다 — 서버가 사용자가 적은 주소를 가져오는 순간
 *     SSRF 진입점이다(HANDOFF §7 "OG 크롤러")
 */

import { imageContentPath, readImageSource } from '../block/image.ts'
import { FILE_TYPE, UNTITLED_FILE, attachmentExtensionOf, externalFileName, fileDisplayName } from '../block/file-block.ts'
import { VIDEO_TYPE } from '../block/video-block.ts'
import { AUDIO_TYPE } from '../block/audio-block.ts'
import { PDF_TYPE } from '../block/pdf-block.ts'
import { bookmarkCacheUrl } from '../block/bookmark-block.ts'
import { textRun, toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { inlineExtensionFor, isAllowedMime, isAudioMime, isVideoMime } from '../file/limits.ts'
import { cellPlainText, tableToCsv, type CsvColumn } from './csv.ts'
import { pagesToPrintHtml, pageToHtml, tableToHtml, type HtmlThread } from './html.ts'
import { emptyLosses, pageToMarkdown, type MarkdownLinks, type MarkdownLosses } from './markdown.ts'
import { encodeHrefSegment, resolveNames, safeFileName, type NameRequest } from './names.ts'
import { internalTargetOf, relativeHref } from './internal-links.ts'
import { mentionLinkTarget } from './mentions.ts'
import { MAX_ZIP_BYTES, MAX_ZIP_ENTRIES } from './zip.ts'

export const REPORT_PATH = '_export_report.json'
export const REPORT_FORMAT = 'notion-clone-export'

// ── 스냅샷 (입력) ─────────────────────────────────────────────────────

export type ExportScope = { readonly kind: 'page'; readonly rootId: string } | { readonly kind: 'workspace' }

export type ExportPageNode = {
  readonly kind: 'page'
  readonly id: string
  readonly title: readonly RichTextRun[]
  readonly doc: EditorDoc
  /** 이 페이지를 가장 가까운 페이지 조상으로 둔 페이지 · 데이터베이스. 내보낼 순서대로. */
  readonly childIds: readonly string[]
  /** 데이터베이스 행이면 `properties_cache`(프로퍼티 id → 셀). */
  readonly cells?: Readonly<Record<string, unknown>>
  /**
   * 행이 **범위의 루트**일 때(RX-1) — 그 행의 데이터베이스의 열(데이터베이스 내보내기가 행에 쓰는 같은 열 · 같은 순서). 있으면 본문 앞에 속성 줄을 싣는다.
   * 데이터베이스 안의 행은 표(`ExportTable.columns`)가 열을 주므로 여기에 두지 않는다. 행의 데이터베이스를 읽을 수 없으면 없다(열 이름이 새지 않는다).
   */
  readonly rowColumns?: readonly CsvColumn[]
}

export type ExportDatabaseNode = {
  readonly kind: 'database'
  readonly id: string
  readonly name: string
  /**
   * 이 데이터베이스가 소유한 data source 들 — 부착 순서대로(8e-1 · F-04-23). 적어도 하나다. 하나뿐이면 `이름.csv` + `이름/` 이고(전과 같다),
   * 둘 이상이면 `이름/` 폴더 안에 소스마다 `소스.csv` + `소스/` 다.
   */
  readonly sources: readonly ExportTable[]
}

/** data source 하나의 표 — CSV 한 벌과 그 행들. */
export type ExportTable = {
  /** data source id. */
  readonly id: string
  readonly name: string
  /** 살아 있는 프로퍼티 전부. 제목 열은 조립이 맨 앞으로 옮긴다. */
  readonly columns: readonly CsvColumn[]
  /** 살아 있는 행 전부(뷰 필터 없음). 순서대로. 각 행은 `kind: 'page'` 노드다. */
  readonly rowIds: readonly string[]
}

export type ExportNode = ExportPageNode | ExportDatabaseNode

export type ExportFile = {
  readonly id: string
  readonly mime: string
  readonly originalName: string | null
  readonly sizeBytes: number
}

export type ExportSnapshot = {
  readonly scope: ExportScope
  readonly exportedAt: Date
  /** 최상위에 놓을 노드. 페이지 범위면 그 페이지 하나다. */
  readonly rootIds: readonly string[]
  readonly nodes: ReadonlyMap<string, ExportNode>
  /** 본문이 가리키는 우리 파일 중 읽을 수 있는 것. 여기 없는 id 의 이미지는 문서에서 뺀다. */
  readonly files: ReadonlyMap<string, ExportFile>
  /** 읽는 단계가 범위에서 뺀 것. 사유 → 개수. 보고서에 그대로 싣는다. */
  readonly excluded?: Readonly<Record<string, number>>
  /** 본문 북마크의 제목(F-4b) — 열쇠는 해시를 뗀 주소. 메타 캐시를 읽기만 한 것 · 없으면 주소가 제목이다. */
  readonly bookmarkTitles?: ReadonlyMap<string, string>
  /** 본문 자리만 읽은(볼 수 없는) 하위 페이지의 id — 제목 · 내용은 읽지 않았다. 마크다운 API 가 "볼 수 없음"으로 표시한다(MD-1). */
  readonly unreadablePageIds?: ReadonlySet<string>
  /** 잘라서 읽었다(`truncate` — MD-1) — 못 읽은 블록의 앞쪽 id(최대 100). 없으면 다 읽었다. */
  readonly truncation?: { readonly omittedBlockIds: readonly string[] }
  /** 페이지 id → 댓글 스레드(EX-6) — 댓글을 넣기로 한 HTML 내보내기만 채운다(`comments.ts`). 없으면 문서는 댓글 없이 나간다. */
  readonly comments?: ReadonlyMap<string, readonly HtmlThread[]>
}

// ── 계획 (출력) ───────────────────────────────────────────────────────

export type ExportEntry =
  | { readonly kind: 'text'; readonly path: string; readonly text: string }
  | { readonly kind: 'file'; readonly path: string; readonly fileId: string; readonly sizeBytes: number }

/** `_export_report.json`. 파일 형식이라 키는 snake_case 다(공개 API 계약과 같은 표기). */
export type ExportReport = {
  readonly format: typeof REPORT_FORMAT
  readonly version: 1
  readonly exported_at: string
  readonly scope: { readonly kind: 'page'; readonly root_id: string } | { readonly kind: 'workspace' }
  readonly counts: {
    readonly pages: number
    readonly databases: number
    readonly rows: number
    readonly attachments: number
  }
  /** 파일 이름이 제목과 다른 페이지 · 데이터베이스(소독 · 겹침). 제목이 빈 것은 세지 않는다. */
  readonly renamed_files: number
  readonly markdown_losses: {
    readonly color: number
    readonly flattened: number
    readonly unsafe_link: number
    readonly unsupported: number
    readonly omitted_pages: number
    readonly omitted_images: number
    /** `links.file` 이 뺀 파일 블록(F-1a) — 파일 정보를 찾지 못한 올린 파일. */
    readonly omitted_files: number
    /** 원본을 읽을 수 없거나 없는 동기화 블록 사본(SB-5) — 주석 한 줄만 남겼다. */
    readonly omitted_synced_blocks: number
    /** 글자 · 로마 숫자 모양을 숫자로 쓴 번호 목록(LN-1). */
    readonly list_format: number
  }
  readonly csv_guarded_formulas: number
  /** 흘려보내며 저장소에서 읽지 못한 첨부. 계획 단계에서는 0 이고 `archive.ts` 가 채운다. */
  readonly missing_attachments: number
  readonly excluded: Readonly<Record<string, number>>
}

export type ExportPlan = {
  /** ZIP 에 넣을 순서. 보고서는 여기 없다 — 흘려보낸 뒤에 마지막으로 넣는다. */
  readonly entries: readonly ExportEntry[]
  readonly report: ExportReport
}

// ── 조립 ──────────────────────────────────────────────────────────────

/** 원래 이름이 없는 첨부의 이름. */
const ATTACHMENT_FALLBACK = 'image'

/**
 * 행 속성 줄 블록의 id. 저장되지 않는 합성 블록이다. 고정값이라 같은 입력이면 같은 글자가 나온다
 * (Markdown 직렬화기는 모르는 블록의 주석에만 id 를 쓴다).
 */
const PROPERTY_BLOCK_ID = '00000000-0000-4000-8000-000000000000'

type Counters = { -readonly [K in keyof MarkdownLosses]: number }

/** 내보내기 형식(EX-2) — 같은 ZIP 구조에 페이지 파일의 확장자만 다르다. */
export type ExportFormat = 'markdown' | 'html'

export type PlanOptions = {
  readonly untitled: string
  /** 기본 `markdown`. */
  readonly format?: ExportFormat
  /**
   * `false` 면 범위의 루트 **페이지**만 — 그 아래 페이지 · 데이터베이스는 빠지고 본문의 그 자리는 링크 없이 제목 글만 남는다(EX-2).
   * 루트가 데이터베이스이거나 워크스페이스 범위면 이 값은 쓰이지 않는다(늘 포함). 기본 `true`.
   */
  readonly subpages?: boolean
  /**
   * 브라우저 인쇄용 한 장(EX-3) — `format: 'html'` · 페이지 범위 · `subpages: false` 와 함께 쓴다. ZIP 이 아니라 앱 안에서 열리므로 올린 파일 ·
   * 멘션은 ZIP 상대 경로가 아니라 **앱 주소**(`/api/workspaces/{ws}/files/{id}/content` · `/w/{ws}/{id}`)로 잇고, 문서에 인쇄 스타일을 더한다.
   */
  readonly print?: { readonly workspaceId: string }
}

/** 인쇄 문서 하나에 넣는 페이지의 상한(PP-1) — 넘으면 자르지 않고 거부한다. */
export const MAX_PRINT_PAGES = 100

/**
 * 인쇄 문서에 들어가는 페이지(PP-1) — 루트 페이지, 그다음 하위 페이지를 본문 차례(`childIds`)대로 깊이 우선으로. 데이터베이스와 그 밑(행 · 행의
 * 하위 페이지)은 넣지 않는다(쪽 수를 알 수 없다). 루트가 페이지가 아니면 빈 목록.
 */
export function printPageIds(snapshot: ExportSnapshot, rootId: string): string[] {
  const out: string[] = []
  const walk = (id: string): void => {
    const node = snapshot.nodes.get(id)
    if (node?.kind !== 'page') return
    out.push(id)
    for (const child of node.childIds) walk(child)
  }
  walk(rootId)
  return out
}

/** 본문의 그림 · 파일 · 북마크 — 올린 파일의 주소만 부르는 쪽(ZIP 상대 경로 · 앱 주소)이 정한다. */
function mediaLinks(snapshot: ExportSnapshot, hrefOfFile: (file: ExportFile) => string): Pick<MarkdownLinks, 'image' | 'file' | 'bookmarkTitle'> {
  return {
    image: (source) => {
      if (source.kind === 'external') return source.url
      const file = snapshot.files.get(source.fileId)
      return file === undefined ? null : hrefOfFile(file)
    },
    // 북마크(F-4b) — 메타 캐시의 제목(없으면 주소)
    bookmarkTitle: (url) => {
      const key = bookmarkCacheUrl(url)
      return key === null ? null : (snapshot.bookmarkTitles?.get(key) ?? null)
    },
    // 파일 블록(F-1a) — 첨부의 자리와 보이는 이름(원본 이름 · 바깥 주소는 주소의 이름)
    file: (source) => {
      if (source.kind === 'external') return { href: source.url, name: externalFileName(source.url) }
      const file = snapshot.files.get(source.fileId)
      return file === undefined ? null : { href: hrefOfFile(file), name: fileDisplayName(source, file.originalName) }
    },
  }
}

/**
 * 하위 페이지까지 담은 인쇄 문서 하나(PP-1) — 항목 하나뿐이다. 문서 안의 페이지로 가는 하위 페이지 자리 · 멘션은 `#p-{pageId}` 이고, 밖의 것은
 * 한 장짜리와 같다(하위 페이지 자리는 제목 글 · 멘션은 앱 주소). 글자에 건 링크는 그대로 둔다.
 */
function planPrintPages(snapshot: ExportSnapshot, rootId: string, workspaceId: string, untitled: string): ExportPlan {
  const ids = printPageIds(snapshot, rootId)
  const included = new Set(ids)
  const media = mediaLinks(snapshot, (file) => imageContentPath(workspaceId, file.id))
  const pages = ids.map((id) => {
    const node = snapshot.nodes.get(id) as ExportPageNode
    const childIds = new Set(node.childIds)
    const links: MarkdownLinks = {
      ...media,
      page: (childId) => {
        const child = childIds.has(childId) ? snapshot.nodes.get(childId) : undefined
        if (child === undefined) return null
        const title = (child.kind === 'page' ? toPlainText(child.title) : child.name).trim() || untitled
        return { href: included.has(childId) ? `#p-${childId}` : null, title }
      },
      href: (url) => {
        const mentioned = mentionLinkTarget(url)
        if (mentioned === null) return url
        return included.has(mentioned) ? `#p-${mentioned}` : `/w/${workspaceId}/${mentioned}`
      },
    }
    // 행이 루트면(RX-1) 그 행의 속성 줄을 한 장짜리와 같이 싣는다
    const doc = node.rowColumns === undefined ? node.doc : withPropertyLines(node.doc, node.rowColumns, node.cells ?? {}, untitled)
    return { id, page: { title: node.title, doc }, links }
  })
  const rendered = pagesToPrintHtml(pages, { untitled })
  return {
    entries: [{ kind: 'text', path: `${safeFileName(toPlainText(pages[0]!.page.title).trim(), untitled)}.html`, text: rendered.html }],
    report: reportOf(snapshot, { pages: ids.length, databases: 0, rows: 0, attachments: 0 }, rendered.losses, 0, 0),
  }
}

export function planExport(snapshot: ExportSnapshot, options: PlanOptions): ExportPlan {
  const { untitled } = options
  const scope = snapshot.scope
  if (options.print !== undefined && options.subpages !== false && scope.kind === 'page' && snapshot.nodes.get(scope.rootId)?.kind === 'page') {
    return planPrintPages(snapshot, scope.rootId, options.print.workspaceId, untitled)
  }
  const html = options.format === 'html'
  const pageExt = html ? '.html' : '.md'
  const entries: ExportEntry[] = []
  const visited = new Set<string>()
  const losses: Counters = { ...emptyLosses() }
  const counts = { pages: 0, databases: 0, rows: 0, attachments: 0 }
  let renamedFiles = 0
  let guardedFormulas = 0
  /** 노드의 ZIP 경로(10n-66) — 페이지는 `.md` · 소스가 하나인 데이터베이스는 `.csv` · 여럿이면 그 폴더. 글자 링크를 상대 경로로 바꾸려고 모은다. */
  const zipPathOf = new Map<string, string>()
  /** 경로가 다 정해진 뒤에 짓는 페이지의 Markdown(10n-66) — 항목의 자리는 걸을 때 잡아 두고 글자는 나중에 채운다(ZIP 의 차례는 그대로). */
  const deferred: (() => void)[] = []

  const nodeOf = (id: string): ExportNode => {
    const found = snapshot.nodes.get(id)
    // 읽는 단계가 가리킨 노드를 넣지 않은 것이다. 조용히 건너뛰면 구멍 난 백업이 된다.
    if (found === undefined) throw new Error(`스냅샷에 없는 노드를 가리킨다: ${id}`)
    return found
  }
  const enter = (id: string): void => {
    if (visited.has(id)) throw new Error(`같은 노드가 두 번 나온다(순환 또는 중복): ${id}`)
    visited.add(id)
  }
  const plainTitle = (node: ExportNode): string =>
    (node.kind === 'page' ? toPlainText(node.title) : node.name).trim()

  /** 한 폴더에 놓일 노드 · 첨부의 이름. 키는 `node:<id>` · `file:<id>`. */
  const nameFolder = (
    nodes: readonly ExportNode[],
    files: readonly ExportFile[],
    reserved: readonly string[] = [],
  ): ReadonlyMap<string, string> => {
    const requests: NameRequest[] = [
      ...nodes.map((node) => ({
        key: `node:${node.id}`,
        id: node.id,
        base: safeFileName(plainTitle(node), untitled),
        // HTML 은 데이터베이스마다 표(`.html`)와 CSV 가 함께 나간다 — 이름은 둘이 같다
        extensions: node.kind === 'page' ? [pageExt, ''] : html ? ['.html', '.csv', ''] : ['.csv', ''],
      })),
      ...files.map((file) => ({
        key: `file:${file.id}`,
        id: file.id,
        base: safeFileName(stemOf(file.originalName), isAllowedMime(file.mime) ? ATTACHMENT_FALLBACK : isVideoMime(file.mime) ? 'video' : isAudioMime(file.mime) ? 'audio' : UNTITLED_FILE),
        extensions: [`.${extensionOf(file)}`],
      })),
    ]
    const names = resolveNames(requests, reserved)
    for (const node of nodes) {
      const title = plainTitle(node).normalize('NFC')
      if (title !== '' && names.get(`node:${node.id}`) !== title) renamedFiles += 1
    }
    return names
  }

  const nameIn = (names: ReadonlyMap<string, string>, key: string): string => {
    const name = names.get(key)
    if (name === undefined) throw new Error(`이름을 짓지 않은 항목: ${key}`)
    return name
  }
  const fileName = (names: ReadonlyMap<string, string>, file: ExportFile): string =>
    `${nameIn(names, `file:${file.id}`)}.${extensionOf(file)}`

  const emitNode = (node: ExportNode, folder: string, base: string): void => {
    // 행이 루트면(RX-1) 데이터베이스 안의 행과 같은 속성 줄 · 개수는 페이지 한 장이다(표의 행으로 세지 않는다 — 인쇄 · 요약이 "페이지 1"로 읽는다)
    if (node.kind === 'page') emitPage(node, folder, base, node.rowColumns ?? null, false)
    else emitDatabase(node, folder, base)
  }

  const emitPage = (
    page: ExportPageNode,
    folder: string,
    base: string,
    rowColumns: readonly CsvColumn[] | null,
    tableRow: boolean,
  ): void => {
    enter(page.id)
    if (tableRow) counts.rows += 1
    else counts.pages += 1

    const path = joinPath(folder, base)
    zipPathOf.set(page.id, `${path}${pageExt}`)
    // 하위 페이지 빼기(EX-2) — 범위의 루트 페이지만. 빠진 자식은 본문에 제목 글만 남는다(없는 파일로 가는 링크를 만들지 않는다)
    const cutChildren = options.subpages === false && snapshot.scope.kind === 'page' && snapshot.scope.rootId === page.id
    const cutIds = new Set(cutChildren ? page.childIds : [])
    const children = cutChildren ? [] : page.childIds.map(nodeOf)
    const files = attachmentsOf(page.doc, snapshot.files)
    const names = nameFolder(children, files)
    // 이 페이지의 `.md` 는 폴더 옆에 있으므로 폴더 안의 것은 `폴더이름/항목` 이다.
    const inFolder = (name: string): string => `${encodeHrefSegment(base)}/${encodeHrefSegment(name)}`
    const childIds = new Set(page.childIds)

    const links: MarkdownLinks = {
      ...mediaLinks(snapshot, (file) => (options.print === undefined ? inFolder(fileName(names, file)) : imageContentPath(options.print.workspaceId, file.id))),
      page: (id) => {
        // 스냅샷의 자식이 아닌 참조 — 권한 · 범위 때문에 읽는 단계가 뺀 페이지다.
        if (!childIds.has(id)) return null
        const child = nodeOf(id)
        if (cutIds.has(id)) return { href: null, title: plainTitle(child) || untitled }
        const name = nameIn(names, `node:${id}`)
        // 인라인 데이터베이스(I-4a) — 소스가 하나면 그 표의 파일(`.csv` · HTML 은 `.html`) · 여럿이면 그 폴더(`emitDatabase` 와 같은 자리)
        if (child.kind === 'database') return { href: inFolder(child.sources.length === 1 ? `${name}${html ? '.html' : '.csv'}` : name), title: plainTitle(child) || untitled }
        return { href: inFolder(`${name}${pageExt}`), title: plainTitle(child) || untitled }
      },
      // 글자에 건 앱 링크(10n-66) — 이 ZIP 안의 페이지 · 데이터베이스면 이 파일이 있는 폴더(`folder`)에서의 상대 경로 · 해시(블록)는 뗀다
      href: (url) => {
        // 멘션이 풀린 글 런(MD-4) — 이 ZIP 안이면 상대 경로 · 밖이면 링크 없이 제목 글자만
        const mentioned = mentionLinkTarget(url)
        if (mentioned !== null) {
          // 인쇄(EX-3) — 문서가 앱 안에서 열리므로 읽을 수 있는 페이지의 멘션은 앱 주소다(읽을 수 없는 것은 풀 때 이미 제목 글만이다)
          if (options.print !== undefined) return `/w/${options.print.workspaceId}/${mentioned}`
          const there = zipPathOf.get(mentioned)
          return there === undefined ? null : relativeHref(folder, there)
        }
        const target = internalTargetOf(url)
        const to = target === null ? undefined : zipPathOf.get(target)
        return to === undefined ? url : relativeHref(folder, to)
      },
    }

    const at = entries.length
    entries.push({ kind: 'text', path: `${path}${pageExt}`, text: '' })
    deferred.push(() => {
      const doc = rowColumns === null ? page.doc : withPropertyLines(page.doc, rowColumns, page.cells ?? {}, untitled)
      const comments = snapshot.comments?.get(page.id)
      const rendered = html
        ? pageToHtml({ title: page.title, doc }, links, { untitled, ...(options.print === undefined ? {} : { print: true }), ...(comments === undefined ? {} : { comments }) })
        : pageToMarkdown({ title: page.title, doc }, links, { untitled })
      for (const key of Object.keys(losses) as (keyof Counters)[]) losses[key] += rendered.losses[key]
      entries[at] = { kind: 'text', path: `${path}${pageExt}`, text: 'html' in rendered ? rendered.html : rendered.markdown }
    })

    for (const file of files) {
      entries.push({ kind: 'file', path: `${path}/${fileName(names, file)}`, fileId: file.id, sizeBytes: file.sizeBytes })
      counts.attachments += 1
    }
    for (const child of children) emitNode(child, path, nameIn(names, `node:${child.id}`))
  }

  const emitDatabase = (database: ExportDatabaseNode, folder: string, base: string): void => {
    enter(database.id)
    counts.databases += 1

    const only = database.sources.length === 1 ? database.sources[0] : undefined
    if (only !== undefined) {
      zipPathOf.set(database.id, `${joinPath(folder, base)}${html ? '.html' : '.csv'}`)
      emitTable(only, folder, base, database.name)
      return
    }
    // 소스가 여럿이면 데이터베이스 이름의 폴더 안에 소스마다 한 벌 — 이름은 그 폴더 안에서 짓는다(같은 이름 · 금지 글자 규칙이 같다).
    const path = joinPath(folder, base)
    zipPathOf.set(database.id, path)
    const names = resolveNames(
      database.sources.map((source) => ({
        key: `source:${source.id}`,
        id: source.id,
        base: safeFileName(source.name.trim(), untitled),
        extensions: ['.csv', ''],
      })),
      [],
    )
    for (const source of database.sources) {
      const name = nameIn(names, `source:${source.id}`)
      if (source.name.trim().normalize('NFC') !== name) renamedFiles += 1
      emitTable(source, path, name, source.name)
    }
  }

  const emitTable = (source: ExportTable, folder: string, base: string, title: string): void => {
    const path = joinPath(folder, base)
    const columns = titleFirst(source.columns)
    const rows = source.rowIds.map((id) => {
      const row = nodeOf(id)
      if (row.kind !== 'page') throw new Error(`데이터베이스의 행이 페이지가 아니다: ${id}`)
      return row
    })

    const table = tableToCsv(columns, rows.map((row) => ({ cells: row.cells ?? {} })), untitled)
    guardedFormulas += table.guardedFormulas
    const names = nameFolder(rows, [])
    if (html) {
      // HTML 은 표 문서가 먼저 · CSV 가 뒤따른다(백업의 원본 모양). 제목 칸은 행 문서(`이름/행.html`)로 잇는다
      const rowHref = (id: string): string => `${encodeHrefSegment(base)}/${encodeHrefSegment(nameIn(names, `node:${id}`))}.html`
      entries.push({
        kind: 'text',
        path: `${path}.html`,
        text: tableToHtml({ name: title, columns, rows: rows.map((row) => ({ cells: row.cells ?? {}, href: rowHref(row.id) })) }, untitled),
      })
    }
    entries.push({ kind: 'text', path: `${path}.csv`, text: table.csv })
    for (const row of rows) emitPage(row, path, nameIn(names, `node:${row.id}`), columns, true)
  }

  const roots = snapshot.rootIds.map(nodeOf)
  const rootNames = nameFolder(roots, [], [REPORT_PATH])
  for (const root of roots) emitNode(root, '', nameIn(rootNames, `node:${root.id}`))
  // 모든 경로가 정해졌다 — 페이지의 Markdown 을 짓는다(10n-66)
  for (const render of deferred) render()

  return { entries, report: reportOf(snapshot, counts, losses, renamedFiles, guardedFormulas) }
}

function reportOf(
  snapshot: ExportSnapshot,
  counts: ExportReport['counts'],
  losses: MarkdownLosses,
  renamedFiles: number,
  guardedFormulas: number,
): ExportReport {
  return {
    format: REPORT_FORMAT,
    version: 1,
    exported_at: snapshot.exportedAt.toISOString(),
    scope:
      snapshot.scope.kind === 'page'
        ? { kind: 'page', root_id: snapshot.scope.rootId }
        : { kind: 'workspace' },
    counts: { ...counts },
    renamed_files: renamedFiles,
    markdown_losses: {
      color: losses.color,
      flattened: losses.flattened,
      unsafe_link: losses.unsafeLink,
      unsupported: losses.unsupported,
      omitted_pages: losses.omittedPages,
      omitted_images: losses.omittedImages,
      omitted_files: losses.omittedFiles,
      omitted_synced_blocks: losses.omittedSyncedBlocks,
      list_format: losses.listFormat,
    },
    csv_guarded_formulas: guardedFormulas,
    missing_attachments: 0,
    excluded: { ...(snapshot.excluded ?? {}) },
  }
}

function joinPath(folder: string, name: string): string {
  return folder === '' ? name : `${folder}/${name}`
}

/** 노션 CSV 처럼 제목 열이 맨 앞이다. 나머지는 받은 순서 그대로. */
function titleFirst(columns: readonly CsvColumn[]): CsvColumn[] {
  return [...columns.filter((c) => c.type === 'title'), ...columns.filter((c) => c.type !== 'title')]
}

/** 원래 파일 이름에서 경로와 확장자를 뗀다. 확장자는 MIME 에서 다시 붙인다(`limits.ts` 와 같은 이유). */
function stemOf(originalName: string | null): string {
  if (originalName === null) return ''
  const base = originalName.split(/[/\\]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(0, dot) : base
}

function extensionOf(file: ExportFile): string {
  // 이미지는 MIME 의 확장자 · 파일(F-1a)은 원본 이름의 확장자(정본 §3.4 [보강 F-1] ⑥ — 받는 사람이 제 파일을 그 이름으로 돌려받는다)
  // 비디오(F-2) · 오디오(AU-1)도 MIME 의 확장자다 — 저장할 때 바이트로 가렸다
  return inlineExtensionFor(file.mime) ?? attachmentExtensionOf(file.originalName)
}

/** 본문이 가리키는 우리 파일. 문서 순서대로, 같은 파일은 한 번만. */
function attachmentsOf(doc: EditorDoc, files: ReadonlyMap<string, ExportFile>): ExportFile[] {
  const out: ExportFile[] = []
  const seen = new Set<string>()
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      // 이미지 · 파일 블록(F-1a) — 출처의 모양이 같다
      if (block.type === 'image' || block.type === FILE_TYPE || block.type === VIDEO_TYPE || block.type === AUDIO_TYPE || block.type === PDF_TYPE) {
        const source = readImageSource(block.properties)
        const file = source?.kind === 'file' ? files.get(source.fileId) : undefined
        if (file !== undefined && !seen.has(file.id)) {
          seen.add(file.id)
          out.push(file)
        }
      }
      walk(block.children ?? [])
    }
  }
  walk(doc.blocks)
  return out
}

/**
 * 행 본문 앞에 속성 줄을 붙인다 — `**상태**: 진행 중`. 노션의 행 Markdown 과 같은 모양이다.
 *
 * 글자는 CSV 와 **같은 함수**(`cellPlainText`)로 만든다. 문단 블록으로 넣어 Markdown 직렬화기가
 * 이스케이프하게 한다 — 값에 `*` 가 있어도 서식이 되지 않는다.
 */
export function withPropertyLines(
  doc: EditorDoc,
  columns: readonly CsvColumn[],
  cells: Readonly<Record<string, unknown>>,
  untitled: string,
): EditorDoc {
  const runs: RichTextRun[] = []
  for (const column of columns) {
    if (column.type === 'title') continue
    const value = cellPlainText(column, cells[column.propertyId], untitled)
    if (value === '') continue
    if (runs.length > 0) runs.push(textRun('\n'))
    runs.push(textRun(column.name, { bold: true }), textRun(`: ${value}`))
  }
  if (runs.length === 0) return doc
  return { blocks: [{ id: PROPERTY_BLOCK_ID, type: 'paragraph', title: runs }, ...doc.blocks] }
}

// ── 크기 ──────────────────────────────────────────────────────────────

export type ExportEstimate = {
  /** 보고서를 포함한 항목 수. */
  readonly entries: number
  /** ZIP 크기의 **상한**. 저장은 크기가 그대로이고 deflate 는 줄어들 때만 쓰므로 원래 크기 + 헤더를 넘지 않는다. */
  readonly bytes: number
  readonly fits: boolean
}

/** 보고서 몫. 알림 문장과 제외 사유가 들어가도 수 KB 다. */
const REPORT_RESERVE_BYTES = 64 * 1024

/**
 * ZIP 한 개에 담기는가를 **흘려보내기 전에** 판단한다.
 *
 * 흘려보내다 `zip.ts` 가 한계에서 던지면 받는 쪽에는 망가진 조각만 남는다. 넘칠 익스포트는 시작하기
 * 전에 거부하고 범위를 줄이라고 말하는 것이 맞다 — 이 함수는 그 판단을 위한 것이다.
 */
export function estimateExport(plan: ExportPlan, maxBytes: number = MAX_ZIP_BYTES): ExportEstimate {
  const encoder = new TextEncoder()
  // 로컬 헤더(30) + 중앙 디렉터리(46), 이름은 둘 다에 들어간다.
  const headers = (path: string): number => 30 + 46 + 2 * encoder.encode(path).length
  let bytes = 22 + headers(REPORT_PATH) + REPORT_RESERVE_BYTES
  for (const entry of plan.entries) {
    bytes += headers(entry.path) + (entry.kind === 'text' ? encoder.encode(entry.text).length : entry.sizeBytes)
  }
  const entries = plan.entries.length + 1
  return { entries, bytes, fits: entries <= MAX_ZIP_ENTRIES && bytes <= Math.min(maxBytes, MAX_ZIP_BYTES) }
}

// ── 보고서 ────────────────────────────────────────────────────────────

/** 0 이 아닌 항목을 사람이 읽을 문장으로. 무손실이면 빈 배열이다. */
export function reportNotes(report: ExportReport): string[] {
  const notes: string[] = []
  const m = report.markdown_losses
  if (m.color > 0) notes.push(`글자색 · 배경색 · 블록 색 ${m.color}곳은 표준 마크다운에 색이 없어 옮기지 못했다.`)
  if (m.flattened > 0) notes.push(`문단 · 제목 밑에 있던 블록 ${m.flattened}개는 마크다운으로 들여 쓸 수 없어 같은 층으로 폈다.`)
  if (m.unsafe_link > 0) notes.push(`http · https · mailto · tel 이 아닌 링크 ${m.unsafe_link}개는 걸지 않고 글자만 남겼다.`)
  if (m.unsupported > 0) notes.push(`이 앱이 모르는 블록 ${m.unsupported}개는 HTML 주석으로 흔적만 남겼다.`)
  if (m.omitted_pages > 0) notes.push(`볼 수 없거나 범위 밖인 하위 페이지 참조 ${m.omitted_pages}개를 문서에서 뺐다.`)
  if (m.omitted_images > 0) notes.push(`파일 정보를 찾지 못한 이미지 ${m.omitted_images}개를 문서에서 뺐다.`)
  if (m.omitted_files > 0) notes.push(`파일 정보를 찾지 못한 파일 ${m.omitted_files}개를 문서에서 뺐다.`)
  if (m.omitted_synced_blocks > 0) notes.push(`볼 수 없거나 없는 원본의 동기화 블록 ${m.omitted_synced_blocks}개는 내용 없이 HTML 주석만 남겼다.`)
  if (m.list_format > 0) notes.push(`글자 · 로마 숫자 번호 목록 ${m.list_format}개는 마크다운에 그 모양이 없어 숫자로 썼다.`)
  if (report.missing_attachments > 0) {
    notes.push(`저장소에서 읽지 못한 첨부 파일 ${report.missing_attachments}개는 ZIP 에 없다 — 문서 안의 그 링크는 열리지 않는다.`)
  }
  if (report.csv_guarded_formulas > 0) {
    notes.push(`CSV 칸 ${report.csv_guarded_formulas}개는 Excel 이 수식으로 실행하지 않도록 앞에 ' 를 붙였다.`)
  }
  if (report.renamed_files > 0) {
    notes.push(
      `파일 이름 ${report.renamed_files}개는 제목과 다르다 — 운영체제가 받지 않는 글자 · 이모지를 빼거나 겹치는 이름에 id 를 붙였다. 원래 제목은 각 파일의 첫 줄에 있다.`,
    )
  }
  for (const [reason, count] of Object.entries(report.excluded)) {
    if (count > 0) notes.push(`읽는 단계에서 뺀 것 — ${reason}: ${count}개.`)
  }
  return notes
}

export function serializeReport(report: ExportReport): string {
  return `${JSON.stringify({ ...report, notes: reportNotes(report) }, null, 2)}\n`
}
