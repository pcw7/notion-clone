/**
 * 단순 표 블록을 데이터베이스로 바꾸기 — TD-1 (F-01-18 · F-04-01)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강] 심플 테이블(`table` · `table_row` · `cells` = RichText[][] · `has_column_header` ·
 *       `has_row_header`) · §3.5 [보강 I-1] ① (인라인 데이터베이스 · 본문 참조 `database_ref`) · 판결 X-1(본문 순서의 정본은 Y.Doc) ·
 *       C-2(셀 값은 EAV) · C-3(DB 행은 `block` 행)
 *
 * **한 트랜잭션 · 한 본문 편집**이다 — 페이지를 잠그고 본문을 열어 표를 읽고(행 순서 = 문서 순서), 같은 편집 안에서 **표 자리에 인라인
 * 데이터베이스 참조를 세우고 표 블록을 본문에서 뺀다**(`createInlineDatabaseIn` 의 `replaceBlockId` — 사이에 표도 참조도 있는 문서가
 * 없다). 그 뒤 속성 · 행을 만든다. 하나라도 거부되면 아무것도 바뀌지 않는다(`withCommandTransaction`).
 *
 *   · 속성 — 첫 열 = 제목 속성 · 나머지 열 = `rich_text` 속성. 이름은 `has_column_header` 면 머리 행의 셀 글(평문 · 공백 접기 · 앞뒤 정리 ·
 *     속성 이름 상한), 비었거나 머리가 없으면 `열 N`(N = 1 부터 센 열 번호) · 같은 이름은 뒤에 ` 2` · ` 3`… 머리 행은 행이 되지 않는다
 *   · 행 — 남은 `table_row` 마다 DB 행 하나. 첫 셀 = 제목 · 나머지 셀 = 그 속성의 값(RichText **그대로** — 굵게 · 링크 · 색을 지킨다). 속성
 *     값 계약이 받지 않는 run(깨진 멘션 따위)은 그 run 의 글로 바꾼다. 빈 셀은 값이 없다. 행은 문서 순서로 **하나씩 맨 뒤에** 붙으므로
 *     뷰의 기본 순서(`order_key`)가 표의 순서다
 *   · 상한 — 데이터 행 `MAX_TABLE_DATABASE_ROWS`(200) · 열은 속성 상한(`MAX_PROPERTIES_PER_DATA_SOURCE`). 넘으면 `too_large`.
 *     행마다 `createRowIn` 을 부르는 동안 이 페이지 행을 잠가 둔다(1,000 행이면 약 30초 — 그동안 이 페이지의 협업 투영 · 편집이 기다린다).
 *     200 행이면 몇 초다. 단순 표는 보통 작다 — 더 큰 표는 나눠서 바꾸거나 CSV 가져오기를 쓴다(검토에서 1,000 → 200)
 *   · `has_row_header`(머리 열)는 **버린다** — 데이터베이스의 첫 열은 늘 제목이라 따로 그릴 것이 없다
 *   · 권한 — 그 페이지의 `edit_content` · `create_child` · `edit_structure`(페이지의 `edit` 레벨이 모두 준다 — 인라인 데이터베이스를
 *     만드는 것과 같은 판정이다) · 잠긴 페이지는 `locked`. 못 보면 · 표가 그 페이지 본문의 블록이 아니면 `not_found`(토글 · 컬럼 안이어도
 *     그 페이지 본문이면 된다)
 *   · 되돌리기(Ctrl+Z)로는 돌아가지 않는다 — 서버 명령이다. 옛 본문은 버전 기록에 남는다
 */

import type { SessionContext } from '../auth/session-context.ts'
import { openPageBody } from '../block/body-write.ts'
import { lockParentPage, PageError } from '../block/page.ts'
import { cellsOf, COLUMN_HEADER_KEY, TABLE_ROW_TYPE, TABLE_TYPE } from '../block/table.ts'
import { toPlainText, textRun, validateRichText, type RichTextRun } from '../contracts/rich-text.ts'
import { withCommandTransaction } from '../db/tx.ts'
import type { EditorBlock } from '../editor/document.ts'
import { asBlockId, isUuid } from '../ids.ts'
import { effectiveCaps } from '../permissions/effective.ts'
import { can } from '../permissions/levels.ts'
import { isLocked } from '../permissions/lock.ts'
import { createInlineDatabaseIn } from './database.ts'
import { addPropertyIn, MAX_PROPERTIES_PER_DATA_SOURCE, updatePropertyIn } from './property.ts'
import { MAX_PROPERTY_NAME_LENGTH, readSchema } from './property-schema.ts'
import { createRowIn } from './row.ts'
import type { CellValue } from './property-types.ts'

