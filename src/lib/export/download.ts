/**
 * 익스포트 내려받기 준비 — F-09-14 (3b조각)
 *
 * 정본: 09-api-integrations.md F-09-14 · 02-page-workspace.md F-02-22
 *
 * 요약 · 내려받기 두 라우트가 **같은 준비**를 부른다:
 *
 *     범위 권한 → readExportSnapshot → planExport → estimateExport  (→ 내려받기만 exportZipStream)
 *
 * ──────────────────────────────────────────────────────────────────────
 * 흘려보내기 전에 거부한다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 추정이 상한을 넘으면 여기서 `too_large` 다. 응답 헤더를 보내기 **전**이라 받는 쪽은 상태 코드로
 * 거부를 안다. 흘려보내다 `zip.ts` 가 한계에서 던지면 이미 200 을 보낸 뒤라 망가진 조각만 남는다 —
 * 그 던짐은 마지막 방어다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 동기 다운로드다 — 잡도 서명 URL 도 없다
 * ──────────────────────────────────────────────────────────────────────
 *
 * F-09-14 는 비동기 잡 + 만료되는 다운로드 링크를 적지만 정본에 `export_job` 표가 없고 잡 워커도 없다
 * (마스터 문서: "스케줄러는 하나만"). 요청 하나가 스냅샷을 읽고 그 자리에서 흘려보낸다. 산출물을
 * **저장하지 않으므로** F-02-22 의 "다운로드 링크 유출(zip 에는 권한 필터를 다시 걸 수 없다)"이 생기지
 * 않는다 — 링크는 세션이 인증하는 API 주소이고, 누를 때마다 그 사람의 권한으로 다시 읽는다.
 *
 * ──────────────────────────────────────────────────────────────────────
 * 워크스페이스 전체는 소유자만 (HANDOFF §3.2-13)
 * ──────────────────────────────────────────────────────────────────────
 *
 *   - **무엇을 볼 수 있는가는 역할이 아니라 스냅샷이 거른다.** 소유자가 내보내도 남의 비공개 페이지는
 *     없다(F-09-20: admin 이라도 "모든 것을 본다"가 아니다). 역할이 정하는 것은 "워크스페이스 한 번에"
 *     라는 **묶음**뿐이다
 *   - 그래서 멤버가 잃는 데이터가 없다 — 볼 수 있는 페이지 · 표를 각각 내보낸다. **표 화면에도 버튼을
 *     둔 이유**가 이것이다: 풀페이지 표는 워크스페이스 직속이라 페이지 내보내기로는 닿지 않는다
 *   - 노션의 "Export all workspace content" 도 워크스페이스 관리자의 설정 화면에 있다. 멤버 관리자
 *     (`membership_admin`)는 멤버를 관리하는 역할이지 콘텐츠를 관리하지 않는다
 *   - 잡 큐 · 속도 제한이 없는 동안 워크스페이스 한 번이 가장 무거운 동기 요청이다(블록 20만 · ZIP 4GiB)
 *   - 넓히는 것은 이 함수 한 줄이다. 넓게 열었다가 좁히면 쓰던 사람의 기능을 뺏는다(§3.3-49 와 같은 이유)
 */

import type { SessionContext } from '../auth/session-context.ts'
import { recordForContextIn } from '../audit/audit.ts'
import { withReadTransaction, withTransaction } from '../db/tx.ts'
import { readSecurityPolicyIn } from '../workspace/security-policy.ts'
import { toPlainText } from '../contracts/rich-text.ts'
import { linkBlocksAsMentions } from '../block/link-to-page-block.ts'
import { readFile } from '../file/file.ts'
import { getView } from '../database/view-read.ts'
import { isUuid } from '../ids.ts'
import { isExportableViewType } from './view-export-types.ts'
import { narrowSnapshotToView, type ViewNarrowing } from './view-snapshot.ts'
import { readViewRows } from './view-rows.ts'
import { streamExportZip } from './archive.ts'
import { toReadableStream } from './http.ts'
import { safeFileName } from './names.ts'
import { readExportComments } from './comments.ts'
import { INACCESSIBLE_MENTION_TEXT } from './markdown.ts'
import { collectMentions, MENTION_LINK_PREFIX, rewriteMentions } from './mentions.ts'
import { loadMentionTitles } from './page-markdown.ts'
import { estimateExport, MAX_PRINT_PAGES, planExport, printPageIds, type ExportEstimate, type ExportFormat, type ExportNode, type ExportPlan, type ExportSnapshot } from './plan.ts'
import { readExportSnapshot, type ExportScopeInput } from './snapshot.ts'

