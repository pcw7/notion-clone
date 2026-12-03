/**
 * ZIP 내보내기에 뷰를 고르면 — 루트 데이터베이스의 표만 그 뷰를 따른다 (F-04-26 · VE-2 · 정본 §3.6 [보강 VE-0] ⑧)
 *
 * DB 를 모르는 순수 함수다. 스냅숏(`readExportSnapshot`)이 읽은 **백업 그대로**의 데이터베이스 노드에서 뷰가 보는 data source 의 표를 좁힌다:
 *
 *   - 열 = 뷰의 열(`viewCsvColumns` — 제목 첫째 · 숨긴 것 · 버튼 열 뺌 · 뷰의 차례). 열의 정의(옵션 · 사람 이름)는 스냅숏의 것을 쓴다
 *   - 행 = 뷰의 행(`readViewRows`) 중 스냅숏에 있는 것, **뷰의 차례대로**. 표의 CSV 와 행 Markdown 이 같은 `rowIds` 에서 나오므로
 *     **CSV 의 행 = Markdown 파일의 행**이다 — 뷰가 거른 행은 파일이 없다(조립이 `rowIds` 만 걷는다)
 *
 * 루트가 아닌 데이터베이스(행 안 · 페이지 안의 인라인 · 하위 데이터베이스)와 같은 데이터베이스의 다른 data source 는 건드리지 않는다 — 백업 그대로.
 */

import type { CsvColumn } from './csv.ts'
import type { ExportDatabaseNode, ExportSnapshot } from './plan.ts'

export type ViewNarrowing = {
  /** 루트 데이터베이스(= 뷰의 데이터베이스). */
  readonly databaseId: string
  /** 뷰가 보는 data source. */
  readonly dataSourceId: string
  /** 뷰의 열(`viewCsvColumns`). */
  readonly columns: readonly CsvColumn[]
  /** 뷰의 행 id — 뷰의 차례. */
  readonly rowIds: readonly string[]
}

export type ViewNarrowed =
  | { readonly ok: true; readonly snapshot: ExportSnapshot; readonly rows: number }
  | { readonly ok: false }

/**
 * 뷰의 표를 좁힌다. 이 ZIP 에 그 표가 없으면(다른 데이터베이스에서 붙인 소스 — 그 행은 원본 데이터베이스의 표로 나간다 · 읽기 길이 소유한 소스만 싣는다)
 * `ok: false` — 조용히 백업으로 되돌리지 않는다.
 */
export function narrowSnapshotToView(snapshot: ExportSnapshot, view: ViewNarrowing): ViewNarrowed {
  const node = snapshot.nodes.get(view.databaseId)
  if (node === undefined || node.kind !== 'database') return { ok: false }
  const source = node.sources.find((s) => s.id === view.dataSourceId)
  if (source === undefined) return { ok: false }

  const inSnapshot = new Set(source.rowIds)
  const rowIds = view.rowIds.filter((id) => inSnapshot.has(id))
  const defined = new Map(source.columns.map((c) => [c.propertyId, c]))
  const columns = view.columns.map((c) => defined.get(c.propertyId) ?? c)

  const narrowed: ExportDatabaseNode = {
    ...node,
    sources: node.sources.map((s) => (s.id === source.id ? { ...s, columns, rowIds } : s)),
  }
  const nodes = new Map(snapshot.nodes)
  nodes.set(node.id, narrowed)
  return { ok: true, snapshot: { ...snapshot, nodes }, rows: rowIds.length }
}
