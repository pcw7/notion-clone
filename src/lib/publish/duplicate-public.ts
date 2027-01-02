/**
 * 공개 페이지를 내 워크스페이스로 복제 (DU-1 · F-06-08 · 데이터베이스는 DU-3)
 *
 * 정본: 00-canonical-data-model.md §3.3 끝 [보강 DU-1] · [보강 DU-3]
 *
 * ──────────────────────────────────────────────────────────────────────
 * 재료는 공개 읽기의 결과뿐이다
 * ──────────────────────────────────────────────────────────────────────
 *
 * 원본 쪽은 `readPublicPage`(페이지 · 행마다) · 데이터베이스의 탭(`public-database-copy.ts`) · 공개 파일 경로(`readPublicBlockFile`)만 부른다 —
 * 원본 워크스페이스의 행 · Y.Doc · 파일을 다른 질의로 읽지 않고 원본 쪽 `SessionContext` 도 없다. 그래서 방문자가 볼 수 있는 것만 사본에 간다
 * (제한된 하위 페이지 · 닫힌 동기화 블록 · 상속을 끊은 행은 공개 읽기가 이미 뺐다). `ctx` 는 **받는** 워크스페이스의 것이다. 원본 워크스페이스에는
 * 아무것도 적지 않는다.
 *
 * 차례: ① 나무를 너비 우선으로 읽는다(페이지 · 데이터베이스 · 그 행) ② 파일을 하나씩 읽어 받는 쪽 저장소에 쓴다 ③ 받는 쪽 트랜잭션 하나에서
 * 파일 행 · 페이지 · 데이터베이스 · 본문을 쓴다. ① · ② 는 트랜잭션 밖이다(원본을 잠그지 않고 · 긴 트랜잭션을 만들지 않는다). 어디서 실패하든
 * 페이지도 파일 행도 남지 않고, 써 둔 객체는 지운다.
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { MAX_DUPLICATE_BLOCKS, MAX_DUPLICATE_PAGES } from '../block/duplicate.ts'
import { withFreshPages } from '../block/fresh-pages.ts'
import { coverFileId, DEFAULT_COVER_POSITION, PAGE_COVER_KEY, PAGE_COVER_POSITION_KEY, pageCoverJson, type PageCover } from '../block/page-cover.ts'
import { appearanceFormatEntries } from '../block/page-appearance.ts'
import { iconFileId, PAGE_ICON_KEY, pageIconJson, type PageIcon } from '../block/page-icon.ts'
import { toPlainText, type RichTextRun } from '../contracts/rich-text.ts'
import { withTransaction } from '../db/tx.ts'
import type { EditorDoc } from '../editor/document.ts'
import { discardStoredObjects, insertStoredFileIn, putFileObject, type PutFile } from '../file/file.ts'
import { addFormatFileReferences } from '../file/icon-reference.ts'
import { isUuid } from '../ids.ts'
import { DatabasePlacementError, writePublicDatabaseIn, type DatabasePlan } from './duplicate-public-database.ts'
import { copyCell, fitTitle, MAX_DUPLICATE_DATABASE_ROWS, planOptions, planViews } from './public-database-copy-plan.ts'
import { readPublicDatabaseCopy, type DatabaseMaterial } from './public-database-copy.ts'
import { readPublicBlockFile, type PublicFileKind } from './public-file.ts'
import { readPublicPage, type PublicPageView } from './public-read.ts'
import type { Unlocks } from './public-unlock.ts'
import { blockIds, childPageIds, countBlocks, databaseRefIds, fileRefsOf, portableUrl, remapPublicDoc, remapPublicRuns, sourceKey, type PublicRefs } from './duplicate-public-remap.ts'

/** 복제 한 번에 복사하는 파일 바이트의 합. */
export const MAX_DUPLICATE_FILE_BYTES = 100 * 1024 * 1024