/**
 * 스냅숏의 페이지 · 데이터베이스 멘션을 **내보내는 사람이 지금 읽을 수 있는지**로 풀어 쓴다(MD-4 · 정본 [보강 MD-4]) — 제목 · 본문 · 행 속성 칸 모두.
 * 읽을 수 있으면 지금의 제목(링크는 `mention:<id>` 표지 — 계획이 이 ZIP 안이면 상대 경로로 · 밖이면 떼고 글자만) · 아니면 `(inaccessible page)`(볼 수 없는 것과
 * 없는 것을 가르지 않는다). 멘션 런의 글자는 만든 때의 제목이라 그대로 두면 권한 없는 사람의 제목이 ZIP 에 새고 옛 제목이 남는다. Markdown API · MCP `fetch` 와
 * 같은 제목 읽기(`loadMentionTitles`)를 쓴다 — 읽기 길을 두 벌 만들지 않는다.
 */
export async function resolveExportMentions(ctx: SessionContext, source: ExportSnapshot): Promise<ExportSnapshot> {
  // 페이지 링크 블록(LB-1)은 멘션 하나짜리 문단으로 — 아래의 권한 거르기 · ZIP 상대 경로를 그대로 지난다
  const snapshot: ExportSnapshot = {
    ...source,
    nodes: new Map([...source.nodes].map(([id, node]) => [id, node.kind === 'page' ? { ...node, doc: { ...node.doc, blocks: linkBlocksAsMentions(node.doc.blocks) } } : node])),
  }
  const ids = new Set<string>()
  for (const node of snapshot.nodes.values()) if (node.kind === 'page') collectMentions({ title: node.title, doc: node.doc, cells: node.cells ?? {} }, ids)
  // 댓글의 글도 같은 문을 지난다(EX-6) — 런 배열만 훑는다(시각 `Date` 는 건드리지 않는다)
  for (const threads of snapshot.comments?.values() ?? []) for (const thread of threads) for (const comment of thread.comments) collectMentions(comment.richText, ids)
  if (ids.size === 0) return snapshot
  const titles = await loadMentionTitles(ctx, ids)
  const resolve = (run: Record<string, unknown>, id: string): unknown => {
    const title = titles.get(id)
    if (title === undefined) return { ...run, type: 'text', plain_text: INACCESSIBLE_MENTION_TEXT, href: null, text: { content: INACCESSIBLE_MENTION_TEXT, link: null }, mention: undefined }
    return { ...run, type: 'text', plain_text: title, href: null, text: { content: title, link: { url: `${MENTION_LINK_PREFIX}${id}` } }, mention: undefined }
  }
  const nodes = new Map<string, ExportNode>()
  for (const [id, node] of snapshot.nodes) {
    if (node.kind !== 'page') {
      nodes.set(id, node)
      continue
    }
    const next = rewriteMentions({ title: node.title, doc: node.doc, cells: node.cells }, resolve)
    nodes.set(id, { ...node, title: next.title, doc: next.doc, ...(node.cells === undefined ? {} : { cells: next.cells }) })
  }
  if (snapshot.comments === undefined) return { ...snapshot, nodes }
  const comments = new Map(
    [...snapshot.comments].map(([id, threads]) => [id, threads.map((thread) => ({ ...thread, comments: thread.comments.map((c) => ({ ...c, richText: rewriteMentions(c.richText, resolve) })) }))]),
  )
  return { ...snapshot, nodes, comments }
}

/** 제목 없는 페이지 · 표의 이름. 화면의 표시 문구와 같은 글자다. */
export const UNTITLED = '제목 없음'