/** 한 번에 바꿀 수 있는 데이터 행 수(머리 행은 세지 않는다). */
export const MAX_TABLE_DATABASE_ROWS = 200

export type ConvertTableFailure = 'not_found' | 'forbidden' | 'locked' | 'too_large' | 'too_deep'

export type ConvertTableResult =
  | {
      readonly ok: true
      readonly value: {
        readonly databaseId: string
        readonly dataSourceId: string
        readonly propertyCount: number
        readonly rowCount: number
      }
    }
  | { readonly ok: false; readonly reason: ConvertTableFailure; readonly message?: string }

/** 본문 트리에서 그 id 의 블록(어느 깊이든 — 토글 · 컬럼 안). */
function findBlock(blocks: readonly EditorBlock[], id: string): EditorBlock | null {
  for (const block of blocks) {
    if (block.id === id) return block
    const inner = block.children === undefined ? null : findBlock(block.children, id)
    if (inner !== null) return inner
  }
  return null
}

/** 머리 글 → 속성 이름 후보. 공백을 접고 앞뒤를 다듬고 상한으로 자른다. 비면 빈 글. */
function headerText(cell: readonly RichTextRun[] | undefined): string {
  if (cell === undefined) return ''
  return toPlainText(cell).replace(/\s+/g, ' ').trim().slice(0, MAX_PROPERTY_NAME_LENGTH)
}

/** 열마다 속성 이름 — 머리가 있으면 머리 글 · 없거나 비면 `열 N` · 같은 이름은 뒤에 번호(상한을 넘지 않게 앞을 줄인다). */
export function columnNames(width: number, header: readonly (readonly RichTextRun[])[] | null): string[] {
  const used = new Set<string>()
  const names: string[] = []
  for (let c = 0; c < width; c++) {
    let base = header === null ? '' : headerText(header[c])
    if (base === '') base = `열 ${c + 1}`
    let name = base
    for (let n = 2; used.has(name); n++) {
      const suffix = ` ${n}`
      name = `${base.slice(0, MAX_PROPERTY_NAME_LENGTH - suffix.length)}${suffix}`
    }
    used.add(name)
    names.push(name)
  }
  return names
}

/**
 * 셀의 글을 속성 값이 받는 모양으로 — 받지 않는 run 은 그 run 의 글(`plain_text` · 수식이면 식)로 바꾼다. 평문이 비는 run 은 버린다.
 * 빈 셀(글이 없는 run 뿐)은 빈 배열.
 */
export function cellRuns(cell: readonly RichTextRun[] | undefined): RichTextRun[] {
  if (cell === undefined || cell.length === 0) return []
  const runs: RichTextRun[] = []
  for (const run of cell) {
    if (validateRichText([run]).length === 0) {
      runs.push(run)
      continue
    }
    const text = typeof run?.plain_text === 'string' && run.plain_text !== '' ? run.plain_text : (run?.equation?.expression ?? run?.text?.content ?? '')
    if (typeof text === 'string' && text !== '') runs.push(textRun(text.slice(0, 2000)))
  }
  return toPlainText(runs) === '' ? [] : runs
}

/**
 * 표 블록 하나를 데이터베이스로 바꾼다 — 한 트랜잭션. `pageId` 는 그 표가 든 본문의 페이지다.
 */
