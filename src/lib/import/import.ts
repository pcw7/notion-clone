/**
 * 파일 가져오기 — 마크다운 · 평문 · HTML · Word 파일 · ZIP 을 페이지로 (잔여 묶음 8m-1 · 8m-2a · 8m-2b · F-09-12)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] 가져오기 ① ~ ⑧ · 09-api-integrations.md F-09-12
 *
 * **CSV · TSV**(CV-1 · [보강 CV-1])는 낱 파일로만 — 파일 하나가 **데이터베이스 하나**다(`csv-database.ts`). 다른 낱 파일과 섞어 고를 수 있고
 * 전부이거나 아무것도는 같다.
 *
 * 그 밖의 파일 하나가 페이지 하나다. 본문은 `markdown.ts` 가 만든 문서를 **본문 세션**(`block/fresh-pages.ts` — 여러 페이지를 한 번에 쓰는 길 하나 ·
 * 복제와 같다)으로 쓴다.
 *
 *   · 낱 파일(`importFiles`) — `.md` · `.markdown` · `.txt` · `.html` · `.htm`(`html.ts` · [보강 HI-1]) · `.docx`(`docx.ts` · [보강 WD-1]) · 한 번에 스물 · 파일마다 요금제의 크기(`import.max_bytes`) · **전부이거나
 *     아무것도**(파일 하나라도 거부되면 아무 페이지도 남지 않는다)
 *   · ZIP(`importZip` · 8m-2a) — ZIP 자체가 요금제의 크기 안 · 풀린 크기의 합은 그 열 배(그리고 500 MiB)까지 · 항목 천 · 페이지 오백. 폴더 계층이
 *     페이지 나무가 된다(`zip-tree.ts`). **부분 성공** — 항목 하나의 문제(안전하지 않은 경로 · 암호 · 깨짐 · 가져올 수 없는 형식 · 같은 이름 ·
 *     글로 읽을 수 없음)는 그것만 건너뛰고 적는다. 읽을 수 없는 파일의 자리는 빈 페이지로 남긴다(그 아래 페이지들의 부모다). 구조의 거부(놓을 곳 ·
 *     깊이)는 전부를 되돌린다
 *   · ZIP 안의 CSV(ZC-1 · [보강 ZC-1]) — 파일 하나가 데이터베이스 하나이고 같은 이름 폴더의 Markdown 이 행의 본문이다(`csv-row-files.ts`). 읽을 수
 *     없는 CSV 는 그것만 건너뛰고(폴더의 파일은 전처럼 페이지) · 행 · 칸의 합이 CSV 의 상한을 넘으면 ZIP 전체를 거부한다
 *   · ZIP 안의 링크 · 이미지(8m-2b) — 다른 페이지의 `.md` 링크는 멘션, 한 줄짜리 링크 문단이 직속 하위를 가리키면 그 참조 블록(언급되지 않은
 *     하위는 끝에 선다 — 하위마다 참조가 **정확히 하나**), 본문이 이미지로 쓰는 파일은 올린 파일(같은 트랜잭션 · 바이트의 머리로 형식을 가린다 ·
 *     되돌려지면 저장한 객체를 지운다). 쓰이지 않은 파일 · 받지 않는 형식 · 너무 큰 이미지는 건너뛴 것으로 적는다
 *   · 놓을 곳 — 페이지를 주면 그 아래(하위 페이지를 만들 수 있어야 한다), 안 주면 **내 개인 최상위**(게스트는 개인 페이지가 없다)
 *   · 제목 — 첫 블록이 `# 제목` 이면 그것, 아니면 파일 · 폴더 이름(확장자 · 노션 id 접미를 뗀다)
 *   · 옮기지 못한 것(표 · HTML · 로컬 이미지 …)은 세어 돌려준다 — 화면이 그렇게 말한다
 */

import { randomUUID } from 'node:crypto'