export type ExportRejection =
  /** 없거나 볼 수 없는 페이지 · 데이터베이스. */
  | 'not_found'
  /** 워크스페이스 전체를 소유자가 아닌 사람이 요청했다. */
  | 'forbidden'
  /** 블록 수 또는 ZIP 추정이 상한을 넘는다. */
  | 'too_large'
  /** 워크스페이스 정책이 멤버의 내보내기를 막았다(`allow_export` · 6e-1) — 소유자만 내보낸다. */
  | 'policy_disabled'
  /** 고른 뷰가 내보낼 수 없는 것이다 — 폼 · 차트 · 대시보드, 또는 이 ZIP 에 표가 없는(다른 데이터베이스에서 붙인) 소스의 뷰(VE-2). */
  | 'not_exportable'
  /** 하위 페이지까지 인쇄할 페이지가 `MAX_PRINT_PAGES` 를 넘는다(PP-1). */
  | 'too_many_pages'

export type PreparedExport = {
  readonly plan: ExportPlan
  readonly estimate: ExportEstimate
  /** 내려받을 ZIP 의 이름(`.zip` 포함). */
  readonly fileName: string
  /** 만든 형식 · 하위 페이지 포함 여부(EX-2). */
  readonly format: ExportFormat
  readonly subpages: boolean
  /** 뷰를 골랐다면 그 뷰와 루트 데이터베이스 CSV 의 행 수(VE-2) — 감사 로그에 남는다. */
  readonly view?: ExportedView
  /** 댓글을 넣기로 한 내보내기(EX-6) — 감사 로그에 남는다. */
  readonly comments?: true
}

export type ExportedView = { readonly id: string; readonly rows: number }

export type PrepareResult =
  | { readonly ok: true; readonly value: PreparedExport }
  | { readonly ok: false; readonly reason: ExportRejection }

export type PrepareOptions = {
  /** 스냅샷 블록 상한. 없으면 `MAX_EXPORT_BLOCKS`. */
  readonly maxBlocks?: number
  /** ZIP 바이트 상한. 없으면 ZIP 의 한계. */
  readonly maxBytes?: number
  /**
   * 루트 데이터베이스를 이 뷰대로 내보낸다(VE-2 · 정본 [보강 VE-0] ⑧) — 그 데이터베이스의 뷰여야 한다(아니면 `not_found`). 없으면 모든 행(백업).
   * 루트가 데이터베이스가 아니거나 워크스페이스 범위면 `not_found`.
   */
  readonly viewId?: string
  /** 뷰 행의 상한 — 시험이 줄인다. 없으면 `MAX_VIEW_EXPORT_ROWS`. */
  readonly maxViewRows?: number
  /** 보는 사람의 오늘(`YYYY-MM-DD`) — 상대 날짜 필터용. */
  readonly today?: string | null
  /** 형식(EX-2) — 기본 `markdown`. 같은 권한 · 속도 제한 · 크기 문을 지난다. */
  readonly format?: ExportFormat
  /** `false` 면 범위의 루트 페이지만(EX-2) — 페이지 범위에서만 뜻이 있다. 기본 `true`. */
  readonly subpages?: boolean
  /** 브라우저 인쇄용 문서(EX-3) — 링크가 앱 주소 · 인쇄 스타일. `format: 'html'` 과 함께(`print.ts` 가 묶는다) · `subpages` 면 하위 페이지까지 문서 하나(PP-1). */
  readonly print?: boolean
  /** 댓글 포함(EX-6) — `format: 'html'` 의 ZIP 에서만 뜻이 있다(Markdown · 인쇄 · 뷰를 고른 내보내기에는 넣지 않는다). */
  readonly comments?: boolean
  /** 댓글 시각을 쓰는 시간대 — 내보내는 사람의 것. 기본 `UTC`. */
  readonly timeZone?: string
}

/**
 * 워크스페이스 전체를 내보낼 수 있는가. 화면은 버튼을 그릴지 정하는 데만 쓴다 — 판정은
 * `prepareExport` 가 다시 한다.
 */
export function canExportWorkspace(ctx: SessionContext): boolean {
  return ctx.role === 'owner'
}