export type DuplicatePublicFailure =
  /** 공개되지 않았다(없는 토큰 · 해제 · 테이크다운 · 공개 밖의 페이지). */
  | 'not_found'
  /** 링크가 만료됐다. */
  | 'expired'
  /** 게시한 사람 · 원본 워크스페이스의 정책이 복제를 허용하지 않는다. */
  | 'not_allowed'
  /** 받는 워크스페이스에 개인 페이지를 만들 수 없다(게스트). */
  | 'forbidden'
  /** 페이지 · 블록 · 행 · 파일 합계의 상한. */
  | 'too_large'

export type DuplicatePublicResult =
  | {
      readonly ok: true
      readonly value: {
        /** 사본의 뿌리 — 페이지 또는(`isDatabase`) 데이터베이스. */
        readonly pageId: string
        readonly isDatabase: boolean
        readonly pages: number
        /** 옮긴 데이터베이스 행의 수. */
        readonly rows: number
        /** 처음 100줄만 옮긴 데이터베이스의 수. */
        readonly truncatedDatabases: number
        readonly skippedDatabases: number
        readonly skippedFiles: number
      }
    }
  | { readonly ok: false; readonly reason: DuplicatePublicFailure }

const fail = (reason: DuplicatePublicFailure) => ({ ok: false, reason }) as const

/** 페이지 또는 데이터베이스의 행. */
type Source = { readonly id: string; readonly view: PublicPageView; readonly parentId: string | null; readonly row: boolean }

type DatabaseSource = {
  readonly id: string
  readonly hostId: string | null
  readonly line: boolean
  readonly wide: boolean
  /** 데이터베이스를 직접 연 공개 화면 — 이름 · 아이콘 · 설명 · 칸의 멘션이 이것을 본다. */
  readonly view: PublicPageView
  readonly material: DatabaseMaterial
}

/** 사본을 만드는 차례 — 페이지 하나 또는 데이터베이스 하나(행까지). 부모가 늘 앞에 선다. */
type Step = { readonly kind: 'page' | 'database'; readonly id: string }

type Tree = { readonly sources: readonly Source[]; readonly databases: readonly DatabaseSource[]; readonly steps: readonly Step[] }

/** 이 방문자(받는 워크스페이스)에게 복제가 허용되는가 — 같은 워크스페이스면 "다른 워크스페이스로" 의 정책은 보지 않는다. */
function allows(view: PublicPageView, ctx: SessionContext): boolean {
  return view.target.workspaceId === ctx.workspaceId ? view.target.linkAllowsDuplicate : view.allowDuplicate
}