import type { SessionContext } from '../auth/session-context.ts'
import { entitlement } from '../billing/entitlement.ts'
import { withFreshPages, type FreshPages } from '../block/fresh-pages.ts'
import { MAX_TITLE_LENGTH, PageError, titleFromPlainText } from '../block/page.ts'
import type { Tx } from '../db/tx.ts'
import { withCommandTransaction } from '../db/tx.ts'
import { isUuid } from '../ids.ts'
import type { EditorBlock, EditorDoc } from '../editor/document.ts'
import { REPORT_PATH } from '../export/plan.ts'
import { collisionKey } from '../export/zip.ts'
import { discardStoredObjects, storeFileIn } from '../file/file.ts'
import { MAX_FILENAME_BYTES, sniffImageMime, validateUpload, type AllowedMime } from '../file/limits.ts'
import { MAX_CSV_CELLS, MAX_CSV_ROWS, planCsv, writeCsvDatabase, type CsvFailure, type CsvPlan } from './csv-database.ts'
import { pairRowFiles, type PairedRows } from './csv-row-files.ts'
import type { CsvColumnType } from './csv-types.ts'
import type { DocxBudget, DocxFailure, docxToDoc } from './docx.ts'
import { emptyImportLosses, type ImportedDoc, type ImportLinks, type ImportLosses } from './doc-build.ts'
import { htmlToDoc, isTableDocument } from './html.ts'
import { importKindOf, titleFromFileName, titleFromStem } from './kinds.ts'
import { markdownToDoc, textToDoc } from './markdown.ts'
import { decodeText } from './text-decode.ts'
import { resolveZipHref } from './zip-links.ts'
import { readZip, type ZipEntry, type ZipSkipReason } from './zip-read.ts'
import { buildZipTree, countNodes, csvKeyOf, isPageKind, type TreeIgnoreReason, type TreeNode } from './zip-tree.ts'

export { importKindOf, titleFromFileName } from './kinds.ts'

export const MAX_IMPORT_FILES = 20
/** ZIP 의 항목 수 상한(폴더 포함) — 노션은 1만에서 실패 · 부분 임포트. */
export const MAX_ZIP_ENTRIES = 1000
/** ZIP 한 번에 만드는 페이지 수 상한 — 한 트랜잭션이다. */
export const MAX_ZIP_PAGES = 500
/** 풀린 크기의 합 — ZIP 크기 상한의 이 배수(그리고 절대 상한). 폭탄을 막는다. */
const ZIP_EXPANSION = 10
const ZIP_ABSOLUTE_BYTES = 500 * 1024 * 1024

export type ImportFile = { readonly name: string; readonly bytes: Uint8Array }

export type ImportFailure =
  /** 놓을 곳이 없다 — 없는 · 볼 수 없는 페이지 · 하위 페이지를 만들 수 없다 · 게스트의 개인 최상위. */
  | 'not_found'
  /** 파일이 없다(ZIP 이면 가져올 파일이 하나도 없다). */
  | 'no_files'
  /** 한 번에 받는 수 · ZIP 의 항목 · 페이지 수를 넘었다. */
  | 'too_many_files'
  /** 받지 않는 형식(확장자). */
  | 'unsupported_type'
  /** 요금제의 파일 크기 상한(ZIP 은 ZIP 자체 · 풀린 합)을 넘었다. */
  | 'too_large'
  /** 글로 읽을 수 없다 — UTF-8 · UTF-16(BOM) · CP949 가 아니다. */
  | 'invalid_encoding'
  /** CSV 의 거부([보강 CV-1]) — 닫히지 않은 따옴표 · 행 · 열 · 칸의 상한 · 칸 하나의 길이. */
  | Exclude<CsvFailure, 'invalid_encoding'>
  /** ZIP 으로 읽을 수 없다(ZIP 이 아니다 · ZIP64 · 여러 조각). */
  | 'invalid_zip'
  /** 페이지 깊이 상한. */
  | 'too_deep'
  /** 파일 하나의 본문이 페이지의 크기 상한(DS-1)을 넘는다 · Word 문서의 풀린 크기 · XML 의 상한도 이 말이다. */
  | 'doc_too_large'
  /** Word 문서로 읽을 수 없다 · 암호가 걸렸거나 옛 형식(.doc)이다([보강 WD-1]). */
  | Exclude<DocxFailure, 'docx_too_large'>

export type ImportSkipReason =
  | ZipSkipReason
  | TreeIgnoreReason
  | 'invalid_encoding'
  /** 읽을 수 없는 Word 문서([보강 WD-1]) — 글을 읽을 수 없는 파일처럼 빈 페이지로 남는다. */
  | DocxFailure
  /** 데이터베이스로 읽을 수 없는 CSV(ZC-1) — 따옴표 · 칸의 길이 · 열의 수. */
  | 'invalid_csv'
  | 'value_too_long'
  | 'too_many_columns'
  /** 페이지도 받는 이미지(PNG · JPEG · GIF · WEBP — 바이트로 가린다)도 아니다. */
  | 'unsupported_type'
  /** 이미지가 파일 하나의 상한(`MAX_UPLOAD_BYTES`)을 넘는다. */
  | 'image_too_large'
  /** 받는 이미지지만 어느 본문도 쓰지 않는다. */
  | 'unreferenced'
export type ImportSkip = { readonly path: string; readonly reason: ImportSkipReason }

