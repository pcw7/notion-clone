/**
 * 끊긴 e2e 가 임시 폴더에 남긴 것을 지운다 — 브라우저 프로필(`nc-e2e-…` · 하나에 수십 MB)과 시험이 만든 파일 폴더(`nc-audio-…` 등).
 *
 * 판은 끝에서 자기 프로필을 지우지만, 도중에 끊기거나(작업 멈춤 · 시간 제한) 브라우저가 파일을 늦게 놓으면 남는다. 한 주에 131개 · 8GB 가
 * 쌓였다(2026-12-27). 판을 시작할 때 **하루 넘은 것만** 지운다 — 지금 도는 다른 판(조각 · 전체 판)의 것은 건드리지 않는다.
 *
 * 이름이 아래 꼴인 폴더만 본다(`mkdtemp` 의 여섯 글자까지). 못 지우는 것은 두고 다음 판이 다시 본다.
 */

import { readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const NAME = /^nc-(e2e(-[a-z0-9]+)*|audio|file|pdf|video|upload)-[A-Za-z0-9]{6}$/
const DAY_MS = 24 * 60 * 60 * 1000

/** 지운 폴더 수. 하나씩 지운다 — 판이 뜨는 동안 디스크를 붙들지 않게. */
export async function sweepE2eTemp({ dir = tmpdir(), olderThanMs = DAY_MS, now = Date.now() } = {}) {
  let removed = 0
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (!entry.isDirectory() || !NAME.test(entry.name)) continue
    const path = join(dir, entry.name)
    try {
      if (now - (await stat(path)).mtimeMs < olderThanMs) continue
      await rm(path, { recursive: true, force: true })
      removed += 1
    } catch {
      // 누가 쥐고 있다 — 다음 판에
    }
  }
  return removed
}