/** 뿌리에서 하위 페이지 · 데이터베이스 · 그 행을 너비 우선으로 — 방문한 id 로 순환을 끊는다. */
async function readTree(
  ctx: SessionContext,
  token: string,
  unlocks: Unlocks,
  pageId: string | undefined,
): Promise<DuplicatePublicFailure | Tree> {
  const first = await readPublicPage(token, unlocks, pageId)
  // 잠긴 링크는 없는 것과 같다(UL-1) — 까닭을 말하지 않는다
  if (!first.ok) return first.reason === 'locked' ? 'not_found' : first.reason
  if (!allows(first.value, ctx)) return 'not_allowed'

  const sources: Source[] = []
  const databases: DatabaseSource[] = []
  const steps: Step[] = []
  const seen = new Set<string>()
  let blocks = 0
  let pages = 0
  let rows = 0

  const add = (source: Source): void => {
    seen.add(source.id)
    sources.push(source)
    blocks += countBlocks(source.view.doc)
  }

  /** 읽는 사이에 닫힌 것은 없는 것이다. 만료는 링크 전체의 일이다. */
  const readOpen = async (id: string): Promise<DuplicatePublicFailure | PublicPageView | null> => {
    const read = await readPublicPage(token, unlocks, id)
    // 만료 · 잠김(읽는 사이에 암호를 건 것)은 링크 전체의 일이다
    if (!read.ok) return read.reason === 'expired' ? 'expired' : read.reason === 'locked' ? 'not_found' : null
    // 읽는 사이에 허용을 끈 것
    return allows(read.value, ctx) ? read.value : 'not_allowed'
  }

  const addDatabase = async (id: string, view: PublicPageView, host: Source | null): Promise<DuplicatePublicFailure | null> => {
    const material = await readPublicDatabaseCopy(token, unlocks, id)
    if (material === null) return null
    rows += material.rows.length
    if (rows > MAX_DUPLICATE_DATABASE_ROWS) return 'too_large'
    databases.push({ id, hostId: host?.id ?? null, line: host?.view.lineDatabases.has(id) ?? false, wide: host?.view.wideDatabases.has(id) ?? false, view, material })
    steps.push({ kind: 'database', id })
    for (const row of material.rows) {
      const read = await readOpen(row.id)
      if (typeof read === 'string') return read
      if (read !== null) add({ id: row.id, view: read, parentId: id, row: true })
    }
    return null
  }

  if (first.value.table !== null) {
    seen.add(first.value.target.pageId)
    const failed = await addDatabase(first.value.target.pageId, first.value, null)
    if (failed !== null) return failed
    // 그릴 공개 표가 없는 데이터베이스(붙인 소스만 가진 그릇)
    if (databases.length === 0) return 'not_found'
  } else {
    add({ id: first.value.target.pageId, view: first.value, parentId: null, row: false })
    steps.push({ kind: 'page', id: first.value.target.pageId })
    pages = 1
  }

  for (let at = 0; at < sources.length; at += 1) {
    const parent = sources[at]!
    for (const id of childPageIds(parent.view.doc)) {
      if (blocks > MAX_DUPLICATE_BLOCKS) return 'too_large'
      if (seen.has(id)) continue
      seen.add(id)
      const read = await readOpen(id)
      if (typeof read === 'string') return read
      if (read === null || read.table !== null) continue
      if (pages >= MAX_DUPLICATE_PAGES) return 'too_large'
      pages += 1
      add({ id, view: read, parentId: parent.id, row: false })
      steps.push({ kind: 'page', id })
    }
    for (const id of databaseRefIds(parent.view.doc)) {
      if (blocks > MAX_DUPLICATE_BLOCKS) return 'too_large'
      if (seen.has(id)) continue
      seen.add(id)
      const read = await readOpen(id)
      if (typeof read === 'string') return read
      if (read === null || read.table === null) continue
      const failed = await addDatabase(id, read, parent)
      if (failed !== null) return failed
    }
  }
  return blocks > MAX_DUPLICATE_BLOCKS ? 'too_large' : { sources, databases, steps }
}

type FileUse = { readonly blockId: string; readonly kind: PublicFileKind; readonly fileId: string }

/** 본문 · 아이콘 · 커버가 쓰는 올린 파일. */
function fileUsesOf(source: { readonly id: string; readonly view: PublicPageView }): FileUse[] {
  const icon = iconFileId(source.view.icon)
  const cover = coverFileId(source.view.cover)
  return [
    ...fileRefsOf(source.view.doc),
    ...(icon === null ? [] : [{ blockId: source.id, kind: 'icon' as const, fileId: icon }]),
    ...(cover === null ? [] : [{ blockId: source.id, kind: 'cover' as const, fileId: cover }]),
  ]
}

const cardKey = (rowId: string, propertyId: string): string => `${rowId} ${propertyId}`

type Files = {
  readonly copies: ReadonlyMap<string, PutFile>
  /** 갤러리 카드로 연 파일 칸의 첫 이미지 — 열쇠는 `cardKey`. */
  readonly cards: ReadonlyMap<string, PutFile>
  readonly skipped: number
}