export async function convertTableToDatabase(
  ctx: SessionContext,
  input: { readonly pageId: string; readonly tableBlockId: string },
): Promise<ConvertTableResult> {
  const notFound = { ok: false, reason: 'not_found' } as const
  if (!isUuid(input.pageId) || !isUuid(input.tableBlockId)) return notFound
  return withCommandTransaction(async (tx): Promise<ConvertTableResult> => {
    // 권한 — 못 보면 없는 것과 같다 · 볼 수만 있으면 forbidden. 인라인 데이터베이스를 만드는 것(부모의 `create_child`)에 본문 편집과
    // 구조 편집이 더해진다(표를 지우고 속성을 만든다).
    const caps = await effectiveCaps(tx, ctx, input.pageId)
    if (!can(caps, 'view')) return notFound
    if (!can(caps, 'edit_content') || !can(caps, 'create_child') || !can(caps, 'edit_structure')) return { ok: false, reason: 'forbidden' }
    if (await isLocked(tx, input.pageId)) {
      return { ok: false, reason: 'locked', message: '잠긴 페이지입니다 — 잠금을 풀어야 표를 바꿀 수 있습니다.' }
    }

    // 부모(그 페이지)를 잠그고 본문을 연다 — 하위 페이지를 만드는 것과 같은 순서(`body-write.ts` 머리말)
    let placement: Awaited<ReturnType<typeof lockParentPage>>
    try {
      placement = await lockParentPage(tx, ctx, asBlockId(input.pageId))
    } catch (e) {
      if (e instanceof PageError) return e.code === 'too_deep' ? { ok: false, reason: 'too_deep' } : notFound
      throw e
    }
    const body = await openPageBody(tx, ctx, placement.parentId)
    const table = findBlock(body.read().blocks, input.tableBlockId)
    if (table === null || table.type !== TABLE_TYPE) return notFound

    // 표 읽기 — 행 순서 = 문서 순서. 열 수는 가장 넓은 행(저장은 모든 행이 같다고 검증하지만 읽기는 관대하게)
    const rows = (table.children ?? []).filter((row) => row.type === TABLE_ROW_TYPE).map((row) => cellsOf(row.properties))
    const hasHeader = table.properties?.[COLUMN_HEADER_KEY] === true && rows.length > 0
    const width = Math.max(1, ...rows.map((cells) => cells.length))
    const dataRows = hasHeader ? rows.slice(1) : rows
    if (dataRows.length > MAX_TABLE_DATABASE_ROWS) {
      return { ok: false, reason: 'too_large', message: `행이 너무 많아 바꿀 수 없습니다. 한 번에 ${MAX_TABLE_DATABASE_ROWS.toLocaleString('ko-KR')}행까지 바꿀 수 있습니다.` }
    }
    if (width > MAX_PROPERTIES_PER_DATA_SOURCE) {
      return { ok: false, reason: 'too_large', message: `열이 너무 많아 바꿀 수 없습니다. 한 번에 ${MAX_PROPERTIES_PER_DATA_SOURCE}열까지 바꿀 수 있습니다.` }
    }
    const names = columnNames(width, hasHeader ? rows[0]! : null)

    // 표 자리에 인라인 데이터베이스 — 같은 본문 편집에서 표를 빼고 참조를 세운다
    const created = await createInlineDatabaseIn(tx, ctx, {
      parentPageId: input.pageId,
      name: '',
      openedBody: body,
      replaceBlockId: input.tableBlockId,
    })
    if (!created.ok) return created.reason === 'too_deep' ? { ok: false, reason: 'too_deep' } : created.reason === 'locked' ? { ok: false, reason: 'locked' } : notFound
    const { id: databaseId, dataSourceId } = created.value

    // 속성 — 첫 열은 제목(이름만 바꾼다) · 나머지는 글 속성
    const titleProperty = (await readSchema(tx, dataSourceId)).properties.find((p) => p.type === 'title')
    if (titleProperty === undefined) throw new Error(`방금 만든 데이터베이스에 제목 속성이 없다: ${databaseId}`)
    const renamed = await updatePropertyIn(tx, ctx, dataSourceId, titleProperty.id, { name: names[0]! })
    if (!renamed.ok) throw new Error(`제목 속성 이름을 바꾸지 못했다(${renamed.reason}): ${databaseId}`)
    const propertyIds: string[] = [titleProperty.id]
    for (let c = 1; c < width; c++) {
      const added = await addPropertyIn(tx, ctx, dataSourceId, { name: names[c]!, type: 'rich_text' })
      if (!added.ok) throw new Error(`열 ${c + 1} 속성을 만들지 못했다(${added.reason}): ${databaseId}`)
      propertyIds.push(added.value.properties.find((p) => p.name === names[c])!.id)
    }

    // 행 — 문서 순서로 하나씩 맨 뒤에(뷰의 기본 순서가 만든 순서다)
    for (const cells of dataRows) {
      const values: { propertyId: string; value: CellValue }[] = []
      for (let c = 0; c < width; c++) {
        const runs = cellRuns(cells[c])
        if (runs.length === 0) continue
        values.push({
          propertyId: propertyIds[c]!,
          value: c === 0 ? { type: 'title', title: runs } : { type: 'rich_text', rich_text: runs },
        })
      }
      const row = await createRowIn(tx, ctx, dataSourceId, { cells: values })
      if (!row.ok) throw new Error(`행을 만들지 못했다(${row.reason}): ${databaseId}`)
    }

    return { ok: true, value: { databaseId, dataSourceId, propertyCount: width, rowCount: dataRows.length } }
  })
}
