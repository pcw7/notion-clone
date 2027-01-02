/**
 * 공개 화면의 읽기 — 토큰으로 연 페이지의 제목 · 본문 · 열 수 있는 링크 (게시 · 공유 6a-2a · F-06-08)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강] 공개 화면 ①~④ · [정정] 웹 게시 ③
 *       마스터 §5.3 *"공개 렌더러는 앱 렌더러와 분리된 읽기 전용 SSR. 내부 조회 함수 재사용 금지"*
 *
 * `SessionContext` 가 없다 — 판정은 `resolvePublicPageIn` 하나이고, 같은 스냅샷에서 이 파일의 질의로 읽는다. 앱의 조회 함수(페이지 ·
 * 본문 · 권한)는 부르지 않는다. 함께 쓰는 것은 순수 부품뿐이다(`rowsToDoc` · `readTitle` · 아이콘 읽기).
 *
 * 공개 밖을 가리킨 것은 **이 파일에서** 걸러진다 — 화면은 받은 지도(`pages`)에 없는 페이지를 그리지 않는다:
 *   · 하위 페이지 참조 — 열 수 없는 것은 문서에서 뺀다
 *   · 페이지 멘션 — 열 수 없는 것은 지도에 없다(화면이 "비공개 페이지"로 가린다 · 제목을 싣지 않는다)
 *   · 사람 멘션 — 이 워크스페이스의 사람만 이름을 준다(멘션의 id 는 저장된 값이다 — 밖의 사람 이름을 조회하는 길로 쓰이지 않게)
 *   · 동기화 블록 사본(SB-5) — 원본 페이지가 지금 웹에 열려 있을 때만 원본의 내용으로 편다 · 아니면 뺀다
 */

import { readTitle } from '../block/page.ts'
import { pageIconOfFormat, readPageIcon, type PageIcon } from '../block/page-icon.ts'
import { coverPositionOfFormat, pageCoverOfFormat, type PageCover } from '../block/page-cover.ts'
import { DEFAULT_PAGE_APPEARANCE, pageAppearanceOfFormat, type PageAppearance } from '../block/page-appearance.ts'
import { cellsOf } from '../block/table.ts'
import { codeCaptionRuns } from '../block/code.ts'
import { DATABASE_TYPE, PAGE_TYPE, isRefType } from '../block/types.ts'
import { FILE_TYPE, fileDisplayName, readFileSource } from '../block/file-block.ts'
import { AUDIO_TYPE } from '../block/audio-block.ts'
import { PDF_TYPE } from '../block/pdf-block.ts'
import { BOOKMARK_TYPE, bookmarkCacheUrl, readBookmarkUrl } from '../block/bookmark-block.ts'
import { linkTargetOfBlock } from '../block/link-to-page-block.ts'
import { readLinkPreviews, type LinkPreview } from '../link-preview/link-preview.ts'
import { customEmojiIdOfRun, mentionTarget, type RichTextRun } from '../contracts/rich-text.ts'
import { withReadTransaction, type Tx } from '../db/tx.ts'
import { rowsToDoc, type BodyRow, type EditorBlock, type EditorDoc } from '../editor/document.ts'
import { isSyncedCopyProps, SYNCED_BLOCK_TYPE, SYNCED_EXPAND_PAGES, SYNCED_FROM_KEY, syncedFromOf } from '../block/synced-block.ts'
import { openablePagesIn, resolvePublicPageIn, webExposureIn, type PublicAccessFailure, type PublicTarget } from './public-access.ts'
import type { Unlocks } from './public-unlock.ts'
import type { WindowQuery } from './public-window.ts'
import { publicTableOf, readPublicRowPropertiesIn, readPublicTableIn, type PublicRowProperties, type PublicTable } from './public-database.ts'
import { resolveSiteTokenIn, siteBasePath } from './site.ts'