/** 같은 파일은 한 번만 · 하나씩 읽어 쓴다(메모리). 바이트는 공개 파일 경로로만 얻는다. */
async function copyFiles(ctx: SessionContext, token: string, unlocks: Unlocks, tree: Tree, stored: string[]): Promise<'too_large' | Files> {
  const copies = new Map<string, PutFile>()
  const cards = new Map<string, PutFile>()
  const unread = new Set<string>()
  let total = 0
  const read = async (blockId: string, kind: PublicFileKind, propertyId?: string): Promise<'too_large' | PutFile | null> => {
    const file = await readPublicBlockFile(token, unlocks, blockId, kind, propertyId)
    if (file === null) return null
    total += file.bytes.byteLength
    if (total > MAX_DUPLICATE_FILE_BYTES) return 'too_large'
    return putFileObject(ctx, { id: randomUUID(), bytes: file.bytes, mime: file.mime, originalName: file.originalName }, stored)
  }
  const uses = [...tree.sources.flatMap(fileUsesOf), ...tree.databases.flatMap((db) => fileUsesOf({ id: db.id, view: db.view }).filter((u) => u.kind === 'icon'))]
  for (const use of uses) {
    if (copies.has(use.fileId)) continue
    const copy = await read(use.blockId, use.kind)
    if (copy === 'too_large') return copy
    if (copy === null) unread.add(use.fileId)
    else copies.set(use.fileId, copy)
  }
  // 파일 칸 — 공개 화면은 이름만 싣고 바이트는 갤러리 카드의 첫 이미지만 열린다. 나머지 이름은 옮기지 못한 파일로 센다
  let skippedCells = 0
  for (const db of tree.databases) {
    const columns = db.material.columns.filter((c) => c.type === 'files')
    for (const row of db.material.rows) {
      for (const column of columns) {
        // 올린 파일만 센다 — 바깥 링크(EF-1 · `url` 이 있다)는 `copyCell` 이 그대로 옮긴다
        const names = (row.cells[column.id] as { files?: readonly { url?: unknown }[] } | undefined)?.files?.filter((f) => f.url === undefined).length ?? 0
        if (names === 0) continue
        if (row.cardFiles.includes(column.id)) {
          const copy = await read(row.id, 'card', column.id)
          if (copy === 'too_large') return copy
          if (copy !== null) cards.set(cardKey(row.id, column.id), copy)
        }
        skippedCells += names - (cards.has(cardKey(row.id, column.id)) ? 1 : 0)
      }
    }
  }
  return { copies, cards, skipped: [...unread].filter((id) => !copies.has(id)).length + skippedCells }
}

/** 원본 워크스페이스의 id 들 — 사본의 주소(링크 · 바깥 그림)에 남지 않게 거른다. */
function sourceIdsOf(tree: Tree): ReadonlySet<string> {
  const viewIds = (view: PublicPageView): string[] => [
    view.target.workspaceId,
    ...view.target.chain,
    ...view.pages.keys(),
    ...view.people.keys(),
    ...view.groups.keys(),
    ...view.emoji.keys(),
    ...view.databases.keys(),
    ...blockIds(view.doc),
  ]
  const ids = [
    ...tree.sources.flatMap((source) => [source.id, ...viewIds(source.view), ...fileUsesOf(source).map((use) => use.fileId)]),
    ...tree.databases.flatMap((db) => [db.id, ...viewIds(db.view), ...db.material.sourceIds, ...fileUsesOf({ id: db.id, view: db.view }).map((use) => use.fileId)]),
  ]
  return new Set(ids.map(sourceKey))
}

/** 페이지의 모습 — 아이콘 · 커버 · 커버 위치 · 글꼴 따위. 커스텀 이모지 아이콘과 복사하지 못한 그림은 없다. */
function iconOf(from: PageIcon | null, files: ReadonlyMap<string, string>, sourceIds: ReadonlySet<string>): PageIcon | null {
  if (from === null || from.type === 'emoji') return from
  if (from.type === 'external') return portableUrl(from.url, sourceIds) ? from : null
  if (from.type !== 'file') return null
  const copy = files.get(from.file_id)
  return copy === undefined ? null : { type: 'file', file_id: copy }
}

function formatOf(view: PublicPageView, files: ReadonlyMap<string, string>, sourceIds: ReadonlySet<string>): Record<string, unknown> {
  const icon = iconOf(view.icon, files, sourceIds)
  const cover = ((): PageCover | null => {
    const from = view.cover
    if (from === null || from.type === 'gallery') return from
    if (from.type === 'external') return portableUrl(from.url, sourceIds) ? from : null
    const copy = files.get(from.file_id)
    return copy === undefined ? null : { type: 'file', file_id: copy }
  })()
  return Object.fromEntries(
    Object.entries({
      [PAGE_ICON_KEY]: icon === null ? null : pageIconJson(icon),
      [PAGE_COVER_KEY]: cover === null ? null : pageCoverJson(cover),
      [PAGE_COVER_POSITION_KEY]: cover === null || view.coverPosition === DEFAULT_COVER_POSITION ? null : view.coverPosition,
      ...appearanceFormatEntries(view.appearance),
    }).filter(([, value]) => value !== null),
  )
}