/**
 * 보안 정책(6e-1 · 정본 [보강] 보안 정책 ①)이 이 사람의 내보내기를 두는가 — 끄면 소유자만. 내용을 기기로 꺼내는 다른 길(오프라인
 * 내려받기 · OF-2)도 이 함수 하나로 묻는다.
 */
export async function exportPolicyAllows(ctx: SessionContext): Promise<boolean> {
  if (ctx.role === 'owner') return true
  return (await withReadTransaction((tx) => readSecurityPolicyIn(tx, ctx.workspaceId))).allowExport
}

/**
 * `prepareExport` 가 스냅샷을 읽기 **전에** 거는 두 권한 문(워크스페이스 전체는 소유자만 · 보안 정책)을 라우트가 속도 제한 앞에서 묻는다
 * (EX-1 — 권한이 없는 요청이 남의 몫을 깎지 않게). 거부의 코드는 여전히 `prepareExport` 가 준다.
 */
export async function exportMayPrepare(ctx: SessionContext, scope: ExportScopeInput): Promise<boolean> {
  if (scope.kind === 'workspace' && !canExportWorkspace(ctx)) return false
  return exportPolicyAllows(ctx)
}

export async function prepareExport(
  ctx: SessionContext,
  scope: ExportScopeInput,
  options: PrepareOptions = {},
): Promise<PrepareResult> {
  // 스냅샷을 읽기 전에 막는다 — 거부될 요청에 워크스페이스 전체를 읽지 않는다.
  if (scope.kind === 'workspace' && !canExportWorkspace(ctx)) return { ok: false, reason: 'forbidden' }
  if (!(await exportPolicyAllows(ctx))) return { ok: false, reason: 'policy_disabled' }

  // 뷰를 골랐다면 스냅숏을 읽기 전에 그 뷰의 행 · 열을 정한다 — 거부될 요청에 스냅숏을 읽지 않는다. 화면의 행 읽기와 같은 길(`readViewRows`)이다
  let narrowing: ViewNarrowing | null = null
  if (options.viewId !== undefined) {
    // 빈 id · 워크스페이스 범위 · 남의 데이터베이스의 뷰 · 열 수 없는 뷰는 모두 "없다"(§3.3-31) — 백업으로 조용히 바꾸지 않는다
    if (scope.kind !== 'page' || !isUuid(options.viewId)) return { ok: false, reason: 'not_found' }
    const found = await getView(ctx, options.viewId)
    if (!found.ok || found.value.databaseId !== scope.rootId) return { ok: false, reason: 'not_found' }
    const view = found.value
    if (!isExportableViewType(view.type)) return { ok: false, reason: 'not_exportable' }
    const read = await readViewRows(ctx, view, {
      ...(options.maxViewRows === undefined ? {} : { maxRows: options.maxViewRows }),
      ...(options.today === undefined ? {} : { today: options.today }),
    })
    if (!read.ok) return { ok: false, reason: read.reason === 'too_large' ? 'too_large' : 'not_found' }
    narrowing = { databaseId: view.databaseId, dataSourceId: view.dataSourceId, columns: read.value.columns, rowIds: read.value.rows.map((r) => r.id) }
  }

  const snapshot = await readExportSnapshot(
    ctx,
    scope,
    options.maxBlocks === undefined ? {} : { maxBlocks: options.maxBlocks },
  )
  if (!snapshot.ok) return { ok: false, reason: snapshot.reason }

  let source = snapshot.value
  let view: ExportedView | undefined
  if (narrowing !== null && options.viewId !== undefined) {
    const narrowed = narrowSnapshotToView(source, narrowing)
    if (!narrowed.ok) return { ok: false, reason: 'not_exportable' }
    source = narrowed.snapshot
    view = { id: options.viewId, rows: narrowed.rows }
  }

  // 하위 페이지까지 인쇄하는데 상한을 넘으면 만들지 않는다 — 자르지 않는다(PP-1)
  if (options.print === true && options.subpages !== false && scope.kind === 'page' && printPageIds(source, scope.rootId).length > MAX_PRINT_PAGES) {
    return { ok: false, reason: 'too_many_pages' }
  }

  const format = options.format ?? 'markdown'
  // 워크스페이스 범위 · 데이터베이스 루트에는 하위 페이지 고르개가 없다 — 늘 포함(EX-2)
  const root = scope.kind === 'page' ? source.nodes.get(scope.rootId) : undefined
  const subpages = options.subpages !== false || root?.kind !== 'page'
  // 댓글(EX-6) — ZIP 에 문서가 나가는 페이지 것만 한 번에 읽는다(하위 페이지를 뺐으면 루트 하나)
  const withComments = options.comments === true && format === 'html' && options.print !== true && view === undefined
  if (withComments) {
    const pageIds = !subpages && root !== undefined ? [root.id] : [...source.nodes.values()].filter((node) => node.kind === 'page').map((node) => node.id)
    source = { ...source, comments: await readExportComments(ctx, pageIds, { timeZone: options.timeZone ?? 'UTC' }) }
  }

  // 멘션을 내보내는 사람의 권한으로 풀어 쓴다 — 볼 수 없는 페이지의 제목이 ZIP 에 새지 않게(MD-4). 워크스페이스 · 페이지 · 뷰 ZIP 이 모두 이 길을 지난다
  source = await resolveExportMentions(ctx, source)
  const plan = planExport(source, { untitled: UNTITLED, format, subpages, ...(options.print === true ? { print: { workspaceId: ctx.workspaceId } } : {}) })
  const estimate = estimateExport(plan, options.maxBytes)
  if (!estimate.fits) return { ok: false, reason: 'too_large' }

  return { ok: true, value: { plan, estimate, fileName: zipFileName(source), format, subpages, ...(view === undefined ? {} : { view }), ...(withComments ? { comments: true as const } : {}) } }
}

