/**
 * 있는 데이터베이스에 CSV 합치기 — POST `/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/merge-csv` (CV-2 · F-09-12)
 *
 * 정본: 00-canonical-data-model.md §3.4 [보강 CV-2]
 *
 * `multipart/form-data` — `file`(`.csv` · `.tsv` 하나) · `op`(`preview` | `apply`) · `choices`(열마다의 짝 JSON — 맞춰 보기의 처음은 없다).
 *
 *   not_found                                    404
 *   forbidden                                    403  행을 만들 수 없다 · 새 속성을 만들 수 없는데 골랐다
 *   locked · schema_changed · too_many_properties 409  (schema_changed — 맞춰 본 뒤 속성이 바뀌었다. 아무것도 넣지 않았다)
 *   invalid_value · invalid_csv · invalid_encoding · value_too_long · unsupported_type · no_files  400
 *   too_large · too_many_rows · too_many_columns · too_many_cells  413
 *
 * 맞춰 보기 200 `MergePreview` · 넣기 201 `MergeResult`(`lib/import/csv-merge.ts`).
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { isUuid } from '@/lib/ids'
import { mergeCsv, previewCsvMerge, type MergeChoice, type MergeFailure } from '@/lib/import/csv-merge'
import { importKindOf } from '@/lib/import/kinds'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'

type Ctx = RouteContext<'/api/workspaces/[workspaceId]/data-sources/[dataSourceId]/merge-csv'>

const STATUS: Readonly<Record<MergeFailure, number>> = {
  not_found: 404,
  forbidden: 403,
  locked: 409,
  schema_changed: 409,
  too_many_properties: 409,
  invalid_value: 400,
  invalid_csv: 400,
  invalid_encoding: 400,
  value_too_long: 400,
  too_large: 413,
  too_many_rows: 413,
  too_many_columns: 413,
  too_many_cells: 413,
}

/** 화면이 보낸 짝의 모양 — 값의 뜻(속성이 있나 등)은 서버 명령이 지금 상태로 본다. */
function readChoices(raw: FormDataEntryValue | null): MergeChoice[] | null | 'invalid' {
  if (raw === null) return null
  if (typeof raw !== 'string') return 'invalid'
  let list: unknown
  try {
    list = JSON.parse(raw)
  } catch {
    return 'invalid'
  }
  if (!Array.isArray(list)) return 'invalid'
  const out: MergeChoice[] = []
  for (const item of list as unknown[]) {
    const choice = item as { kind?: unknown; propertyId?: unknown; type?: unknown } | null
    if (choice?.kind === 'new' || choice?.kind === 'skip') out.push({ kind: choice.kind })
    else if (choice?.kind === 'property' && typeof choice.propertyId === 'string' && typeof choice.type === 'string') {
      out.push({ kind: 'property', propertyId: choice.propertyId, type: choice.type })
    } else return 'invalid'
  }
  return out
}

const refused = (error: string, status: number, limit?: number): Response => Response.json({ error, ...(limit === undefined ? {} : { limit }) }, { status })

export async function POST(request: Request, ctx: Ctx): Promise<Response> {
  const { workspaceId, dataSourceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response
  if (!isUuid(dataSourceId)) return refused('not_found', 404)

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return refused('no_files', 400)
  }
  const upload = form.get('file')
  if (!(upload instanceof File)) return refused('no_files', 400)
  if (importKindOf(upload.name) !== 'csv') return refused('unsupported_type', 400)
  const file = { name: upload.name, bytes: new Uint8Array(await upload.arrayBuffer()) }
  const choices = readChoices(form.get('choices'))
  if (choices === 'invalid') return refused('invalid_value', 400)

  const op = form.get('op')
  // 오프셋 없는 시각은 가져오는 사람의 시간대의 것이다(DE-2)
  const timeZone = await readViewerTimeZone(session.ctx)
  if (op === 'preview') {
    const preview = await previewCsvMerge(session.ctx, dataSourceId, file, choices, timeZone)
    return preview.ok ? Response.json(preview) : refused(preview.reason, STATUS[preview.reason], preview.limit)
  }
  if (op !== 'apply' || choices === null) return refused('invalid_value', 400)
  const result = await mergeCsv(session.ctx, dataSourceId, file, choices, timeZone)
  return result.ok ? Response.json(result, { status: 201 }) : refused(result.reason, STATUS[result.reason], result.limit)
}