type PagePlan = { readonly copyId: string; readonly parentCopyId: string | null; readonly title: readonly RichTextRun[]; readonly doc: EditorDoc; readonly format: Record<string, unknown> }

type CopyPlan = {
  readonly pages: ReadonlyMap<string, PagePlan>
  /** 행의 본문 · 모습 — 행 자체는 데이터베이스의 계획이 만든다. */
  readonly rows: readonly PagePlan[]
  readonly databases: ReadonlyMap<string, DatabasePlan>
  readonly steps: readonly Step[]
  readonly rootId: string
  readonly skippedDatabases: number
}

function planCopy(tree: Tree, files: Files): CopyPlan {
  const ids = new Map([...tree.sources, ...tree.databases].map((source) => [source.id, randomUUID() as string]))
  const fileIds = new Map([...files.copies].map(([from, to]) => [from, to.id]))
  const sourceIds = sourceIdsOf(tree)
  let skippedDatabases = 0
  const refsOf = (view: PublicPageView, sourceId: string): PublicRefs => ({
    pages: ids,
    children: new Map(tree.sources.filter((other) => !other.row && other.parentId === sourceId).map((child) => [child.id, ids.get(child.id)!])),
    databases: new Map(tree.databases.filter((db) => db.hostId === sourceId).map((db) => [db.id, ids.get(db.id)!])),
    titles: view.pages,
    people: view.people,
    groups: view.groups,
    emoji: view.emoji,
    files: fileIds,
    sourceIds,
    newBlockId: () => randomUUID(),
  })

  const planned = tree.sources.map((source) => {
    const refs = refsOf(source.view, source.id)
    const remapped = remapPublicDoc(source.view.doc, refs)
    skippedDatabases += remapped.skippedDatabases
    const parent = source.row || source.parentId === null ? null : ids.get(source.parentId)!
    const plan: PagePlan = {
      copyId: ids.get(source.id)!,
      parentCopyId: parent,
      title: fitTitle(remapPublicRuns(source.view.title, refs)),
      doc: remapped.doc,
      format: formatOf(source.view, fileIds, sourceIds),
    }
    return { source, plan }
  })
  const read = new Set(tree.sources.map((source) => source.id))

  const databases = new Map(
    tree.databases.map((db): [string, DatabasePlan] => {
      const { material } = db
      const refs = refsOf(db.view, db.id)
      const options = planOptions(material.columns)
      const rows = material.rows
        .filter((row) => read.has(row.id))
        .map((row) => ({
          id: ids.get(row.id)!,
          title: fitTitle(remapPublicRuns(row.title, refs)),
          cells: material.columns.flatMap((column) => {
            const card = files.cards.get(cardKey(row.id, column.id))
            const value = copyCell(column, row.cells[column.id], {
              options: options.get(column.id),
              remapRuns: (runs) => remapPublicRuns(runs, refs),
              portable: (url) => portableUrl(url, sourceIds),
              files: card === undefined ? [] : [{ id: card.id, name: card.originalName?.slice(0, 255) || '파일' }],
              pin: material.pins.get(`${row.id} ${column.id}`) ?? null,
            })
            return value === null ? [] : [{ column: column.id, value }]
          }),
        }))
      const description = db.view.databaseDescriptions.get(db.id) ?? null
      return [
        db.id,
        {
          copyId: ids.get(db.id)!,
          hostId: db.hostId === null ? null : ids.get(db.hostId)!,
          line: db.line,
          wide: db.wide,
          name: toPlainText(db.view.title),
          icon: iconOf(db.view.icon, fileIds, sourceIds),
          description,
          columns: material.columns,
          options,
          views: planViews(material.views, new Map(material.columns.map((c) => [c.id, c.type]))),
          rows,
        },
      ]
    }),
  )

  return {
    pages: new Map(planned.filter(({ source }) => !source.row).map(({ source, plan }) => [source.id, plan])),
    rows: planned.filter(({ source }) => source.row).map(({ plan }) => plan),
    databases,
    steps: tree.steps,
    rootId: ids.get(tree.steps[0]!.id)!,
    skippedDatabases,
  }
}