/**
 * 내보내기를 감사 로그에 남긴다(F-11-12 — 6d-1) — 준비가 통과한 뒤에. 내보내기는 읽기만 하는 명령이라 따로 쓴다(정본 [보강] 감사 로그 ②).
 * 뷰를 골랐다면 그 뷰 id 와 루트 CSV 의 행 수가 함께 남는다(VE-2). 댓글을 넣었으면 `comments: true`(EX-6 — 안 넣었으면 열쇠가 없다).
 */
export async function recordExport(ctx: SessionContext, scope: ExportScopeInput, view?: ExportedView, comments?: true): Promise<void> {
  await withTransaction((tx) =>
    recordForContextIn(tx, ctx, 'workspace.exported', {
      target: scope.kind === 'workspace' ? { type: 'workspace', id: ctx.workspaceId } : { type: 'page', id: scope.rootId },
      metadata: { scope: scope.kind, ...(view === undefined ? {} : { viewId: view.id, rows: view.rows }), ...(comments === true ? { comments } : {}) },
    }),
  )
}

/**
 * 준비된 계획을 ZIP 바이트 스트림으로. 첨부 바이트는 흘려보낼 때 **이 세션의 워크스페이스에서** 읽는다
 * (`readFile` — 다른 워크스페이스의 id 는 없는 것과 같다). 파일은 id 로 불변이라 스냅샷 밖에서 읽어도
 * 스냅샷과 어긋나지 않는다.
 */
export function exportZipStream(
  ctx: SessionContext,
  plan: ExportPlan,
  options: { readonly maxBytes?: number } = {},
): ReadableStream<Uint8Array> {
  const readAttachment = async (fileId: string): Promise<Uint8Array | null> => (await readFile(ctx, fileId))?.bytes ?? null
  return toReadableStream(streamExportZip(plan, readAttachment, options))
}

/**
 * 페이지 · 표 범위는 그 제목, 워크스페이스는 날짜(UTC). ZIP 안의 이름과 같은 규칙(`safeFileName`)이라
 * 이모지 · 운영체제가 받지 않는 글자가 빠진다.
 */
function zipFileName(snapshot: ExportSnapshot): string {
  if (snapshot.scope.kind === 'workspace') {
    return `워크스페이스 ${snapshot.exportedAt.toISOString().slice(0, 10)}.zip`
  }
  const root = snapshot.nodes.get(snapshot.scope.rootId)
  const title = root === undefined ? '' : root.kind === 'page' ? toPlainText(root.title) : root.name
  return `${safeFileName(title, UNTITLED)}.zip`
}