export type ImportedDatabase = {
  readonly rows: number
  readonly columns: number
  readonly types: Readonly<Partial<Record<CsvColumnType, number>>>
  /** ZIP(ZC-1)에서만 — 본문을 넣은 행 수와 짝 없는 파일로 더한 행 수. */
  readonly bodies?: number
  readonly added?: number
}
/** 가져온 것 하나 — 페이지거나, CSV 면 데이터베이스(`database` — `id` 는 데이터베이스의 것). */
export type ImportedPage = {
  readonly id: string
  readonly title: string
  readonly source: string
  readonly losses: ImportLosses
  readonly database?: ImportedDatabase
}

export type ImportResult =
  | {
      readonly ok: true
      readonly value: {
        readonly pages: readonly ImportedPage[]
        readonly losses: ImportLosses
        /** 건너뛴 항목(ZIP 의 부분 성공) — 낱 파일 가져오기는 늘 빈 배열이다(전부이거나 아무것도). */
        readonly skipped: readonly ImportSkip[]
      }
    }
  | { readonly ok: false; readonly reason: ImportFailure; readonly file?: string; readonly limit?: number }

function addLosses(into: ImportLosses, from: ImportLosses): void {
  for (const key of Object.keys(from) as (keyof ImportLosses)[]) into[key] = (into[key] ?? 0) + (from[key] ?? 0)
}

const fail = (reason: ImportFailure, extra: { file?: string; limit?: number } = {}) => ({ ok: false, reason, ...extra }) as const

/** Word 문서의 그림 하나 — 본문과 같은 트랜잭션에서 저장한다. */
type DocxImage = { readonly id: string; readonly bytes: Uint8Array; readonly mime: AllowedMime; readonly originalName: string | null }
/** Word 가져오기의 한 요청 몫 — 변환기 · 상한 · 본문이 쓰기로 한 그림. */
type Word = { readonly toDoc: typeof docxToDoc; readonly budget: DocxBudget; readonly images: DocxImage[] }

/** 이름들에 Word 문서가 있을 때만 변환기(XML 해석기)를 받는다. */
async function wordFor(names: readonly string[], limit: number | null): Promise<Word | null> {
  if (!names.some((name) => importKindOf(name) === 'docx')) return null
  const { docxToDoc, docxBudget } = await import('./docx.ts')
  const budget = docxBudget(limit === null ? ZIP_ABSOLUTE_BYTES : Math.min(ZIP_ABSOLUTE_BYTES, limit * ZIP_EXPANSION))
  return { toDoc: docxToDoc, budget, images: [] }
}

/**
 * 파일 하나 → 문서. 글로 읽을 수 없거나(`text-decode.ts`) Word 문서로 읽을 수 없으면 그 까닭. `links` 는 ZIP 안의 상대 주소를 푼다
 * (마크다운 · HTML · Word 의 링크).
 */
function parseFile(
  name: string,
  bytes: Uint8Array,
  word: Word | null,
  links: ImportLinks | null = null,
): ImportedDoc | DocxFailure | 'invalid_encoding' {
  const kind = importKindOf(name)
  if (kind === 'docx') {
    const made = word!.toDoc(
      bytes,
      word!.budget,
      (image, path) => {
        const check = checkImage({ path, bytes: image })
        if (!check.ok) return null
        const id = randomUUID()
        word!.images.push({ id, bytes: image, mime: check.mime, originalName: assetName(path) })
        return id
      },
      links?.page,
    )
    return made.ok ? made.doc : made.reason
  }
  // NUL 은 `\uFFFD` 로 — CommonMark 의 규칙이고, 데이터베이스가 NUL 을 담지 못한다
  const text = decodeText(bytes)?.replaceAll('\u0000', '\uFFFD') ?? null
  if (text === null) return 'invalid_encoding'
  if (kind === 'html') return htmlToDoc(text, links)
  return kind === 'markdown' ? markdownToDoc(text, links) : textToDoc(text)
}

class PlacementError extends Error {
  readonly reason: 'not_found' | 'too_deep' | 'doc_too_large'
  /** 거부를 낳은 파일 — 화면이 이름을 말한다. */
  readonly file: string | undefined
  constructor(reason: 'not_found' | 'too_deep' | 'doc_too_large', file?: string) {
    super(reason)
    this.reason = reason
    this.file = file
  }
}

/** 페이지들을 차례로 놓는다(본문 없이 · 부모 없이면 내 개인 최상위). 놓을 곳의 거부는 `PlacementError` 로 — 부르는 쪽이 전부를 되돌린다. */
async function placePages(
  fresh: FreshPages,
  pages: readonly { readonly id: string; readonly parentId: string | null; readonly title: string }[],
): Promise<void> {
  try {
    await fresh.create(pages.map(({ id, parentId, title }) => ({ id, parentId, title: titleFromPlainText(title) })))
  } catch (e) {
    if (e instanceof PageError && (e.code === 'parent_not_found' || e.code === 'not_found')) throw new PlacementError('not_found')
    if (e instanceof PageError && e.code === 'too_deep') throw new PlacementError('too_deep')
    throw e
  }
}

