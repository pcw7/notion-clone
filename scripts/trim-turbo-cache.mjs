/**
 * Turbopack 빌드 캐시의 상한 — 넘으면 빌드 전에 그 폴더만 지운다.
 *
 * Next 16.3 부터 `next build` 가 `.next/cache/turbopack` 에 캐시를 쓴다(`turbopackFileSystemCacheForBuild` 기본 켜짐). 빌드마다 덧붙기만 하고
 * 오래된 것을 비우거나 크기를 묶는 설정은 없다(켜고 끄기뿐 — `node_modules/next/dist/docs/…/turbopackFileSystemCache.md`). 이 저장소는 조각마다
 * 빌드해서 작업 트리 · 전체 판 복사본 · 반사실 복사본이 한 달에 합쳐 50GB 를 넘겼다(2026-11 · 12 두 번 손으로 지웠다).
 *
 * 지우면 다음 빌드 한 번이 처음부터 돈다 — 그 뒤로는 다시 빠르다. 소스 · `node_modules` · `.next` 의 다른 것은 건드리지 않는다.
 * 상한은 `TURBO_CACHE_MAX_GB`(기본 10 · 0 이하면 끈다).
 *
 * 부르는 곳: `npm run build` 의 `prebuild` · `scripts/e2e-full.mjs` 의 빌드 앞(그쪽은 `next build` 를 직접 부른다).
 * **빌드가 도는 트리에서 부르지 않는다** — 빌드는 트리마다 한 번에 하나라는 규칙 위에 있다(도는 빌드의 캐시를 지우면 그 빌드가 깨진다).
 */

import { existsSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const GB = 1024 ** 3

/** 폴더 안 파일 크기의 합(바이트) — 링크는 따라가지 않는다. */
function sizeOf(dir) {
  let total = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) total += sizeOf(path)
    else if (entry.isFile()) total += statSync(path).size
  }
  return total
}

/**
 * `root` 의 `.next/cache/turbopack` 이 상한을 넘으면 지운다.
 * @returns 한 줄 설명(지웠으면) · 아니면 null
 */
export function trimTurboCache(root, maxGb = Number(process.env.TURBO_CACHE_MAX_GB ?? 10)) {
  if (!(maxGb > 0)) return null
  const dir = join(root, '.next', 'cache', 'turbopack')
  if (!existsSync(dir)) return null
  const bytes = sizeOf(dir)
  if (bytes <= maxGb * GB) return null
  rmSync(dir, { recursive: true, force: true })
  return `Turbopack 캐시 ${(bytes / GB).toFixed(1)}GB > 상한 ${maxGb}GB — 지웠다(이번 빌드는 처음부터 · TURBO_CACHE_MAX_GB 로 바꾼다)`
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const line = trimTurboCache(process.cwd())
  if (line !== null) console.log(line)
}