/** 공개 화면 하나를 그릴 재료. */
export type PublicPageView = {
  readonly token: string
  /**
   * 화면 안의 링크가 붙는 기준 경로 — 토큰 주소면 `/p/{token}`, 사이트 주소로 열었으면 `/s/{주소}/{슬러그}`(6c-1 · 정본 [보강] 사이트 주소
   * ⑤). 루트는 이 경로 그대로, 하위는 `{기준}/{pageId}`.
   */
  readonly base: string
  readonly target: PublicTarget
  /**
   * 다른 워크스페이스의 방문자가 이 페이지를 복제할 수 있는가 — 링크의 허용과 정책을 함께 본 값(DU-1 · 정본 [보강 DU-1]). 같은 워크스페이스로의
   * 복제는 링크의 허용(`target.linkAllowsDuplicate`)만 본다.
   */
  readonly allowDuplicate: boolean
  readonly title: readonly RichTextRun[]
  /** 페이지 아이콘 — 이모지 · 이미지(파일이면 공개 파일 경로로 · 6a-2b). */
  readonly icon: PageIcon | null
  /** 페이지 커버(PC-4 · 정본 §3.4 [보강 PC-4]) — 게시된 데이터베이스는 없다(`database.cover` 는 아직 쓰지 않는다). 올린 이미지는 공개 파일 경로(`cover`)로 그린다. */
  readonly cover: PageCover | null
  /** 커버의 세로 위치(PC-3) — 0~1 · 가운데 0.5. */
  readonly coverPosition: number
  /** 페이지의 모습(PL-2 · 정본 §3.4 [보강 PL-2]) — 데이터베이스 · 행 페이지는 기본(행은 레이아웃이 정한다 · R5). */
  readonly appearance: PageAppearance
  readonly doc: EditorDoc
  /** 이 토큰으로 열 수 있는 페이지의 제목 — 사슬 · 하위 페이지 참조 · 페이지 멘션. **없는 id 는 열 수 없다**(가린다). */
  readonly pages: ReadonlyMap<string, readonly RichTextRun[]>
  /** `pages` 중 데이터베이스인 것(DM-2) — 멘션 칩이 표 글리프를 단다. 열 수 있는 범위 안의 것만(`pages` 에 없는 id 는 여기에도 없다 — 범위 밖 표의 존재를 알리지 않는다). */
  readonly databaseIds: ReadonlySet<string>
  /** 멘션된 이 워크스페이스 사람의 이름. */
  readonly people: ReadonlyMap<string, string>
  /** 멘션된 이 워크스페이스의 살아 있는 그룹의 이름(GM-1) — 사람 이름과 같게 싣는다. 없는 id 는 "알 수 없는 그룹". */
  readonly groups: ReadonlyMap<string, string>
  /**
   * 문서(본문 · 페이지 제목)에 나오는 커스텀 이모지의 이름(7c-3c) — id(소문자) → `{ name, deleted }`. 지운 것도 이름을 준다(`:이름:`
   * 글자로 그린다). 이 워크스페이스에 없는 id 는 없다(그리지 않는다). 정본 §3.4 [보강] 커스텀 이모지 ⑨.
   */
  readonly emoji: ReadonlyMap<string, { readonly name: string; readonly deleted: boolean }>
  /** 게시된 데이터베이스를 여는 화면이면 그 표(6a-2c-2 — 본문 대신). 아니면 null. */
  /**
   * 본문 안의 인라인 데이터베이스(I-4b)마다 그 공개 표 — 열 수 있는 것만(없는 id 의 참조는 이미 문서에서 뺐다). 이름은 `pages` 에 있다.
   */
  readonly databases: ReadonlyMap<string, PublicTable>
  /** 본문 안의 데이터베이스 중 링크 한 줄(TI-1 · `is_inline = false`)인 것 — 열 수 있는 것만. 이름 줄(공개 화면 링크)만 그리고 표를 읽지 않는다(`databases` 에 없다). */
  readonly lineDatabases: ReadonlySet<string>
  /** `databases` 중 "전체 폭"(FW-1 · `database.is_full_width`)이 켜진 것 — 본문 맨 위 줄에서 페이지 폭 전체로 그린다(앱과 같은 폭). */
  readonly wideDatabases: ReadonlySet<string>
  /** `databases` 와 연 데이터베이스 중 설명(DD-1)이 있는 것 — id → 평문. 표를 읽지 않는 것(링크 한 줄 · 가려진 것)의 설명은 싣지 않는다. */
  readonly databaseDescriptions: ReadonlyMap<string, string>
  /** 본문의 파일 블록(F-1a)이 가리키는 이 워크스페이스의 파일 — 이름 · 크기(정본 §3.4 [보강 F-1] ⑤). 없는 id 는 없다(그 카드는 그리지 않는다). */
  readonly files: ReadonlyMap<string, PublicFileMeta>
  /** 본문 북마크의 메타(F-4b · 정본 §3.4 [보강 F-4] ⑤) — 열쇠는 해시를 뗀 주소. 캐시를 **읽기만** 한다(익명 방문이 가져오기를 일으키지 않는다). */
  readonly bookmarks: ReadonlyMap<string, LinkPreview>
  readonly table: PublicTable | null
  /** 주소의 날짜 창 · 뷰 탭 값(PV-4) — 뷰 탭의 링크가 다른 값을 둔 채 이 데이터베이스의 `v` 만 바꾼다. */
  readonly query: WindowQuery
  /** 연 페이지가 데이터베이스의 행이면 그 속성 묶음(6a-2c-2 — 제목 아래). 아니면 null. */
  readonly rowProperties: PublicRowProperties | null
}