/** 받는 쪽의 쓰기 — 파일 행 → 페이지 · 데이터베이스(위에서 아래로) → 본문. 순서의 까닭은 `block/duplicate.ts` 머리말 ② ③. */
async function writeCopy(ctx: SessionContext, files: Iterable<PutFile>, copy: CopyPlan): Promise<void> {
  const bodies = [...copy.pages.values(), ...copy.rows]
  await withTransaction(async (tx) => {
    for (const file of files) await insertStoredFileIn(tx, ctx, file)
    await withFreshPages(tx, ctx, async (fresh) => {
      // 데이터베이스 사이의 페이지는 모아서 한 번에 만든다(`fresh-pages.ts`)
      let waiting: PagePlan[] = []
      const flush = async () => {
        await fresh.create(waiting.map((plan) => ({ id: plan.copyId, parentId: plan.parentCopyId, title: plan.title })))
        waiting = []
      }
      for (const step of copy.steps) {
        if (step.kind === 'page') {
          waiting.push(copy.pages.get(step.id)!)
          continue
        }
        await flush()
        const database = copy.databases.get(step.id)!
        // 데이터베이스를 놓는 명령이 부모의 본문을 연다 — 만들어 둔 하위의 참조를 먼저 세운다
        if (database.hostId !== null) await fresh.release(database.hostId)
        await writePublicDatabaseIn(tx, ctx, database)
        for (const row of database.rows) fresh.adopt(row.id)
      }
      await flush()

      const formats = bodies.filter((plan) => Object.keys(plan.format).length > 0)
      if (formats.length > 0) {
        await tx.query(
          `UPDATE block b SET format = b.format || x.format FROM jsonb_to_recordset($1::jsonb) AS x(id uuid, format jsonb) WHERE b.id = x.id`,
          [JSON.stringify(formats.map((plan) => ({ id: plan.copyId, format: plan.format })))],
        )
        for (const plan of formats) await addFormatFileReferences(tx, ctx, plan.format)
      }
      for (const plan of bodies) {
        if (plan.doc.blocks.length === 0) continue
        const result = await fresh.write(plan.copyId, plan.doc)
        if (!result.ok) throw new Error(`공개 페이지 사본의 투영이 거부됐다(${result.reason}): ${plan.copyId}`)
      }
    })
  })
}

export async function duplicatePublicPage(
  ctx: SessionContext,
  input: { readonly token: string; readonly pageId?: string; readonly unlocks: Unlocks },
): Promise<DuplicatePublicResult> {
  if (ctx.role === 'guest') return fail('forbidden')
  if (input.pageId !== undefined && !isUuid(input.pageId)) return fail('not_found')
  const tree = await readTree(ctx, input.token, input.unlocks, input.pageId?.toLowerCase())
  if (typeof tree === 'string') return fail(tree)

  const stored: string[] = []
  try {
    const files = await copyFiles(ctx, input.token, input.unlocks, tree, stored)
    if (files === 'too_large') {
      await discardStoredObjects(stored)
      return fail('too_large')
    }
    const copy = planCopy(tree, files)
    await writeCopy(ctx, [...files.copies.values(), ...files.cards.values()], copy)
    return {
      ok: true,
      value: {
        pageId: copy.rootId,
        isDatabase: tree.steps[0]!.kind === 'database',
        pages: copy.pages.size,
        rows: [...copy.databases.values()].reduce((sum, db) => sum + db.rows.length, 0),
        truncatedDatabases: tree.databases.filter((db) => db.material.truncated).length,
        skippedDatabases: copy.skippedDatabases,
        skippedFiles: files.skipped,
      },
    }
  } catch (error) {
    await discardStoredObjects(stored)
    if (error instanceof DatabasePlacementError) return fail('too_large')
    throw error
  }
}
