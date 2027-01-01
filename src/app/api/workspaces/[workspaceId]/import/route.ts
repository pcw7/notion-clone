/**
 * POST /api/workspaces/[workspaceId]/import — 마크다운 · 평문 파일 · ZIP 을 페이지로 가져온다 (잔여 묶음 8m-1 · 8m-2a · F-09-12)
 *
 * `multipart/form-data` — `files`(여럿) · `parentPageId`(선택 — 없으면 내 개인 최상위). **`.zip` 하나면** `importZip`(폴더 계층 · 부분 성공 —
 * 건너뛴 항목을 `skipped` 로 준다), 아니면 `importFiles`(전부이거나 아무것도).
 *
 *   invalid_docx · docx_protected                      400  Word 문서로 읽을 수 없다 · 암호 · 옛 형식([보강 WD-1])
 *   not_found                                          404  놓을 곳이 없다(볼 수 없는 · 없는 페이지 · 게스트의 개인 최상위)
 *   no_files · too_many_files · unsupported_type · invalid_encoding · invalid_zip · invalid_csv · value_too_long  400
 *   too_large                                          413  요금제의 파일 크기 상한(`limit` 바이트)
 *   doc_too_large                                      413  파일 하나의 본문이 페이지의 크기 상한(DS-1)을 넘는다
 *   too_many_rows · too_many_columns · too_many_cells  413  CSV 의 상한(`limit` 개 · [보강 CV-1])
 *   too_deep                                           409
 *
 * CSV · TSV 는 데이터베이스가 된다 — 그 항목에는 `database: { rows, columns, types }` 가 있다.
 *
 * 201 `{ pages: [{ id, title, source }], losses, skipped: [{ path, reason }] }` — 옮기지 못한 것(표 · HTML · 로컬 이미지 …)의 수와 건너뛴 항목.
 */

import { requireWorkspaceSession } from '@/lib/auth/route-session'
import { importFiles, importKindOf, importZip, type ImportFailure } from '@/lib/import/import'
import { readViewerTimeZone } from '@/lib/settings/time-zone-cookie'

const STATUS: Readonly<Record<ImportFailure, number>> = {
  not_found: 404,
  no_files: 400,
  too_many_files: 400,
  unsupported_type: 400,
  invalid_encoding: 400,
  invalid_zip: 400,
  invalid_csv: 400,
  value_too_long: 400,
  too_many_rows: 413,
  too_many_columns: 413,
  too_many_cells: 413,
  too_large: 413,
  doc_too_large: 413,
  too_deep: 409,
  invalid_docx: 400,
  docx_protected: 400,
}

export async function POST(request: Request, ctx: RouteContext<'/api/workspaces/[workspaceId]/import'>): Promise<Response> {
  const { workspaceId } = await ctx.params
  const session = await requireWorkspaceSession(workspaceId)
  if (!session.ok) return session.response

  let form: FormData
  try {
    form = await request.formData()
  } catch {
    return Response.json({ error: 'no_files' }, { status: 400 })
  }
  const files = await Promise.all(
    form
      .getAll('files')
      .filter((v): v is File => v instanceof File)
      .map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) })),
  )
  const parent = form.get('parentPageId')
  // CSV 의 오프셋 없는 시각은 가져오는 사람의 시간대의 것이다(DE-2) — ZIP 도 이 요청 안에서 돈다
  const target = { parentPageId: typeof parent === 'string' && parent !== '' ? parent : null, timeZone: await readViewerTimeZone(session.ctx) }
  const only = files.length === 1 ? files[0] : undefined
  const result = only !== undefined && importKindOf(only.name) === 'zip' ? await importZip(session.ctx, only, target) : await importFiles(session.ctx, files, target)
  if (!result.ok) {
    return Response.json(
      { error: result.reason, ...(result.file ? { file: result.file } : {}), ...(result.limit ? { limit: result.limit } : {}) },
      { status: STATUS[result.reason] },
    )
  }
  return Response.json(
    {
      pages: result.value.pages.map((p) => ({ id: p.id, title: p.title, source: p.source, ...(p.database ? { database: p.database } : {}) })),
      losses: result.value.losses,
      skipped: result.value.skipped,
    },
    { status: 201 },
  )
}