/**
 * 본문을 통째로 쓴다. 참조 블록이 깊이 상한을 넘으면(토글 안의 하위) `PlacementError('too_deep')` · 본문이 페이지의 크기 상한(DS-1)을 넘으면
 * `PlacementError('doc_too_large')` — 요금제의 파일 크기 안에서도 블록이 아주 많은 파일은 넘는다.
 */
async function writeBody(fresh: FreshPages, pageId: string, doc: EditorDoc, source: string): Promise<void> {
  const written = await fresh.write(pageId, doc)
  if (!written.ok && written.reason === 'page_ref_too_deep') throw new PlacementError('too_deep')
  if (!written.ok && written.reason === 'doc_too_large') throw new PlacementError('doc_too_large', source)
  if (!written.ok) throw new Error(`가져온 본문의 투영이 거부됐다(${written.reason}): ${source}`)
}

/** 놓을 곳의 거부를 결과로 — 던지면 `withCommandTransaction` 이 되돌린다. */
async function placing<T extends { readonly ok: boolean }>(run: () => Promise<T>): Promise<T | ReturnType<typeof fail>> {
  try {
    return await run()
  } catch (e) {
    if (e instanceof PlacementError) return fail(e.reason, e.file === undefined ? {} : { file: e.file })
    throw e
  }
}

export async function importFiles(
  ctx: SessionContext,
  files: readonly ImportFile[],
  /** `timeZone` — CSV 의 오프셋 없는 시각이 속하는 시간대(DE-2 · 없으면 UTC). */
  target: { readonly parentPageId?: string | null; readonly timeZone?: string } = {},
): Promise<ImportResult> {
  const parentId = target.parentPageId ?? null
  if (parentId !== null && !isUuid(parentId)) return fail('not_found')
  if (files.length === 0) return fail('no_files')
  if (files.length > MAX_IMPORT_FILES) return fail('too_many_files', { limit: MAX_IMPORT_FILES })
  for (const file of files) {
    const kind = importKindOf(file.name)
    // ZIP 은 홀로 와야 한다(`importZip`) — 낱 파일 사이에 섞인 ZIP 은 받지 않는다.
    if (kind === null || kind === 'zip') return fail('unsupported_type', { file: file.name })
  }

  // 모든 파일을 먼저 읽는다 — 하나라도 거부되면 아무것도 쓰기 전이고, 읽는 동안(큰 Word 문서는 몇 초) 트랜잭션을 붙들지 않는다
  const limit = await entitlement(ctx.workspaceId, 'import.max_bytes')
  const word = await wordFor(files.map((f) => f.name), limit)
  const parsed: ({ file: ImportFile } & ({ result: ImportedDoc; images: readonly DocxImage[] } | { csv: CsvPlan }))[] = []
  let csvRows = 0
  let csvCells = 0
  for (const file of files) {
    if (limit !== null && file.bytes.byteLength > limit) return fail('too_large', { file: file.name, limit })
    if (importKindOf(file.name) === 'csv') {
      const planned = planCsv(file.name, file.bytes, target.timeZone)
      if (!planned.ok) return fail(planned.reason, { file: file.name, ...(planned.limit === undefined ? {} : { limit: planned.limit }) })
      // 행 · 칸의 상한은 한 요청의 합에도 건다 — 파일 스물이 한 트랜잭션이다
      csvRows += planned.plan.rows.length
      csvCells += planned.plan.cells
      if (csvRows > MAX_CSV_ROWS) return fail('too_many_rows', { file: file.name, limit: MAX_CSV_ROWS })
      if (csvCells > MAX_CSV_CELLS) return fail('too_many_cells', { file: file.name, limit: MAX_CSV_CELLS })
      parsed.push({ file, csv: planned.plan })
      continue
    }
    const result = parseFile(file.name, file.bytes, word)
    if (typeof result === 'string') return fail(result === 'docx_too_large' ? 'doc_too_large' : result, { file: file.name })
    parsed.push({ file, result, images: word?.images.splice(0) ?? [] })
  }
  return storing((stored) => withCommandTransaction((tx) => placing(() => withFreshPages(tx, ctx, async (fresh) => {
    const pages: ImportedPage[] = []
    const losses = emptyImportLosses()
    for (const item of parsed) {
      const source = item.file.name
      if ('csv' in item) {
        const made = await writeCsvDatabase(tx, ctx, item.csv, titleFromFileName(source), parentId)
        if (!made.ok) return fail(made.reason)
        pages.push({ id: made.id, title: made.name, source, losses: emptyImportLosses(), database: summaryOf(item.csv) })
        continue
      }
      const title = item.result.title ?? titleFromFileName(source)
      const id = randomUUID()
      await placePages(fresh, [{ id, parentId, title }])
      await storeImages(tx, ctx, item.images, stored)
      if (item.result.doc.blocks.length > 0) await writeBody(fresh, id, item.result.doc, source)
      addLosses(losses, item.result.losses)
      pages.push({ id, title, source, losses: item.result.losses })
    }
    return { ok: true, value: { pages, losses, skipped: [] } } as const
  }))))
}