/** 공개 파일 카드의 메타(F-1a). */
export type PublicFileMeta = { readonly name: string; readonly sizeBytes: number }

export type PublicRead =
  | { readonly ok: true; readonly value: PublicPageView }
  | { readonly ok: false; readonly reason: Exclude<PublicAccessFailure, 'locked'> }
  /** 암호가 있는 링크(UL-1) — 암호 화면이 폼을 보낼 토큰만 싣는다. 페이지의 것은 아무것도 싣지 않는다. */
  | { readonly ok: false; readonly reason: 'locked'; readonly token: string }

type ScopeRow = BodyRow & { lifecycle: string }

/** 토큰(과 하위 페이지 id)으로 공개 화면의 재료를 읽는다 — 판정과 같은 스냅샷에서. `unlocks` 는 방문자의 연 표시다(UL-1). */
export async function readPublicPage(
  token: string,
  unlocks: Unlocks,
  pageId?: string,
  options: { readonly base?: string; readonly window?: WindowQuery } = {},
): Promise<PublicRead> {
  return withReadTransaction(async (tx) => {
    const access = await resolvePublicPageIn(tx, token, unlocks, pageId)
    if (!access.ok) return access.reason === 'locked' ? { ok: false, reason: 'locked', token } : { ok: false, reason: access.reason }
    const target = access.value

    const page = await tx.queryOne<{ type: string; parent_type: string; properties: Record<string, unknown> | null; format: Record<string, unknown> | null }>(
      `SELECT type, parent_type, properties, format FROM block WHERE id = $1`,
      [target.pageId],
    )
    // 게시된 데이터베이스(6a-2c-2) — 본문이 없고 표다. 아이콘은 데이터베이스의 칸(`database.icon` · 8c-3b)이다.
    const isDatabase = page.type === 'database'
    const databaseIcon = isDatabase
      ? readPageIcon((await tx.queryMaybe<{ icon: unknown }>(`SELECT icon FROM database WHERE id = $1`, [target.pageId]))?.icon ?? null)
      : null
    const scope = isDatabase ? [] : await readScope(tx, target.workspaceId, target.pageId)

    // 하위 페이지 · 인라인 데이터베이스(I-4b) 참조 · 페이지 멘션 중 이 토큰으로 열 수 있는 것
    const refIds = scope.filter((row) => isRefType(row.type)).map((row) => row.id)
    // 동기화 블록 사본(SB-5 · 정본 [보강 SB-0] ⑱ [SB-5 고침] ⓑ) — 원본 페이지가 지금 웹에 열려 있을 때만 원본의 내용으로 펴고 아니면 뺀다. 멘션 ·
    // 파일 · 북마크를 모으기 전에 편다(펼친 내용도 이 링크의 닫힌 참조 거르기를 지난다 · 원본 안에는 참조가 없다 — SY5)
    const draft = await withPublicSyncedContents(tx, target.workspaceId, unlocks, rowsToDoc(target.pageId, scope.filter((row) => row.lifecycle === 'live')))
    const mentions = mentionsOf(draft.blocks)
    const openable = await openablePagesIn(tx, target.workspaceId, target.rootId, [...refIds, ...mentions.pages])
    // 본문 안의 인라인 데이터베이스(I-4b) — 열 수 있는 것마다 공개 표(공개 표와 같은 규칙 · 서버가 한 번에 그린다). 소유한 소스가 없는
    // 그릇(본문 안의 연결된 데이터베이스)은 그리지 않는다 — 이름 줄도 · 이름도 싣지 않는다(정본 [보강 L-1] ④)
    const inlineDatabases = new Map<string, PublicTable>()
    const hidden = new Set<string>()
    // 링크 한 줄(TI-1 — `is_inline = false` 인 본문 안의 데이터베이스)은 이름 줄만 — 표를 읽지 않는다(행 · 뷰도 싣지 않는다). 열 수 있는 조건은 펼친 표와 같다
    const openDatabaseIds = scope.filter((row) => row.type === DATABASE_TYPE && row.lifecycle === 'live' && openable.has(row.id)).map((row) => row.id)
    const lineDatabases: ReadonlySet<string> =
      openDatabaseIds.length === 0
        ? new Set()
        : new Set((await tx.query<{ id: string }>(`SELECT id FROM database WHERE id = ANY($1::uuid[]) AND NOT is_inline`, [openDatabaseIds])).map((row) => row.id))
    for (const row of scope) {
      if (row.type !== DATABASE_TYPE || row.lifecycle !== 'live' || !openable.has(row.id) || lineDatabases.has(row.id)) continue
      const table = await publicTableOf(tx, row.id, null, options.window?.v ?? [])
      if (table === null) hidden.add(row.id)
      else inlineDatabases.set(row.id, table)
    }
    // "전체 폭"(FW-1) — 그릴 데이터베이스 중 켜진 것. 공개 화면도 앱과 같은 값을 읽는다
    const wideDatabases: ReadonlySet<string> =
      inlineDatabases.size === 0
        ? new Set()
        : new Set(
            (await tx.query<{ id: string }>(`SELECT id FROM database WHERE id = ANY($1::uuid[]) AND is_full_width`, [[...inlineDatabases.keys()]])).map((row) => row.id),
          )
    // 설명(DD-1) — 그리는 표(인라인)와 연 데이터베이스의 것만 읽는다
    const describedIds = isDatabase ? [target.pageId] : [...inlineDatabases.keys()]
    const databaseDescriptions: ReadonlyMap<string, string> =
      describedIds.length === 0
        ? new Map()
        : new Map(
            (await tx.query<{ id: string; description: string }>(`SELECT id, description FROM database WHERE id = ANY($1::uuid[]) AND description IS NOT NULL`, [describedIds])).map(
              (row) => [row.id, row.description],
            ),
          )
    const shown: ReadonlySet<string> = hidden.size === 0 ? openable : new Set([...openable].filter((id) => !hidden.has(id)))
    const doc: EditorDoc = { blocks: withoutClosedRefs(draft.blocks, shown) }
    // 파일 블록의 이름 · 크기(F-1a) — 이 워크스페이스의 파일만
    const files = await publicFilesIn(tx, target.workspaceId, doc)
    // 북마크의 메타(F-4b) — 전역 캐시를 읽기만(가져오지 않는다)
    const bookmarks = await readLinkPreviews(bookmarkUrlsOf(doc.blocks))

    const titled = [...new Set([...target.chain, ...shown])]
    const titles = await tx.query<{ id: string; type: string; properties: Record<string, unknown> | null }>(
      `SELECT id, type, properties FROM block WHERE id = ANY($1::uuid[])`,
      [titled],
    )
    const emojiIds = [...new Set([...mentions.emoji, ...emojiIdsOf(readTitle(page.properties))])]
    const emoji =
      emojiIds.length === 0
        ? []
        : await tx.query<{ id: string; name: string; deleted: boolean }>(
            `SELECT id, name, deleted_at IS NOT NULL AS deleted FROM custom_emoji WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
            [target.workspaceId, emojiIds],
          )
    const people =
      mentions.people.length === 0
        ? []
        : await tx.query<{ id: string; name: string }>(
            `SELECT u.id, u.name FROM "user" u
               JOIN workspace_member m ON m.user_id = u.id AND m.workspace_id = $2
              WHERE u.id = ANY($1::uuid[])`,
            [mentions.people, target.workspaceId],
          )

    // 그룹 멘션(GM-1) — 사람 멘션과 같게(이름을 싣는다 · 이 워크스페이스의 살아 있는 그룹만 · 아니면 "알 수 없는 그룹")
    const groups =
      mentions.groups.length === 0
        ? []
        : await tx.query<{ id: string; name: string }>(
            `SELECT id, name FROM "group" WHERE id = ANY($1::uuid[]) AND workspace_id = $2 AND deleted_at IS NULL`,
            [mentions.groups, target.workspaceId],
          )

    return {
      ok: true,
      value: {
        token,
        base: options.base ?? `/p/${token}`,
        target,
        allowDuplicate: target.linkAllowsDuplicate && target.policyAllowsDuplicate,
        title: readTitle(page.properties),
        icon: await liveIconIn(tx, target.workspaceId, isDatabase ? databaseIcon : pageIconOfFormat(page.format)),
        cover: isDatabase ? null : pageCoverOfFormat(page.format),
        coverPosition: coverPositionOfFormat(page.format),
        appearance: isDatabase || page.parent_type === 'data_source' ? DEFAULT_PAGE_APPEARANCE : pageAppearanceOfFormat(page.format),
        doc,
        pages: new Map(titles.map((row) => [row.id, readTitle(row.properties)])),
        databaseIds: new Set(titles.filter((row) => row.type === DATABASE_TYPE).map((row) => row.id)),
        people: new Map(people.map((row) => [row.id, row.name])),
        groups: new Map(groups.map((row) => [row.id, row.name])),
        emoji: new Map(emoji.map((row) => [row.id, { name: row.name, deleted: row.deleted }])),
        table: isDatabase ? await readPublicTableIn(tx, target, options.window ?? {}, options.window?.v ?? []) : null,
        query: options.window ?? {},
        databases: inlineDatabases,
        lineDatabases,
        wideDatabases,
        databaseDescriptions,
        files,
        bookmarks,
        rowProperties: isDatabase ? null : await readPublicRowPropertiesIn(tx, target),
      },
    } as const
  })
}

/**
 * 공개 화면에 세울 아이콘 — 지운 커스텀 이모지(7c-2a)는 없는 것으로 내린다. 앱은 그림이 못 오면 클라이언트 부품이 기본 글리프로
 * 바꾸지만(`page-icon-image.tsx`) 공개 화면은 서버가 그린 `<img>` 뿐이라 깨진 그림이 선다 — 판정을 서버로 당긴다(정본 [보강] 커스텀
 * 이모지 ⑤ · 공개 파일 경로도 살아 있는 것만 준다).
 */
async function liveIconIn(tx: Tx, workspaceId: string, icon: PageIcon | null): Promise<PageIcon | null> {
  if (icon?.type !== 'custom_emoji') return icon
  const live = await tx.queryMaybe<{ id: string }>(
    `SELECT id FROM custom_emoji WHERE id = $1 AND workspace_id = $2 AND deleted_at IS NULL`,
    [icon.custom_emoji.id, workspaceId],
  )
  return live === null ? null : icon
}

/**
 * 이 페이지의 문서 범위 — 재귀가 페이지에서 멈춘다(자식 페이지의 본문은 그 페이지의 것). 앱의 본문 읽기와 같은 규칙을 이 파일의 질의로
 * 쓴다(머리말 — 앱의 조회 함수를 부르지 않는다).
 */
async function readScope(tx: Tx, workspaceId: string, pageId: string): Promise<ScopeRow[]> {
  return tx.query<ScopeRow>(
    `WITH RECURSIVE doc_scope AS (
         SELECT b.id, b.type, b.parent_id, b.order_key, b.properties, b.format, b.lifecycle
           FROM block b
          WHERE b.parent_id = $1 AND b.workspace_id = $2 AND b.parent_type = 'block'
       UNION ALL
         SELECT c.id, c.type, c.parent_id, c.order_key, c.properties, c.format, c.lifecycle
           FROM block c
           JOIN doc_scope s ON c.parent_id = s.id
          WHERE s.type <> $3 AND c.workspace_id = $2 AND c.parent_type = 'block'
     )
     SELECT * FROM doc_scope`,
    [pageId, workspaceId, PAGE_TYPE],
  )
}

/**
 * 사본을 원본의 내용으로 편다(SB-5 · ⑱) — 이 파일의 질의로 원본 X 의 페이지 A 를 찾고(X 의 행이 살아 있는 원본 · 조상 중 가장 깊은 페이지) A 가
 * **지금 웹에 열려 있으면**(`webExposureIn(…).open` — 어느 게시 루트든 · 상속 절단 · 휴지통 · 테이크다운 · 정책) X 의 하위 행을 자식으로 단다.
 * 아니면 사본을 블록째 뺀다(공개로 보는 사람에게 자리 · 접근 요청을 보이지 않는다). 원본 페이지는 문서 차례로 `SYNCED_EXPAND_PAGES` 개까지.
 */
async function withPublicSyncedContents(tx: Tx, workspaceId: string, unlocks: Unlocks, doc: EditorDoc): Promise<EditorDoc> {
  const wanted: string[] = []
  const collect = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      const from = block.type === SYNCED_BLOCK_TYPE ? syncedFromOf(block.properties, block.id) : null
      if (from !== null) wanted.push(from)
      else collect(block.children ?? [])
    }
  }
  collect(doc.blocks)
  const open = new Map<string, readonly EditorBlock[]>()
  if (wanted.length > 0) {
    const originals = await tx.query<{ id: string; page_id: string }>(
      `SELECT x.id, p.id AS page_id
         FROM block x
         JOIN LATERAL (
           SELECT a.id FROM unnest(x.ancestor_path) WITH ORDINALITY AS t(id, depth)
             JOIN block a ON a.id = t.id AND a.type = 'page'
            ORDER BY t.depth DESC LIMIT 1
         ) p ON true
        WHERE x.id = ANY($1::uuid[]) AND x.workspace_id = $2 AND x.type = $3 AND NOT (x.properties ? $4)`,
      [[...new Set(wanted)], workspaceId, SYNCED_BLOCK_TYPE, SYNCED_FROM_KEY],
    )
    const pageOf = new Map(originals.map((r) => [r.id, r.page_id]))
    const pages = [...new Set(wanted.flatMap((x) => (pageOf.has(x) ? [pageOf.get(x)!] : [])))].slice(0, SYNCED_EXPAND_PAGES)
    const exposed = new Set<string>()
    for (const page of pages) if ((await webExposureIn(tx, workspaceId, page, unlocks)).open) exposed.add(page)
    const shown = originals.filter((r) => exposed.has(r.page_id)).map((r) => r.id)
    if (shown.length > 0) {
      const rows = await tx.query<BodyRow & { ancestor_path: string[] }>(
        `SELECT b.id, b.type, b.parent_id, b.order_key, b.properties, b.format, b.ancestor_path
           FROM block b
          WHERE b.workspace_id = $1 AND b.ancestor_path && $2::uuid[] AND b.parent_type = 'block' AND b.lifecycle = 'live'`,
        [workspaceId, shown],
      )
      const set = new Set(shown)
      const under = new Map<string, BodyRow[]>(shown.map((x) => [x, []]))
      for (const row of rows) {
        const x = row.ancestor_path.find((id) => set.has(id))
        if (x !== undefined) under.get(x)!.push(row)
      }
      for (const [x, list] of under) open.set(x, rowsToDoc(x, list).blocks)
    }
  }
  const walk = (blocks: readonly EditorBlock[]): EditorBlock[] =>
    blocks.flatMap((block) => {
      if (block.type !== SYNCED_BLOCK_TYPE || !isSyncedCopyProps(block.properties)) {
        return [block.children && block.children.length > 0 ? { ...block, children: walk(block.children) } : block]
      }
      const from = syncedFromOf(block.properties, block.id)
      const content = from === null ? undefined : open.get(from)
      return content === undefined ? [] : [{ ...block, children: content }]
    })
  return { blocks: walk(doc.blocks) }
}

/** 열 수 없는 하위 페이지 · 인라인 데이터베이스 참조를 뺀다 — 자식까지(참조는 자식이 없지만 계약 밖의 값에도 안전하게). */
function withoutClosedRefs(blocks: readonly EditorBlock[], openable: ReadonlySet<string>): EditorBlock[] {
  return blocks
    .filter((block) => !isRefType(block.type) || openable.has(block.id))
    .map((block) => (block.children && block.children.length > 0 ? { ...block, children: withoutClosedRefs(block.children, openable) } : block))
}

/** 문서의 모든 글자(제목 · 표 셀 · 코드 캡션)에서 멘션의 대상을 모은다. */
/** 런들에 나오는 커스텀 이모지 id(소문자) — 7c-3c. */
function emojiIdsOf(runs: readonly RichTextRun[]): string[] {
  return runs.map(customEmojiIdOfRun).filter((id): id is string => id !== null).map((id) => id.toLowerCase())
}

/** 본문의 파일 · 오디오 블록이 가리키는 **이 워크스페이스**의 파일 — 이름 · 크기(F-1a · 정본 [보강 F-1] ⑤ · [보강 AU-1] ⑥). 다른 워크스페이스의 id 는 없는 것과 같다. */
async function publicFilesIn(tx: Tx, workspaceId: string, doc: EditorDoc): Promise<Map<string, PublicFileMeta>> {
  const ids = new Set<string>()
  const walk = (blocks: readonly EditorBlock[]): void => {
    for (const block of blocks) {
      if (block.type === FILE_TYPE || block.type === AUDIO_TYPE || block.type === PDF_TYPE) {
        const source = readFileSource(block.properties)
        if (source?.kind === 'file') ids.add(source.fileId)
      }
      walk(block.children ?? [])
    }
  }
  walk(doc.blocks)
  if (ids.size === 0) return new Map()
  const rows = await tx.query<{ id: string; original_name: string | null; size_bytes: string | number }>(
    `SELECT id, original_name, size_bytes FROM file WHERE workspace_id = $1 AND id = ANY($2::uuid[])`,
    [workspaceId, [...ids]],
  )
  return new Map(rows.map((row) => [row.id, { name: fileDisplayName({ kind: 'file', fileId: row.id }, row.original_name), sizeBytes: Number(row.size_bytes) }]))
}

/** 본문의 북마크 주소 — 캐시 열쇠(해시를 뗀 주소)로. */
function bookmarkUrlsOf(blocks: readonly EditorBlock[]): string[] {
  const out = new Set<string>()
  const walk = (list: readonly EditorBlock[]): void => {
    for (const block of list) {
      if (block.type === BOOKMARK_TYPE) {
        const url = readBookmarkUrl(block.properties)
        const key = url === null ? null : bookmarkCacheUrl(url)
        if (key !== null) out.add(key)
      }
      walk(block.children ?? [])
    }
  }
  walk(blocks)
  return [...out]
}

function mentionsOf(blocks: readonly EditorBlock[]): { pages: string[]; people: string[]; groups: string[]; emoji: string[] } {
  const pages = new Set<string>()
  const people = new Set<string>()
  const groups = new Set<string>()
  const emoji = new Set<string>()
  const visitRuns = (runs: readonly RichTextRun[]): void => {
    for (const id of emojiIdsOf(runs)) emoji.add(id)
    for (const run of runs) {
      const target = mentionTarget(run)
      if (target?.kind === 'page') pages.add(target.id)
      else if (target?.kind === 'user') people.add(target.id)
      else if (target?.kind === 'group') groups.add(target.id)
    }
  }
  const visit = (block: EditorBlock): void => {
    // 페이지 링크(LB-1) — 멘션과 같은 문: 이 토큰으로 열 수 있는 것만 제목이 온다
    const linked = linkTargetOfBlock(block)
    if (linked !== null) pages.add(linked)
    visitRuns(block.title ?? [])
    const properties = (block.properties ?? {}) as Record<string, unknown>
    for (const cell of cellsOf(properties)) visitRuns(cell)
    visitRuns(codeCaptionRuns(properties))
    for (const child of block.children ?? []) visit(child)
  }
  for (const block of blocks) visit(block)
  return { pages: [...pages], people: [...people], groups: [...groups], emoji: [...emoji] }
}

/**
 * 사이트 주소로 연다(6c-1 · 정본 [보강] 사이트 주소 ②) — 주소 → 그 링크의 토큰 → 토큰과 같은 판정 · 같은 읽기. 화면 안의 링크는 사이트
 * 주소로 만든다(⑤). 없거나 해제됐으면 `not_found`(이유를 말하지 않는다).
 */
export async function readSitePage(domain: string, slug: string, unlocks: Unlocks, pageId?: string, window?: WindowQuery): Promise<PublicRead> {
  const token = await withReadTransaction((tx) => resolveSiteTokenIn(tx, domain, slug))
  if (token === null) return { ok: false, reason: 'not_found' }
  return readPublicPage(token, unlocks, pageId,{ base: siteBasePath(domain, slug), ...(window === undefined ? {} : { window }) })
}
