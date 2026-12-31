/**
 * RG1 — 이 배포의 드라이버와 워크스페이스 리전의 `endpoints.blob` 이 같은지 본다 (정본 [보강 R2-1] ⑤ · [보강 R2-2])
 *
 * 앱의 파일 경로(`/content`)가 302 로 돌릴 때 **워크스페이스마다 처음 한 번** 본다. 다르면 경고 한 줄만 — 요청을 막지 않는다
 * (드라이버는 DB 를 모르고 리전은 DB 행이다 · 운영자가 `region.endpoints.blob` 을 고치거나 `FILE_STORAGE_DRIVER` 를 맞추면 된다). 경고는 프로세스에서 한 번이다.
 */

import { withReadTransaction } from '../db/tx.ts'

const checked = new Set<string>()
let warned = false

/** 시험용 — 처음 상태로 돌린다. */
export function resetRegionBlobCheck(): void {
  checked.clear()
  warned = false
}

/** 다르면 `warn` 을 한 번 부른다. 실패해도 던지지 않는다(요청을 막지 않는다). 경고를 했으면 true. */
export async function checkRegionBlob(
  workspaceId: string,
  driverKind: string,
  warn: (message: string) => void = (message) => console.warn(message),
): Promise<boolean> {
  if (warned || checked.has(workspaceId) || checked.size >= 10_000) return false
  checked.add(workspaceId)
  try {
    const row = await withReadTransaction((tx) =>
      tx.queryMaybe<{ blob: string | null }>(
        `SELECT r.endpoints ->> 'blob' AS blob FROM workspace w JOIN region r ON r.id = w.region_id WHERE w.id = $1`,
        [workspaceId],
      ),
    )
    if (row === null || row.blob === driverKind) return false
    if (warned) return false
    warned = true
    warn(`[RG1] 저장소 드라이버(${driverKind})가 워크스페이스 리전의 endpoints.blob(${row.blob ?? '없음'})과 다릅니다 — region.endpoints.blob 을 맞추세요.`)
    return true
  } catch {
    return false
  }
}