/** Word 문서의 그림 — 같은 트랜잭션의 파일 행(ref_count 는 본문의 투영이 올린다). */
async function storeImages(tx: Tx, ctx: SessionContext, images: readonly DocxImage[], stored: string[]): Promise<void> {
  for (const image of images) await storeFileIn(tx, ctx, image, stored)
}

/** 되돌려지면(거부 · 오류) 그 안에서 저장한 객체를 지운다. */
async function storing(run: (stored: string[]) => Promise<ImportResult>): Promise<ImportResult> {
  const stored: string[] = []
  try {
    const result = await run(stored)
    if (!result.ok) await discardStoredObjects(stored)
    return result
  } catch (e) {
    await discardStoredObjects(stored)
    throw e
  }
}

/** 화면이 말할 것 — 행 수와 알아본 유형(글 · 제목은 세지 않는다)의 열 수. */
function summaryOf(plan: CsvPlan): ImportedDatabase {
  const types: Partial<Record<CsvColumnType, number>> = {}
  for (const column of plan.columns) {
    if (column.type !== 'title' && column.type !== 'rich_text') types[column.type] = (types[column.type] ?? 0) + 1
  }
  return { rows: plan.rows.length, columns: plan.columns.length, types }
}

/** ZIP 안의 파일 하나 — 이미지로 받을 수 있는가(바이트로 가린다), 그리고 본문이 쓰면 그 파일의 id. */
type ZipAsset = {
  readonly entry: ZipEntry
  readonly check: { readonly ok: true; readonly mime: AllowedMime } | { readonly ok: false; readonly reason: 'unsupported_type' | 'image_too_large' }
  fileId: string | null
}

function checkImage(entry: ZipEntry): ZipAsset['check'] {
  const mime = sniffImageMime(entry.bytes)
  if (mime === null) return { ok: false, reason: 'unsupported_type' }
  const rejection = validateUpload({ mime, size: entry.bytes.byteLength, originalName: null })
  if (rejection === null) return { ok: true, mime }
  return { ok: false, reason: rejection === 'too_large' ? 'image_too_large' : 'unsupported_type' }
}

/** 이미지의 원래 이름 — 경로의 마지막 조각. 표의 상한(900 바이트)을 넘으면 이름 없이 둔다. */
function assetName(path: string): string | null {
  const name = (path.split('/').pop() ?? '').normalize('NFC')
  return name !== '' && Buffer.byteLength(name, 'utf8') <= MAX_FILENAME_BYTES ? name : null
}

const refBlock = ({ id, type }: { id: string; type: 'page' | 'database' }): EditorBlock => ({ id, type, title: [] })

/**
 * ZIP 하나 — 폴더 계층이 페이지 나무가 된다(8m-2a). 항목 하나의 문제는 건너뛰고 적는다(부분 성공).
 *
 * 본문의 링크가 다른 페이지를 가리키므로(8m-2b) 순서가 있다 — ① 모든 페이지의 id 를 먼저 정한다 ② 파일마다 한 번 읽어 링크 · 이미지를 그 id 로
 * 옮긴다 ③ 위에서부터 페이지를 놓는다(하위가 부모 본문 끝에 참조로 선다) ④ 본문이 쓰는 이미지를 저장한다 ⑤ 본문을 통째로 쓴다 — 참조 블록이
 * 가리키는 하위가 이미 있다. 되돌려지면(거부 · 오류) 저장한 객체를 지운다.
 */
export async function importZip(
  ctx: SessionContext,
  zip: ImportFile,
  target: { readonly parentPageId?: string | null; readonly timeZone?: string } = {},
): Promise<ImportResult> {
  const parentId = target.parentPageId ?? null
  if (parentId !== null && !isUuid(parentId)) return fail('not_found')

  return storing((stored) =>
    withCommandTransaction((tx) => placing(() => withFreshPages(tx, ctx, (fresh) => importZipIn(tx, ctx, fresh, zip, parentId, stored, target.timeZone)))),
  )
}

async function importZipIn(
  tx: Tx,
  ctx: SessionContext,
  fresh: FreshPages,
  zip: ImportFile,
  parentId: string | null,
  stored: string[],
  timeZone: string | undefined,
): Promise<ImportResult> {
  const limit = await entitlement(ctx.workspaceId, 'import.max_bytes', tx)
  if (limit !== null && zip.bytes.byteLength > limit) return fail('too_large', { file: zip.name, limit })
  const read = readZip(zip.bytes, {
    maxEntries: MAX_ZIP_ENTRIES,
    maxTotalBytes: limit === null ? ZIP_ABSOLUTE_BYTES : Math.min(ZIP_ABSOLUTE_BYTES, limit * ZIP_EXPANSION),
  })
  if (!read.ok) {
    if (read.reason === 'too_many_entries') return fail('too_many_files', { file: zip.name, limit: MAX_ZIP_ENTRIES })
    if (read.reason === 'too_large') return fail('too_large', { file: zip.name, ...(limit === null ? {} : { limit }) })
    return fail('invalid_zip', { file: zip.name })
  }
  // 맨 위의 보고서는 우리 내보내기가 넣은 것이다 — 백업을 되돌릴 때 "건너뛴 것" 으로 적지 않는다
  const entries = read.entries.filter((entry) => entry.path !== REPORT_PATH)
  // CSV 를 먼저 읽는다(ZC-1) — 읽을 수 없는 것은 나무에서 빼 그 폴더의 파일이 전처럼 페이지가 되게 한다
  const csvPlans = new Map<ZipEntry, CsvPlan>()
  const unreadable: { path: string; reason: ImportSkip['reason'] & ImportFailure; limit?: number }[] = []
  for (const entry of entries) {
    if (importKindOf(entry.path) !== 'csv') continue
    const planned = planCsv(entry.path, entry.bytes, timeZone)
    if (planned.ok) {
      csvPlans.set(entry, planned.plan)
      continue
    }
    const extra = planned.limit === undefined ? {} : { limit: planned.limit }
    // 상한은 건너뛰지 않는다 — 일부만 들어오면 백업이 온전하다고 착각한다
    if (planned.reason === 'too_many_rows' || planned.reason === 'too_many_cells') return fail(planned.reason, { file: entry.path, ...extra })
    unreadable.push({ path: entry.path, reason: planned.reason, ...extra })
  }
  // 같은 열쇠의 CSV 가 곁에 있는 **표 문서** HTML 은 같은 데이터베이스의 사본이다([보강 HI-1] ③) — 페이지를 만들지 않고 건너뛴 것에도
  // 적지 않는다. 그 주소의 링크는 데이터베이스를 가리킨다.
  const csvKeys = new Set([...csvPlans.keys()].map((entry) => collisionKey(csvKeyOf(entry.path))))
  const tableCopies = new Set<ZipEntry>()
  for (const entry of entries) {
    if (importKindOf(entry.path) !== 'html' || !csvKeys.has(collisionKey(csvKeyOf(entry.path)))) continue
    const text = decodeText(entry.bytes)
    if (text !== null && isTableDocument(text)) tableCopies.add(entry)
  }
  const tableCopyPaths = new Set([...tableCopies].map((entry) => collisionKey(entry.path)))
  const tree = buildZipTree(entries.filter((entry) => (importKindOf(entry.path) !== 'csv' || csvPlans.has(entry)) && !tableCopies.has(entry)))
  if (countNodes(tree.roots) === 0) {
    const first = unreadable[0]
    if (first !== undefined) return fail(first.reason, { file: first.path, ...(first.limit === undefined ? {} : { limit: first.limit }) })
    return fail('no_files', { file: zip.name })
  }

  const skipped: ImportSkip[] = [...read.skipped, ...unreadable.map(({ path, reason }) => ({ path, reason })), ...tree.ignored]

  // ① id 를 먼저 정한다 — 위에서부터(부모가 자식보다 먼저 놓인다). 데이터베이스 폴더 바로 밑의 마디는 행이다.
  type Item = {
    readonly kind: 'page' | 'database' | 'row'
    readonly node: TreeNode
    readonly id: string
    /** 놓일 곳 — 행은 데이터베이스의 id. */
    readonly parentId: string | null
  }
  const order: Item[] = []
  const childrenOf = new Map<string, { id: string; type: 'page' | 'database' }[]>()
  const pageByKey = new Map<string, string>()
  const databaseByKey = new Map<string, string>()
  const assign = (nodes: readonly TreeNode[], parent: string | null): void => {
    for (const node of nodes) {
      const id = randomUUID()
      const kind = node.csv === null ? 'page' : 'database'
      order.push({ kind, node, id, parentId: parent })
      if (parent !== null) {
        const list = childrenOf.get(parent)
        if (list === undefined) childrenOf.set(parent, [{ id, type: kind }])
        else list.push({ id, type: kind })
      }
      if (kind === 'page') {
        pageByKey.set(collisionKey(node.key), id)
        assign(node.children, id)
        continue
      }
      databaseByKey.set(collisionKey(node.key), id)
      for (const row of node.children.filter((c) => c.csv === null)) {
        const rowId = randomUUID()
        pageByKey.set(collisionKey(row.key), rowId)
        order.push({ kind: 'row', node: row, id: rowId, parentId: id })
        assign(row.children, rowId)
      }
      // 데이터베이스 폴더에 바로 놓인 표(행의 폴더가 아니다)는 데이터베이스 안에 둘 수 없다 — 그 옆에 선다
      assign(node.children.filter((c) => c.csv !== null), parent)
    }
  }
  assign(tree.roots, parentId)

  const assets = new Map<string, ZipAsset>()
  for (const entry of tree.assets) {
    const key = collisionKey(entry.path)
    if (assets.has(key)) skipped.push({ path: entry.path, reason: 'duplicate' })
    else assets.set(key, { entry, check: checkImage(entry), fileId: null })
  }

  // ② 파일마다 한 번 읽는다 — 상대 주소는 그 파일의 폴더에서 출발한다.
  const linksFrom = (from: string, children: ReadonlySet<string>): ImportLinks => ({
    page: (href) => {
      const path = resolveZipHref(from, href)
      const kind = path === null ? null : importKindOf(path)
      if (path === null) return null
      if (kind === 'csv' || tableCopyPaths.has(collisionKey(path))) {
        const id = databaseByKey.get(collisionKey(csvKeyOf(path)))
        return id === undefined ? null : { id, child: children.has(id), database: true }
      }
      if (!isPageKind(kind)) return null
      const id = pageByKey.get(collisionKey(path.replace(/\.[^./]+$/, '')))
      return id === undefined ? null : { id, child: children.has(id) }
    },
    image: (href) => {
      const path = resolveZipHref(from, href)
      const asset = path === null ? undefined : assets.get(collisionKey(path))
      if (asset === undefined || !asset.check.ok) return null
      asset.fileId ??= randomUUID()
      return asset.fileId
    },
  })
  const word = await wordFor(order.flatMap((item) => (item.node.file === null ? [] : [item.node.file.path])), limit)
  const plans = order.map((item) => {
    const { node, id } = item
    let parsed: ImportedDoc | null = null
    if (node.file !== null) {
      const children = new Set((childrenOf.get(id) ?? []).map((c) => c.id))
      const made = parseFile(node.file.path, node.file.bytes, word, linksFrom(node.file.path, children))
      if (typeof made === 'string') skipped.push({ path: node.file.path, reason: made })
      else parsed = made
    }
    const title =
      parsed?.title ?? (node.file !== null ? titleFromFileName(node.file.path) : titleFromStem(node.name))
    return { ...item, title, parsed }
  })
  for (const asset of assets.values()) {
    if (asset.fileId === null) skipped.push({ path: asset.entry.path, reason: asset.check.ok ? 'unreferenced' : asset.check.reason })
  }

  // 데이터베이스마다 행과 파일의 짝을 짓는다(ZC-1) — 쓰기 전에, 합의 상한과 페이지 수를 함께 본다
  type Database = { readonly plan: CsvPlan; readonly name: string; readonly paired: PairedRows; readonly files: readonly (typeof plans)[number][] }
  const databases = new Map<string, Database>()
  let csvRows = 0
  let csvCells = 0
  let placed = 0
  for (const item of plans) {
    if (item.kind === 'page') placed += 1
    if (item.kind !== 'database') continue
    placed += 1
    const plan = csvPlans.get(item.node.csv!)!
    const files = plans.filter((p) => p.kind === 'row' && p.parentId === item.id)
    const paired = pairRowFiles(
      plan.columns.map((c) => c.name),
      plan.rows,
      files.map((f) => ({ title: f.title, doc: f.parsed?.doc ?? { blocks: [] } })),
    )
    databases.set(item.id, { plan, name: titleFromStem(item.node.name), paired, files })
    csvRows += paired.rows.length
    csvCells += plan.cells + paired.added
    const file = item.node.csv!.path
    if (csvRows > MAX_CSV_ROWS) return fail('too_many_rows', { file, limit: MAX_CSV_ROWS })
    if (csvCells > MAX_CSV_CELLS) return fail('too_many_cells', { file, limit: MAX_CSV_CELLS })
    if (paired.rows.some((r) => r.file !== null && (r.cells[0] ?? '').length > MAX_TITLE_LENGTH)) {
      return fail('value_too_long', { file, limit: MAX_TITLE_LENGTH })
    }
    // 본문 없는 행은 묶음으로 들어간다 — 세지 않는다
    placed += paired.rows.filter((r) => r.body.length > 0).length
  }
  if (placed > MAX_ZIP_PAGES) return fail('too_many_files', { file: zip.name, limit: MAX_ZIP_PAGES })

  // ③ 위에서부터 놓는다 — 데이터베이스 사이의 페이지들은 모아서 한 번에(`fresh-pages.ts`). 하위의 참조는 ⑤ 의 본문이 담는다. 데이터베이스는 행까지
  // 함께 들어간다(행의 하위는 그 뒤에 온다).
  let waiting: (typeof plans)[number][] = []
  for (const plan of plans) {
    if (plan.kind === 'page') waiting.push(plan)
    if (plan.kind !== 'database') continue
    await placePages(fresh, waiting)
    waiting = []
    // 데이터베이스를 놓는 명령이 부모의 본문을 연다 — 만들어 둔 하위의 참조를 먼저 세운다
    if (plan.parentId !== null) await fresh.release(plan.parentId)
    const database = databases.get(plan.id)!
    const made = await writeCsvDatabase(
      tx,
      ctx,
      { ...database.plan, rows: database.paired.rows.map((r) => r.cells) },
      database.name,
      plan.parentId,
      // 짝이 있는 행은 그 파일의 id 다 — 본문의 링크가 이미 그 id 를 가리킨다
      { database: plan.id, rows: database.paired.rows.map((r) => (r.file === null ? randomUUID() : database.files[r.file]!.id)) },
    )
    if (!made.ok) throw new PlacementError(made.reason)
    databases.set(plan.id, { ...database, name: made.name })
    for (const file of database.files) fresh.adopt(file.id)
  }
  await placePages(fresh, waiting)

  // ④ 본문이 쓰는 이미지 — 같은 트랜잭션의 파일 행(ref_count 는 ⑤ 의 투영이 올린다).
  for (const asset of assets.values()) {
    if (asset.fileId === null || !asset.check.ok) continue
    await storeFileIn(tx, ctx, { id: asset.fileId, bytes: asset.entry.bytes, mime: asset.check.mime, originalName: assetName(asset.entry.path) }, stored)
  }

  await storeImages(tx, ctx, word?.images ?? [], stored)

  // ⑤ 본문 —본문이 세운 참조 다음에, 언급되지 않은 하위를 ZIP 의 순서로 끝에 둔다(하위마다 참조가 정확히 하나 — 빠지면 투영이 휴지통으로 보낸다).
  const pages: ImportedPage[] = []
  const losses = emptyImportLosses()
  const writeWithChildren = async (pageId: string, blocks: readonly EditorBlock[], pageRefs: readonly string[], source: string) => {
    const referenced = new Set(pageRefs)
    const rest = (childrenOf.get(pageId) ?? []).filter((c) => !referenced.has(c.id))
    await writeBody(fresh, pageId, { blocks: [...blocks, ...rest.map(refBlock)] }, source)
  }
  for (const plan of plans) {
    if (plan.kind === 'row') continue
    if (plan.kind === 'database') {
      const database = databases.get(plan.id)!
      const rowLosses = emptyImportLosses()
      let bodies = 0
      for (const row of database.paired.rows) {
        if (row.file === null) continue
        const file = database.files[row.file]!
        if (file.parsed !== null) addLosses(rowLosses, file.parsed.losses)
        if (row.body.length === 0) continue
        bodies += 1
        await writeWithChildren(file.id, row.body, file.parsed?.pageRefs ?? [], file.node.file!.path)
      }
      addLosses(losses, rowLosses)
      const summary = summaryOf({ ...database.plan, rows: database.paired.rows.map((r) => r.cells) })
      pages.push({
        id: plan.id,
        title: database.name,
        source: plan.node.csv!.path,
        losses: rowLosses,
        database: { ...summary, bodies, added: database.paired.added },
      })
      continue
    }
    if (plan.parsed !== null && plan.parsed.doc.blocks.length > 0) {
      await writeWithChildren(plan.id, plan.parsed.doc.blocks, plan.parsed.pageRefs, plan.node.file!.path)
    }
    const pageLosses = plan.parsed?.losses ?? emptyImportLosses()
    addLosses(losses, pageLosses)
    pages.push({ id: plan.id, title: plan.title, source: plan.node.file?.path ?? `${plan.node.key}/`, losses: pageLosses })
  }
  return { ok: true, value: { pages, losses, skipped } }
}
